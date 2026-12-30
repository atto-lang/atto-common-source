package reference

// Actual etcd RawNode joint membership and durable full-log replay for the
// single explicit five-to-three shrink. Not a general membership provider,
// compact joint snapshot, production transport, or compiled guest.
import (
	"testing"
 "fmt"
 "path/filepath"
 "reflect"

	raft "go.etcd.io/raft/v3"
	pb "go.etcd.io/raft/v3/raftpb"
)

type jointReplica struct {
	raw *raft.RawNode
	mem *raft.MemoryStorage
	conf pb.ConfState
	commands map[string]bool
 path string
 disk disk
}


type jointStorage struct {
 *raft.MemoryStorage
 conf pb.ConfState
}
func(s *jointStorage)InitialState()(pb.HardState,pb.ConfState,error){
 h,_,err:=s.MemoryStorage.InitialState()
 return h,s.conf,err
}
func shrinkChange() pb.ConfChangeV2 {
 return pb.ConfChangeV2{Transition:pb.ConfChangeTransitionJointExplicit,Changes:[]pb.ConfChangeSingle{{Type:pb.ConfChangeRemoveNode,NodeID:4},{Type:pb.ConfChangeRemoveNode,NodeID:5}}}
}
// Rebuild only committed configuration and command state from the authoritative
// full log. Uncommitted configuration entries must remain available to Raft,
// but must not change InitialState. Fixed fixture, trusted non-rolled-back disk.
func recoverJoint(d disk)(pb.ConfState,map[string]bool,error){
 var conf pb.ConfState
 commands:=map[string]bool{}
 bad:=func(msg string)(pb.ConfState,map[string]bool,error){return pb.ConfState{},nil,fmt.Errorf("%s",msg)}
 if err:=validateDisk(d);err!=nil{return pb.ConfState{},nil,err}
 if !raft.IsEmptySnap(d.Snapshot)||d.Hard.Commit<5{return bad("joint full-log bootstrap required")}
 conf=rosterConf(5)
 phase:=0
 for _,e:=range d.Entries {
  if e.Index>d.Hard.Commit{break}
  if e.Index<=5 {
   var cc pb.ConfChange
   if e.Type!=pb.EntryConfChange||cc.Unmarshal(e.Data)!=nil||cc.Type!=pb.ConfChangeAddNode||cc.NodeID!=e.Index||len(cc.Context)!=0{return bad("wrong bootstrap")}
   continue
  }
  switch e.Type {
  case pb.EntryNormal:
   if len(e.Data)>0{commands[string(e.Data)]=true}
  case pb.EntryConfChangeV2:
   var cc pb.ConfChangeV2
   if cc.Unmarshal(e.Data)!=nil||len(cc.Context)!=0{return bad("invalid joint entry")}
   if phase==0&&cc.Transition==pb.ConfChangeTransitionJointExplicit&&reflect.DeepEqual(cc.Changes,shrinkChange().Changes){
    conf=rosterConf(3);conf.VotersOutgoing=rosterConf(5).Voters;phase=1
   }else if phase==1&&cc.Transition==pb.ConfChangeTransitionAuto&&len(cc.Changes)==0{
    conf=rosterConf(3);phase=2
   }else{return bad("unsupported membership history")}
  default:return bad("unexpected committed entry")
  }
 }
 return conf,commands,nil
}
func openJoint(t *testing.T,path string,id uint64,fresh bool)*jointReplica{
 t.Helper()
 r:=&jointReplica{mem:raft.NewMemoryStorage(),commands:map[string]bool{},path:path}
 if fresh{
  if sqliteMode(){must(t,sqliteCreate(path,id))}else{must(t,fileCreate(path,id))}
 }else{
  var err error
  if sqliteMode(){r.disk,err=sqliteLoad(path,id)}else{r.disk,err=fileLoad(path,id)}
  must(t,err)
  r.conf,r.commands,err=recoverJoint(r.disk);must(t,err)
  must(t,r.mem.Append(r.disk.Entries));must(t,r.mem.SetHardState(r.disk.Hard))
 }
 raw,err:=raft.NewRawNode(&raft.Config{ID:id,ElectionTick:10,HeartbeatTick:1,Storage:&jointStorage{r.mem,r.conf},Applied:r.disk.Hard.Commit,MaxSizePerMsg:1<<20,MaxInflightMsgs:16,CheckQuorum:true,PreVote:true})
 must(t,err);r.raw=raw
 if fresh{must(t,raw.Bootstrap([]raft.Peer{{ID:1},{ID:2},{ID:3},{ID:4},{ID:5}}))}
 return r
}

func TestActualRaftJointShrink(t *testing.T) {
	nodes := map[uint64]*jointReplica{}
	groups := map[uint64]int{}
	root:=t.TempDir()
	for i:=uint64(1);i<=5;i++{nodes[i]=openJoint(t,filepath.Join(root,fmt.Sprint(i)),i,true)}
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
                if len(rd.Entries)>0{
                    first:=rd.Entries[0].Index
                    if first<=r.disk.Hard.Commit||first>uint64(len(r.disk.Entries))+1{t.Fatal("invalid joint log overwrite")}
                    r.disk.Entries=append(append([]pb.Entry(nil),r.disk.Entries[:first-1]...),rd.Entries...)
                }
                if !raft.IsEmptyHardState(rd.HardState){r.disk.Hard=rd.HardState}
                if len(rd.Entries)>0||!raft.IsEmptyHardState(rd.HardState){must(t,validateDisk(r.disk));persist(t,r.path,i,r.disk)}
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
	must(t,nodes[1].raw.ProposeConfChange(shrinkChange()))
	drain();heartbeat()
	for _,r:=range nodes{requireConfig(r,3,5)}
    // Crash/reopen every voter from the real persisted log before election.
    for i:=uint64(1);i<=5;i++{nodes[i]=openJoint(t,nodes[i].path,i,false);requireConfig(nodes[i],3,5);if !nodes[i].commands["initial"]{t.Fatal("lost committed command")}}
    must(t,nodes[1].raw.Campaign());drain()
    if nodes[1].raw.Status().RaftState!=raft.StateLeader{t.Fatal("joint restart election failed")}

	// An old majority without an incoming majority cannot commit a fresh entry.
	partition(1,4,5);propose("old-only")
	if nodes[1].commands["old-only"]{t.Fatal("old-only quorum committed")}
	// A new majority without an outgoing majority also cannot commit a fresh
	// entry. Earlier entries may validly commit using acknowledgments already
	// persisted before the partition changed, so check only the new marker.
	partition(1,2);propose("new-only")
	if nodes[1].commands["new-only"]{t.Fatal("new-only quorum committed during joint phase")}
    _,recovered,err:=recoverJoint(nodes[1].disk);must(t,err);if recovered["new-only"]{t.Fatal("uncommitted suffix applied on recovery")}

	partition(1,2,3,4,5);heartbeat()
	for _,r:=range nodes{if !r.commands["old-only"]||!r.commands["new-only"]{t.Fatal("joint recovery failed")}}
	must(t,nodes[1].raw.ProposeConfChange(pb.ConfChangeV2{}));drain();heartbeat()
	for i:=uint64(1);i<=3;i++{requireConfig(nodes[i],3,0)}
    // The exit is committed. An otherwise identical prefix with commit before
    // that exit must restore the joint configuration instead of the final one.
    cut:=nodes[1].disk
    for _,e:=range cut.Entries{if e.Type==pb.EntryConfChangeV2{var cc pb.ConfChangeV2;must(t,cc.Unmarshal(e.Data));if len(cc.Changes)==0{cut.Hard.Commit=e.Index-1;break}}}
    conf,_,err:=recoverJoint(cut);must(t,err);if len(conf.VotersOutgoing)!=5{t.Fatal("uncommitted exit changed membership")}
    for i:=uint64(1);i<=3;i++{nodes[i]=openJoint(t,nodes[i].path,i,false);requireConfig(nodes[i],3,0)}
	// Once the exit entry is applied, two of the three remaining voters are
	// sufficient; the removed voters are not needed for new commitment.
	nodes[4]=nil;nodes[5]=nil
	partition(1,2);must(t,nodes[1].raw.Campaign());drain();if nodes[1].raw.Status().RaftState!=raft.StateLeader{t.Fatal("post-exit election failed")};propose("after-exit")
	if !nodes[1].commands["after-exit"]||!nodes[2].commands["after-exit"]||nodes[3].commands["after-exit"]{t.Fatal("post-joint majority behavior")}
	t.Log("RAFT_ACTUAL_JOINT_SHRINK_PASS old=5 new=3 old_only_denied=1 new_only_denied=1 exit_majority=1 guest_atto=0 durable_full_log_membership=1 joint_reopens=5 final_reopens=3 uncommitted_exit_denied=1")
}

func hasVoter(voters []uint64,id uint64)bool{
	for _,v:=range voters{if v==id{return true}}
	return false
}
