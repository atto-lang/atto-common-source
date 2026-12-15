package reference

// Host reference: fixed three transactions, four resource ranks in one SQLite
// durability domain. All resource accesses must use this protocol. No remote
// resource lock, production authority or Atto guest claim.
import (
 "fmt"
 "os"
 "os/exec"
 "path/filepath"
 "sync"
 "syscall"
 "testing"
)
var multiPlans=[3][]int{{1,2},{2,3},{4}}
func multiCreate(t *testing.T,path string){
 f,e:=os.OpenFile(path,os.O_CREATE|os.O_EXCL|os.O_WRONLY,0600);must(t,e);must(t,f.Close())
 h,e:=sqliteOpen(path);must(t,e);defer h.close()
 must(t,h.exec("BEGIN IMMEDIATE; CREATE TABLE mr_tx(id INTEGER PRIMARY KEY, phase INTEGER NOT NULL CHECK(phase BETWEEN 0 AND 3), progress INTEGER NOT NULL CHECK(progress BETWEEN 0 AND 2)) STRICT; INSERT INTO mr_tx VALUES(0,0,0),(1,0,0),(2,0,0); CREATE TABLE mr_resource(rank INTEGER PRIMARY KEY, owner INTEGER NOT NULL CHECK(owner BETWEEN -1 AND 2), value INTEGER NOT NULL CHECK(value>=0)) STRICT; INSERT INTO mr_resource VALUES(1,-1,0),(2,-1,0),(3,-1,0),(4,-1,0); COMMIT"))
}
// phase 0 acquiring, 1 committed, 2 applied, 3 aborted. Plan prefix is
// retained until apply/abort, and all mutations and release are atomic.
func multiStep(path string,id int,op string,rank int,cut string)(bool,error){
 if id<0||id>=len(multiPlans){return false,fmt.Errorf("invalid identity")}
 h,e:=sqliteOpen(path);if e!=nil{return false,e};defer h.close()
 if e=h.exec("BEGIN IMMEDIATE");e!=nil{return false,e};defer h.exec("ROLLBACK")
 q:=fmt.Sprintf(" WHERE id=%d",id);plan:=multiPlans[id]
 phase,e:=reservationInt(h,"SELECT phase FROM mr_tx"+q);if e!=nil{return false,e}
 progress,e:=reservationInt(h,"SELECT progress FROM mr_tx"+q);if e!=nil{return false,e}
 if phase<0||phase>3||progress<0||progress>len(plan)||(phase==1||phase==2)&&progress!=len(plan){return false,fmt.Errorf("invalid transaction state")}
 // Validate all owned ranks against persisted prefix, not just requested rank.
 for r:=1;r<=4;r++{
  owner,e:=reservationInt(h,fmt.Sprintf("SELECT owner FROM mr_resource WHERE rank=%d",r));if e!=nil{return false,e}
  expected:=false;if phase<=1{for _,held:=range plan[:progress]{if r==held{expected=true}}}
  if (owner==id)!=expected{return false,fmt.Errorf("reservation prefix mismatch")}
 }
 nextPhase,nextProgress:=phase,progress
 switch op{
 case "acquire":
  if phase!=0{return false,nil}
  for _,held:=range plan[:progress]{if rank==held{return true,nil}}
  if progress==len(plan)||rank!=plan[progress]{return false,nil}
  owner,e:=reservationInt(h,fmt.Sprintf("SELECT owner FROM mr_resource WHERE rank=%d",rank));if e!=nil{return false,e};if owner!=-1{return false,nil}
  if e=h.exec(fmt.Sprintf("UPDATE mr_resource SET owner=%d WHERE rank=%d",id,rank));e!=nil{return false,e}
  got,e:=reservationInt(h,fmt.Sprintf("SELECT owner FROM mr_resource WHERE rank=%d",rank));if e!=nil||got!=id{return false,fmt.Errorf("acquire readback: %v",e)}
  nextProgress++
 case "commit":
  if phase==1||phase==2{return true,nil};if phase!=0||progress!=len(plan){return false,nil};nextPhase=1
 case "apply","abort":
  if op=="apply"{if phase==2{return true,nil};if phase!=1{return false,nil};nextPhase=2
  }else{if phase==3{return true,nil};if phase!=0{return false,nil};nextPhase=3}
  for _,r:=range plan[:progress]{
   rq:=fmt.Sprintf(" WHERE rank=%d",r)
   old,e:=reservationInt(h,"SELECT value FROM mr_resource"+rq);if e!=nil{return false,e}
   want:=old;if op=="apply"{want++}
   if e=h.exec(fmt.Sprintf("UPDATE mr_resource SET owner=-1,value=%d%s",want,rq));e!=nil{return false,e}
   owner,e:=reservationInt(h,"SELECT owner FROM mr_resource"+rq);if e!=nil||owner!=-1{return false,fmt.Errorf("release readback: %v",e)}
   value,e:=reservationInt(h,"SELECT value FROM mr_resource"+rq);if e!=nil||value!=want{return false,fmt.Errorf("effect readback: %v",e)}
  }
 default:return false,fmt.Errorf("unknown operation")
 }
 if e=h.exec(fmt.Sprintf("UPDATE mr_tx SET phase=%d,progress=%d%s",nextPhase,nextProgress,q));e!=nil{return false,e}
 for _,v:=range []struct{q string;want int}{{"SELECT phase FROM mr_tx"+q,nextPhase},{"SELECT progress FROM mr_tx"+q,nextProgress}}{
  got,e:=reservationInt(h,v.q);if e!=nil||got!=v.want{return false,fmt.Errorf("phase readback: %v",e)}
 }
 if cut=="before"{_ = syscall.Kill(os.Getpid(),syscall.SIGKILL);return false,fmt.Errorf("kill returned")}
 if e=h.exec("COMMIT");e!=nil{return false,e}
 if cut=="after"{_ = syscall.Kill(os.Getpid(),syscall.SIGKILL);return false,fmt.Errorf("kill returned")}
 return true,nil
}
func multiRequire(t *testing.T,p string,id int,op string,rank int,want bool){
 t.Helper();ok,e:=multiStep(p,id,op,rank,"");must(t,e);if ok!=want{t.Fatalf("%d %s %d got %v",id,op,rank,ok)}
}
func multiView(t *testing.T,p string)([4]int,[4]int){
 h,e:=sqliteOpen(p);must(t,e);defer h.close();must(t,h.exec("BEGIN"));defer h.exec("ROLLBACK")
 var owners,values [4]int
 for r:=1;r<=4;r++{q:=fmt.Sprintf(" WHERE rank=%d",r);owners[r-1],e=reservationInt(h,"SELECT owner FROM mr_resource"+q);must(t,e);values[r-1],e=reservationInt(h,"SELECT value FROM mr_resource"+q);must(t,e)}
 must(t,h.exec("COMMIT"));return owners,values
}
func TestMultiResourceReservation(t *testing.T){
 for round:=0;round<16;round++{
  p:=filepath.Join(t.TempDir(),"multi.db");multiCreate(t,p)
  multiRequire(t,p,0,"acquire",2,false);multiRequire(t,p,0,"acquire",1,true);multiRequire(t,p,0,"commit",0,false)
  var wg sync.WaitGroup;start:=make(chan struct{});var ok [2]bool;var errs [2]error
  for i:=0;i<2;i++{wg.Add(1);go func(id int){defer wg.Done();<-start;ok[id],errs[id]=multiStep(p,id,"acquire",2,"")}(i)}
  close(start);wg.Wait();must(t,errs[0]);must(t,errs[1]);if ok[0]==ok[1]{t.Fatal("shared rank ownership")}
  multiRequire(t,p,2,"acquire",4,true);multiRequire(t,p,2,"commit",0,true);multiRequire(t,p,2,"apply",0,true)
  first:=0;if ok[1]{first=1;multiRequire(t,p,1,"acquire",3,true)}
  second:=1-first;multiRequire(t,p,first,"commit",0,true);multiRequire(t,p,first,"abort",0,false)
  multiRequire(t,p,second,"acquire",2,false);multiRequire(t,p,first,"apply",0,true);multiRequire(t,p,first,"apply",0,true)
  multiRequire(t,p,second,"acquire",2,true);if second==1{multiRequire(t,p,1,"acquire",3,true)}
  multiRequire(t,p,second,"commit",0,true);multiRequire(t,p,second,"apply",0,true)
  owners,values:=multiView(t,p);if owners!=[4]int{-1,-1,-1,-1}||values!=[4]int{1,2,1,1}{t.Fatalf("incorrect terminal state %v %v",owners,values)}
 }
 p:=filepath.Join(t.TempDir(),"abort.db");multiCreate(t,p);multiRequire(t,p,0,"acquire",1,true);multiRequire(t,p,0,"abort",0,true);multiRequire(t,p,0,"abort",0,true);multiRequire(t,p,0,"commit",0,false)
 if o,v:=multiView(t,p);o!=[4]int{-1,-1,-1,-1}||v!=[4]int{}{t.Fatal("partial abort")}
 t.Log("MULTI_RESOURCE_RESERVATION_PASS rounds=16 disjoint_progress=16 partial_abort=1 guest_atto=0")
}
func TestMultiResourceCrashChild(t *testing.T){
 if os.Getenv("ATTO_MULTI_WORKER")!="1"{return}
 _,e:=multiStep(os.Getenv("ATTO_MULTI_DB"),0,"apply",0,os.Getenv("ATTO_MULTI_CUT"));must(t,e);t.Fatal("worker survived")
}
func TestMultiResourceCrashCuts(t *testing.T){
 exe,e:=os.Executable();must(t,e)
 for _,cut:=range []string{"before","after"}{
  p:=filepath.Join(t.TempDir(),"multi.db");multiCreate(t,p);multiRequire(t,p,0,"acquire",1,true);multiRequire(t,p,0,"acquire",2,true);multiRequire(t,p,0,"commit",0,true)
  child:=exec.Command(exe,"-test.run=^TestMultiResourceCrashChild$");child.Env=append(os.Environ(),"ATTO_MULTI_WORKER=1","ATTO_MULTI_DB="+p,"ATTO_MULTI_CUT="+cut)
  output,e:=child.CombinedOutput();killed,ok:=e.(*exec.ExitError);if !ok||killed.Sys().(syscall.WaitStatus).Signal()!=syscall.SIGKILL{t.Fatalf("expected SIGKILL %v %s",e,output)}
  o,v:=multiView(t,p)
  if cut=="before"{if o!=[4]int{0,0,-1,-1}||v!=[4]int{}{t.Fatal("partial effect or release")};multiRequire(t,p,1,"acquire",2,false)
  }else if o!=[4]int{-1,-1,-1,-1}||v!=[4]int{1,1,0,0}{t.Fatal("lost durable effect")}
  multiRequire(t,p,0,"apply",0,true);multiRequire(t,p,1,"acquire",2,true);multiRequire(t,p,1,"acquire",3,true);multiRequire(t,p,1,"commit",0,true);multiRequire(t,p,1,"apply",0,true)
  o,v=multiView(t,p);if o!=[4]int{-1,-1,-1,-1}||v!=[4]int{1,2,1,0}{t.Fatal("incorrect recovered state")}
 }
 t.Log("MULTI_RESOURCE_SIGKILL_PASS cuts=2 guest_atto=0")
}
