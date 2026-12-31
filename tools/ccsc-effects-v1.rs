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
 #[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
 enum Domain { Actor(u64), TenantActor { vm: u64, vm_epoch: u64, actor: u64, incarnation: u64 } }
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
         b.domain = Some(Domain::TenantActor {vm:1,vm_epoch:1,actor:1,incarnation:1});
         let mut a = b.clone();
         a.domain = Some(Domain::TenantActor {vm:1,vm_epoch:1,actor:1,incarnation:2});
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
        let guest=Domain::TenantActor {vm:1,vm_epoch:1,actor:1,incarnation:1};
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
#[derive(Clone, Debug, PartialEq, Eq)]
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

    // Low-level claim is private to the reference. Lifecycle callers must
    // hold the coordinator lock across authorization, liveness and delivery.
    fn claim(&self, id: u64, destination: &Domain, outcome: Settlement)
        -> Option<OwnedResource<T>>
    {
        if id != self.id || destination != &self.destination { return None; }
        let mut state = self.state.lock().ok()?;
        if !matches!(&*state, MailboxState::InFlight(_)) { return None; }
        match std::mem::replace(&mut *state, MailboxState::Terminal(outcome)) {
            MailboxState::InFlight(resource) => Some(resource),
            MailboxState::Terminal(_) => unreachable!("checked under the same lock"),
        }
    }

    fn settle(&self, id: u64, destination: &Domain, outcome: Settlement)
        -> Option<SettlementResult<T>>
    {
        let resource = self.claim(id, destination, outcome)?;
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

// IDs are strictly increasing, allocated by the trusted coordinator.
// High-water mark survives compaction in memory; durable fencing is separate.
struct RegistryState<T> {
    high_water: u64,
    entries: BTreeMap<u64, Arc<MailboxLedger<T>>>,
}
struct TransferRegistry<T> {
    state: Mutex<RegistryState<T>>,
}

impl<T> Default for TransferRegistry<T> {
    fn default() -> Self {
        Self { state: Mutex::new(RegistryState { high_water: 0, entries: BTreeMap::new() }) }
    }
}

impl<T> TransferRegistry<T> {
    fn register_committed(&self, id: u64, source: Domain, destination: Domain,
                          resource: OwnedResource<T>)
        -> Result<Arc<MailboxLedger<T>>, OwnedResource<T>>
    {
        let Ok(mut state) = self.state.lock() else { return Err(resource); };
        if id <= state.high_water { return Err(resource); }
        let ledger = Arc::new(MailboxLedger::new(id, source, destination, resource));
        state.entries.insert(id, Arc::clone(&ledger));
        state.high_water = id;
        Ok(ledger)
    }
    fn lookup(&self, id: u64) -> Option<Arc<MailboxLedger<T>>> {
        self.state.lock().ok()?.entries.get(&id).cloned()
    }
    fn snapshot(&self) -> Option<Vec<Arc<MailboxLedger<T>>>> {
        Some(self.state.lock().ok()?.entries.values().cloned().collect())
    }
    // Only terminal entries can be removed. A reclaimed terminal entry is
    // a claim, not proof of durable destructor completion.
    fn compact_through(&self, through: u64) -> bool {
        let Ok(mut state) = self.state.lock() else { return false; };
        if through > state.high_water ||
            state.entries.range(..=through).any(|(_, ledger)| ledger.outcome().is_none()) {
            return false;
        }
        state.entries.retain(|id, _| *id > through);
        true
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
    fn guest() -> Domain { Domain::TenantActor {vm:1,vm_epoch:1,actor:2, incarnation:3} }
    fn ledger() -> MailboxLedger<()> {
        MailboxLedger::new(7, Domain::Actor(1), guest(), resource(()))
    }
    #[test] fn stale_incarnation_rejected() {
        let l=ledger();
        assert!(l.settle(7,&Domain::TenantActor {vm:1,vm_epoch:1,actor:2,incarnation:2},Settlement::Accepted).is_none());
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
    fn guest() -> Domain { Domain::TenantActor {vm:1,vm_epoch:1,actor:2, incarnation:3} }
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

// Lifecycle coordinator: single reference lock orders admission, retirement,
// claims and installation in the next owner's inventory. It is not a proposed
// production global lock. Raw ledgers are never returned to actor callers.
mod lifecycle {
    use super::*;
    use std::sync::Weak;

    // Opaque, process-local identity, minted only by the trusted control
    // plane. Numeric domain IDs alone never authenticate a principal.
    #[derive(Clone)]
    struct Principal { domain: Domain, seal: Arc<()> }

    #[derive(Debug)]
    struct Backing { provenance: AllocatorProvenance }
    struct ActorSlot { seal: Arc<()>, backing: Arc<Backing> }

    // Payload drops before the backing lease. This models detachable backing,
    // not a guest pointer or an actual allocator. Private non-detachable
    // memory requires relocation/validated codec before admitting transfer.
    struct Leased<T> { id: u64, value: T, backing: Arc<Backing> }
    type Resource<T> = OwnedResource<Leased<T>>;

    struct State<T> {
        live: BTreeMap<Domain, ActorSlot>,
        seen_hosts: BTreeSet<u64>,
        vm_last: BTreeMap<u64, u64>,
        vm_live: BTreeMap<u64, u64>,
        guest_last: BTreeMap<(u64,u64,u64),u64>,
        owned: BTreeMap<(Domain,u64),Resource<T>>,
        transfers: TransferRegistry<Leased<T>>,
        resource_seq: u64,
        transfer_seq: u64,
    }
    struct Coordinator<T> { state: Mutex<State<T>> }

    impl<T> Default for Coordinator<T> {
        fn default() -> Self {
            Self { state: Mutex::new(State {
                live: BTreeMap::new(), seen_hosts: BTreeSet::new(),
                vm_last: BTreeMap::new(), vm_live: BTreeMap::new(),
                guest_last: BTreeMap::new(), owned: BTreeMap::new(),
                transfers: TransferRegistry::default(), resource_seq: 0, transfer_seq: 0,
            }) }
        }
    }
    impl<T> State<T> {
        fn authentic(&self, p: &Principal) -> bool {
            self.live.get(&p.domain).is_some_and(|slot| Arc::ptr_eq(&slot.seal,&p.seal))
        }
        fn install(&mut self, owner: Domain, resource: Resource<T>) {
            let key=(owner,resource.value.id);
            assert!(!self.owned.contains_key(&key), "resource duplicated");
            self.owned.insert(key,resource);
        }
        fn dispose(&mut self, ledger: &MailboxLedger<Leased<T>>, outcome: Settlement,
                   retired: &mut Vec<Resource<T>>) -> bool {
            let Some(resource)=ledger.claim(ledger.id,&ledger.destination,outcome) else { return false; };
            match outcome {
                Settlement::Accepted => self.install(ledger.destination.clone(),resource),
                Settlement::Returned => self.install(ledger.source.clone(),resource),
                Settlement::Reclaimed => retired.push(resource),
            }
            true
        }
        fn retire_domains(&mut self, dead: &BTreeSet<Domain>, retired: &mut Vec<Resource<T>>) {
            // Revoke ALL endpoints first. VM teardown must not return a
            // payload to another actor in the same dying VM.
            self.live.retain(|d,_| !dead.contains(d));
            let keys: Vec<_>=self.owned.keys().filter(|(d,_)|dead.contains(d)).cloned().collect();
            for key in keys { retired.push(self.owned.remove(&key).unwrap()); }
            for ledger in self.transfers.snapshot().expect("private registry") {
                if dead.contains(&ledger.destination) {
                    let outcome=if self.live.contains_key(&ledger.source) {
                        Settlement::Returned
                    } else { Settlement::Reclaimed };
                    self.dispose(&ledger,outcome,retired);
                }
                // Sender death by itself does NOT revoke a committed outbound
                // move. Mailbox retains the lease until accept or reclaim.
            }
        }
    }
    impl<T> Coordinator<T> {
        // These administrative entry points are host-only. No guest-facing
        // authorization of supervisor operations is implemented here.
        fn start_vm(&self, vm: u64, epoch: u64) -> bool {
            let Ok(mut s)=self.state.lock() else { return false; };
            if epoch==0 || s.vm_live.contains_key(&vm) ||
                s.vm_last.get(&vm).is_some_and(|last|epoch<=*last) { return false; }
            s.vm_last.insert(vm,epoch);
            s.vm_live.insert(vm,epoch);
            true
        }
        fn start(&self, domain: Domain) -> Option<Principal> {
            let mut s=self.state.lock().ok()?;
            match &domain {
                Domain::Actor(id) => {
                    if !s.seen_hosts.insert(*id) { return None; }
                }
                Domain::TenantActor {vm,vm_epoch,actor,incarnation} => {
                    if s.vm_live.get(vm)!=Some(vm_epoch) || *incarnation==0 { return None; }
                    if s.live.keys().any(|d| matches!(d,
                        Domain::TenantActor{vm:v,vm_epoch:e,actor:a,..}
                        if v==vm && e==vm_epoch && a==actor)) { return None; }
                    let key=(*vm,*vm_epoch,*actor);
                    if s.guest_last.get(&key).is_some_and(|last|incarnation<=last) { return None; }
                    s.guest_last.insert(key,*incarnation);
                }
            }
            let seal=Arc::new(());
            let backing=Arc::new(Backing {provenance:AllocatorProvenance {
                domain:domain.clone(),allocator_id:1,generation:1,
            }});
            s.live.insert(domain.clone(),ActorSlot {seal:seal.clone(),backing});
            Some(Principal {domain,seal})
        }
        // Ownership is installed in the authenticated actor inventory.
        fn allocate(&self, p: &Principal, value: T) -> Result<u64,T> {
            let Ok(mut s)=self.state.lock() else { return Err(value); };
            if !s.authentic(p) { return Err(value); }
            let Some(id)=s.resource_seq.checked_add(1) else { return Err(value); };
            let backing=s.live[&p.domain].backing.clone();
            let provenance=backing.provenance.clone();
            s.resource_seq=id;
            s.install(p.domain.clone(),OwnedResource {
                provenance,value:Leased{id,value,backing},
            });
            Ok(id)
        }
        // Facts are verified by host/compiler before this call. Never accept
        // guest-supplied booleans as proof of representation or capabilities.
        fn commit(&self,p:&Principal,to:&Domain,resource_id:u64,facts:&TransferFacts) -> Option<u64> {
            let mut s=self.state.lock().ok()?;
            if !s.authentic(p) || !s.live.contains_key(to) ||
                !admit_transfer(&p.domain,to,TransferMode::Move,facts) { return None; }
            let id=s.transfer_seq.checked_add(1)?;
            let resource=s.owned.remove(&(p.domain.clone(),resource_id))?;
            match s.transfers.register_committed(id,p.domain.clone(),to.clone(),resource) {
                Ok(_) => { s.transfer_seq=id; Some(id) }
                Err(resource) => { s.install(p.domain.clone(),resource); None }
            }
        }
        fn accept(&self,p:&Principal,id:u64) -> bool {
            let Ok(mut s)=self.state.lock() else { return false; };
            if !s.authentic(p) { return false; }
            let Some(l)=s.transfers.lookup(id) else { return false; };
            if l.destination!=p.domain { return false; }
            s.dispose(&l,Settlement::Accepted,&mut Vec::new())
        }
        fn cancel(&self,p:&Principal,id:u64) -> bool {
            let Ok(mut s)=self.state.lock() else { return false; };
            if !s.authentic(p) { return false; }
            let Some(l)=s.transfers.lookup(id) else { return false; };
            if l.source!=p.domain { return false; }
            s.dispose(&l,Settlement::Returned,&mut Vec::new())
        }
        fn stop(&self,domain:&Domain) -> bool {
            let retired={
                let Ok(mut s)=self.state.lock() else { return false; };
                if !s.live.contains_key(domain) { return false; }
                let mut retired=Vec::new();
                s.retire_domains(&[domain.clone()].into_iter().collect(),&mut retired);
                retired
            };
            drop(retired); // never run user destructors while holding state
            true
        }
        fn stop_vm(&self,vm:u64,epoch:u64) -> bool {
            let retired={
                let Ok(mut s)=self.state.lock() else { return false; };
                if s.vm_live.get(&vm)!=Some(&epoch) { return false; }
                s.vm_live.remove(&vm);
                let dead: BTreeSet<_>=s.live.keys().filter(|d| matches!(d,
                    Domain::TenantActor{vm:v,vm_epoch:e,..} if *v==vm && *e==epoch
                )).cloned().collect();
                let mut retired=Vec::new();
                s.retire_domains(&dead,&mut retired);
                retired
            };
            drop(retired);
            true
        }
        fn owns(&self,p:&Principal,id:u64) -> bool {
            self.state.lock().ok().is_some_and(|s|s.authentic(p) && s.owned.contains_key(&(p.domain.clone(),id)))
        }
        fn outcome(&self,id:u64) -> Option<Settlement> {
            self.state.lock().ok()?.transfers.lookup(id)?.outcome()
        }
        fn backing_probe(&self,p:&Principal) -> Option<Weak<Backing>> {
            let s=self.state.lock().ok()?;
            if !s.authentic(p) { return None; }
            Some(Arc::downgrade(&s.live.get(&p.domain)?.backing))
        }
        fn compact_through(&self,id:u64) -> bool {
            self.state.lock().ok().is_some_and(|s|s.transfers.compact_through(id))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::atomic::{AtomicUsize,Ordering};
        #[derive(Debug)]
        struct Spy(Arc<AtomicUsize>);
        impl Drop for Spy { fn drop(&mut self) {self.0.fetch_add(1,Ordering::SeqCst);} }
        fn facts()->TransferFacts {
            TransferFacts{live:true,exclusive_owner:true,live_loans:false,writer:false,
                independent_backing:true,transferable_graph:true,validated_representation:true,
                authorized_boundary:true}
        }
        fn guest(epoch:u64,actor:u64,incarnation:u64)->Domain {
            Domain::TenantActor{vm:1,vm_epoch:epoch,actor,incarnation}
        }
        #[test] fn sender_death_retains_backing_through_accept_and_forward() {
            let c=Coordinator::default();
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let d=c.start(Domain::Actor(3)).unwrap();
            let probe=c.backing_probe(&a).unwrap();
            let count=Arc::new(AtomicUsize::new(0));
            let r=c.allocate(&a,Spy(count.clone())).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(!c.owns(&a,r));
            assert!(c.stop(&a.domain));
            assert!(probe.upgrade().is_some());
            assert!(c.accept(&b,t));
            assert!(c.owns(&b,r));
            let t2=c.commit(&b,&d.domain,r,&facts()).unwrap();
            assert!(c.accept(&d,t2));
            assert!(c.stop(&b.domain));
            assert!(probe.upgrade().is_some());
            assert_eq!(count.load(Ordering::SeqCst),0);
            assert!(c.stop(&d.domain));
            assert!(probe.upgrade().is_none());
            assert_eq!(count.load(Ordering::SeqCst),1);
        }
        #[test] fn receiver_death_returns_to_live_sender() {
            let c=Coordinator::default();
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let r=c.allocate(&a,7).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(c.stop(&b.domain));
            assert_eq!(c.outcome(t),Some(Settlement::Returned));
            assert!(c.owns(&a,r));
            assert!(!c.accept(&b,t));
        }
        #[test] fn both_dead_reclaim_once_and_release_backing() {
            let c=Coordinator::default();
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let count=Arc::new(AtomicUsize::new(0));
            let probe=c.backing_probe(&a).unwrap();
            let r=c.allocate(&a,Spy(count.clone())).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(c.stop(&a.domain));
            assert!(c.stop(&b.domain));
            assert_eq!(c.outcome(t),Some(Settlement::Reclaimed));
            assert!(!c.stop(&b.domain));
            assert_eq!(count.load(Ordering::SeqCst),1);
            assert!(probe.upgrade().is_none());
        }
        #[test] fn vm_teardown_retires_all_before_settlement_and_fences_restart() {
            let c=Coordinator::default();
            assert!(c.start_vm(1,1));
            let a=c.start(guest(1,1,1)).unwrap();
            let b=c.start(guest(1,2,1)).unwrap();
            let probe=c.backing_probe(&a).unwrap();
            let count=Arc::new(AtomicUsize::new(0));
            let r=c.allocate(&a,Spy(count.clone())).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(c.stop_vm(1,1));
            assert_eq!(c.outcome(t),Some(Settlement::Reclaimed));
            assert_eq!(count.load(Ordering::SeqCst),1);
            assert!(probe.upgrade().is_none());
            assert!(!c.start_vm(1,1));
            assert!(c.start_vm(1,2));
            let fresh=c.start(guest(2,2,1)).unwrap();
            assert!(!c.accept(&b,t));
            assert!(!c.accept(&fresh,t));
            assert!(!c.stop_vm(1,1));
            assert!(c.allocate(&fresh,Spy(count.clone())).is_ok());
        }
        #[test] fn vm_sender_teardown_retains_detachable_backing_until_host_retires() {
            let c=Coordinator::default();
            assert!(c.start_vm(1,1));
            let a=c.start(guest(1,1,1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let count=Arc::new(AtomicUsize::new(0));
            let probe=c.backing_probe(&a).unwrap();
            let r=c.allocate(&a,Spy(count.clone())).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(c.stop_vm(1,1));
            assert!(probe.upgrade().is_some());
            assert!(c.accept(&b,t));
            assert!(c.stop(&b.domain));
            assert_eq!(count.load(Ordering::SeqCst),1);
            assert!(probe.upgrade().is_none());
        }
        #[test] fn forged_and_wrong_coordinator_principals_cannot_settle() {
            let c=Coordinator::default();
            let other:Coordinator<i32>=Coordinator::default();
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let foreign=other.start(Domain::Actor(2)).unwrap();
            let forged=Principal {domain:b.domain.clone(), seal:Arc::new(())};
            let r=c.allocate(&a,7).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(!c.accept(&forged,t));
            assert!(!c.accept(&foreign,t));
            assert!(!c.accept(&a,t));
            assert!(!c.cancel(&b,t));
            assert!(c.accept(&b,t));
        }
        #[test] fn actor_incarnation_is_monotonic_and_revoke_is_exact() {
            let c:Coordinator<i32>=Coordinator::default();
            assert!(c.start_vm(1,1));
            let a=c.start(guest(1,1,2)).unwrap();
            assert!(c.start(guest(1,1,3)).is_none());
            assert!(c.stop(&a.domain));
            assert!(c.start(guest(1,1,1)).is_none());
            assert!(c.start(guest(1,1,2)).is_none());
            let b=c.start(guest(1,1,3)).unwrap();
            assert!(!c.stop(&a.domain));
            assert!(c.allocate(&a,8).is_err());
            assert!(c.allocate(&b,8).is_ok());
        }
        #[test] fn unauthorized_boundary_or_live_loan_preserves_owner() {
            let c=Coordinator::default();
            assert!(c.start_vm(1,1));
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(guest(1,1,1)).unwrap();
            let r=c.allocate(&a,7).unwrap();
            let mut f=facts(); f.authorized_boundary=false;
            assert!(c.commit(&a,&b.domain,r,&f).is_none());
            f.authorized_boundary=true; f.live_loans=true;
            assert!(c.commit(&a,&b.domain,r,&f).is_none());
            assert!(c.owns(&a,r));
        }
        #[test] fn compact_never_removes_pending_or_reuses_transfer_id() {
            let c=Coordinator::default();
            let a=c.start(Domain::Actor(1)).unwrap();
            let b=c.start(Domain::Actor(2)).unwrap();
            let r=c.allocate(&a,7).unwrap();
            let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(!c.compact_through(t));
            assert!(c.cancel(&a,t));
            assert!(c.compact_through(t));
            assert!(!c.accept(&b,t));
            let t2=c.commit(&a,&b.domain,r,&facts()).unwrap();
            assert!(t2>t);
            assert!(c.accept(&b,t2));
            assert!(!c.cancel(&a,t));
        }
        #[test] fn accept_racing_receiver_retirement_conserves_resource() {
            for _ in 0..32 {
                let c=Coordinator::default();
                let a=c.start(Domain::Actor(1)).unwrap();
                let b=c.start(Domain::Actor(2)).unwrap();
                let count=Arc::new(AtomicUsize::new(0));
                let r=c.allocate(&a,Spy(count.clone())).unwrap();
                let t=c.commit(&a,&b.domain,r,&facts()).unwrap();
                std::thread::scope(|scope| {
                    let accept=scope.spawn(||c.accept(&b,t));
                    let stop=scope.spawn(||c.stop(&b.domain));
                    let accepted=accept.join().unwrap();
                    assert!(stop.join().unwrap());
                    assert_eq!(c.owns(&a,r),!accepted);
                    assert_eq!(count.load(Ordering::SeqCst),usize::from(accepted));
                });
                assert!(c.stop(&a.domain));
                assert_eq!(count.load(Ordering::SeqCst),1);
            }
        }
    }
}
