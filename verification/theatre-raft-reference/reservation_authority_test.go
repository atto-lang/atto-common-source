package reference

// Integrate the existing two-transaction durable reservation reference with
// actual committed Raft log replay. Fixed public test enrollment, one scoped
// fixture, no production Proxy transport, dynamic roster or guest lowering.
import (
 "crypto/ed25519"
 "encoding/json"
 "fmt"
 "path/filepath"
 "testing"
 "go.etcd.io/raft/v3"
)
type reservationCommand struct{ ID int; Read int; Kind string; Sig []byte }
type reservationDecision struct{ Read int; Phase int } // 0 idle, 1 prepared, 2 committed, 3 aborted
func reservationMsg(id,read int,kind string)[]byte{
 return []byte(fmt.Sprintf("atto-reservation-reference-v1/%d/%d/%s",id,read,kind))
}
func reservationPrepareReceipt(t *testing.T,path string,id int)reservationCommand{
 _,phases,reads:=reservationView(t,path)
 if phases[id]!=1{t.Fatal("prepare not durable")}
 return reservationCommand{id,reads[id],"prepare",ed25519.Sign(receiptKey(uint8(id+11)),reservationMsg(id,reads[id],"prepare"))}
}
func reservationReplay(t *testing.T,r *replica)[2]reservationDecision{
 t.Helper();var states [2]reservationDecision
 if r.txBase!=nil||r.disk.Snapshot.Metadata.Index!=0{t.Fatal("fixture requires full log")}
 for _,raw:=range r.applied{
  var c reservationCommand;must(t,json.Unmarshal([]byte(raw),&c))
  if c.ID<0||c.ID>1||c.Read<1||c.Read>3{continue}
  s:=&states[c.ID]
  switch c.Kind{
  case "prepare":
   if s.Phase==0&&ed25519.Verify(receiptKey(uint8(c.ID+11)).Public().(ed25519.PublicKey),reservationMsg(c.ID,c.Read,c.Kind),c.Sig){*s=reservationDecision{c.Read,1}}
  case "commit","abort":
   if len(c.Sig)==0&&s.Phase==1&&s.Read==c.Read{if c.Kind=="commit"{s.Phase=2}else{s.Phase=3}}
  }
 }
 return states
}
type reservationVote struct{ Voter uint8; Sig []byte }
func reservationAttest(t *testing.T,r *replica,id,read int,kind string)(reservationVote,bool){
 if id<0||id>1||r.id<1||r.id>5{return reservationVote{},false}
 s:=reservationReplay(t,open(t,r.path,r.id,false))[id]
 want:=2;if kind=="abort"{want=3}else if kind!="commit"{return reservationVote{},false}
 if s.Phase!=want||s.Read!=read{return reservationVote{},false}
 voter:=uint8(r.id);return reservationVote{voter,ed25519.Sign(receiptKey(voter),reservationMsg(id,read,kind))},true
}
func reservationCertified(id,read int,kind string,proof []reservationVote)bool{
 if id<0||id>1||read<1||read>3||(kind!="commit"&&kind!="abort")||len(proof)<3||len(proof)>5{return false}
 var seen uint8
 for _,v:=range proof{
  if v.Voter<1||v.Voter>5{return false}
  bit:=uint8(1<<(v.Voter-1));if seen&bit!=0{return false};seen|=bit
  if !ed25519.Verify(receiptKey(v.Voter).Public().(ed25519.PublicKey),reservationMsg(id,read,kind),v.Sig){return false}
 }
 return true
}
func reservationDecide(t *testing.T,path string,id,read int,kind string,proof []reservationVote)bool{
 if !reservationCertified(id,read,kind,proof){return false}
 _,phases,reads:=reservationView(t,path)
 if phases[id]==0||reads[id]!=read{return false}
 ok,e:=reservationStep(path,id,kind,"");must(t,e);return ok
}
func TestRaftReservationAuthority(t *testing.T){
 for first:=0;first<2;first++{t.Run(fmt.Sprint(first),func(t *testing.T){
  root:=t.TempDir();p:=filepath.Join(root,"reservation.db");reservationCreate(t,p)
  c:=&cluster{t:t,nodes:map[uint64]*replica{},groups:map[uint64]int{}}
  for i:=uint64(1);i<=5;i++{c.nodes[i]=open(t,filepath.Join(root,fmt.Sprint(i)),i,true)}
  c.drain();must(t,c.nodes[1].raw.Campaign());c.drain()
  leader:=uint64(1)
  propose:=func(x reservationCommand){b,e:=json.Marshal(x);must(t,e);must(t,c.nodes[leader].raw.Propose(b));c.drain()}
  second:=1-first;reservationRequire(t,p,first,"prepare",true)
  prep:=reservationPrepareReceipt(t,p,first);forged:=prep;forged.Sig=append([]byte(nil),prep.Sig...);forged.Sig[0]^=1
  propose(forged);propose(reservationCommand{ID:first,Read:3,Kind:"commit"})
  for _,r:=range c.nodes{if reservationReplay(t,r)[first].Phase!=0{t.Fatal("forged prepare or early commit")}}
  propose(prep)
  for _,i:=range []uint64{3,4,5}{c.groups[i]=1}
  propose(reservationCommand{ID:first,Read:3,Kind:"commit"})
  for _,r:=range c.nodes{if _,ok:=reservationAttest(t,r,first,3,"commit");ok{t.Fatal("minority attested")}}
  reservationRequire(t,p,second,"prepare",false)
  leader=0
  for j:=0;j<100&&leader==0;j++{c.tick(1);for _,i:=range []uint64{3,4,5}{if c.nodes[i].raw.Status().RaftState==raft.StateLeader{leader=i;break}}}
  if leader==0{t.Fatal("no majority leader")}
  propose(reservationCommand{ID:first,Read:3,Kind:"commit"})
  collect:=func(id,read int,kind string)[]reservationVote{
   var proof []reservationVote
   for _,i:=range []uint64{3,4,5}{v,ok:=reservationAttest(t,c.nodes[i],id,read,kind);if !ok{t.Fatal("missing durable authority")};proof=append(proof,v)}
   return proof
  }
  proof:=collect(first,3,"commit")
  for _,bad:=range [][]reservationVote{proof[:2],{proof[0],proof[0],proof[2]}}{if reservationDecide(t,p,first,3,"commit",bad){t.Fatal("invalid quorum")}}
  if reservationDecide(t,p,second,3,"commit",proof)||reservationDecide(t,p,first,3,"abort",proof)||reservationDecide(t,p,first,2,"commit",proof){t.Fatal("cross-scope proof")}
  if !reservationDecide(t,p,first,3,"commit",proof){t.Fatal("committed decision denied")}
  reservationRequire(t,p,second,"prepare",false)
  reservationRequire(t,p,first,"apply",true);reservationRequire(t,p,first,"apply",true)
  reservationRequire(t,p,second,"prepare",true);prep=reservationPrepareReceipt(t,p,second);propose(prep)
  propose(reservationCommand{ID:second,Read:prep.Read,Kind:"commit"})
  secondProof:=collect(second,prep.Read,"commit")
  if !reservationDecide(t,p,second,prep.Read,"commit",secondProof){t.Fatal("second decision denied")}
  reservationRequire(t,p,second,"apply",true)
  mask,phases,reads:=reservationView(t,p)
  if mask!=3 & ^(1<<first)||phases!=[2]int{3,3}||reads[first]!=3||reads[second]!=mask{t.Fatal("nonserial result")}
  for i:=uint64(1);i<=5;i++{c.groups[i]=0};c.tick(5)
  for i:=uint64(1);i<=5;i++{r:=open(t,c.nodes[i].path,i,false);s:=reservationReplay(t,r);if s[first]!=(reservationDecision{3,2})||s[second]!=(reservationDecision{mask,2}){t.Fatal("recovered divergence")}}
  t.Log("RAFT_RESERVATION_AUTHORITY_PASS majority=3 transactions=2 guest_atto=0")
 })}
}
