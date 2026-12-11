/- Unbounded mathematical reachability lemma; not compiler refinement.
   No Mathlib, additional axioms, or admitted proofs are used. Vertices may be absent
   from either graph; valid edges have present endpoints. -/
namespace InventoryCone

inductive Reach {V : Type} (edge : V → V → Prop) (seed : V → Prop) : V → Prop where
  | hit {x : V} : seed x → Reach edge seed x
  | step {x y : V} : edge x y → Reach edge seed y → Reach edge seed x

theorem reach_mono {V : Type} {G H : V → V → Prop}
    {S T : V → Prop} {v : V}
    (edges : ∀ x y, G x y → H x y)
    (seeds : ∀ x, S x → T x) (p : Reach G S v) : Reach H T v := by
  induction p with
  | hit h => exact Reach.hit (seeds _ h)
  | step h _ ih => exact Reach.step (edges _ _ h) ih

theorem union_split {V : Type} {G H : V → V → Prop}
    {P Q E : V → Prop} {v : V}
    (gEnds : ∀ x y, G x y → P x ∧ P y)
    (hEnds : ∀ x y, H x y → Q x ∧ Q y)
    (agree : ∀ x y, ¬ E x → ¬ E y → (G x y ↔ H x y))
    (path : Reach (fun x y => G x y ∨ H x y)
                  (fun x => E x ∧ (P x ∨ Q x)) v) :
    Reach G (fun x => E x ∧ P x) v ∨
    Reach H (fun x => E x ∧ Q x) v := by
  classical
  induction path with
  | hit h =>
    rcases h with ⟨he, hp | hq⟩
    · exact Or.inl (Reach.hit ⟨he, hp⟩)
    · exact Or.inr (Reach.hit ⟨he, hq⟩)
  | @step x y hxy _ ih =>
    by_cases ex : E x
    · rcases hxy with hg | hh
      · exact Or.inl (Reach.hit ⟨ex, (gEnds x y hg).1⟩)
      · exact Or.inr (Reach.hit ⟨ex, (hEnds x y hh).1⟩)
    · by_cases ey : E y
      · rcases hxy with hg | hh
        · exact Or.inl (Reach.step hg (Reach.hit ⟨ey, (gEnds x y hg).2⟩))
        · exact Or.inr (Reach.step hh (Reach.hit ⟨ey, (hEnds x y hh).2⟩))
      · have eq := agree x y ex ey
        rcases ih with pg | ph
        · have hg : G x y := hxy.elim (fun h => h) eq.mpr
          exact Or.inl (Reach.step hg pg)
        · have hh : H x y := hxy.elim eq.mp (fun h => h)
          exact Or.inr (Reach.step hh ph)

theorem inventory_union_cone {V : Type} {G H : V → V → Prop}
    {P Q E : V → Prop} {v : V}
    (gEnds : ∀ x y, G x y → P x ∧ P y)
    (hEnds : ∀ x y, H x y → Q x ∧ Q y)
    (agree : ∀ x y, ¬ E x → ¬ E y → (G x y ↔ H x y)) :
    Reach (fun x y => G x y ∨ H x y)
          (fun x => E x ∧ (P x ∨ Q x)) v ↔
      Reach G (fun x => E x ∧ P x) v ∨
      Reach H (fun x => E x ∧ Q x) v := by
  constructor
  · exact union_split gEnds hEnds agree
  · intro h
    rcases h with pg | ph
    · exact reach_mono (fun _ _ he => Or.inl he)
        (fun _ hs => ⟨hs.1, Or.inl hs.2⟩) pg
    · exact reach_mono (fun _ _ he => Or.inr he)
        (fun _ hs => ⟨hs.1, Or.inr hs.2⟩) ph

-- A fixed-inventory corollary: the same edited-set reachability is valid
-- for arbitrary cycles and any vertex type (not just finite bitvectors).
theorem fixed_inventory_union {V : Type} {G H : V → V → Prop}
    {E : V → Prop} {v : V}
    (agree : ∀ x y, ¬ E x → ¬ E y → (G x y ↔ H x y)) :
    Reach (fun x y => G x y ∨ H x y) E v ↔ Reach G E v ∨ Reach H E v := by
  constructor
  · intro p
    have q : Reach (fun x y => G x y ∨ H x y)
        (fun x => E x ∧ (True ∨ True)) v :=
      reach_mono (fun _ _ h => h) (fun _ h => ⟨h, Or.inl trivial⟩) p
    have h := union_split (P := fun _ => True) (Q := fun _ => True)
      (fun _ _ _ => ⟨trivial, trivial⟩) (fun _ _ _ => ⟨trivial, trivial⟩) agree q
    rcases h with pg | ph
    · exact Or.inl (reach_mono (fun _ _ h => h) (fun _ h => h.1) pg)
    · exact Or.inr (reach_mono (fun _ _ h => h) (fun _ h => h.1) ph)
  · intro h
    rcases h with pg | ph
    · exact reach_mono (fun _ _ he => Or.inl he) (fun _ hs => hs) pg
    · exact reach_mono (fun _ _ he => Or.inr he) (fun _ hs => hs) ph

#print axioms inventory_union_cone
#print axioms fixed_inventory_union

end InventoryCone
