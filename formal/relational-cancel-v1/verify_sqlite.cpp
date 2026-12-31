#include "fixed_index.hpp"
#include <sqlite3.h>
#include <cassert>
#include <cstdio>
#include <cstdlib>
#include <cinttypes>
#include <new>
using namespace atto_reference;
static std::size_t cpp_allocations=0;
void* operator new(std::size_t n) {++cpp_allocations; if(auto p=std::malloc(n?n:1))return p; throw std::bad_alloc();}
void operator delete(void* p) noexcept {std::free(p);}
void operator delete(void* p,std::size_t) noexcept {std::free(p);}
void* operator new[](std::size_t n){return ::operator new(n);}
void operator delete[](void* p) noexcept {::operator delete(p);}
void operator delete[](void* p,std::size_t n) noexcept {::operator delete(p,n);}
static void sql(sqlite3* db,const char* s){assert(sqlite3_exec(db,s,nullptr,nullptr,nullptr)==SQLITE_OK);}
static I scalar(sqlite3* db,const char* s){sqlite3_stmt* st=nullptr;assert(sqlite3_prepare_v2(db,s,-1,&st,nullptr)==SQLITE_OK);assert(sqlite3_step(st)==SQLITE_ROW);I v=sqlite3_column_int64(st,0);assert(sqlite3_step(st)==SQLITE_DONE);sqlite3_finalize(st);return v;}
struct Batch {std::array<Op,2> ops;std::size_t count;};
constexpr Op ins(I p,I k){return {Kind::insert,0,p,k};}
constexpr Op upd(I id,I p,I k){return {Kind::update,id,p,k};}
constexpr Op del(I id){return {Kind::erase,id};}
constexpr std::array<Batch,7> actions{{{{ins(0,0),{}},1},{{ins(0,1),{}},1},{{ins(1,0),{}},1},{{upd(0,1,1),{}},1},{{del(0),{}},1},{{ins(0,0),del(3)},2},{{ins(1,1),upd(0,0,1)},2}}};
static bool oracle(sqlite3* db,const Batch& batch){
    sql(db,"BEGIN");I gen=scalar(db,"SELECT gen FROM meta"),nxt=scalar(db,"SELECT nxt FROM meta");bool ok=gen<5;
    char buf[256];
    for(std::size_t i=0;ok&&i<batch.count;++i){auto x=batch.ops[i];
        if(x.kind==Kind::insert){if(nxt>=5||scalar(db,"SELECT count(*) FROM rows")>=3){ok=false;break;}
            std::snprintf(buf,sizeof buf,"INSERT INTO rows VALUES (%" PRId64 ",%" PRId64 ",%" PRId64 ")",nxt++,x.prefix,x.value);
        }else if(x.kind==Kind::update)std::snprintf(buf,sizeof buf,"UPDATE rows SET p=%" PRId64 ",k=%" PRId64 " WHERE id=%" PRId64,x.prefix,x.value,x.id);
        else std::snprintf(buf,sizeof buf,"DELETE FROM rows WHERE id=%" PRId64,x.id);
        sql(db,buf);ok=sqlite3_changes(db)==1;
    }
    if(ok){std::snprintf(buf,sizeof buf,"UPDATE meta SET gen=%" PRId64 ",nxt=%" PRId64,gen+1,nxt);sql(db,buf);sql(db,"COMMIT");}else sql(db,"ROLLBACK");return ok;
}
static std::size_t query_checks=0,zero_alloc_checks=0;
static void check(sqlite3* db,Table<3>& t){
    auto s=t.inspect();assert(s.generation==scalar(db,"SELECT gen FROM meta"));assert(s.next_id==scalar(db,"SELECT nxt FROM meta"));
    for(bool index:{false,true}){sqlite3_stmt* st=nullptr;assert(sqlite3_prepare_v2(db,index?"SELECT p,k,id FROM rows ORDER BY p,k,id":"SELECT p,k,id FROM rows ORDER BY id",-1,&st,nullptr)==SQLITE_OK);std::size_t n=0;while(sqlite3_step(st)==SQLITE_ROW){assert(n<s.count);Key k{sqlite3_column_int64(st,0),sqlite3_column_int64(st,1),sqlite3_column_int64(st,2)};assert(k==(index?s.index[n]:s.rows[n]));++n;}assert(n==s.count);sqlite3_finalize(st);}
    for(I p:{0,1})for(I l:{-1,0,1})for(I h:{-1,0,1}){
        auto before=cpp_allocations;auto result=t.query(t.snapshot(),p,l,h);assert(cpp_allocations==before);++zero_alloc_checks;assert(result.status==Status::ok);
        sqlite3_stmt* st=nullptr;assert(sqlite3_prepare_v2(db,"SELECT id FROM rows INDEXED BY composite WHERE p=? AND k>=? AND k<=? ORDER BY id",-1,&st,nullptr)==SQLITE_OK);sqlite3_bind_int64(st,1,p);sqlite3_bind_int64(st,2,l);sqlite3_bind_int64(st,3,h);std::size_t n=0;while(sqlite3_step(st)==SQLITE_ROW){assert(n<result.count);assert(result.ids[n++]==sqlite3_column_int64(st,0));}assert(n==result.count);sqlite3_finalize(st);++query_checks;
    }
}
int main(){sqlite3* db=nullptr;assert(sqlite3_open(":memory:",&db)==SQLITE_OK);sql(db,"CREATE TABLE rows(id INTEGER PRIMARY KEY,p INTEGER,k INTEGER); CREATE INDEX composite ON rows(p,k,id); CREATE TABLE meta(gen INTEGER,nxt INTEGER); INSERT INTO meta VALUES(0,0);");
    std::size_t steps=0,commits=0,rejections=0,stale=0;
    for(unsigned a=0;a<7;++a)for(unsigned b=0;b<7;++b)for(unsigned c=0;c<7;++c)for(unsigned d=0;d<7;++d){
        sql(db,"DELETE FROM rows; UPDATE meta SET gen=0,nxt=0;");Table<3> t(5);
        for(unsigned i:{a,b,c,d}){auto token=t.snapshot();auto old=t.inspect();const auto& batch=actions[i];bool expected=oracle(db,batch);auto before=cpp_allocations;auto status=t.commit_journal(token,batch.ops.data(),batch.count);assert(cpp_allocations==before);++zero_alloc_checks;assert((status==Status::ok)==expected);
            if(expected){++commits;assert(t.query(token,0,0,1).status==Status::stale);assert(t.commit_journal(token,batch.ops.data(),batch.count)==Status::stale);stale+=2;}
            else{++rejections;assert(t.inspect()==old&&t.snapshot()==token);}check(db,t);++steps;
        }
    }
    sqlite3_close(db);unsigned controls=0;Table<4> t(4);Table<4> u(4);auto token=t.snapshot();assert(t.query(u.snapshot(),0,0,0).status==Status::stale);++controls;
    constexpr I min=std::numeric_limits<I>::min();constexpr I max=max_id;Op edge[]{ins(min,max),ins(min,max),ins(max,min)};assert(t.commit_journal(token,edge,3)==Status::ok);token=t.snapshot();auto q=t.query(token,min,max,max);assert(q.count==2&&q.ids[0]==0&&q.ids[1]==1);++controls;
    auto old=t.inspect();Op bad[]{upd(0,0,0),del(99)};assert(t.commit_journal(token,bad,2)==Status::missing&&t.inspect()==old&&t.snapshot()==token);++controls;
    Op wrong{static_cast<Kind>(255),0,0,0};assert(t.commit_journal(token,&wrong,1)==Status::invalid&&t.inspect()==old);++controls;
    assert(t.commit_journal(token,nullptr,1)==Status::invalid);++controls;assert(t.commit_journal(token,edge,9)==Status::invalid);++controls;
    Op replace[]{del(0),ins(min,max)};assert(t.commit_journal(token,replace,2)==Status::ok);q=t.query(t.snapshot(),min,max,max);assert(q.count==2&&q.ids[0]==1&&q.ids[1]==3);++controls;
    assert(t.commit_journal(t.snapshot(),edge,1)==Status::exhausted);++controls;
    Op deletion=del(1);assert(t.commit_journal(t.snapshot(),&deletion,1)==Status::ok);deletion=del(2);assert(t.commit_journal(t.snapshot(),&deletion,1)==Status::ok);deletion=del(3);assert(t.commit_journal(t.snapshot(),&deletion,1)==Status::exhausted);++controls;
    assert(t.query(t.snapshot(),min,max,min).count==0);++controls;
    std::printf("{\"histories\":2401,\"steps\":%zu,\"commits\":%zu,\"rejections\":%zu,\"queries\":%zu,\"stale_rejections\":%zu,\"zero_cpp_new_checks\":%zu,\"controls\":%u,\"sqlite\":\"%s\",\"table_bytes_capacity3\":%zu}\n",steps,commits,rejections,query_checks,stale,zero_alloc_checks,controls,sqlite3_libversion(),sizeof(Table<3>));
}
