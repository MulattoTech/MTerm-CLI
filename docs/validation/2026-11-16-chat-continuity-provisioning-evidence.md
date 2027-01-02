# Conversation Retention Slice 34 — Redacted Provisioning Evidence

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `4ddba1cdf21a474cc4a70a943a1b1f252dde8c88`.

## Implementation

`captureReadOnlyProvisioningEvidence(root)` produces a structured versioned report from the existing read-only provisioning preview. It records fixed root/authority/gaps roles, existence, reason and advisory action, the UTC observation timestamp, `applied:false`, readiness and a deterministic SHA-256 checksum. It never exposes the local root, SID, security trustee strings, credentials or transcript contents. Malformed or internally inconsistent input refuses report generation. The checksum detects accidental changes, not malicious forgery.

## Verification

Four tests cover deterministic evidence, malformed-plan refusal, a real disposable Windows root with missing subdirectories, and an existing non-directory blocked fixture. No directory was created and blocked fixture contents were unchanged.

## Remaining

No ACL mutation mechanism or positive secure-root certification exists. The evidence is not signed, attested or protected from same-account modification. Production browser capture remains OFF.
