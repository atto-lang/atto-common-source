package reference

// Compose the existing multi-resource SQLite participant and fixed-roster
// Raft authority fixtures. Two immutable plans; trusted instance provisioning,
// test-only enrollment and control, one resource store, full log replay.
import (
 "crypto/ed25519"
 "crypto/sha256"
 "encoding/hex"
 "encoding/json"
 "fmt"
 "path/filepath"
 "os"
 "os/exec"
 "strconv"
 "syscall"
 "testing"
 "go.etcd.io/raft/v3"
)
func multiScope(instance string,id int,plan []int)string{
 d:=sha256.Sum256([]byte(fmt.Sprintf("atto-multi-plan-v1/%s/%d/%v",instance,id,plan)))
 return hex.EncodeToString(d[:])
}
func multiPrepared(t *testing.T,p string,id int)bool{
 h,e:=sqliteOpen(p);must(t,e);defer h.close();must(t,h.exec("BEGIN"));defer h.exec("ROLLBACK")
 q:=fmt.Sprintf(" WHERE id=%d",id)
 phase,e:=reservationInt(h,"SELECT phase FROM mr_tx"+q);must(t,e)
 progress,e:=reservationInt(h,"SELECT progress FROM mr_tx"+q);must(t,e)
 if phase!=0||progress!=len(multiPlans[id]){return false}
 for _,r:=range multiPlans[id]{owner,e:=reservationInt(h,fmt.Sprintf("SELECT owner FROM mr_resource WHERE rank=%d",r));must(t,e);if owner!=id{return false}}
 must(t,h.exec("COMMIT"));return true
}
func multiDecision(t *testing.T,p string,id int,kind string,proof []reservationVote)bool{
 if id<0||id>1{return false}
 scope:=multiScope(reservationScope(t,p),id,multiPlans[id])
 if !reservationCertified(scope,id,len(multiPlans[id]),kind,proof){return false}
 ok,e:=multiStep(p,id,kind,0,"");must(t,e);return ok
}
func TestCertifiedMultiResourceWorker(t *testing.T){
 if os.Getenv("ATTO_CERTIFIED_MULTI_WORKER")!="1"{return}
 p:=os.Getenv("ATTO_CERTIFIED_MULTI_DB");id,e:=strconv.Atoi(os.Getenv("ATTO_CERTIFIED_MULTI_ID"));must(t,e)
 var proof []reservationVote;must(t,json.Unmarshal([]byte(os.Getenv("ATTO_CERTIFIED_MULTI_PROOF")),&proof))
 if !multiDecision(t,p,id,"commit",proof){t.Fatal("certificate denied in child")}
 _,e=multiStep(p,id,"apply",0,os.Getenv("ATTO_CERTIFIED_MULTI_CUT"));must(t,e);t.Fatal("worker survived")
}
func TestCertifiedMultiResource(t *testing.T){
 exe,e:=os.Executable();must(t,e)
 for first:=0;first<2;first++{for _,cut:=range []string{"before","after"}{t.Run(fmt.Sprintf("%d/%s",first,cut),func(t *testing.T){
 root:=t.TempDir();p:=filepath.Join(root,"multi.db");multiCreate(t,p)
 d:=sha256.Sum256([]byte(fmt.Sprintf("multi-authority-instance-%d-%s",first,cut)));instance:=hex.EncodeToString(d[:]);reservationInstance(t,p,instance)
 c:=&cluster{t:t,nodes:map[uint64]*replica{},groups:map[uint64]int{}}
 for i:=uint64(1);i<=5;i++{c.nodes[i]=open(t,filepath.Join(root,fmt.Sprint(i)),i,true)}
 c.drain();must(t,c.nodes[1].raw.Campaign());c.drain();leader:=uint64(1)
 propose:=func(x reservationCommand){b,e:=json.Marshal(x);must(t,e);must(t,c.nodes[leader].raw.Propose(b));c.drain()}
 prep:=func(id int)reservationCommand{
  if !multiPrepared(t,p,id){t.Fatal("not fully reserved")}
  scope:=multiScope(instance,id,multiPlans[id]);n:=len(multiPlans[id])
  return reservationCommand{id,n,"prepare",ed25519.Sign(receiptKey(uint8(id+11)),reservationMsg(scope,id,n,"prepare")),scope}
 }
 collect:=func(id int,kind string)[]reservationVote{
  scope:=multiScope(instance,id,multiPlans[id]);var proof []reservationVote
  for _,i:=range []uint64{3,4,5}{v,ok:=reservationAttest(t,c.nodes[i],scope,id,len(multiPlans[id]),kind);if !ok{t.Fatal("no durable vote")};proof=append(proof,v)}
  return proof
 }
 second:=1-first
 multiRequire(t,p,first,"acquire",multiPlans[first][0],true)
 if multiPrepared(t,p,first){t.Fatal("incomplete plan prepared")}
 multiRequire(t,p,first,"acquire",multiPlans[first][1],true)
 receipt:=prep(first);propose(receipt)
 for _,i:=range []uint64{3,4,5}{c.groups[i]=1}
 decision:=reservationCommand{ID:first,Read:receipt.Read,Kind:"commit",Scope:receipt.Scope};propose(decision)
 for _,r:=range c.nodes{if _,ok:=reservationAttest(t,r,receipt.Scope,first,receipt.Read,"commit");ok{t.Fatal("minority attestation")}}
 leader=0
 for j:=0;j<100&&leader==0;j++{c.tick(1);for _,i:=range []uint64{3,4,5}{if c.nodes[i].raw.Status().RaftState==raft.StateLeader{leader=i;break}}}
 if leader==0{t.Fatal("no majority leader")};propose(decision)
 proof:=collect(first,"commit")
 if multiDecision(t,p,first,"commit",proof[:2])||multiDecision(t,p,first,"abort",proof)||multiDecision(t,p,second,"commit",proof){t.Fatal("wrong certificate")}
 changed:=multiScope(instance,first,[]int{1,4})
 if reservationCertified(changed,first,receipt.Read,"commit",proof){t.Fatal("changed plan accepted")}
 if !multiDecision(t,p,first,"commit",proof){t.Fatal("valid certificate denied")}
 if first==0{multiRequire(t,p,second,"acquire",2,false)}else{multiRequire(t,p,second,"acquire",1,true);multiRequire(t,p,second,"acquire",2,false)}
 raw,e:=json.Marshal(proof);must(t,e)
 child:=exec.Command(exe,"-test.run=^TestCertifiedMultiResourceWorker$")
 child.Env=append(os.Environ(),"ATTO_CERTIFIED_MULTI_WORKER=1","ATTO_CERTIFIED_MULTI_DB="+p,"ATTO_CERTIFIED_MULTI_ID="+strconv.Itoa(first),"ATTO_CERTIFIED_MULTI_PROOF="+string(raw),"ATTO_CERTIFIED_MULTI_CUT="+cut)
 output,e:=child.CombinedOutput();killed,ok:=e.(*exec.ExitError);if !ok||killed.Sys().(syscall.WaitStatus).Signal()!=syscall.SIGKILL{t.Fatalf("expected SIGKILL: %v %s",e,output)}
 owners,values:=multiView(t,p);for _,rank:=range multiPlans[first]{if cut=="before"{if owners[rank-1]!=first||values[rank-1]!=0{t.Fatal("partial application")}}else if owners[rank-1]!=-1||values[rank-1]!=1{t.Fatal("lost committed application")}}
 if !multiDecision(t,p,first,"commit",proof){t.Fatal("recovered decision retry denied")}
 multiRequire(t,p,first,"apply",0,true);multiRequire(t,p,first,"apply",0,true)
 for _,rank:=range multiPlans[second]{multiRequire(t,p,second,"acquire",rank,true)}
 receipt=prep(second);propose(receipt);propose(reservationCommand{ID:second,Read:receipt.Read,Kind:"abort",Scope:receipt.Scope})
 abortProof:=collect(second,"abort")
 if multiDecision(t,p,second,"commit",abortProof)||!multiDecision(t,p,second,"abort",abortProof)||!multiDecision(t,p,second,"abort",abortProof){t.Fatal("abort authority")}
 o,v:=multiView(t,p);var want [4]int;for _,rank:=range multiPlans[first]{want[rank-1]=1}
 if o!=[4]int{-1,-1,-1,-1}||v!=want{t.Fatal("wrong final effects")}
 for i:=uint64(1);i<=5;i++{c.groups[i]=0};c.tick(5)
 for i:=uint64(1);i<=5;i++{r:=open(t,c.nodes[i].path,i,false);for id,phase:=range map[int]int{first:2,second:3}{scope:=multiScope(instance,id,multiPlans[id]);if reservationReplay(t,r,scope)[id]!=(reservationDecision{len(multiPlans[id]),phase}){t.Fatal("recovery divergence")}}}
 t.Log("CERTIFIED_MULTI_RESOURCE_PASS commit=1 abort=1 plan_replay=1 minority=1 crash_cut=1 guest_atto=0")
 })}}
}
