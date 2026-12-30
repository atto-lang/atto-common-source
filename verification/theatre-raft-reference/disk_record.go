package reference

import (
 "crypto/sha256"
 "encoding/json"
 "fmt"
 "reflect"
 pb "go.etcd.io/raft/v3/raftpb"
)

type disk struct {
	Hard pb.HardState
	Entries []pb.Entry
	Snapshot pb.Snapshot
}

type txState struct {
 Prepared uint8
 Decision uint8 // 0 pending, 1 commit, 2 abort
 Applied uint8
 Outbox bool
 Rejected int
}
func validTxState(s txState)bool{
 if s.Prepared>7||s.Applied>7||s.Decision>2||s.Rejected<0||s.Applied & ^s.Prepared!=0{return false}
 if s.Decision==1&&s.Prepared!=7{return false}
 if s.Decision!=1&&(s.Applied!=0||s.Outbox){return false}
 return !s.Outbox||s.Applied==7
}
const snapshotMax=1<<20
type snapshotBody struct{
 Version uint8
 Index uint64
 Term uint64
 Commands []string
 State *txState `json:",omitempty"`
 Roster uint64 `json:",omitempty"`
}
type snapshotEnvelope struct{
 Body snapshotBody
 Digest [32]byte
}
func fixedConf() pb.ConfState{return pb.ConfState{Voters:[]uint64{1,2,3,4,5}}}
func rosterConf(n uint64)pb.ConfState{c:=pb.ConfState{};for i:=uint64(1);i<=n;i++{c.Voters=append(c.Voters,i)};return c}
func encodeSnapshot(index,term uint64,commands []string)([]byte,error){return encodeRosterSnapshot(index,term,commands,5)}
func encodeRosterSnapshot(index,term uint64,commands []string,n uint64)([]byte,error){
 if n!=3&&n!=5{return nil,fmt.Errorf("invalid roster")}
 body:=snapshotBody{Version:1,Index:index,Term:term,Commands:commands}
 if n==3{body.Version=3;body.Roster=n}
 b,e:=json.Marshal(body);if e!=nil{return nil,e}
 result,e:=json.Marshal(snapshotEnvelope{Body:body,Digest:sha256.Sum256(b)})
 if len(result)>snapshotMax{return nil,fmt.Errorf("snapshot too large")}
 return result,e
}
func decodeSnapshot(s pb.Snapshot)([]string,error){
 b,e:=decodeSnapshotBody(s);return b.Commands,e
}
func decodeSnapshotBody(s pb.Snapshot)(snapshotBody,error){
 if s.Metadata.Index==0||s.Metadata.Term==0||len(s.Data)>snapshotMax{return snapshotBody{},fmt.Errorf("snapshot metadata")}
 var v snapshotEnvelope
 if e:=json.Unmarshal(s.Data,&v);e!=nil{return snapshotBody{},e}
 b,e:=json.Marshal(v.Body);if e!=nil{return snapshotBody{},e}
 if v.Digest!=sha256.Sum256(b)||v.Body.Index!=s.Metadata.Index||v.Body.Term!=s.Metadata.Term||uint64(len(v.Body.Commands))>s.Metadata.Index{return snapshotBody{},fmt.Errorf("snapshot integrity")}
 n:=uint64(5);if v.Body.Version==3||v.Body.Version==4{n=3;if v.Body.Roster!=3{return snapshotBody{},fmt.Errorf("invalid roster binding")}}else if v.Body.Roster!=0{return snapshotBody{},fmt.Errorf("unexpected roster binding")}
 if !reflect.DeepEqual(s.Metadata.ConfState,rosterConf(n)){return snapshotBody{},fmt.Errorf("snapshot roster")}
 switch v.Body.Version {
 case 1,3:if v.Body.State!=nil{return snapshotBody{},fmt.Errorf("unexpected state")}
 case 2,4:if len(v.Body.Commands)!=0||v.Body.State==nil||!validTxState(*v.Body.State){return snapshotBody{},fmt.Errorf("invalid compact state")}
 default:return snapshotBody{},fmt.Errorf("snapshot version")
 }
 return v.Body,nil
}
func validateDisk(d disk)error{
 base,term:=d.Snapshot.Metadata.Index,d.Snapshot.Metadata.Term
 if base>d.Hard.Commit||d.Hard.Commit-base>uint64(len(d.Entries)){return fmt.Errorf("invalid durable commit index")}
 for i,e:=range d.Entries {
  if base==^uint64(0)||uint64(i)>=^uint64(0)-base||e.Index!=base+uint64(i)+1||e.Term<term||e.Term>d.Hard.Term||e.Term==0{return fmt.Errorf("invalid log continuity")}
  term=e.Term
 }
 return nil
}
