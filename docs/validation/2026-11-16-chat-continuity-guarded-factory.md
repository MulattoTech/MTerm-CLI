# Conversation Retention Slice 27 — Guarded Construction Factory

**UTC date:** 2026-11-16. **Model:** GPT-6 ChatGPT Web (exact variant not exposed). **Baseline:** `cf969357aea2c1094009543da167fe746315b146`.

## Implementation

`createGuardedCoverageGapBridge({root,lifecycle,epoch})` is the source-only production-admissible construction contract. It binds a durable consent gate and append-only gap journal to the same fixed local root, validates the epoch via guarded bridge arming, and never grants recording consent. Missing, malformed, corrupt or stale authorization refuses construction; caller cannot inject a mismatched journal or consent root.

The older optional unguarded constructor still exists for synthetic fixture compatibility. There is no production assembly or background capture entry point to switch yet.

## Verification

Six tests cover absent consent, invalid arguments, corrupt durable consent, restart revocation, competing instances and a separate Node process denied with stale epoch after revocation. Tests use disposable synthetic roots.

## Remaining

Authenticated owner grant UI, mandatory guarded construction in eventual production startup, adversarial path/ACL hardening and actual browser capture acceptance remain incomplete. No production recorder activated.
