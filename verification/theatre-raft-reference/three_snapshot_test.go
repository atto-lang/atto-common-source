package reference
import (
 "fmt"
 "path/filepath"
 "testing"
)
func TestThreeVoterSnapshotTransfer(t *testing.T){
 c:=&cluster{t:t,nodes:map[uint64]*replica{},groups:map[uint64]int{}}
 root:=t.TempDir()
 for i:=uint64(1);i<=3;i++{c.nodes[i]=openFixed(t,filepath.Join(root,fmt.Sprint(i)),i,true,3)}
 c.drain();must(t,c.nodes[1].raw.Campaign());c.drain()
 c.groups[3]=1
 r:=c.nodes[1];must(t,r.raw.Propose([]byte("prepare")));c.drain()
 compactReplica(t,r);ix:=r.disk.Snapshot.Metadata.Index
 if validateFixedRoster(r.disk,5)==nil{t.Fatal("cross roster recovery")}
 bad:=r.disk.Snapshot;bad.Metadata.ConfState=rosterConf(5)
 if _,e:=decodeSnapshotBody(bad);e==nil{t.Fatal("cross roster substitution")}
 must(t,r.raw.Propose([]byte("commit")));c.drain()
 c.groups[3]=0
 for j:=0;j<30&&c.nodes[3].disk.Snapshot.Metadata.Index<ix;j++{c.tick(1)}
 if c.nodes[3].disk.Snapshot.Metadata.Index!=ix{t.Fatal("snapshot missing")}
 c.assertPrefix("prepare","commit")
 for i:=uint64(1);i<=3;i++{p:=c.nodes[i].path;c.nodes[i]=openFixed(t,p,i,false,3)}
 c.drain();c.assertPrefix("prepare","commit")
 t.Log("RAFT_THREE_SNAPSHOT_PASS transfer=1 reopen=3 cross_roster=2 guest_atto=0")
}
