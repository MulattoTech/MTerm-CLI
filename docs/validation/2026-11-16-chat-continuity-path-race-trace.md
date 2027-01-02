# Conversation retention: deterministic pathname race traces

Date: 2026-11-16 UTC. Change: `2026-11-16-chat-continuity-path-race-trace`.

## Tested trace model

A pure, source-only function accepts synthetic identities at the ancestor check, immediately before open, from the opened handle, and at a later pathname check. The fixture demonstrates an ABA substitution: the directory originally checked can be temporarily replaced with a junction-like object, the open can resolve a different directory, and the path can later be restored. Identical endpoint snapshots do not establish the identity opened.

Four deterministic tests demonstrate ABA blindness, stable observations' inability to prove universal continuity, persistent replacement/reparse handling, and malformed input refusal. The function is not wired into runtime authorization and always returns `authorizesMutation:false` and, for valid traces, `pathContinuityProven:false`.

## Interpretation

The standalone Win32 diagnostic from Slice 40 can retrieve FILE_ID_INFO from a held handle and Slice 41 rejects observed reparse ancestors. Neither proves that the checked path and opened object are continuously the same through a concurrent substitution. This trace is a model, **not** a reproduced live Win32 exploit, production proof of vulnerability, or mitigation.

A security-sensitive implementation must use an independently audited, handle-relative component traversal or an equivalent OS-guaranteed boundary; it also requires trusted process identity, appropriate ACL authority and rollback. No directory permissions or recorder states have been changed.
