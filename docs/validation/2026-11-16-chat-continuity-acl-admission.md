# Conversation Retention Slice 31 — Read-Only Windows ACL Admission Assessment

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `9e389c3d2b66a732298f2cdf6f3da4aa0dc41778`.

## Implementation

A source-only `assessConsentAcl` accepts a constrained normalized ACL descriptor and permits only a protected ACL owned by the current SID, with explicit allow entries for the owner, SYSTEM and Administrators. Any inherited ACL, unexpected principal, denial ACE, owner mismatch or malformed descriptor refuses admission. `inspectWindowsConsentAcl(path)` runs a bounded read-only PowerShell `Get-Acl` probe and returns only a sanitized reason.

## Observed Windows evidence

A newly created disposable temporary directory was owned by `<machine>\<user>`, had inherited ACLs (`AreAccessRulesProtected=false`), and included additional write-capable principals besides the owner, SYSTEM and Administrators. It therefore cannot satisfy the conservative admission rule. The development checkout also returned `unprotected_acl`; neither ACL was modified.

## Verification and limits

Four tests pass: safe synthetic descriptor, inherited/untrusted ACL refusal, malformed/owner mismatch refusal and live disposable directory denial. This is not integrated into production, nor is it a handle-anchored race defense. Actual Windows ACL hardening and owner-executable provenance remain pending.
