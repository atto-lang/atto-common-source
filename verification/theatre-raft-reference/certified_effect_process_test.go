package reference

// HOST_ONLY: actual durable etcd Raft commit evidence goes over a bounded
// process pipe to a separate resource process. Fixed publicly known test keys,
// deterministic in-process Raft transport, serial resource access. This is not
// production authentication, remote Proxy transport, or compiled Atto.
import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"syscall"
	"testing"
	"time"

	"go.etcd.io/raft/v3"
)

const effectFrameSize = 3 * 65

func decodeEffectFrame(frame []byte) ([]effectProof, bool) {
	if len(frame) != effectFrameSize {
		return nil, false
	}
	proof := make([]effectProof, 3)
	for j := range proof {
		part := frame[j*65 : (j+1)*65]
		proof[j] = effectProof{part[0], append([]byte(nil), part[1:]...)}
	}
	return proof, true
}

func TestCertifiedEffectPipeWorker(t *testing.T) {
	if os.Getenv("ATTO_CERT_EFFECT_WORKER") != "1" {
		return
	}
	id64, err := strconv.ParseUint(os.Getenv("ATTO_CERT_EFFECT_ID"), 10, 8)
	must(t, err)
	id := uint8(id64)
	path := os.Getenv("ATTO_CERT_EFFECT_PATH")
	frame, err := io.ReadAll(io.LimitReader(os.Stdin, effectFrameSize+1))
	must(t, err)
	proof, ok := decodeEffectFrame(frame)
	if !ok || !verifyEffect(id, 1, effectDelta(id), proof) {
		os.Exit(3) // rejected wire input; no access to the durable resource
	}
	cut := os.Getenv("ATTO_CERT_EFFECT_CUT")
	if cut != "before" && cut != "after" && cut != "reply" {
		t.Fatal("unknown cut")
	}
	if cut == "before" {
		must(t, syscall.Kill(os.Getpid(), syscall.SIGKILL))
		t.Fatal("survived pre-effect cut")
	}
	receipt, ok := applyProof(t, path, id, proof)
	if !ok {
		t.Fatal("prepared durable effect denied")
	}
	if cut == "after" {
		must(t, syscall.Kill(os.Getpid(), syscall.SIGKILL))
		t.Fatal("survived post-effect cut")
	}
	must(t, json.NewEncoder(os.Stdout).Encode(receipt))
	os.Exit(0)
}

func TestRaftCertifiedEffectPipeRecovery(t *testing.T) {
	exe, err := os.Executable()
	must(t, err)
	c := &cluster{t: t, nodes: map[uint64]*replica{}, groups: map[uint64]int{}}
	root := t.TempDir()
	for i := uint64(1); i <= 5; i++ {
		c.nodes[i] = open(t, filepath.Join(root, fmt.Sprint(i)), i, true)
	}
	c.drain()
	must(t, c.nodes[1].raw.Campaign())
	c.drain()
	leader := uint64(1)
	propose := func(x txCommand) {
		b, e := json.Marshal(x)
		must(t, e)
		must(t, c.nodes[leader].raw.Propose(b))
		c.drain()
	}
	paths := []string{"", filepath.Join(root, "resource1"), filepath.Join(root, "resource2"), filepath.Join(root, "resource3")}
	for i := uint8(1); i <= 3; i++ {
		s := resourceState{Scope: cmd("commit", 0).Scope, ID: i}
		if i == 1 {
			s.Balance = 100
		}
		writeEffect(t, paths[i], s)
		propose(durablePrepare(t, paths[i], i))
	}
	sub := filepath.Join(root, "subscriber")
	writeEffect(t, sub, subscriberState{Scope: cmd("commit", 0).Scope})

	// Old leader loses quorum before proposing a decision.
	for _, id := range []uint64{3, 4, 5} {
		c.groups[id] = 1
	}
	propose(cmd("commit", 0))
	for i := uint64(1); i <= 5; i++ {
		if _, ok := attestEffect(t, c.nodes[i], 1); ok {
			t.Fatal("uncommitted authority")
		}
	}
	leader = 0
	for j := 0; j < 100 && leader == 0; j++ {
		c.tick(1)
		for _, i := range []uint64{3, 4, 5} {
			if c.nodes[i].raw.Status().RaftState == raft.StateLeader {
				leader = i
				break
			}
		}
	}
	if leader == 0 {
		t.Fatal("no majority takeover")
	}
	propose(cmd("commit", 0))

	frames := make([][]byte, 4)
	for i := uint8(1); i <= 3; i++ {
		for _, voter := range []uint64{3, 4, 5} {
			p, ok := attestEffect(t, c.nodes[voter], i)
			if !ok {
				t.Fatal("missing committed vote")
			}
			frames[i] = append(frames[i], p.ID)
			frames[i] = append(frames[i], p.Signature...)
		}
	}

	run := func(id uint8, cut string, frame []byte) ([]byte, error) {
		t.Helper()
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		child := exec.CommandContext(ctx, exe, "-test.run=^TestCertifiedEffectPipeWorker$")
		child.Env = append(os.Environ(), "ATTO_CERT_EFFECT_WORKER=1",
			"ATTO_CERT_EFFECT_ID="+strconv.Itoa(int(id)), "ATTO_CERT_EFFECT_PATH="+paths[id],
			"ATTO_CERT_EFFECT_CUT="+cut)
		child.Stdin = bytes.NewReader(frame)
		output, err := child.CombinedOutput()
		if ctx.Err() != nil {
			t.Fatalf("worker timed out: %v", ctx.Err())
		}
		return output, err
	}

	for i := uint8(1); i <= 3; i++ {
		frame := frames[i]
		initial := loadResource(t, paths[i], i)
		other := i%3 + 1
		forged := append([]byte(nil), frame...)
		forged[1] ^= 1
		duplicate := append([]byte(nil), frame...)
		copy(duplicate[65:130], duplicate[:65])
		bad := [][]byte{nil, frame[:130], append(append([]byte(nil), frame...), 0), frames[other], forged, duplicate}
		for _, invalid := range bad {
			output, err := run(i, "reply", invalid)
			denied, ok := err.(*exec.ExitError)
			if !ok || denied.ExitCode() != 3 || loadResource(t, paths[i], i) != initial {
				t.Fatalf("denial changed resource or did not reject: %v %s", err, output)
			}
		}

		for _, cut := range []string{"before", "after"} {
			output, err := run(i, cut, frame)
			killed, ok := err.(*exec.ExitError)
			if !ok || killed.Sys().(syscall.WaitStatus).Signal() != syscall.SIGKILL {
				t.Fatalf("expected process cut: %v %s", err, output)
			}
			got := loadResource(t, paths[i], i)
			want := initial
			if cut == "after" {
				want.Applied = true
				want.Balance += effectDelta(i)
			}
			if got != want {
				t.Fatalf("wrong cut state: %+v want %+v", got, want)
			}
			if replayTx(t, c.nodes[leader]).Applied != uint8((1<<(i-1))-1) {
				t.Fatal("lost response was counted")
			}
			if deliver(t, sub, replayTx(t, c.nodes[leader])) {
				t.Fatal("publication before all receipts")
			}
		}
		for j := 0; j < 2; j++ {
			output, err := run(i, "reply", frame)
			must(t, err)
			var receipt txCommand
			must(t, json.Unmarshal(output, &receipt))
			if !reflect.DeepEqual(receipt, cmd("apply", i)) {
				t.Fatal("wrong durable receipt")
			}
			propose(receipt)
		}
		if got := loadResource(t, paths[i], i); !got.Applied || got.Balance != initial.Balance+effectDelta(i) {
			t.Fatal("effect not applied exactly once")
		}
	}
	propose(cmd("outbox", 0))
	if !deliver(t, sub, replayTx(t, c.nodes[leader])) || !deliver(t, sub, replayTx(t, c.nodes[leader])) {
		t.Fatal("missing outbox")
	}
	var ss subscriberState
	b, err := os.ReadFile(sub)
	must(t, err)
	must(t, json.Unmarshal(b, &ss))
	if ss.Count != 1 || !ss.Seen {
		t.Fatal("duplicate publication")
	}
	for i := uint64(1); i <= 5; i++ {
		c.groups[i] = 0
	}
	c.tick(5)
	for i := uint64(1); i <= 5; i++ {
		s := replayTx(t, c.nodes[i])
		if s.Decision != 1 || s.Applied != 7 || !s.Outbox {
			t.Fatal("settlement divergence")
		}
	}
	t.Log("RAFT_CERTIFIED_PIPE_RECOVERY_PASS resources=3 denials=18 process_cuts=6 retries=6 guest_atto=0")
}
