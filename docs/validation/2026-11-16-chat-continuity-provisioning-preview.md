# Conversation Retention Slice 33 — Read-Only Secure-Root Provisioning Preview

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `530faee0d99fa2d2e161d612da2274d9f3c55ea4`.

## Implementation

`previewConsentRootProvisioning(root)` reads the existing ACL assessment for the fixed root and the `coverage-authority` and `coverage-gaps` directories. A pure planner translates admission results into advisory actions: create-then-review missing directories, review inherited permissions, restrict untrusted trustees, review ownership or perform manual inspection. The expected trustee set is CURRENT_OWNER, SYSTEM and ADMINISTRATORS with protected inheritance. It emits no executable ACL commands, never writes files or changes ACLs, and always reports `applied:false`.

## Verification

Four tests cover deterministic policy mapping, missing-directory read-only behavior, invalid observation refusal, and invalid local-root refusal. Initial TypeScript noUncheckedIndexedAccess build errors were fixed before runtime validation.

## Remaining

There is no ACL application path, no positive provisioned secure-root qualification, and no handle-anchored protection against filesystem races. Real owner identity and browser capture are not enabled.
