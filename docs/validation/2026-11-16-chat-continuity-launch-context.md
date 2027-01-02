# Launch-context probe boundary — Slice 60

Base: `87afb2026b986bd384c7fae54edc63ee482e2877`.

`src/conversation-retention-launch-context.ts` defines a two-probe async dependency boundary: browser extension identity and native OS caller fingerprint. The inspector accepts only exact, minimal claim shape; consumes the inspection once even on failure; treats missing, malformed, mismatched and thrown probe results as no-go; and never authorizes recording or ACL changes. A matching pair is **candidate-review-only** because injected JavaScript functions are not proof of a trusted OS/browser API.

Synthetic tests: `node --test tests/conversation-retention-launch-context.test.mjs`: 3 PASS, 0 FAIL. No real Chrome extension ID, Windows process token, registry key, personal conversation, ACL or host installation was read or changed. No platform attestation is claimed.

Next: implement actual supported browser/native APIs in isolated adapters with independently justified trust roots, bound connection lifecycle, consent and revocation; then test installed-host provenance before considering opt-in live capture.
