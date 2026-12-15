package reference

// Restricted two-transaction durable participant reference. Reuses the existing
// SQLite WAL/FULL adapter. Trusted local decision input, not a distributed
// coordinator or a production Proxy authority. Both transactions read both
// keys and may turn off their own key only when both keys are on.
import (
 "fmt"
 "os"
 "os/exec"
 "path/filepath"
 "strconv"
 "sync"
 "syscall"
 "testing"
)

func reservationCreate(t *testing.T,path string){
 t.Helper()
 f,e:=os.OpenFile(path,os.O_CREATE|os.O_EXCL|os.O_WRONLY,0600);must(t,e);must(t,f.Close())
 h,e:=sqliteOpen(path);must(t,e);defer h.close()
 must(t,h.exec("BEGIN IMMEDIATE; CREATE TABLE resource(slot INTEGER PRIMARY KEY CHECK(slot=1), mask INTEGER NOT NULL CHECK(mask BETWEEN 1 AND 3)) STRICT; INSERT INTO resource VALUES(1,3); CREATE TABLE txn(id INTEGER PRIMARY KEY CHECK(id IN (0,1)),phase INTEGER NOT NULL CHECK(phase BETWEEN 0 AND 4),observed INTEGER NOT NULL CHECK(observed BETWEEN -1 AND 3)) STRICT; INSERT INTO txn VALUES(0,0,-1),(1,0,-1); COMMIT"))
}
func reservationInt(h *sqliteHandle,q string)(int,error){
 s,e:=h.scalar(q);if e!=nil{return 0,e};return strconv.Atoi(s)
}
// phase 0 new, 1 prepared, 2 committed, 3 applied, 4 aborted.
// All read-modify-write operations take the same writer transaction.
// Exact retries do not change the result; conflicting outcomes are denied.
func reservationStep(path string,id int,op string,cut string)(bool,error){
 if id<0||id>1{return false,fmt.Errorf("unknown transaction")}
 h,e:=sqliteOpen(path);if e!=nil{return false,e};defer h.close()
 if e=h.exec("BEGIN IMMEDIATE");e!=nil{return false,e};defer h.exec("ROLLBACK")
 q:=fmt.Sprintf(" WHERE id=%d",id)
 phase,e:=reservationInt(h,"SELECT phase FROM txn"+q);if e!=nil{return false,e}
 observed,e:=reservationInt(h,"SELECT observed FROM txn"+q);if e!=nil{return false,e}
 mask,e:=reservationInt(h,"SELECT mask FROM resource WHERE slot=1");if e!=nil{return false,e}
 other,e:=reservationInt(h,fmt.Sprintf("SELECT phase FROM txn WHERE id=%d",1-id));if e!=nil{return false,e}
 if phase<0||phase>4||other<0||other>4||mask<1||mask>3||observed < -1||observed>3{return false,fmt.Errorf("invalid state")}
 if (phase==0&&observed!=-1)||(phase>=1&&phase<=3&&(observed<1||observed>3))||(phase==4&&observed==0){return false,fmt.Errorf("invalid observation")}
 next,read,newMask:=phase,observed,mask
 switch op{
 case "prepare":
  if phase==1||phase==2||phase==3{break}
  if phase!=0||other==1||other==2{return false,nil}
  next,read=1,mask
 case "commit":
  if phase==2||phase==3{break}
  if phase!=1{return false,nil};next=2
 case "abort":
  if phase==4{break}
  if phase!=0&&phase!=1{return false,nil};next=4
 case "apply":
  if phase==3{break}
  if phase!=2{return false,nil}
  if observed==3{newMask=mask & ^(1<<id)}
  next=3
 default:return false,fmt.Errorf("unknown operation")
 }
 if e=h.exec(fmt.Sprintf("UPDATE txn SET phase=%d,observed=%d%s; UPDATE resource SET mask=%d WHERE slot=1",next,read,q,newMask));e!=nil{return false,e}
 // Verify the state before publishing the transaction or acknowledging.
 for _,v:=range []struct{query string;want int}{{"SELECT phase FROM txn"+q,next},{"SELECT observed FROM txn"+q,read},{"SELECT mask FROM resource WHERE slot=1",newMask}}{
  got,e:=reservationInt(h,v.query);if e!=nil{return false,e};if got!=v.want{return false,fmt.Errorf("reservation readback mismatch")}
 }
 if cut=="before"{_ = syscall.Kill(os.Getpid(),syscall.SIGKILL);return false,fmt.Errorf("kill returned")}
 if e=h.exec("COMMIT");e!=nil{return false,e}
 if cut=="after"{_ = syscall.Kill(os.Getpid(),syscall.SIGKILL);return false,fmt.Errorf("kill returned")}
 return true,nil
}
func reservationView(t *testing.T,path string)(int,[2]int,[2]int){
 t.Helper();h,e:=sqliteOpen(path);must(t,e);defer h.close();must(t,h.exec("BEGIN"));defer h.exec("ROLLBACK")
 m,e:=reservationInt(h,"SELECT mask FROM resource WHERE slot=1");must(t,e)
 var phases,reads [2]int
 for i:=0;i<2;i++{q:=fmt.Sprintf(" WHERE id=%d",i);phases[i],e=reservationInt(h,"SELECT phase FROM txn"+q);must(t,e);reads[i],e=reservationInt(h,"SELECT observed FROM txn"+q);must(t,e)}
 must(t,h.exec("COMMIT"));return m,phases,reads
}
func reservationRequire(t *testing.T,p string,id int,op string,want bool){
 t.Helper();got,e:=reservationStep(p,id,op,"");must(t,e);if got!=want{t.Fatalf("id=%d op=%s got=%v want=%v",id,op,got,want)}
}
func TestConcurrentDurableReservation(t *testing.T){
 for round:=0;round<32;round++{
  p:=filepath.Join(t.TempDir(),"reservation.db");reservationCreate(t,p)
  var wg sync.WaitGroup;start:=make(chan struct{});var ok [2]bool;var errs [2]error
  for i:=0;i<2;i++{wg.Add(1);go func(id int){defer wg.Done();<-start;ok[id],errs[id]=reservationStep(p,id,"prepare","")}(i)}
  close(start);wg.Wait();must(t,errs[0]);must(t,errs[1]);if ok[0]==ok[1]{t.Fatal("not exactly one reservation owner")}
  first:=0;if ok[1]{first=1};second:=1-first
  reservationRequire(t,p,first,"commit",true);reservationRequire(t,p,first,"abort",false)
  reservationRequire(t,p,second,"prepare",false)
  reservationRequire(t,p,first,"apply",true);reservationRequire(t,p,first,"apply",true)
  reservationRequire(t,p,second,"prepare",true);reservationRequire(t,p,second,"commit",true);reservationRequire(t,p,second,"apply",true)
  mask,phases,reads:=reservationView(t,p)
  if mask!=3 & ^(1<<first)||phases!=[2]int{3,3}||reads[first]!=3||reads[second]!=mask{t.Fatalf("not serializable: %d %v %v",mask,phases,reads)}
 }
 t.Log("DURABLE_RESERVATION_RACE_PASS rounds=32 competing_prepares=64 guest_atto=0")
}
func TestReservationCrashChild(t *testing.T){
 if os.Getenv("ATTO_RESERVATION_WORKER")!="1"{return}
 _,e:=reservationStep(os.Getenv("ATTO_RESERVATION_DB"),0,"apply",os.Getenv("ATTO_RESERVATION_CUT"));must(t,e);t.Fatal("worker did not die")
}
func TestDurableReservationCrashCuts(t *testing.T){
 exe,e:=os.Executable();must(t,e)
 for _,cut:=range []string{"before","after"}{
  p:=filepath.Join(t.TempDir(),"reservation.db");reservationCreate(t,p)
  reservationRequire(t,p,0,"prepare",true);reservationRequire(t,p,0,"commit",true)
  child:=exec.Command(exe,"-test.run=^TestReservationCrashChild$")
  child.Env=append(os.Environ(),"ATTO_RESERVATION_WORKER=1","ATTO_RESERVATION_DB="+p,"ATTO_RESERVATION_CUT="+cut)
  output,e:=child.CombinedOutput();killed,ok:=e.(*exec.ExitError)
  if !ok||killed.Sys().(syscall.WaitStatus).Signal()!=syscall.SIGKILL{t.Fatalf("expected SIGKILL: %v %s",e,output)}
  mask,phases,_:=reservationView(t,p)
  if cut=="before"{if mask!=3||phases[0]!=2{t.Fatal("partial durable apply")};reservationRequire(t,p,1,"prepare",false)
  }else if mask!=2||phases[0]!=3{t.Fatal("lost committed apply")}
  reservationRequire(t,p,0,"apply",true);reservationRequire(t,p,1,"prepare",true)
  reservationRequire(t,p,1,"commit",true);reservationRequire(t,p,1,"apply",true)
  mask,phases,reads:=reservationView(t,p)
  if mask!=2||phases!=[2]int{3,3}||reads!=[2]int{3,2}{t.Fatalf("invalid recovery: %d %v %v",mask,phases,reads)}
  h,e:=sqliteOpen(p);must(t,e);v,e:=h.scalar("PRAGMA integrity_check");must(t,e);h.close();if v!="ok"{t.Fatal(v)}
 }
 t.Log("DURABLE_RESERVATION_SIGKILL_PASS cuts=2 guest_atto=0")
}
