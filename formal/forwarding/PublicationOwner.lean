/- Abstract single-owner publication transition. Epochs are natural numbers
   representing fresh snapshot identities, not JavaScript object identities.
   Trusted immutable payloads and successful validation are assumptions.
   This is not a concurrent production MIR refinement theorem. -/
namespace AttoForwardingOwner

structure Snapshot (C : Type) where
  owner : Nat
  epoch : Nat
  payload : C

structure Proposal (C : Type) where
  owner : Nat
  epoch : Nat
  candidate : C

-- A known ticket is consumed even when stale. A foreign ticket is absent
-- from the owner's pending table; the model represents that as none.
def commit {C : Type} (s : Snapshot C) (ticket : Option (Proposal C)) :
    Snapshot C × Option (Proposal C) :=
  match ticket with
  | none => (s, none)
  | some p =>
      if p.owner = s.owner ∧ p.epoch = s.epoch then
        (⟨s.owner, s.epoch + 1, p.candidate⟩, none)
      else (s, none)

theorem unknown_preserves {C : Type} (s : Snapshot C) :
    commit s none = (s, none) := rfl

theorem stale_preserves {C : Type} (s : Snapshot C) (p : Proposal C)
    (h : p.epoch ≠ s.epoch) :
    commit s (some p) = (s, none) := by
  simp [commit, h]

theorem foreign_preserves {C : Type} (s : Snapshot C) (p : Proposal C)
    (h : p.owner ≠ s.owner) :
    commit s (some p) = (s, none) := by
  simp [commit, h]

theorem valid_advances {C : Type} (s : Snapshot C) (p : Proposal C)
    (ho : p.owner = s.owner) (he : p.epoch = s.epoch) :
    commit s (some p) = (⟨s.owner, s.epoch + 1, p.candidate⟩, none) := by
  simp [commit, ho, he]

theorem consumes {C : Type} (s : Snapshot C) (ticket : Option (Proposal C)) :
    (commit s ticket).2 = none := by
  cases ticket with
  | none => rfl
  | some p =>
    simp only [commit]
    split <;> rfl

theorem replay_preserves {C : Type} (s : Snapshot C) (ticket : Option (Proposal C)) :
    commit (commit s ticket).1 (commit s ticket).2 = ((commit s ticket).1, none) := by
  rw [consumes] <;> rfl

-- A second independently prepared proposal against the same epoch is stale
-- after a first successful commit, even if it would update disjoint sites.
theorem second_stale {C : Type} (s : Snapshot C) (p q : Proposal C)
    (ho : p.owner = s.owner) (he : p.epoch = s.epoch)
    (hq : q.epoch = s.epoch) :
    commit (commit s (some p)).1 (some q) = ((commit s (some p)).1, none) := by
  rw [valid_advances s p ho he]
  apply stale_preserves
  simp [hq]

end AttoForwardingOwner
