package reference

import (
    "fmt"
    "path/filepath"
    "slices"
    "testing"
)

// Five real workers, independent durable stores and the existing controlled TCP relay.
// A proposal accepted without a quorum has unknown outcome until recovery.
func TestRaftProcessQuorumLossAndRestore(t *testing.T) {
    root := t.TempDir()
    var nodes [6]*workerProcess
    var state [6]processResponse
    var queue []peerEnvelope
    start := func(id uint64, fresh bool) {
        nodes[id] = launchProcess(t, filepath.Join(root, fmt.Sprint(id)), id, fresh)
        state[id] = processResponse{}
    }
    stop := func(id uint64) {
        nodes[id].kill(t)
        nodes[id] = nil
        state[id] = processResponse{}
    }
    call := func(id uint64, req processRequest) {
        t.Helper()
        out := nodes[id].call(t, req)
        if !out.OK { t.Fatalf("node %d rejected %s", id, req.Op) }
        state[id] = out
        queue = append(queue, out.Messages...)
    }
    drain := func() {
        t.Helper()
        for round := 0; round < 2000; round++ {
            batch := queue
            queue = nil
            for _, m := range batch {
                if m.To < 1 || m.To > 5 { t.Fatalf("bad destination %d", m.To) }
                if nodes[m.To] != nil { call(m.To, processRequest{Op:"step", Peer:m}) }
            }
            progress := len(batch) != 0
            for id := uint64(1); id <= 5; id++ {
                if nodes[id] == nil { continue }
                call(id, processRequest{Op:"poll"})
                progress = progress || state[id].Ready
            }
            if !progress && len(queue) == 0 { return }
        }
        t.Fatal("relay failed to quiesce")
    }
    tick := func() {
        for id := uint64(1); id <= 5; id++ {
            if nodes[id] != nil { call(id, processRequest{Op:"tick"}) }
        }
        drain()
    }
    elect := func() uint64 {
        for round := 0; round < 150; round++ {
            tick()
            var leader uint64
            for id := uint64(1); id <= 5; id++ {
                if nodes[id] != nil && state[id].Leader {
                    if leader != 0 { t.Fatal("multiple leaders after relay drain") }
                    leader = id
                }
            }
            if leader != 0 { return leader }
        }
        t.Fatal("no leader after quorum restored")
        return 0
    }
    check := func(want []string) {
        t.Helper()
        for id := uint64(1); id <= 5; id++ {
            if nodes[id] != nil && !slices.Equal(state[id].Applied, want) {
                t.Fatalf("node %d applied %v, want %v", id, state[id].Applied, want)
            }
        }
    }
    for id := uint64(1); id <= 5; id++ { start(id, true) }
    drain()
    call(1, processRequest{Op:"campaign"})
    drain()
    if !state[1].Leader { t.Fatal("initial election failed") }
    call(1, processRequest{Op:"propose", Value:"initial"})
    drain()
    check([]string{"initial"})

    // No ticks or deliveries between losses. Three survivors must still commit.
    stop(1)
    stop(2)
    leader := elect()
    call(leader, processRequest{Op:"propose", Value:"survivors"})
    drain()
    prefix := []string{"initial","survivors"}
    check(prefix)
    third := uint64(3)
    if third == leader { third++ }
    stop(third)
    call(leader, processRequest{Op:"propose", Value:"uncertain"})
    drain()
    check(prefix)
    for round := 0; round < 25; round++ {
        tick()
        check(prefix)
    }
    if state[leader].Leader { t.Fatal("lost majority did not step down") }

    start(third, false)
    drain()
    leader = elect()
    call(leader, processRequest{Op:"propose", Value:"barrier"})
    drain()
    want := slices.Clone(state[leader].Applied)
    if !slices.Equal(want, []string{"initial","survivors","barrier"}) &&
       !slices.Equal(want, []string{"initial","survivors","uncertain","barrier"}) {
        t.Fatalf("invalid recovered history %v", want)
    }
    start(1, false)
    start(2, false)
    drain()
    for round := 0; round < 10; round++ { tick() }
    check(want)
    for id := uint64(1); id <= 5; id++ { stop(id) }
    for id := uint64(1); id <= 5; id++ { start(id, false) }
    drain()
    check(want)
    t.Logf("RAFT_PROCESS_QUORUM_RECOVERY_PASS voters=5 kills=8 history=%v guest_atto=0", want)
}
