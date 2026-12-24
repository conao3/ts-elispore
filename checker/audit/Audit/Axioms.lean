import ElisporePolicy
import Lean

open Lean Elab Command

/-- Fails unless every theorem of `policy` rests on Lean's standard axioms alone, so `sorry` and
`native_decide` cannot stand in for a proof. -/
elab "#check_policy_axioms" : command => do
  let theorems := (← getEnv).constants.fold (init := #[]) fun names name info =>
    if info.isTheorem && (`policy).isPrefixOf name then names.push name else names
  for name in [`policy.evaluate_ids, `policy.evaluate_skipped, `policy.checks_table,
      `policy.advice_mem] do
    unless theorems.contains name do throwError "missing theorem {name}"
  for name in theorems do
    for axiomName in ← liftCoreM (collectAxioms name) do
      unless [``propext, ``Classical.choice, ``Quot.sound].contains axiomName do
        throwError "{name} depends on the axiom {axiomName}"
  logInfo m!"{theorems.size} theorems use only standard axioms"

#check_policy_axioms
