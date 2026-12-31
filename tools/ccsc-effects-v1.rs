//! Host-only CCSC reference slice; not compiler or guest qualification.
//! Run: rustc --edition=2021 --test tools/ccsc-effects-v1.rs -o /tmp/ccsc-tests && /tmp/ccsc-tests
use std::collections::BTreeSet;
type Effects = BTreeSet<&'static str>;
const PHASES: usize = 5; // construct, execute/poll, await, cancel, drop
type Contract = [Option<Effects>; PHASES];

fn compatible(actual: &Contract, bound: &Contract) -> bool {
    actual.iter().zip(bound).all(|(a,b)| match (a,b) {
        (Some(a), Some(b)) => a.is_subset(b),
        _ => false,
    })
}

// Finite closed graph, one phase at a time. Unknown targets/effects reject.
fn propagate(local: &[Option<Effects>], edges: &[Vec<usize>]) -> Option<Vec<Effects>> {
    if local.len() != edges.len() || edges.iter().flatten().any(|&i| i >= local.len()) {
        return None;
    }
    let mut result: Vec<Effects> = local.iter().cloned().collect::<Option<_>>()?;
    loop {
        let previous = result.clone();
        for (i, targets) in edges.iter().enumerate() {
            for &target in targets {
                result[i].extend(previous[target].iter().copied());
            }
        }
        if previous == result { return Some(result); }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn effects(xs: &[&'static str]) -> Effects { xs.iter().copied().collect() }
    fn empty() -> Contract { std::array::from_fn(|_| Some(Effects::new())) }
    #[test] fn unknown_is_not_empty() {
        let mut a = empty(); a[0] = None;
        assert!(!compatible(&a, &empty()));
        assert!(!compatible(&empty(), &a));
    }
    #[test] fn await_is_not_construction() {
        let mut a = empty(); a[2] = Some(effects(&["suspends"]));
        assert!(!compatible(&a, &empty()));
        assert!(compatible(&a, &a));
        let mut wrong = empty(); wrong[0] = Some(effects(&["suspends"]));
        assert!(!compatible(&a, &wrong));
    }
    #[test] fn recursive_effects_propagate() {
        let r = propagate(&[Some(effects(&[])), Some(effects(&["io"]))], &[vec![1],vec![0]]).unwrap();
        assert_eq!(r, vec![effects(&["io"]),effects(&["io"])]);
    }
    #[test] fn unresolved_graph_rejects() {
        assert!(propagate(&[None], &[vec![]]).is_none());
        assert!(propagate(&[Some(effects(&[]))], &[vec![1]]).is_none());
    }
    #[test] fn drop_effect_cannot_disappear() {
        let mut a = empty(); a[4] = Some(effects(&["io"]));
        assert!(!compatible(&a, &empty()));
    }
}

 // Conservative reference for concrete contracts only; generic normalization
 // and lifetime/ownership variance require separate proof machinery.
 #[derive(Clone, Debug, PartialEq, Eq)]
 enum Domain { Actor(u64), TenantActor { vm: u64, actor: u64, incarnation: u64 } }
 #[derive(Clone)]
 struct ConcreteContract {
     effects: Contract,
     required_capabilities: Option<Effects>,
     guarantees: Option<Effects>,
     domain: Option<Domain>,
 }
 fn substitutes(actual: &ConcreteContract, bound: &ConcreteContract) -> bool {
     compatible(&actual.effects, &bound.effects)
         && matches!((&actual.required_capabilities, &bound.required_capabilities),
             (Some(a), Some(b)) if a.is_subset(b))
         && matches!((&actual.guarantees, &bound.guarantees),
             (Some(a), Some(b)) if b.is_subset(a))
         && matches!((&actual.domain, &bound.domain), (Some(a), Some(b)) if a == b)
 }
 #[cfg(test)]
 mod concrete_tests {
     use super::*;
     fn base() -> ConcreteContract {
         ConcreteContract {
             effects: std::array::from_fn(|_| Some(Effects::new())),
             required_capabilities: Some(Effects::new()),
             guarantees: Some(["cleanup"].into_iter().collect()),
             domain: Some(Domain::Actor(1)),
         }
     }
     #[test] fn capability_cannot_widen() {
         let b = base(); let mut a = b.clone();
         assert!(substitutes(&a,&b));
         a.required_capabilities = Some(["network"].into_iter().collect());
         assert!(!substitutes(&a,&b));
     }
     #[test] fn guarantee_cannot_weaken() {
         let b = base(); let mut a = b.clone();
         a.guarantees = Some(Effects::new());
         assert!(!substitutes(&a,&b));
     }
     #[test] fn unknown_domain_rejects() {
         let b = base(); let mut a = b.clone();
         a.domain = None;
         assert!(!substitutes(&a,&b));
     }
     #[test] fn tenant_incarnation_not_interchangeable() {
         let mut b = base();
         b.domain = Some(Domain::TenantActor {vm:1,actor:1,incarnation:1});
         let mut a = b.clone();
         a.domain = Some(Domain::TenantActor {vm:1,actor:1,incarnation:2});
         assert!(!substitutes(&a,&b));
     }
 }

// Bounded transfer admission model: inputs are assumed to be verified facts,
// not claims supplied by an untrusted guest. No runtime transport is implemented.
#[derive(Clone, Copy)]
enum TransferMode { Move, SharedRead, DeepCopy, Borrow }
struct TransferFacts {
    live: bool,
    exclusive_owner: bool,
    live_loans: bool,
    writer: bool,
    independent_backing: bool,
    transferable_graph: bool,
    validated_representation: bool,
    authorized_boundary: bool,
}
fn admit_transfer(from: &Domain, to: &Domain, mode: TransferMode, f: &TransferFacts) -> bool {
    if !f.live { return false; }
    let cross = from != to;
    // Conservatively mediate every cross-domain transfer involving a guest.
    let guest = matches!(from, Domain::TenantActor {..}) || matches!(to, Domain::TenantActor {..});
    if cross && guest && !(f.authorized_boundary && f.validated_representation) { return false; }
    match mode {
        TransferMode::Borrow => !cross && !f.writer,
        TransferMode::Move => f.exclusive_owner && !f.live_loans && (!cross || f.transferable_graph),
        TransferMode::SharedRead => !f.writer && (!cross || f.independent_backing) && !(cross && guest),
        TransferMode::DeepCopy => !f.writer && (!cross || f.validated_representation),
    }
}
#[cfg(test)]
mod transfer_tests {
    use super::*;
    fn facts() -> TransferFacts {
        TransferFacts { live:true, exclusive_owner:true, live_loans:false, writer:false,
            independent_backing:true, transferable_graph:true, validated_representation:true,
            authorized_boundary:true }
    }
    #[test] fn private_borrow_cannot_cross_actor() {
        assert!(!admit_transfer(&Domain::Actor(1), &Domain::Actor(2), TransferMode::Borrow, &facts()));
    }
    #[test] fn move_rejects_live_loans() {
        let mut f=facts(); f.live_loans=true;
        assert!(!admit_transfer(&Domain::Actor(1), &Domain::Actor(2), TransferMode::Move, &f));
    }
    #[test] fn guest_requires_authorization() {
        let guest=Domain::TenantActor{vm:1,actor:1,incarnation:1};
        let mut f=facts(); f.authorized_boundary=false;
        assert!(!admit_transfer(&Domain::Actor(1), &guest, TransferMode::DeepCopy, &f));
        f.authorized_boundary=true;
        assert!(admit_transfer(&Domain::Actor(1), &guest, TransferMode::DeepCopy, &f));
    }
    #[test] fn shared_read_requires_independent_backing() {
        let mut f=facts(); f.independent_backing=false;
        assert!(!admit_transfer(&Domain::Actor(1), &Domain::Actor(2), TransferMode::SharedRead, &f));
    }
}

// Sequential ownership ledger reference. Production transitions must be atomic,
// authenticated, and fenced by the destination incarnation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Transit { Sender, Prepared, Mailbox, Receiver, Returned, Reclaimed }
#[derive(Clone, Copy)]
enum Event { Prepare, Commit, Accept, Return, Reclaim, Abort }
fn transition(state: Transit, event: Event) -> Option<Transit> {
    use Transit::*;
    match (state,event) {
        (Sender,Event::Prepare) => Some(Prepared),
        (Prepared,Event::Commit) => Some(Mailbox),
        (Prepared,Event::Abort) => Some(Sender),
        (Mailbox,Event::Accept) => Some(Receiver),
        (Mailbox,Event::Return) => Some(Returned),
        (Mailbox,Event::Reclaim) => Some(Reclaimed),
        _ => None,
    }
}
#[cfg(test)]
mod transit_tests {
    use super::*;
    #[test] fn committed_move_has_one_terminal_disposition() {
        let s=transition(Transit::Sender,Event::Prepare).unwrap();
        let s=transition(s,Event::Commit).unwrap();
        for event in [Event::Accept,Event::Return,Event::Reclaim] {
            let terminal=transition(s,event).unwrap();
            for late in [Event::Prepare,Event::Commit,Event::Accept,Event::Return,Event::Reclaim,Event::Abort] {
                assert_eq!(transition(terminal,late),None);
            }
        }
    }
    #[test] fn abort_before_commit_restores_sender() {
        assert_eq!(transition(Transit::Prepared,Event::Abort),Some(Transit::Sender));
        assert_eq!(transition(Transit::Mailbox,Event::Abort),None);
    }
    #[test] fn no_accept_before_commit() {
        assert_eq!(transition(Transit::Sender,Event::Accept),None);
        assert_eq!(transition(Transit::Prepared,Event::Accept),None);
    }
}

// Host-only reference: transfer identities and admission facts come from a
// trusted coordinator. This does not authorize guest access or implement a
// production allocator, transport, process recovery, or actor retirement.
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Settlement { Accepted, Returned, Reclaimed }

// Provenance is independent of logical ownership. Moving a resource does
// not silently change the allocator that is responsible for its storage.
#[derive(Debug, PartialEq, Eq)]
struct AllocatorProvenance {
    domain: Domain,
    allocator_id: u64,
    generation: u64,
}

#[derive(Debug)]
struct OwnedResource<T> {
    provenance: AllocatorProvenance,
    value: T,
}

// No Clone implementation: there is one owned payload. A terminal entry
// retains only the disposition, never a second copy of the payload.
enum MailboxState<T> {
    InFlight(OwnedResource<T>),
    Terminal(Settlement),
}

struct Delivery<T> {
    owner: Domain,
    resource: OwnedResource<T>,
}

enum SettlementResult<T> {
    Accepted(Delivery<T>),
    Returned(Delivery<T>),
    Reclaimed,
}

struct MailboxLedger<T> {
    id: u64,
    source: Domain,
    destination: Domain,
    state: Mutex<MailboxState<T>>,
}

impl<T> MailboxLedger<T> {
    fn new(id: u64, source: Domain, destination: Domain, resource: OwnedResource<T>) -> Self {
        Self { id, source, destination, state: Mutex::new(MailboxState::InFlight(resource)) }
    }

    // The trusted coordinator must have authorized the disposition and
    // checked that the selected recipient remains live. Equality here is
    // identity fencing, not authentication or a liveness check.
    fn settle(&self, id: u64, destination: &Domain, outcome: Settlement)
        -> Option<SettlementResult<T>>
    {
        if id != self.id || destination != &self.destination { return None; }
        let resource = {
            let mut state = self.state.lock().ok()?;
            if !matches!(&*state, MailboxState::InFlight(_)) { return None; }
            match std::mem::replace(&mut *state, MailboxState::Terminal(outcome)) {
                MailboxState::InFlight(resource) => resource,
                MailboxState::Terminal(_) => unreachable!("checked under the same lock"),
            }
        };
        // Ownership is already settled before running any user destructor.
        // Reclaimed in the ledger means reclamation authority was claimed;
        // a normal return additionally means this host Drop completed.
        // A panicking destructor must not make the payload available again.
        Some(match outcome {
            Settlement::Accepted => SettlementResult::Accepted(Delivery {
                owner: self.destination.clone(), resource,
            }),
            Settlement::Returned => SettlementResult::Returned(Delivery {
                owner: self.source.clone(), resource,
            }),
            Settlement::Reclaimed => {
                drop(resource);
                SettlementResult::Reclaimed
            }
        })
    }

    fn outcome(&self) -> Option<Settlement> {
        match &*self.state.lock().ok()? {
            MailboxState::Terminal(outcome) => Some(*outcome),
            MailboxState::InFlight(_) => None,
        }
    }
}

// In-memory registry; IDs must be allocated uniquely by a trusted authority.
// Tombstones remain until registry teardown. No durability or compaction.
struct TransferRegistry<T> {
    entries: Mutex<BTreeMap<u64, Arc<MailboxLedger<T>>>>,
}

impl<T> Default for TransferRegistry<T> {
    fn default() -> Self { Self { entries: Mutex::new(BTreeMap::new()) } }
}

impl<T> TransferRegistry<T> {
    // Rejecting registration preserves ownership with the caller, including
    // after a duplicate or a poisoned registry lock. Admission must precede
    // this modeled commit; register_committed does not verify MIR facts.
    fn register_committed(&self, id: u64, source: Domain, destination: Domain,
                          resource: OwnedResource<T>)
        -> Result<Arc<MailboxLedger<T>>, OwnedResource<T>>
    {
        use std::collections::btree_map::Entry;
        let Ok(mut entries) = self.entries.lock() else { return Err(resource); };
        match entries.entry(id) {
            Entry::Occupied(_) => Err(resource),
            Entry::Vacant(v) => {
                let ledger = Arc::new(MailboxLedger::new(id, source, destination, resource));
                v.insert(Arc::clone(&ledger));
                Ok(ledger)
            }
        }
    }
    fn lookup(&self, id: u64) -> Option<Arc<MailboxLedger<T>>> {
        self.entries.lock().ok()?.get(&id).cloned()
    }
}

#[cfg(test)]
mod atomic_tests {
    use super::*;
    fn resource<T>(value: T) -> OwnedResource<T> {
        OwnedResource { provenance: AllocatorProvenance {
            domain: Domain::Actor(1), allocator_id: 9, generation: 4,
        }, value }
    }
    fn guest() -> Domain { Domain::TenantActor {vm:1, actor:2, incarnation:3} }
    fn ledger() -> MailboxLedger<()> {
        MailboxLedger::new(7, Domain::Actor(1), guest(), resource(()))
    }
    #[test] fn stale_incarnation_rejected() {
        let l=ledger();
        assert!(l.settle(7,&Domain::TenantActor{vm:1,actor:2,incarnation:2},Settlement::Accepted).is_none());
        assert!(l.settle(7,&l.destination,Settlement::Accepted).is_some());
    }
    #[test] fn wrong_transfer_id_rejected() {
        let l=ledger();
        assert!(l.settle(8,&l.destination,Settlement::Returned).is_none());
        assert!(l.settle(7,&l.destination,Settlement::Returned).is_some());
    }
    #[test] fn concurrent_accept_cancel_return_one_winner() {
        let l=ledger();
        std::thread::scope(|s| {
            let a=s.spawn(|| l.settle(7,&l.destination,Settlement::Accepted).is_some());
            let b=s.spawn(|| l.settle(7,&l.destination,Settlement::Reclaimed).is_some());
            let c=s.spawn(|| l.settle(7,&l.destination,Settlement::Returned).is_some());
            let wins=[a.join().unwrap(),b.join().unwrap(),c.join().unwrap()]
                .into_iter().filter(|x| *x).count();
            assert_eq!(wins,1);
        });
        assert!(l.outcome().is_some());
    }
}

#[cfg(test)]
mod registry_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    fn resource<T>(value: T) -> OwnedResource<T> {
        OwnedResource { provenance: AllocatorProvenance {
            domain: Domain::Actor(1), allocator_id: 9, generation: 4,
        }, value }
    }
    fn guest() -> Domain { Domain::TenantActor {vm:1, actor:2, incarnation:3} }
    fn register<T: std::fmt::Debug>(r: &TransferRegistry<T>, value: T) -> Arc<MailboxLedger<T>> {
        r.register_committed(1, Domain::Actor(1), guest(), resource(value)).unwrap()
    }
    #[test] fn duplicate_registration_rejects_even_after_settlement() {
        let r=TransferRegistry::default();
        let l=register(&r, ());
        assert!(r.register_committed(1,Domain::Actor(1),Domain::Actor(3),resource(())).is_err());
        assert!(l.settle(1,&guest(),Settlement::Reclaimed).is_some());
        assert!(r.register_committed(1,Domain::Actor(1),guest(),resource(())).is_err());
        assert!(Arc::ptr_eq(&l,&r.lookup(1).unwrap()));
    }
    #[test] fn concurrent_registration_has_one_winner() {
        let r=TransferRegistry::default();
        std::thread::scope(|s| {
            let a=s.spawn(||r.register_committed(1,Domain::Actor(1),guest(),resource(())).is_ok());
            let b=s.spawn(||r.register_committed(1,Domain::Actor(1),guest(),resource(())).is_ok());
            assert_ne!(a.join().unwrap(),b.join().unwrap());
        });
    }
    #[test] fn lookup_shares_settlement_state() {
        let r=TransferRegistry::default();
        let a=register(&r, ());
        let b=r.lookup(1).unwrap();
        assert!(a.settle(1,&guest(),Settlement::Accepted).is_some());
        assert!(b.settle(1,&guest(),Settlement::Reclaimed).is_none());
        assert!(r.lookup(2).is_none());
    }

    #[derive(Debug)]
    struct DropSpy(Arc<AtomicUsize>);
    impl Drop for DropSpy {
        fn drop(&mut self) { self.0.fetch_add(1, Ordering::SeqCst); }
    }

    #[test] fn acceptance_moves_payload_and_preserves_allocator_provenance() {
        let count=Arc::new(AtomicUsize::new(0));
        let r=TransferRegistry::default();
        let l=register(&r, DropSpy(count.clone()));
        let Some(SettlementResult::Accepted(d))=l.settle(1,&guest(),Settlement::Accepted)
            else { panic!("accept must deliver") };
        assert_eq!(d.owner,guest());
        assert_eq!(d.resource.provenance,resource(()).provenance);
        assert_eq!(count.load(Ordering::SeqCst),0);
        assert!(l.settle(1,&guest(),Settlement::Reclaimed).is_none());
        drop(r);
        drop(l);
        assert_eq!(count.load(Ordering::SeqCst),0);
        drop(d);
        assert_eq!(count.load(Ordering::SeqCst),1);
    }
    #[test] fn return_delivers_to_original_sender_not_mailbox_destination() {
        let r=TransferRegistry::default();
        let l=register(&r, vec![10,20,30]);
        let Some(SettlementResult::Returned(d))=l.settle(1,&guest(),Settlement::Returned)
            else { panic!("return must deliver") };
        assert_eq!(d.owner,Domain::Actor(1));
        assert_eq!(d.resource.value,vec![10,20,30]);
        assert_eq!(d.resource.provenance,resource(()).provenance);
        assert_eq!(l.outcome(),Some(Settlement::Returned));
    }
    #[test] fn duplicate_commit_returns_rejected_resource_without_dropping_it() {
        let count=Arc::new(AtomicUsize::new(0));
        let r=TransferRegistry::default();
        let l=register(&r, DropSpy(count.clone()));
        let rejected=match r.register_committed(1,Domain::Actor(1),guest(),resource(DropSpy(count.clone()))) {
            Err(resource) => resource,
            Ok(_) => panic!("duplicate commit"),
        };
        assert_eq!(count.load(Ordering::SeqCst),0);
        assert_eq!(rejected.provenance,resource(()).provenance);
        drop(rejected);
        assert_eq!(count.load(Ordering::SeqCst),1);
        assert!(matches!(l.settle(1,&guest(),Settlement::Reclaimed),Some(SettlementResult::Reclaimed)));
        assert_eq!(count.load(Ordering::SeqCst),2);
        assert!(l.settle(1,&guest(),Settlement::Reclaimed).is_none());
        drop(r);
        drop(l);
        assert_eq!(count.load(Ordering::SeqCst),2);
    }
    #[test] fn settlement_race_destroys_payload_once() {
        let count=Arc::new(AtomicUsize::new(0));
        let r=TransferRegistry::default();
        let l=register(&r, DropSpy(count.clone()));
        std::thread::scope(|s| {
            let a=s.spawn(||l.settle(1,&guest(),Settlement::Accepted));
            let b=s.spawn(||l.settle(1,&guest(),Settlement::Returned));
            let c=s.spawn(||l.settle(1,&guest(),Settlement::Reclaimed));
            let results=[a.join().unwrap(),b.join().unwrap(),c.join().unwrap()];
            assert_eq!(results.iter().filter(|x| x.is_some()).count(),1);
            drop(results);
        });
        assert_eq!(count.load(Ordering::SeqCst),1);
        assert!(l.settle(1,&guest(),Settlement::Reclaimed).is_none());
        drop(r);
        drop(l);
        assert_eq!(count.load(Ordering::SeqCst),1);
    }
    #[test] fn destructor_panic_does_not_reopen_settlement_or_poison_ledger() {
        #[derive(Debug)]
        struct PanicDrop(Arc<AtomicUsize>);
        impl Drop for PanicDrop {
            fn drop(&mut self) {
                self.0.fetch_add(1,Ordering::SeqCst);
                panic!("simulated destructor failure");
            }
        }
        let count=Arc::new(AtomicUsize::new(0));
        let r=TransferRegistry::default();
        let l=register(&r,PanicDrop(count.clone()));
        let failed=std::panic::catch_unwind(||l.settle(1,&guest(),Settlement::Reclaimed));
        assert!(failed.is_err());
        assert_eq!(l.outcome(),Some(Settlement::Reclaimed));
        assert!(l.settle(1,&guest(),Settlement::Accepted).is_none());
        assert_eq!(count.load(Ordering::SeqCst),1);
    }
}
