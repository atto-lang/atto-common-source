#pragma once
#include <array>
#include <atomic>
#include <cstdint>
#include <cstddef>
#include <limits>

namespace atto_reference {
using I = std::int64_t;
inline constexpr I max_id = std::numeric_limits<I>::max();
namespace detail {
// Process-local, monotonically issued identities. No reset/recycle operation.
// This small counter is also instantiated with a tiny limit in exhaustion tests.
template<I Ceiling> class OwnerSequence {
    static_assert(Ceiling>0 && Ceiling<=max_id);
    static_assert(std::atomic<I>::is_always_lock_free);
    std::atomic<I> last_{0};
public:
    I issue() noexcept {
        I observed=last_.load(std::memory_order_relaxed);
        while(observed<Ceiling) {
            const I next=observed+1;
            if(last_.compare_exchange_weak(observed,next,std::memory_order_relaxed)) return next;
        }
        return 0; // Fail closed on exhaustion; never wrap or recycle.
    }
};
inline I issue_owner() noexcept {
    static OwnerSequence<max_id> sequence;
    return sequence.issue();
}
}
struct Key { I prefix{}, value{}, id{}; friend bool operator==(Key,Key)=default; };
constexpr bool less(Key a, Key b) noexcept {
    if(a.prefix!=b.prefix) return a.prefix<b.prefix;
    if(a.value!=b.value) return a.value<b.value;
    return a.id<b.id;
}
enum class Kind : unsigned char { insert, update, erase };
struct Op { Kind kind; I id{}, prefix{}, value{}; };
struct Token { I owner{}, generation{}; friend bool operator==(Token,Token)=default; };
enum class Status { ok, stale, invalid, exhausted, capacity, missing, invariant, end, closed, cancelled, ticket_used };
// One-shot cooperative cancellation ticket. The ticket may be shared with
// a requesting thread; table storage itself remains exclusive to its owner.
// A committed ticket records the decision, not visibility of table storage.
class CancellationTicket {
    template<std::size_t> friend class Table;
public:
    enum class Phase : unsigned { ready, running, cancelled, committed, aborted };
private:
    static_assert(std::atomic<Phase>::is_always_lock_free);
    std::atomic<Phase> phase_{Phase::ready};
    bool transition(Phase from,Phase to) noexcept {
        return phase_.compare_exchange_strong(from,to,std::memory_order_acq_rel);
    }
public:
    CancellationTicket() noexcept = default;
    CancellationTicket(const CancellationTicket&)=delete;
    CancellationTicket& operator=(const CancellationTicket&)=delete;
    Phase phase() const noexcept {return phase_.load(std::memory_order_acquire);}
    bool cancel() noexcept {
        auto observed=phase();
        while(observed==Phase::ready||observed==Phase::running) {
            if(phase_.compare_exchange_weak(observed,Phase::cancelled,std::memory_order_acq_rel)) return true;
        }
        return false;
    }
};
template<std::size_t N> class Table {
    static_assert(N>0 && N<=1024);
public:
    struct State {
        I generation{}, next_id{};
        std::size_t count{};
        std::array<Key,N> rows{}, index{};
        friend bool operator==(const State&,const State&)=default;
    };
    // Explicit owner-bound staging storage; caller provisions outside the commit frame.
    // Single-owner synchronous use only. Contents are private, not securely erased.
    class Workspace {
        friend class Table;
        I owner_;
        State staged_{};
    public:
        explicit Workspace(const Table& t) noexcept : owner_(t.owner_) {}
        Workspace(const Workspace&)=delete;
        Workspace& operator=(const Workspace&)=delete;
        Workspace(Workspace&&)=delete;
        Workspace& operator=(Workspace&&)=delete;
    };
    struct Result { Status status; std::size_t count{}; std::array<I,N> ids{}; };
    // Pointer-free, move-only cursor. Owner identity is issued once per process by the shared counter.
    // Iteration is in composite-key order, unlike query()'s row-ID order.
    class Cursor {
        friend class Table;
        Token token_{};
        std::size_t pos_{}, end_{};
        bool active_{};
    public:
        constexpr Cursor() noexcept = default;
        Cursor(const Cursor&) = delete;
        Cursor& operator=(const Cursor&) = delete;
        Cursor& operator=(Cursor&&) = delete;
        constexpr Cursor(Cursor&& other) noexcept
            : token_(other.token_), pos_(other.pos_), end_(other.end_), active_(other.active_) {
            other.close();
        }
        constexpr void close() noexcept {active_=false; token_={}; pos_=end_=0;}
    };
    struct Step { Status status; Key key{}; };
    constexpr Status open(Token token,I p,I lo,I hi,Cursor& c) const noexcept {
        if(owner_<=0||limit_<0||c.active_) return Status::invalid;
        if(token!=snapshot()) return Status::stale;
        c.token_=token;
        c.pos_=lo>hi?0:lower(state_,{p,lo,0});
        c.end_=lo>hi?0:upper(state_,{p,hi,max_id});
        c.active_=true;
        return Status::ok;
    }
    constexpr Step next(Cursor& c) const noexcept {
        if(!c.active_) return {Status::closed};
        if(owner_<=0||limit_<0) return {Status::invalid};
        if(c.token_!=snapshot()) return {Status::stale};
        if(c.pos_>c.end_||c.end_>state_.count) return {Status::invariant};
        if(c.pos_==c.end_) return {Status::end};
        return {Status::ok,state_.index[c.pos_++]};
    }
    // Tokens are logical validation records, not unforgeable security capabilities.
    // Exhaustion produces an invalid table; all operational methods reject.
    explicit Table(I limit=max_id) noexcept : owner_(limit<0?0:detail::issue_owner()),limit_(limit) {}
    Table(const Table&)=delete; Table& operator=(const Table&)=delete;
    Table(Table&&)=delete; Table& operator=(Table&&)=delete;
    constexpr Token snapshot() const noexcept {return {owner_,state_.generation};}
    constexpr State inspect() const noexcept {return state_;}
    constexpr Status commit(Token token,const Op* ops,std::size_t n) noexcept {
        Workspace scratch(*this);
        return commit_with_workspace(token,ops,n,scratch);
    }
    constexpr Status commit_with_workspace(Token token,const Op* ops,std::size_t n,Workspace& scratch) noexcept {
        if(owner_<=0||limit_<0) return Status::invalid;
        if(token!=snapshot()||scratch.owner_!=owner_) return Status::stale;
        if(!ops||n==0||n>8) return Status::invalid;
        if(state_.generation>=limit_) return Status::exhausted;
        State& next=scratch.staged_;
        next=state_;
        for(std::size_t i=0;i<n;++i) {
            const auto op=ops[i];
            if(op.kind==Kind::insert) {
                if(next.count==N) return Status::capacity;
                if(next.next_id>=limit_) return Status::exhausted;
                const Key k{op.prefix,op.value,next.next_id++};
                next.rows[next.count]=k;
                insert_index(next,k,next.count);
                ++next.count;
            } else if(op.kind==Kind::update||op.kind==Kind::erase) {
                std::size_t p=0;
                while(p<next.count&&next.rows[p].id!=op.id) ++p;
                if(p==next.count) return Status::missing;
                const Key old=next.rows[p];
                const auto q=lower(next,old);
                if(q==next.count||next.index[q]!=old) return Status::invariant;
                for(std::size_t j=q+1;j<next.count;++j) next.index[j-1]=next.index[j];
                next.index[next.count-1]={};
                if(op.kind==Kind::update) {
                    const Key k{op.prefix,op.value,old.id};
                    next.rows[p]=k;
                    insert_index(next,k,next.count-1);
                } else {
                    for(std::size_t j=p+1;j<next.count;++j) next.rows[j-1]=next.rows[j];
                    next.rows[--next.count]={};
                }
            } else return Status::invalid;
        }
        ++next.generation;
        state_=next; // Single-owner synchronous publication only; not a concurrent atomic store.
        return Status::ok;
    }
    // In-place reversible journal. Requires exclusive synchronous access, no
    // suspension, callbacks, concurrent readers or asynchronous cancellation.
    // Journal capacity is independent of table capacity. All inverses are
    // applied in reverse order; only fully admitted operations are recorded.
    Status commit_journal(Token token,const Op* ops,std::size_t n) noexcept {
        return commit_controlled(token,ops,n,nullptr,9);
    }
    // Work budget counts operation-boundary checks plus the final decision.
    // Budget exhaustion cancels cooperatively, then completes rollback before return.
    // Caller must preserve ticket and operation memory throughout the invocation.
    Status commit_cancellable(Token token,const Op* ops,std::size_t n,CancellationTicket& ticket,std::size_t budget=9) noexcept {
        if(budget>9) return Status::invalid;
        return commit_controlled(token,ops,n,&ticket,budget);
    }
private:
    Status commit_controlled(Token token,const Op* ops,std::size_t n,CancellationTicket* ticket,std::size_t budget) noexcept {
        if(owner_<=0||limit_<0) return Status::invalid;
        if(token!=snapshot()) return Status::stale;
        if(!ops||n==0||n>8) return Status::invalid;
        if(state_.generation>=limit_) return Status::exhausted;
        using Phase=CancellationTicket::Phase;
        if(ticket && !ticket->transition(Phase::ready,Phase::running))
            return ticket->phase()==Phase::cancelled?Status::cancelled:Status::ticket_used;
        auto cancelled=[&](std::size_t step) noexcept {
            if(!ticket) return false;
            if(step>=budget) ticket->cancel();
            return ticket->phase()==Phase::cancelled;
        };
        struct Undo { Kind kind{}; std::size_t row{}; Key old{}; };
        std::array<Undo,8> journal{};
        std::size_t used=0;
        const I original_next=state_.next_id;
        auto rollback=[&](Status failure) noexcept {
            while(used>0) {
                const auto u=journal[--used];
                if(u.kind==Kind::insert) {
                    remove_index(state_,state_.rows[u.row]);
                    state_.rows[--state_.count]={};
                } else if(u.kind==Kind::update) {
                    remove_index(state_,state_.rows[u.row]);
                    state_.rows[u.row]=u.old;
                    insert_index(state_,u.old,state_.count-1);
                } else {
                    for(std::size_t j=state_.count;j>u.row;--j) state_.rows[j]=state_.rows[j-1];
                    state_.rows[u.row]=u.old;
                    insert_index(state_,u.old,state_.count);
                    ++state_.count;
                }
            }
            state_.next_id=original_next;
            if(ticket && !ticket->transition(Phase::running,Phase::aborted)) return Status::cancelled;
            return failure;
        };
        for(std::size_t i=0;i<n;++i) {
            if(cancelled(i)) return rollback(Status::cancelled);
            const Op op=ops[i];
            if(op.kind==Kind::insert) {
                if(state_.count==N) return rollback(Status::capacity);
                if(state_.next_id>=limit_) return rollback(Status::exhausted);
                journal[used++]={Kind::insert,state_.count,{}};
                Key k{op.prefix,op.value,state_.next_id++};
                state_.rows[state_.count]=k;
                insert_index(state_,k,state_.count);
                ++state_.count;
            } else if(op.kind==Kind::update||op.kind==Kind::erase) {
                std::size_t row=0;
                while(row<state_.count&&state_.rows[row].id!=op.id) ++row;
                if(row==state_.count) return rollback(Status::missing);
                const Key old=state_.rows[row];
                const auto idx=lower(state_,old);
                if(idx==state_.count||state_.index[idx]!=old) return rollback(Status::invariant);
                journal[used++]={op.kind,row,old};
                remove_index(state_,old);
                if(op.kind==Kind::update) {
                    Key k{op.prefix,op.value,old.id};
                    state_.rows[row]=k;
                    insert_index(state_,k,state_.count-1);
                } else {
                    for(std::size_t j=row+1;j<state_.count;++j) state_.rows[j-1]=state_.rows[j];
                    state_.rows[--state_.count]={};
                }
            } else return rollback(Status::invalid);
        }
        if(cancelled(n)) return rollback(Status::cancelled);
        if(ticket && !ticket->transition(Phase::running,Phase::committed)) return rollback(Status::cancelled);
        // After the decision CAS, cancellation cannot win. No failure or
        // suspension is permitted before the generation advance and return.
        ++state_.generation;
        return Status::ok;
    }
public:
    constexpr Result query(Token token,I p,I lo,I hi) const noexcept {
        if(owner_<=0||limit_<0) return {Status::invalid};
        if(token!=snapshot()) return {Status::stale};
        Result result{Status::ok};
        if(lo>hi) return result;
        auto a=lower(state_,{p,lo,0});
        auto b=upper(state_,{p,hi,max_id});
        for(;a<b;++a) {
            I id=state_.index[a].id;
            std::size_t j=result.count++;
            while(j>0&&result.ids[j-1]>id) {result.ids[j]=result.ids[j-1]; --j;}
            result.ids[j]=id;
        }
        return result;
    }
private:
    I owner_,limit_;
    State state_{};
    static constexpr std::size_t lower(const State& s,Key k) noexcept {
        std::size_t a=0,b=s.count;
        while(a<b) {auto m=a+(b-a)/2; if(less(s.index[m],k)) a=m+1; else b=m;}
        return a;
    }
    static constexpr std::size_t upper(const State& s,Key k) noexcept {
        std::size_t a=0,b=s.count;
        while(a<b) {auto m=a+(b-a)/2; if(!less(k,s.index[m])) a=m+1; else b=m;}
        return a;
    }
    // Private precondition: exact key exists in the admitted sorted state.
    static constexpr void remove_index(State& s,Key k) noexcept {
        const auto p=lower(s,k);
        for(std::size_t j=p+1;j<s.count;++j) s.index[j-1]=s.index[j];
        s.index[s.count-1]={};
    }
    static constexpr void insert_index(State& s,Key k,std::size_t occupied) noexcept {
        std::size_t j=occupied;
        while(j>0&&less(k,s.index[j-1])) {s.index[j]=s.index[j-1]; --j;}
        s.index[j]=k;
    }
};
}
