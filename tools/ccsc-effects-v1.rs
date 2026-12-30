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
        #[test]
        fn receiver_reads_original_payload_after_sender_retirement() {
            let c = Coordinator::default();
            let a = c.start(Domain::Actor(10)).unwrap();
            let b = c.start(Domain::Actor(11)).unwrap();
            let lease = c.backing_probe(&a).unwrap();
            let r = c.allocate(&a, vec![19_u8, 23]).unwrap();
            let t = c.commit(&a, &b.domain, r, &facts()).unwrap();
            assert!(c.stop(&a.domain));
            assert!(c.accept(&b, t));
            {
                let state = c.state.lock().unwrap();
                let item = &state.owned[&(b.domain.clone(), r)];
                assert_eq!(item.value.value.iter().sum::<u8>(), 42);
                assert!(Arc::ptr_eq(&item.value.backing, &lease.upgrade().unwrap()));
                assert_eq!(item.provenance, item.value.backing.provenance);
            }
            assert!(c.stop(&b.domain));
            assert!(lease.upgrade().is_none());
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

// Durable serialized-resource reference. This path owns encoded bytes, not
// native pointers, FFI handles or the live coordinator's in-memory payloads.
// It is a separate deployment profile of the transfer protocol, never a
// second authority over a live ledger. Linux/local filesystem only: require
// an exclusive advisory file lock and trusted storage/control plane.
// A CRC detects accidental damage, NOT malicious tampering or rollback.
// Successful snapshot publication is the linearization point; uncertain I/O
// poisons the handle. Recovery must reopen rather than retry blindly.
mod durable {
    use super::*;
    use std::fs::{self, File, OpenOptions};
    use std::io::{self, Read, Write};
    use std::path::{Path, PathBuf};

    const MAGIC: &[u8;8]=b"CCSCD001";
    const MAX_BYTES: usize=4*1024*1024;
    const MAX_ITEMS: usize=1024;
    // Original D001 writers admitted up to MAX_ITEMS pending plus MAX_ITEMS
    // terminal records. Preserve their recovery envelope while draining.
    const RECOVERY_LIMIT: usize = 2 * MAX_ITEMS;
    const MAX_PAYLOAD: usize=4096;
    fn invalid(msg:&str)->io::Error {io::Error::new(io::ErrorKind::InvalidData,msg)}
    fn denied(msg:&str)->io::Error {io::Error::new(io::ErrorKind::PermissionDenied,msg)}
    type Result<T>=io::Result<T>;

    #[derive(Clone, Debug, PartialEq, Eq)]
    enum Location { Owned(Domain), InFlight(u64) }
    #[derive(Clone, Debug, PartialEq, Eq)]
    struct Resource {
        origin: Domain,
        codec: u64,
        payload: Vec<u8>,
        location: Location,
    }
    #[derive(Clone, Debug, PartialEq, Eq)]
    struct Pending { resource: u64, source: Domain, destination: Domain }
    #[derive(Clone, Debug, PartialEq, Eq)]
    struct State {
        namespace: u64,
        revision: u64,
        resource_seq: u64,
        reclaimed: u64,
        transfer_seq: u64,
        floor: u64,
        resources: BTreeMap<u64,Resource>,
        pending: BTreeMap<u64,Pending>,
        terminal: BTreeMap<u64,Settlement>,
    }
    fn valid_domain(d:&Domain)->bool {
        match d {
            Domain::Actor(_)=>true,
            Domain::TenantActor{vm_epoch,incarnation,..}=>*vm_epoch!=0 && *incarnation!=0,
        }
    }
    impl State {
        fn new(namespace:u64)->Self {
            Self{namespace,revision:0,resource_seq:0,reclaimed:0,transfer_seq:0,floor:0,
                resources:BTreeMap::new(),pending:BTreeMap::new(),terminal:BTreeMap::new()}
        }
        fn validate(&self)->Result<()> {
            if self.namespace==0 || self.floor>self.transfer_seq ||
                self.resources.len()>MAX_ITEMS || self.pending.len()>MAX_ITEMS ||
                self.pending.len()+self.terminal.len()>RECOVERY_LIMIT {
                return Err(invalid("invalid snapshot bounds"));
            }
            if self.reclaimed.checked_add(self.resources.len() as u64)!=Some(self.resource_seq) {
                return Err(invalid("resource conservation"));
            }
            let outstanding=self.transfer_seq-self.floor;
            if outstanding!=(self.pending.len()+self.terminal.len()) as u64 {
                return Err(invalid("missing or duplicated transfer record"));
            }
            for (&id,p) in &self.pending {
                if id<=self.floor || id>self.transfer_seq || self.terminal.contains_key(&id) ||
                    !valid_domain(&p.source) || !valid_domain(&p.destination) ||
                    self.resources.get(&p.resource).map(|r|&r.location)!=Some(&Location::InFlight(id)) {
                    return Err(invalid("invalid pending ownership"));
                }
            }
            if self.terminal.keys().any(|id|*id<=self.floor || *id>self.transfer_seq) {
                return Err(invalid("invalid tombstone"));
            }
            for (&id,r) in &self.resources {
                if id==0 || id>self.resource_seq || r.codec==0 || r.payload.len()>MAX_PAYLOAD ||
                    !valid_domain(&r.origin) { return Err(invalid("invalid resource")); }
                match &r.location {
                    Location::Owned(d) if !valid_domain(d)=>return Err(invalid("invalid owner")),
                    Location::InFlight(t) if self.pending.get(t).map(|p|p.resource)!=Some(id)=>
                        return Err(invalid("orphaned in-flight resource")),
                    _=>{}
                }
            }
            Ok(())
        }
        // Inputs describe already authorized, validated serialization and
        // liveness facts. This never authenticates a guest or accepts pointers.
        // The caller supplies the expected next ID, making lost-ack retry
        // fail closed instead of creating a second logical resource.
        fn allocate(&mut self,id:u64,owner:Domain,codec:u64,payload:Vec<u8>)->Result<()> {
            if self.resource_seq.checked_add(1)!=Some(id) || codec==0 ||
                payload.len()>MAX_PAYLOAD || !valid_domain(&owner) {
                return Err(denied("allocation identity or encoding rejected"));
            }
            self.resources.insert(id,Resource{origin:owner.clone(),codec,payload,location:Location::Owned(owner)});
            self.resource_seq=id; Ok(())
        }
        fn commit(&mut self,id:u64,resource:u64,source:&Domain,destination:&Domain)->Result<()> {
            // Reserve one terminal record for every pending transfer. A
            // full suffix behind an unresolved oldest ID cannot be compacted.
            if self.pending.len()+self.terminal.len()>=MAX_ITEMS {
                return Err(denied("compact the settled prefix before committing"));
            }
            if self.transfer_seq.checked_add(1)!=Some(id) ||
                !valid_domain(source) || !valid_domain(destination) {
                return Err(denied("transfer identity rejected"));
            }
            let r=self.resources.get_mut(&resource).ok_or_else(||denied("unknown resource"))?;
            if r.location!=Location::Owned(source.clone()) {return Err(denied("not source owner"));}
            r.location=Location::InFlight(id);
            self.pending.insert(id,Pending{resource,source:source.clone(),destination:destination.clone()});
            self.transfer_seq=id; Ok(())
        }
        fn settle(&mut self,id:u64,destination:&Domain,outcome:Settlement)->Result<()> {
            let p=self.pending.get(&id).ok_or_else(||denied("unknown or terminal transfer"))?;
            if &p.destination!=destination {return Err(denied("wrong destination incarnation"));}
            let p=self.pending.remove(&id).ok_or_else(||invalid("missing pending"))?;
            match outcome {
                Settlement::Accepted|Settlement::Returned=>{
                    let r=self.resources.get_mut(&p.resource).ok_or_else(||invalid("missing resource"))?;
                    r.location=Location::Owned(if outcome==Settlement::Accepted {p.destination} else {p.source});
                }
                Settlement::Reclaimed=>{
                    self.resources.remove(&p.resource).ok_or_else(||invalid("missing resource"))?;
                    self.reclaimed=self.reclaimed.checked_add(1).ok_or_else(||invalid("counter overflow"))?;
                }
            }
            self.terminal.insert(id,outcome);
            Ok(())
        }
        // A trusted recovery coordinator supplies the complete authoritative
        // live endpoint set (including exact VM and actor incarnations).
        // Uncertain liveness must NOT be represented as death.
        fn reconcile(&mut self,live:&BTreeSet<Domain>)->Result<()> {
            let dead_owned:Vec<_>=self.resources.iter().filter_map(|(&id,r)|match &r.location {
                Location::Owned(d) if !live.contains(d)=>Some(id),_=>None,
            }).collect();
            for id in dead_owned {
                self.resources.remove(&id);
                self.reclaimed=self.reclaimed.checked_add(1).ok_or_else(||invalid("counter overflow"))?;
            }
            let dead_inbox:Vec<_>=self.pending.iter().filter(|(_,p)|!live.contains(&p.destination))
                .map(|(&id,p)|(id,p.destination.clone(),live.contains(&p.source))).collect();
            for (id,d,source_live) in dead_inbox {
                self.settle(id,&d,if source_live {Settlement::Returned} else {Settlement::Reclaimed})?;
            }
            Ok(())
        }
        fn compact(&mut self,through:u64)->Result<()> {
            if through<self.floor || through>self.transfer_seq ||
                self.pending.range(..=through).next().is_some() {
                return Err(denied("cannot compact unresolved transfers"));
            }
            self.terminal.retain(|id,_|*id>through);
            self.floor=through; Ok(())
        }
        fn encode(&self)->Result<Vec<u8>> {
            self.validate()?;
            let mut w=Vec::new();
            w.extend_from_slice(MAGIC);
            for v in [self.namespace,self.revision,self.resource_seq,self.reclaimed,self.transfer_seq,self.floor] {
                put(&mut w,v);
            }
            put(&mut w,self.resources.len() as u64);
            for (&id,r) in &self.resources {
                put(&mut w,id); domain(&mut w,&r.origin); put(&mut w,r.codec);
                match &r.location {
                    Location::Owned(d)=>{w.push(0); domain(&mut w,d);}
                    Location::InFlight(t)=>{w.push(1); put(&mut w,*t);}
                }
                put(&mut w,r.payload.len() as u64); w.extend_from_slice(&r.payload);
            }
            put(&mut w,self.pending.len() as u64);
            for (&id,p) in &self.pending {
                put(&mut w,id); put(&mut w,p.resource); domain(&mut w,&p.source);
                domain(&mut w,&p.destination);
            }
            put(&mut w,self.terminal.len() as u64);
            for (&id,o) in &self.terminal {
                put(&mut w,id); w.push(match o {Settlement::Accepted=>0,Settlement::Returned=>1,Settlement::Reclaimed=>2});
            }
            if w.len()>MAX_BYTES-4 {return Err(invalid("snapshot too large"));}
            let crc=crc32(&w);
            w.extend_from_slice(&crc.to_le_bytes()); Ok(w)
        }
        fn decode(bytes:&[u8])->Result<Self> {
            if bytes.len()<MAGIC.len()+4 || bytes.len()>MAX_BYTES {return Err(invalid("snapshot size"));}
            let (body,tail)=bytes.split_at(bytes.len()-4);
            if crc32(body)!=u32::from_le_bytes(tail.try_into().unwrap()) {return Err(invalid("checksum"));}
            let mut r=Reader(body);
            if r.take(8)?!=MAGIC {return Err(invalid("snapshot version"));}
            let mut s=Self{namespace:r.number()?,revision:r.number()?,resource_seq:r.number()?,
                reclaimed:r.number()?,transfer_seq:r.number()?,floor:r.number()?,
                resources:BTreeMap::new(),pending:BTreeMap::new(),terminal:BTreeMap::new()};
            for _ in 0..r.count(MAX_ITEMS)? {
                let id=r.number()?; let origin=r.domain()?; let codec=r.number()?;
                let location=match r.byte()? {
                    0=>Location::Owned(r.domain()?),1=>Location::InFlight(r.number()?),
                    _=>return Err(invalid("location tag")),
                };
                let len=r.count(MAX_PAYLOAD)?;
                let payload=r.take(len)?.to_vec();
                if s.resources.insert(id,Resource{origin,codec,payload,location}).is_some() {
                    return Err(invalid("duplicate resource"));
                }
            }
            for _ in 0..r.count(MAX_ITEMS)? {
                let id=r.number()?;
                let p=Pending{resource:r.number()?,source:r.domain()?,destination:r.domain()?};
                if s.pending.insert(id,p).is_some() {return Err(invalid("duplicate pending"));}
            }
            for _ in 0..r.count(RECOVERY_LIMIT)? {
                let id=r.number()?;
                let o=match r.byte()? {0=>Settlement::Accepted,1=>Settlement::Returned,2=>Settlement::Reclaimed,
                    _=>return Err(invalid("outcome tag"))};
                if s.terminal.insert(id,o).is_some() {return Err(invalid("duplicate terminal"));}
            }
            if !r.0.is_empty() {return Err(invalid("trailing bytes"));}
            s.validate()?;
            if s.encode()?.as_slice()!=bytes {return Err(invalid("noncanonical snapshot"));}
            Ok(s)
        }
    }

    fn put(w:&mut Vec<u8>,v:u64){w.extend_from_slice(&v.to_le_bytes());}
    fn domain(w:&mut Vec<u8>,d:&Domain){
        match d {
            Domain::Actor(id)=>{w.push(0); put(w,*id);}
            Domain::TenantActor{vm,vm_epoch,actor,incarnation}=>{
                w.push(1); for v in [vm,vm_epoch,actor,incarnation]{put(w,*v);}
            }
        }
    }
    struct Reader<'a>(&'a [u8]);
    impl<'a> Reader<'a>{
        fn take(&mut self,n:usize)->Result<&'a [u8]> {
            if n>self.0.len(){return Err(invalid("truncated snapshot"));}
            let (x,rest)=self.0.split_at(n); self.0=rest; Ok(x)
        }
        fn byte(&mut self)->Result<u8>{Ok(self.take(1)?[0])}
        fn number(&mut self)->Result<u64>{Ok(u64::from_le_bytes(self.take(8)?.try_into().unwrap()))}
        fn count(&mut self,max:usize)->Result<usize>{
            let n=usize::try_from(self.number()?).map_err(|_|invalid("count overflow"))?;
            if n>max {return Err(invalid("count limit"));} Ok(n)
        }
        fn domain(&mut self)->Result<Domain>{
            match self.byte()? {
                0=>Ok(Domain::Actor(self.number()?)),
                1=>Ok(Domain::TenantActor{vm:self.number()?,vm_epoch:self.number()?,
                    actor:self.number()?,incarnation:self.number()?}),
                _=>Err(invalid("domain tag")),
            }
        }
    }
    fn crc32(bytes:&[u8])->u32 {
        let mut crc=!0u32;
        for b in bytes {
            crc^=u32::from(*b);
            for _ in 0..8 {crc=(crc>>1)^(0xedb88320 & (0u32.wrapping_sub(crc&1)));}
        }
        !crc
    }

    #[cfg(test)]
    std::thread_local! {
        static INTERRUPT: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
    }
    #[cfg(test)]
    fn interrupt_at(point: u8) {
        if INTERRUPT.get() == point {
            std::process::exit(80 + i32::from(point));
        }
    }

    struct Store {
        root:PathBuf,
        _lock:File,
        state:State,
        poisoned:bool,
    }
    impl Store {
        fn lock(root:&Path,create:bool)->Result<File>{
            let file=OpenOptions::new().read(true).write(true).create_new(create).open(root.join("writer.lock"))?;
            file.try_lock().map_err(|e|denied(&format!("exclusive writer unavailable: {e}")))?;
            Ok(file)
        }
        fn create(root:&Path,namespace:u64)->Result<Self> {
            let state=State::new(namespace);
            let bytes=state.encode()?;
            // Never implicitly recreate missing or corrupt existing state.
            fs::create_dir(root)?;
            let lock=Self::lock(root,true)?;
            Self::publish(root,&bytes)?;
            let parent=root.parent().filter(|p|!p.as_os_str().is_empty()).unwrap_or(Path::new("."));
            File::open(parent)?.sync_all()?;
            Ok(Self{root:root.to_path_buf(),_lock:lock,state,poisoned:false})
        }
        fn open(root:&Path,namespace:u64)->Result<Self> {
            let lock=Self::lock(root,false)?;
            let mut bytes=Vec::new();
            File::open(root.join("state"))?.take((MAX_BYTES+1) as u64).read_to_end(&mut bytes)?;
            let state=State::decode(&bytes)?;
            if state.namespace!=namespace {return Err(denied("wrong namespace"));}
            // Unpublished temp is never authoritative, even if complete.
            // Delete only after validating published state under the lock.
            match fs::remove_file(root.join("state.next")) {
                Ok(())=>File::open(root)?.sync_all()?,
                Err(e) if e.kind()==io::ErrorKind::NotFound=>{},
                Err(e)=>return Err(e),
            }
            Ok(Self{root:root.to_path_buf(),_lock:lock,state,poisoned:false})
        }
        fn publish(root:&Path,bytes:&[u8])->Result<()>{
            let temp=root.join("state.next");
            let mut file=OpenOptions::new().write(true).create_new(true).open(&temp)?;
            file.write_all(bytes)?;
            file.sync_all()?;
            drop(file);
            #[cfg(test)]
            interrupt_at(1);
            fs::rename(temp,root.join("state"))?;
            #[cfg(test)]
            interrupt_at(2);
            File::open(root)?.sync_all()?;
            #[cfg(test)]
            interrupt_at(3);
            Ok(())
        }
        fn inspect(&self)->Result<&State>{
            if self.poisoned {Err(denied("uncertain publication: reopen required"))} else {Ok(&self.state)}
        }
        fn transact(&mut self,op:impl FnOnce(&mut State)->Result<()>)->Result<()>{
            let mut next=self.inspect()?.clone();
            op(&mut next)?;
            next.revision=next.revision.checked_add(1).ok_or_else(||invalid("revision overflow"))?;
            let bytes=next.encode()?;
            // Any write/sync/rename failure is ambiguous to a caller. Refuse
            // further mutations and observations until recovery under lock.
            self.poisoned=true;
            Self::publish(&self.root,&bytes)?;
            self.state=next;
            self.poisoned=false;
            Ok(())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use std::sync::atomic::{AtomicU64,Ordering};
        struct Scratch(PathBuf);
        impl Scratch{
            fn new()->Self{
                static NEXT:AtomicU64=AtomicU64::new(0);
                Self(std::env::temp_dir().join(format!("ccsc-durable-{}-{}",std::process::id(),NEXT.fetch_add(1,Ordering::Relaxed))))
            }
        }
        impl Drop for Scratch {fn drop(&mut self){let _=fs::remove_dir_all(&self.0);}}
        fn a()->Domain{Domain::Actor(1)}
        fn b()->Domain{Domain::TenantActor{vm:1,vm_epoch:2,actor:3,incarnation:4}}
        fn committed(root:&Path)->Store{
            let mut s=Store::create(root,99).unwrap();
            s.transact(|m|m.allocate(1,a(),7,vec![1,2,3])).unwrap();
            s.transact(|m|m.commit(1,1,&a(),&b())).unwrap(); s
        }
        #[test]
        fn full_suffix_reserves_room_for_oldest_pending_settlement() {
            let mut s = State::new(99);
            s.allocate(1, a(), 7, vec![1]).unwrap();
            s.allocate(2, a(), 7, vec![2]).unwrap();
            s.commit(1, 1, &a(), &b()).unwrap();
            let limit = MAX_ITEMS as u64;
            for id in 2..=limit {
                s.commit(id, 2, &a(), &b()).unwrap();
                s.settle(id, &b(), Settlement::Returned).unwrap();
            }
            let before = s.clone();
            assert!(s.compact(limit).is_err());
            assert!(s.commit(limit + 1, 2, &a(), &b()).is_err());
            assert_eq!(s, before);
            s.settle(1, &b(), Settlement::Accepted).unwrap();
            let mut recovered = State::decode(&s.encode().unwrap()).unwrap();
            recovered.compact(limit).unwrap();
            recovered.commit(limit + 1, 2, &a(), &b()).unwrap();
            recovered.validate().unwrap();
        }

        #[test]
        fn legacy_full_suffix_can_settle_and_compact_after_upgrade() {
            // A D001 snapshot produced before admission reserved terminal
            // capacity. Its oldest ID is pending behind a full terminal set.
            let mut s = State::new(99);
            s.allocate(1, a(), 7, vec![1]).unwrap();
            s.commit(1, 1, &a(), &b()).unwrap();
            s.transfer_seq = MAX_ITEMS as u64 + 1;
            for id in 2..=s.transfer_seq {
                s.terminal.insert(id, Settlement::Returned);
            }
            let mut recovering = State::decode(&s.encode().unwrap()).unwrap();
            recovering.settle(1, &b(), Settlement::Returned).unwrap();
            let mut drained = State::decode(&recovering.encode().unwrap()).unwrap();
            drained.compact(s.transfer_seq).unwrap();
            drained.commit(s.transfer_seq + 1, 1, &a(), &b()).unwrap();
            drained.validate().unwrap();
        }

        #[test]
        fn writer_exit_during_publication() {
            // Only the spawned child enables interruption. Exit bypasses
            // Rust destructors and leaves lock release to the operating system.
            if let (Ok(root), Ok(point)) = (
                std::env::var("CCSC_CHILD_STORE"),
                std::env::var("CCSC_CHILD_POINT"),
            ) {
                let mut store = Store::open(Path::new(&root), 99).unwrap();
                INTERRUPT.set(point.parse().unwrap());
                store.transact(|s| s.settle(1, &b(), Settlement::Accepted)).unwrap();
                panic!("missed interruption point");
            }
            for point in 1..=3 {
                let d = Scratch::new();
                drop(committed(&d.0));
                let status = std::process::Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", "durable::tests::writer_exit_during_publication"])
                    .env("CCSC_CHILD_STORE", &d.0)
                    .env("CCSC_CHILD_POINT", point.to_string())
                    .status().unwrap();
                assert_eq!(status.code(), Some(80 + point));
                let mut store = Store::open(&d.0, 99).unwrap();
                let snap = store.inspect().unwrap();
                assert_eq!(snap.resources.len(), 1);
                assert_eq!(snap.resources[&1].payload, vec![1, 2, 3]);
                assert_eq!(snap.revision, if point == 1 { 2 } else { 3 });
                if point == 1 {
                    assert_eq!(snap.resources[&1].location, Location::InFlight(1));
                    store.transact(|s| s.settle(1, &b(), Settlement::Accepted)).unwrap();
                }
                assert_eq!(store.inspect().unwrap().resources[&1].location, Location::Owned(b()));
                assert!(store.transact(|s| s.settle(1, &b(), Settlement::Returned)).is_err());
            }
        }

        #[test] fn reopen_pending_and_settle_without_duplicating_payload(){
            let d=Scratch::new();
            drop(committed(&d.0));
            let mut s=Store::open(&d.0,99).unwrap();
            assert_eq!(s.inspect().unwrap().resources[&1].location,Location::InFlight(1));
            s.transact(|m|m.settle(1,&b(),Settlement::Accepted)).unwrap();
            drop(s);
            let mut s=Store::open(&d.0,99).unwrap();
            assert_eq!(s.inspect().unwrap().resources[&1].location,Location::Owned(b()));
            assert_eq!(s.inspect().unwrap().resources[&1].payload,vec![1,2,3]);
            assert_eq!(s.inspect().unwrap().resources[&1].origin,a());
            assert_eq!(s.inspect().unwrap().terminal[&1],Settlement::Accepted);
            assert!(s.transact(|m|m.settle(1,&b(),Settlement::Returned)).is_err());
            assert!(s.transact(|m|m.commit(1,1,&b(),&a())).is_err());
        }
        #[test] fn complete_unpublished_snapshot_is_not_recovered_as_committed(){
            let d=Scratch::new();
            let s=committed(&d.0);
            let mut next=s.inspect().unwrap().clone();
            next.settle(1,&b(),Settlement::Accepted).unwrap();
            next.revision+=1;
            let mut f=File::create(d.0.join("state.next")).unwrap();
            f.write_all(&next.encode().unwrap()).unwrap(); f.sync_all().unwrap(); drop(f);
            drop(s);
            let s=Store::open(&d.0,99).unwrap();
            assert_eq!(s.inspect().unwrap().resources[&1].location,Location::InFlight(1));
            assert!(!d.0.join("state.next").exists());
        }
        #[test] fn torn_temp_is_discarded_but_corrupt_published_state_fails_closed(){
            let d=Scratch::new();
            drop(committed(&d.0));
            fs::write(d.0.join("state.next"),b"torn").unwrap();
            drop(Store::open(&d.0,99).unwrap());
            let path=d.0.join("state");
            let mut bytes=fs::read(&path).unwrap(); bytes[9]^=1;
            fs::write(path,bytes).unwrap();
            assert!(Store::open(&d.0,99).is_err());
            assert!(Store::create(&d.0,99).is_err());
        }
        #[test] fn lost_ack_replay_and_compaction_remain_fenced_after_reopen(){
            let d=Scratch::new();
            let mut s=committed(&d.0);
            assert!(s.transact(|m|m.compact(1)).is_err());
            s.transact(|m|m.settle(1,&b(),Settlement::Returned)).unwrap();
            s.transact(|m|m.compact(1)).unwrap();
            drop(s);
            let mut s=Store::open(&d.0,99).unwrap();
            assert_eq!(s.inspect().unwrap().floor,1);
            assert!(s.transact(|m|m.allocate(1,a(),7,vec![9])).is_err());
            assert!(s.transact(|m|m.commit(1,1,&a(),&b())).is_err());
            assert!(s.transact(|m|m.settle(1,&b(),Settlement::Accepted)).is_err());
            s.transact(|m|m.commit(2,1,&a(),&b())).unwrap();
            assert_eq!(s.inspect().unwrap().transfer_seq,2);
        }
        #[test] fn recovery_fences_stale_vm_and_returns_to_live_source(){
            let d=Scratch::new();
            drop(committed(&d.0));
            let mut s=Store::open(&d.0,99).unwrap();
            let fresh=Domain::TenantActor{vm:1,vm_epoch:3,actor:3,incarnation:4};
            assert!(s.transact(|m|m.settle(1,&fresh,Settlement::Accepted)).is_err());
            s.transact(|m|m.reconcile(&[a(),fresh].into_iter().collect())).unwrap();
            assert_eq!(s.inspect().unwrap().terminal[&1],Settlement::Returned);
            assert_eq!(s.inspect().unwrap().resources[&1].location,Location::Owned(a()));
        }
        #[test] fn recovery_reclaims_both_dead_and_conserves_count_across_restarts(){
            let d=Scratch::new();
            let mut s=committed(&d.0);
            s.transact(|m|m.reconcile(&BTreeSet::new())).unwrap();
            drop(s);
            let mut s=Store::open(&d.0,99).unwrap();
            s.transact(|m|m.reconcile(&BTreeSet::new())).unwrap();
            assert_eq!(s.inspect().unwrap().reclaimed,1);
            assert_eq!(s.inspect().unwrap().resources.len(),0);
            assert_eq!(s.inspect().unwrap().terminal[&1],Settlement::Reclaimed);
        }
        #[test] fn same_store_second_writer_and_wrong_namespace_reject(){
            let d=Scratch::new();
            let s=committed(&d.0);
            assert!(Store::open(&d.0,99).is_err());
            drop(s);
            assert!(Store::open(&d.0,100).is_err());
            assert!(Store::open(&d.0,99).is_ok());
        }
        #[test] fn failed_publication_poisons_handle_until_reopen(){
            let d=Scratch::new();
            let mut s=committed(&d.0);
            fs::write(d.0.join("state.next"),b"collision").unwrap();
            assert!(s.transact(|m|m.settle(1,&b(),Settlement::Accepted)).is_err());
            assert!(s.inspect().is_err());
            assert!(s.transact(|m|m.settle(1,&b(),Settlement::Returned)).is_err());
            drop(s);
            let s=Store::open(&d.0,99).unwrap();
            assert_eq!(s.inspect().unwrap().resources[&1].location,Location::InFlight(1));
        }
        #[test] fn serialize_validate_reject_inconsistent_or_unbounded_snapshot(){
            let mut s=State::new(99);
            s.allocate(1,a(),7,vec![1]).unwrap();
            s.commit(1,1,&a(),&b()).unwrap();
            let bytes=s.encode().unwrap();
            assert_eq!(State::decode(&bytes).unwrap(),s);
            for n in 0..bytes.len(){assert!(State::decode(&bytes[..n]).is_err());}
            let mut forged=s.clone(); forged.pending.clear(); assert!(forged.encode().is_err());
            let mut forged=s.clone(); forged.reclaimed=1; assert!(forged.encode().is_err());
            let mut forged=s.clone(); forged.resources.get_mut(&1).unwrap().payload=vec![0;MAX_PAYLOAD+1];
            assert!(forged.encode().is_err());
        }
        // Bounded transition exploration, not a machine-checked unbounded
        // theorem or proof of filesystem/hardware crash guarantees.
        #[test] fn bounded_resource_conservation_and_replay_exploration(){
            fn explore(s:State,depth:u8,visited:&mut usize){
                s.validate().unwrap();
                assert_eq!(State::decode(&s.encode().unwrap()).unwrap(),s);
                *visited+=1;
                if depth==0{return;}
                let mut nexts=Vec::new();
                for owner in [a(),b()] {
                    let mut n=s.clone();
                    if n.allocate(s.resource_seq+1,owner.clone(),7,vec![1]).is_ok(){nexts.push(n);}
                    for &rid in s.resources.keys(){
                        for dest in [a(),b()] {
                            let mut n=s.clone();
                            if n.commit(s.transfer_seq+1,rid,&owner,&dest).is_ok(){nexts.push(n);}
                        }
                    }
                }
                for (&id,p) in &s.pending {
                    for outcome in [Settlement::Accepted,Settlement::Returned,Settlement::Reclaimed] {
                        let mut n=s.clone();
                        n.settle(id,&p.destination,outcome).unwrap();
                        assert!(n.settle(id,&p.destination,outcome).is_err());
                        nexts.push(n);
                    }
                }
                let mut n=s.clone();
                if n.compact(s.transfer_seq).is_ok(){
                    assert!(n.commit(s.transfer_seq,1,&a(),&b()).is_err());
                    nexts.push(n);
                }
                for live in [BTreeSet::new(),[a()].into_iter().collect(),[b()].into_iter().collect()] {
                    let mut n=s.clone(); n.reconcile(&live).unwrap(); nexts.push(n);
                }
                for n in nexts {explore(n,depth-1,visited);}
            }
            let mut visited=0;
            explore(State::new(99),4,&mut visited);
            assert!(visited>100);
        }
    }
}
