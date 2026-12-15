package reference

// Actual etcd RawNode joint membership, isolated from the fixed-roster
// disk format. In-memory witness only: no restart, transport, or guest claim.
import (
	"testing"

	raft "go.etcd.io/raft/v3"
	pb "go.etcd.io/raft/v3/raftpb"
)

type jointReplica struct {
	raw *raft.RawNode
	mem *raft.MemoryStorage
	conf pb.ConfState
	commands map[string]bool
}

func TestActualRaftJointShrink(t *testing.T) {
	nodes := map[uint64]*jointReplica{}
	groups := map[uint64]int{}
	peers := []raft.Peer{{ID:1},{ID:2},{ID:3},{ID:4},{ID:5}}
	for i:=uint64(1);i<=5;i++ {
		mem:=raft.NewMemoryStorage()
		raw,err:=raft.NewRawNode(&raft.Config{ID:i,ElectionTick:10,HeartbeatTick:1,Storage:mem,MaxSizePerMsg:1<<20,MaxInflightMsgs:16,CheckQuorum:true,PreVote:true})
		must(t,err)
		must(t,raw.Bootstrap(peers))
		nodes[i]=&jointReplica{raw:raw,mem:mem,commands:map[string]bool{}}
	}
	drain:=func() {
		t.Helper()
		for round:=0;round<1000;round++ {
			progress:=false
			var messages []pb.Message
			for i:=uint64(1);i<=5;i++ {
				r:=nodes[i]
				if r==nil||!r.raw.HasReady(){continue}
				progress=true
				rd:=r.raw.Ready()
				if !raft.IsEmptySnap(rd.Snapshot){t.Fatal("unexpected snapshot")}
				must(t,r.mem.Append(rd.Entries))
				if !raft.IsEmptyHardState(rd.HardState){must(t,r.mem.SetHardState(rd.HardState))}
				for _,e:=range rd.CommittedEntries {
					switch e.Type {
					case pb.EntryConfChange:
						var cc pb.ConfChange;must(t,cc.Unmarshal(e.Data))
						r.conf=*r.raw.ApplyConfChange(cc)
					case pb.EntryConfChangeV2:
						var cc pb.ConfChangeV2;must(t,cc.Unmarshal(e.Data))
						r.conf=*r.raw.ApplyConfChange(cc)
					case pb.EntryNormal:
						if len(e.Data)>0{r.commands[string(e.Data)]=true}
					default:t.Fatal("unexpected entry type")
					}
				}
				messages=append(messages,rd.Messages...)
				r.raw.Advance(rd)
			}
			for _,m:=range messages {
				if nodes[m.From]==nil||nodes[m.To]==nil||groups[m.From]!=groups[m.To]{continue}
				err:=nodes[m.To].raw.Step(m)
				// A response from a removed peer can race the exit entry.
				if err==raft.ErrStepPeerNotFound&&len(nodes[m.To].conf.VotersOutgoing)==0&&!hasVoter(nodes[m.To].conf.Voters,m.From){continue}
				must(t,err)
			}
			if !progress{return}
		}
		t.Fatal("joint message delivery did not quiesce")
	}
	partition:=func(connected ...uint64){
		for i:=uint64(1);i<=5;i++{groups[i]=1}
		for _,i:=range connected{groups[i]=0}
	}
	heartbeat:=func(){for j:=0;j<3;j++{nodes[1].raw.Tick();drain()}}
	propose:=func(name string){must(t,nodes[1].raw.Propose([]byte(name)));drain();heartbeat()}
	requireConfig:=func(r *jointReplica,incoming,outgoing int){
		t.Helper()
		if len(r.conf.Voters)!=incoming||len(r.conf.VotersOutgoing)!=outgoing||r.conf.AutoLeave{t.Fatalf("wrong membership: %+v",r.conf)}
		for i:=uint64(1);i<=5;i++{
			if hasVoter(r.conf.Voters,i)!=(i<=uint64(incoming))||hasVoter(r.conf.VotersOutgoing,i)!=(i<=uint64(outgoing)){t.Fatalf("wrong voter identity: %+v",r.conf)}
		}
	}
	drain()
	must(t,nodes[1].raw.Campaign());drain()
	if nodes[1].raw.Status().RaftState!=raft.StateLeader{t.Fatal("initial leader missing")}
	propose("initial")
	for _,r:=range nodes{requireConfig(r,5,0);if !r.commands["initial"]{t.Fatal("initial entry not committed")}}
	must(t,nodes[1].raw.ProposeConfChange(pb.ConfChangeV2{Transition:pb.ConfChangeTransitionJointExplicit,Changes:[]pb.ConfChangeSingle{{Type:pb.ConfChangeRemoveNode,NodeID:4},{Type:pb.ConfChangeRemoveNode,NodeID:5}}}))
	drain();heartbeat()
	for _,r:=range nodes{requireConfig(r,3,5)}

	// An old majority without an incoming majority cannot commit a fresh entry.
	partition(1,4,5);propose("old-only")
	if nodes[1].commands["old-only"]{t.Fatal("old-only quorum committed")}
	// A new majority without an outgoing majority also cannot commit a fresh
	// entry. Earlier entries may validly commit using acknowledgments already
	// persisted before the partition changed, so check only the new marker.
	partition(1,2);propose("new-only")
	if nodes[1].commands["new-only"]{t.Fatal("new-only quorum committed during joint phase")}

	partition(1,2,3,4,5);heartbeat()
	for _,r:=range nodes{if !r.commands["old-only"]||!r.commands["new-only"]{t.Fatal("joint recovery failed")}}
	must(t,nodes[1].raw.ProposeConfChange(pb.ConfChangeV2{}));drain();heartbeat()
	for i:=uint64(1);i<=3;i++{requireConfig(nodes[i],3,0)}
	// Once the exit entry is applied, two of the three remaining voters are
	// sufficient; the removed voters are not needed for new commitment.
	nodes[4]=nil;nodes[5]=nil
	partition(1,2);propose("after-exit")
	if !nodes[1].commands["after-exit"]||!nodes[2].commands["after-exit"]||nodes[3].commands["after-exit"]{t.Fatal("post-joint majority behavior")}
	t.Log("RAFT_ACTUAL_JOINT_SHRINK_PASS old=5 new=3 old_only_denied=1 new_only_denied=1 exit_majority=1 guest_atto=0 durable_membership=0")
}

func hasVoter(voters []uint64,id uint64)bool{
	for _,v:=range voters{if v==id{return true}}
	return false
}
