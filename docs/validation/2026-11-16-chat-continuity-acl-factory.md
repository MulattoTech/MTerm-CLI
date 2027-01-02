# Conversation Retention Slice 32 — ACL-Admitted Production-Intent Factory

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `e22dccf4ec3931a333786f595d435b40056953f4`.

## Implementation

`createProductionIntentCoverageGapBridge({root,lifecycle,epoch})` is a separate fail-closed source-only constructor. Before returning a guarded bridge, it inspects actual Windows ACL admission for three paths: the configured root, `coverage-authority`, and `coverage-gaps`. All must qualify. Missing directories, inherited or untrusted access, invalid arguments and failed inspection deny without automatically creating folders, granting consent or falling back to the synthetic factory. The original test factory remains available for synthetic fixtures only.

## Validation

Two additional Windows tests assert that an inherited-ACL disposable root is refused without changing the durable consent state or permitting persistence, and that absence/malformed evidence cannot bypass the gate. Full guarded factory tests: 8/8 PASS.

## Limits

This check is pathname-based and not atomic with subsequent open/rename/write operations. It is not a native handle-anchored security boundary. No positive secure-ACL root was provisioned; no actual Windows ACL, production service or recording was changed.
