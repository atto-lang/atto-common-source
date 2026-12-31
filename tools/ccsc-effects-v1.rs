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

// Host reference: one ledger per unique transfer identity. The registry,
// authenticated principals, durable recovery and real allocator are external.
use std::sync::Mutex;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Settlement { Accepted, Returned, Reclaimed }
struct MailboxLedger {
    id: u64,
    destination: Domain,
    outcome: Mutex<Option<Settlement>>,
}
impl MailboxLedger {
    fn settle(&self, id: u64, destination: &Domain, outcome: Settlement) -> bool {
        if id != self.id || destination != &self.destination { return false; }
        let Ok(mut slot) = self.outcome.lock() else { return false; };
        if slot.is_some() { return false; }
        *slot = Some(outcome);
        true
    }
}
#[cfg(test)]
mod atomic_tests {
    use super::*;
    fn ledger() -> MailboxLedger {
        MailboxLedger { id:7, destination:Domain::TenantActor{vm:1,actor:2,incarnation:3},
            outcome:Mutex::new(None) }
    }
    #[test] fn stale_incarnation_rejected() {
        let l=ledger();
        assert!(!l.settle(7,&Domain::TenantActor{vm:1,actor:2,incarnation:2},Settlement::Accepted));
        assert!(l.settle(7,&l.destination,Settlement::Accepted));
    }
    #[test] fn wrong_transfer_id_rejected() {
        let l=ledger();
        assert!(!l.settle(8,&l.destination,Settlement::Returned));
        assert!(l.settle(7,&l.destination,Settlement::Returned));
    }
    #[test] fn concurrent_accept_cancel_return_one_winner() {
        let l=ledger();
        std::thread::scope(|s| {
            let a=s.spawn(|| l.settle(7,&l.destination,Settlement::Accepted));
            let b=s.spawn(|| l.settle(7,&l.destination,Settlement::Reclaimed));
            let c=s.spawn(|| l.settle(7,&l.destination,Settlement::Returned));
            let wins=[a.join().unwrap(),b.join().unwrap(),c.join().unwrap()]
                .into_iter().filter(|x| *x).count();
            assert_eq!(wins,1);
        });
        assert!(l.outcome.lock().unwrap().is_some());
    }
}

// In-memory registry; IDs must be allocated uniquely by a trusted authority.
// Terminal entries remain as tombstones; durable retention is not modeled.
use std::collections::BTreeMap;
use std::sync::Arc;
#[derive(Default)]
struct TransferRegistry {
    entries: Mutex<BTreeMap<u64, Arc<MailboxLedger>>>,
}
impl TransferRegistry {
    fn register_committed(&self, id: u64, destination: Domain) -> Option<Arc<MailboxLedger>> {
        use std::collections::btree_map::Entry;
        let mut entries = self.entries.lock().ok()?;
        match entries.entry(id) {
            Entry::Occupied(_) => None,
            Entry::Vacant(v) => {
                let ledger = Arc::new(MailboxLedger {id,destination,outcome:Mutex::new(None)});
                v.insert(Arc::clone(&ledger));
                Some(ledger)
            }
        }
    }
    fn lookup(&self,id:u64) -> Option<Arc<MailboxLedger>> {
        self.entries.lock().ok()?.get(&id).cloned()
    }
}
#[cfg(test)]
mod registry_tests {
    use super::*;
    #[test] fn duplicate_registration_rejects_even_after_settlement() {
        let r=TransferRegistry::default();
        let l=r.register_committed(1,Domain::Actor(2)).unwrap();
        assert!(r.register_committed(1,Domain::Actor(3)).is_none());
        assert!(l.settle(1,&Domain::Actor(2),Settlement::Reclaimed));
        assert!(r.register_committed(1,Domain::Actor(2)).is_none());
        assert!(Arc::ptr_eq(&l,&r.lookup(1).unwrap()));
    }
    #[test] fn concurrent_registration_has_one_winner() {
        let r=TransferRegistry::default();
        std::thread::scope(|s| {
            let a=s.spawn(||r.register_committed(1,Domain::Actor(2)).is_some());
            let b=s.spawn(||r.register_committed(1,Domain::Actor(2)).is_some());
            assert_ne!(a.join().unwrap(),b.join().unwrap());
        });
    }
    #[test] fn lookup_shares_settlement_state() {
        let r=TransferRegistry::default();
        let a=r.register_committed(1,Domain::Actor(2)).unwrap();
        let b=r.lookup(1).unwrap();
        assert!(a.settle(1,&Domain::Actor(2),Settlement::Accepted));
        assert!(!b.settle(1,&Domain::Actor(2),Settlement::Reclaimed));
        assert!(r.lookup(2).is_none());
    }
}
