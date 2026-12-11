/- Conditional model: forwarding frames have no observable effects by construction.
   This does not establish that production MIR satisfies that assumption. -/
namespace AttoForwarding

inductive Outcome (V E : Type) where
  | returned : V → Outcome V E
  | failed : E → Outcome V E
  | diverges : Outcome V E

def Evaluation (A T V E : Type) := A → (List T × Outcome V E)

def forward {A T V E : Type} (callee : Evaluation A T V E) : Evaluation A T V E :=
  fun args => callee args

def chain {A T V E : Type} : Nat → Evaluation A T V E → Evaluation A T V E
  | 0, terminal => terminal
  | n+1, terminal => forward (chain n terminal)

theorem chain_refinement {A T V E : Type} (n : Nat)
    (terminal : Evaluation A T V E) (args : A) :
    chain n terminal args = terminal args := by
  induction n with
  | zero => rfl
  | succ n ih => exact ih

-- A rewrite proposal may only be published against its original revision.
def publish {C : Type} (current expected : Nat) (valid : Bool)
    (original replacement : C) : C :=
  if current = expected ∧ valid = true then replacement else original

theorem stale_preserves {C : Type} (current expected : Nat) (valid : Bool)
    (original replacement : C) (h : current ≠ expected) :
    publish current expected valid original replacement = original := by
  simp [publish, h]

theorem invalid_preserves {C : Type} (current expected : Nat)
    (original replacement : C) :
    publish current expected false original replacement = original := by
  simp [publish]

theorem valid_publishes {C : Type} (revision : Nat) (original replacement : C) :
    publish revision revision true original replacement = replacement := by
  simp [publish]

end AttoForwarding
