# MTerm MCP security contract and known limits

MTerm has a local stdio tool host and a separately configured, authenticated remote
read-only preview. Neither is an OS sandbox. The remote implementation does not change
local startup defaults, Codex authentication or local write/execute flags.

## Local trust model

The human chooses explicit trusted directories when launching the server (up to sixteen). Stdio inherits the
local client's trust. Default local commands open no TCP listener, enable no remote endpoint,
install no autostart daemon and make no automatic model call. File mutation and process execution
require separate startup flags; clients cannot toggle
them through a tool request. Disabled tool names are absent from tools/list.

File operations reject lexical/canonical escapes, symlinks/junctions, hardlinks, ambiguous Windows
names, credential directories and .git metadata. UTF-8 and byte/type limits are enforced before
writes. Existing writes require a read SHA-256 version; create requires `missing`. Temp output is
fsynced and atomically replaced; failed checks preserve original bytes. No general delete exists.
No-overwrite move currently supports regular files only via link/unlink. Interrupted movement can
leave both names. Parent directories must already exist except for explicit one-level mkdir.

Regular-file moves observe the owning cancellation signal after each successful
source resolution, destination resolution and source metadata await. An observed
cancellation returns `CANCELLED` before the first link operation. Failed preflight
awaits retain their original errors. Once linking starts, the existing link/unlink
completion path continues: cancellation does not trigger rollback or turn a
completed mutation into a cancellation result. A later unlink failure can leave
both names and remains the primary error. No directory support, cross-device
fallback, OS interruption or stronger path-race guarantee is added. The same
boundary applies to native `mterm_move` and compatible `move_file`; see the
[move cancellation evidence](validation/2026-11-09-move-cancellation.md).

Compatibility `read_file` and `read_multiple_files` additionally admit explicit
BOM-marked UTF-16LE through a separate read-only decoder. The raw-file ceiling
includes the BOM; decoded NUL and malformed UTF-16 fail closed, including outside
the requested page. Native reads, metadata and write/edit encodings remain UTF-8.
UTF-8 expansion still consumes the existing aggregate text and serialized adapter
result budgets. Descriptor reads check cancellation between awaits and close in
`finally`; they cannot interrupt an OS read already in progress. See the
[bounded contract](validation/2026-11-02-utf16le-read.md) for exact scope.

Native file reads, metadata, directory listings and filename/content searches receive
the owning request's cancellation signal. They check it around awaited filesystem
work and before returning success. Search handling of unsupported or unreadable files
does not suppress cancellation. File and directory cleanup is awaited, including
acquired directories whose iteration has not started. Existing search skip behavior
for non-cancellation errors is retained.
Cancellation does not guarantee interruption of an OS operation already in progress.
The request occupies its admission slot until awaited work and cleanup settle. Native
search's `timeoutMs` retains its existing truncated-results contract. See the
[native cancellation evidence](validation/2026-11-09-file-cancellation.md).

Compatibility metadata, write and exact-edit preflight reads also receive the
owning request signal. Cancellation observed after a successful handle stat stops
the reader before its next body read and still awaits descriptor cleanup. An
omitted-mode write cancelled at that boundary returns `CANCELLED` before replacement
intent validation. Existing I/O-error precedence and guarded mutation behavior are
unchanged; no OS-I/O interruption or stronger path-race guarantee is added. See the
[compatibility preflight evidence](validation/2026-11-20-compat-preflight-cancellation/README.md).

## Guarded file and registry persistence — 2026-11-08

Existing-file writes use at most five Windows rename attempts, only for EPERM or
EBUSY returned by that exact operation, with 25/50/100/200 ms delays. Each attempt
rechecks the permitted parent identity, the owned staging inode, link count,
permissions and exact bytes, then the destination identity, permissions and expected
content version. The final destination check follows staging reads. Cancellation is
checked before another attempt and immediately before commit. There is no destination
deletion, copy/delete fallback, permission change or retry of the complete request.

New files retain no-overwrite hard-link creation. Owned stage unlink uses the same
Windows bound, with fresh parent, stage and destination-inode checks. A successful
link followed by unconfirmed cleanup returns FILE_WRITE_CLEANUP with commit=committed.
It does not repeat the creation or claim a clean save. A retained second link can
make the file unreadable through the normal single-link policy until legitimate
owned recovery. A failed staging write/sync remains primary if descriptor close
also fails; an unconfirmed close does not authorize stage deletion.

Explicit optional-pack registry apply holds an exclusive cooperative lock. Its handle
is closed even when identity inspection fails. Lock unlink retries only Windows
EPERM/EBUSY, at most five attempts, and validates the parent and original single-link
lock identity each time. Primary mutation errors and cleanup errors remain separate.
The CLI keeps its success JSON contract and exposes sanitized error codes/messages
containing a fixed phase and commit state: not_confirmed, committed or unchanged.
Bounded structured outcome metadata is internal to the error object, not a new MCP
capability. Pre-acquisition path failures keep their ordinary sanitized diagnostics.

In these outcomes, retained means cleanup was not confirmed; it does not prove that
an externally changed pathname still exists. Committed means the link/rename result
was observed, not directory-fsync durability or unchanged bytes after return. Cleanup
does not consume the caller's cancelled signal. The existing local pathname race and
OS-I/O interruption limits still apply. Deterministic injected errors establish these
branches; they do not identify the historical native EPERM cause.

## Remaining local race risks

Node path checking and replacement are separate OS operations. An adversarial local process able
to rename parent directories/reparse points concurrently may race checks. This is NOT a proven
handle-anchored sandbox. Refuse untrusted hostile roots; native handle-relative defenses remain
required for stronger guarantees. Credential name exclusions are defense in depth, not prevention
of an approved executable reading other files with the user's OS permissions.

Processes require an absolute native executable and structured args, with rooted cwd and a small
OS environment allowlist. An interpreter can still execute code with OS-user powers. Captured jobs
are not a PTY. Windows taskkill /T cleanup is best effort while the owned parent remains alive;
parent-exited/detached descendants and PID/ownership races require future native Job Objects.
Unix process-group code exists but is unvalidated here. Do not claim exact RDC/terminal parity.

Eight live jobs, 32 retained session records, bounded UTF-8 output rings, bounded stdin queues,
timeouts and four in-flight tool handlers limit normal resource growth. Output reports retention
loss explicitly. Input acknowledgment means queued, not consumed by the program. Stdio frames
and response sizes are capped; consumer backpressure closes the connection rather than growing
without bounds. Long-duration hostile-load and OS resource-limit certification remains open.

## Credentials and privacy

Local launcher configuration contains paths/settings, not remote bearer credentials or privileges.
Codex launch preserves its own auth/config environment; MTerm does not read auth.json/keyrings or
claim its presence authenticates a browser. Quota integration and managed updates remain outside
this preview. Remote configuration and protected pairing state are separate, as described below. Fixture tests use
new roots, synthetic config and a separate CODEX_HOME. Real-model requests were not used.
Tool responses can intentionally contain file/process output. Treat it as untrusted data. Error
serialization and audit metadata omit raw arguments/error bodies; explicit file output is not a
universal secret scanner. The local audit is a 256-row memory ring, not durable compliance logging.

The Git read adapter disables optional locks, fsmonitor hooks, external diff/textconv, pagers and
prompts. Each request validates the canonical enclosing worktree, private Git directory and common
Git directory against the existing startup roots and current request scope before status/diff.
Linked layouts work only when all those identities are already authorized; no root is added from
a `.git` pointer. Normal file tools still refuse Git metadata.

Before status/diff, a bounded keys-only query refuses repository `filter.*.clean`, `.smudge` and
`.process` declarations and `include.path` / `includeIf.*.path`. It also refuses
`extensions.partialClone`, `remote.*.promisor` and `remote.*.partialCloneFilter` declarations.
The fixed `GIT_UNSAFE_CONFIG` error states that these configurations are unsupported; it contains
no key, command, path or value. This deliberately includes unused, empty and duplicate declarations,
false promisor values, complete promisor repositories and inactive conditional includes. Key
comparison is case-insensitive and preserves remote subsection boundaries, including dotted names.
The adapter does not remove or rewrite configuration or silently change filter semantics. Ordinary
remote URL/fetch settings and benign keys such as `filter.*.required` remain supported.

The Git read adapter also sets `GIT_NO_LAZY_FETCH=1` for every native invocation. This is additional suppression where
the selected Git version supports it; it is not an OS network boundary or a new enforced Git minimum.
The [implicit-fetch SDK regression](validation/2026-11-09-git-no-lazy-fetch.md) uses separate owned
local donors and a marker-only helper. Native ON/OFF calibrations establish the local fetch route
and suppression before distinct SDK observations. The unchanged-source baseline invoked the helper
for status and both diff modes when the required object was missing; status and unstaged diff also
changed the disposable repository config. The corrected source refuses those declarations before
status/diff and preserves the covered repository, donor, helper and home bytes. Native ON calibration
effects remain separate from SDK immutability assertions. The ordinary-configuration control retains
usable status and distinct staged/unstaged diffs. Actual installed and platform evidence is required
for each delivered candidate; no result is inferred from a fixture's source alone.

The [ordinary-worktree SDK regression](validation/2026-11-09-installed-worktree.md)
uses a normal independent clone and an untouched Git-created linked layout. It
checks status and staged/unstaged diff at top and nested paths with the explicit
worktree plus actual parent-repository roots, while missing/unrelated metadata
grants remain denied. Normal file reads still refuse the `.git` pointer and
repository config. The fixture compares complete owned file/metadata byte
manifests around actual stdio MCP calls and observes natural child close without
signals. Reported capability fields, including `networkListener:false`, are
asserted; this is not an independent OS listener census. The initial Linux source
cases passed on unchanged production code. Its [original delivery](validation/2026-11-09-installed-worktree-delivery.json)
separately qualified installed24 and all candidate/main platform gates. The existing installed
Git gate now requires36 cases: original18, ordinary-worktree6 and implicit-fetch12. New candidates
must satisfy those actual package gates. No root discovery or new grant follows from a Git pointer,
and byte equality is not a concurrent-writer defense.

These are scoped controls, not a hostile-repository sandbox. Initial Git discovery may consult
configuration/includes before admission; the key check still follows the three metadata probes.
Object alternates, older Git behavior, other native Git extensions and full cross-workspace
relationship proof require separate qualification; an outside concurrent writer can still race
checks. The bounded partial-clone finding does not establish universal network denial or protection
against every repository extension. No explicit Git write, fetch, push or network tool is exposed.
Full AUTO-001 acceptance remains open; see the dated Git-boundary and implicit-fetch evidence.

## Publication boundary

The staging qualification helper uses a one-shot RSA3072/OAEP-SHA256 and
AES256-GCM envelope so only ciphertext enters the observed logged process-input
channel. It binds the fixed account/origins, independently selected local source
and raw execution bundle, separate expected deployed source, mode, nonce, recipient
key and deadline. A fixed public probe performs no Cloudflare API operation. The
smoke mode supplies credentials only to the unchanged fixed runner through an
anonymous child pipe, with a restricted child environment and sanitized output.
Completion requires pipe finish, the fixed child receipt and actual natural close;
the outer timeout also bounds a pending pipe write. Unconfirmed termination or
hard kill is failure with cleanup unconfirmed. See the
[exact contract and evidence](validation/2026-11-09-staging-handoff.md).

This transport does not attest the Node binary/OS, authenticate a sender on its own,
make source checks atomic or guarantee memory erasure. Real credentials require
connected nonsecret interoperability and process/privacy proof plus a separately
qualified dedicated-principal recovery path. Token expiry or removal of Cloudflare
policy/binding/token resources does not revoke already created MTerm authority.
The helper itself changes no Access policy, gateway binding, grant or owner state.

Earlier publication denials are historical observations, not current access proof. Verify the
current operation and never bypass an active denial with another credential or route. CI results,
deployed artifacts and local checkpoints belong to their exact source/version identities. Earlier
fast-CI passes or matrix failures do not certify a later integration commit. Staging publication
and a successful remote read are separate from production promotion and full parity certification.

## Recovered compatibility preferences and canonical root aliases

The opt-in Desktop Commander profile may expose get_config and, only with the separate
--allow-config-write flag, set_config_value. Mutable preferences cannot expand startup root or
shell ceilings, grant execution/write capabilities, or remove mandatory executable blocks.
Empty allowedDirectories denies all new file work. Each admitted call uses its own bounded
configuration snapshot; active cleanup stays available when new work is denied. Telemetry
preferences do not enable a network transport.


Existing compatibility config and backup replacement use at most five Windows
rename attempts, only for EPERM/EBUSY, with 25/50/100/200 ms backoffs. Every attempt
rechecks safe parents, destination bytes/leaf state, cancellation and the original
staging inode. External changes abort; permission changes and target deletion are
never recovery tactics. Cleanup refuses substituted stages or unsafe parents and
may retain inaccessible owned staging bytes for deliberate local recovery. Initial
no-overwrite file creation remains a hard-link operation. These pathname checks
are cooperative defense, not an OS-wide transaction or handle-anchored sandbox.

Only root spellings explicitly selected at startup are mapped to their fixed canonical roots.
Mapping preserves component validation and runtime narrowing. Nested symlinks/junctions remain
rejected, including overlapping root aliases; retargeting the original alias cannot redirect
the stored canonical authority. These checks do not resolve the local concurrent-writer race
limitations described above.

Existing targets and missing leaves are checked again under their final canonical
identity. Native Windows short filenames therefore cannot conceal a protected
configuration filename or a private path component. Request narrowing applies to
the final target; broader owner-root parents do not receive the narrower request
guard. The actual Windows regression campaign exercised five native 8.3 cases,
including the previously reproduced configuration-file bypass.

## Staging qualification source identity

The separate synthetic staging smoke requires an explicit nonsecret full source
commit before credential input or network requests. It requires matching public
edge and authenticated service-registry build labels before admitting fixtures,
then rechecks both after successful owned cleanup and before reporting success.
An initial registry mismatch never enables revoke-all cleanup. Arbitrary remote
label strings are excluded from receipts, and mismatches do not trigger retries,
deployment or owner recovery. Existing stdin-only credentials, fixed destinations,
TLS, dedicated initially-empty service identity and owned cleanup remain enforced.
These are response-label observations, not independent deployed-code hashes,
atomic version adoption or continuous stability. [Bounded evidence](validation/2026-11-09-staging-build-identity.md)
uses simulated harness dependencies; real Windows/DPAPI/SDK/authentication and
Cloudflare qualification remain separate.

## Owned staging principal recovery

The separate `cleanup` and `smoke-owned` handoff modes bind protocol2 and purpose
`mterm-staging-owned-handoff` to an independently selected public ownership ledger.
That ledger identifies one original token UUID/name/creation nonce and fixed staging
issuer, audience and registry namespace/class. Original creation/expiry timestamps
are provenance, not a current lifetime calculation. A fresh receiver nonce is
required. The legacy protocol1 probe/create-only smoke and original smoke runner
remain separate.

The self-contained bootstrap creates at most one explicit30-minute token and
returns only public ownership metadata after exact-ID observation. It captures an
acknowledged UUID before later validation and retains unknown or partial outcomes
for reconciliation. The owned sealer reads the exact selected token, requires its
private Client ID to match both latest and active Worker selectors, and verifies
the fixed issuer, audience, origins, staging/enabled flags, deployed build and
registry store. It selects the first deployment in the documented history list,
requires that current rollout to contain one100%-active version, and never searches
older deployments for a match. The registry's `script_name` and `environment` keys
must be absent, including null or nominally matching values. Missing, duplicate or
ambiguous required bindings fail closed.

Renewal is either `none` or the explicit `30m-if-needed` choice. The latter permits
one exact-ID duration update when observed lifetime is insufficient; neither mode
re-enables a disabled token. One exact-ID secret rotation supplies the encrypted
payload; exact-token observations and a second fixed-context read follow it. No
Client ID, actor ID, secret or credential-derived digest is returned. Owned failures
retain the original token and route; they never invoke create-only deletion,
replacement, refresh, name adoption or blind retry. Configuration checks are
point-in-time observations, not continuous attestation.

The sealer requires more than600,000ms and at most1,805,000ms of observed remaining
lifetime before rotation and sealing. The envelope binds the sealer's observation
time and provider-returned expiry.
That observation time is the sealer's local clock, not a provider signature. The
receiver rejects stale/future observations and anchors remaining lifetime to its
monotonic clock. Immediately before the anonymous-pipe release, strictly more than
the450-second child budget plus5-second closure allowance must remain, with no
intervening await. Existing source, bundle, one-frame and natural-close admission
still applies. Encryption does not attest the host or guarantee memory erasure.

The fixed cleanup child has exactly five possible requests: public health,
authenticated service dashboard, same-origin revoke-all POST, final public health,
and final service dashboard. An initial identity/build mismatch stops before the
POST. Once attempted, both bounded final reads are attempted once. Only HTTP200
with typed `revoked:true` acknowledges revocation; a lost or rejected acknowledgement
remains failure even if the final inventory is empty. Cleanup also advances the
principal epoch when its initial inventory is empty. Credentials go only to the
fixed dashboard origin; redirects are not followed. Each request is bounded to
30seconds and1MiB, within an overall180-second child work bound. This child creates
no SDK client, pair, agent, listener, fixture tree or report file.

Remote authority revocation and local process closure are separate observations.
The parent admits only the exact sanitized cleanup receipt and natural child exit.
An uncertain write or child close remains failed/unconfirmed and retains recovery
access. The operator must independently reconcile fixed configuration and owned
processes before removing service policy, selector or token; deleting Access
resources alone does not revoke existing MTerm authority. The [recovery report](validation/2026-11-09-staging-recovery.md)
and [provider diagnostic report](validation/2026-11-09-staging-provider-diagnostics.md)
keep source tests separate from unqualified actual expiry/renewal/rotation and
connected cleanup. No owner authority or broad WEB acceptance is awarded.

## Remote preview: explicit trust boundaries

The implemented staging endpoints are
[`https://mcp-staging.m-techlabs.com/mcp`](https://mcp-staging.m-techlabs.com/mcp) and
the private dashboard at
[`https://mterm-staging.m-techlabs.com`](https://mterm-staging.m-techlabs.com).
These are staging resources. See [remote setup and rollback](REMOTE_MCP.md) before
configuring a real directory or connecting a client.

| Boundary | Implemented control and authority |
| --- | --- |
| Browser to dashboard/consent | Cloudflare Access policy plus independent Worker verification of RS256 signature, configured issuer, exact audience, application-token type, timestamps and the explicit owner allowlist. The Worker does not trust an unsigned identity header. |
| MCP client to gateway | OAuth authorization code with S256 PKCE, exact registered callback, `mterm:read` scope and exact MCP resource binding. A dashboard Access session is not an MCP bearer credential. |
| Gateway to device registry | A private SQLite Durable Object binding serializes authorization, pairing and job transitions. Public requests do not select a Durable Object instance or supply a trusted user identity. |
| Device to gateway | Outbound HTTPS polling with a distinct opaque paired-device credential. The gateway binds that credential to its exact device and owner. No inbound workstation listener or extra tunnel is created. |
| Device agent to local files | The existing `FileService` runs with `allowWrite: false`, a canonical owner-selected root and fixed limits. Remote requests cannot enable writes, execution or mutable local compatibility settings. |

Access identity verification rechecks the original JWT timestamp predicate after
certificate retrieval, signature verification and the final awaited identity hash.
There is no await between that final check and returning the authenticated identity.
An identity that has reached its expiry, or no longer satisfies the existing
issued-at/not-before tolerance after a clock adjustment, returns `401 invalid_identity`.
Issuer, audience, signature, human allowlist and staging-only service rules remain
unchanged. This is a return-decision boundary; it does not guarantee that later
caller work or response delivery finishes before expiry. See the
[Access expiry evidence](validation/2026-11-09-access-expiry.md).

Client OAuth token authorization checks token expiry on entry and again after
its awaited epoch and grant reads. The final decision uses one fresh timestamp for
both token and grant expiry, with no subsequent await before returning the
authorized token. An expired token or grant retains `401 invalid_token`; owner,
client, scope, resource, epoch and revocation checks remain enforced. This does not
revoke operations admitted while valid or guarantee response arrival before expiry.
See the [OAuth expiry evidence](validation/2026-11-09-oauth-expiry.md).

New job admission also checks both validated lifetimes at its final decision,
after the awaited rate, device, job-list, RPC-ID digest and active-lease work.
The internal authorization snapshot retains the grant expiry alongside the
token's original expiry; public access responses keep their explicit projection.
Both lifetimes must be strictly later than the same fresh time used for final
lease and poll-freshness checks. An otherwise admissible expired request returns
`401 invalid_token` before creating a job, active lease or queued-read audit.
Existing capacity, duplicate-request and offline refusal precedence is preserved.
Rate bookkeeping and expired-row cleanup can still occur before refusal.

This guard covers new admission. A valid decision may finish storage I/O after
expiry, and bearer expiry does not retroactively cancel work admitted while valid.
Grant/epoch checks at delivery and result settlement retain their existing roles.
Controlled fixtures reproduce late queue creation, including a public MCP response
that later became401 while leaving the earlier queue side effects; they do not
establish a result-disclosure bypass or live Workers timing/crash guarantees.
See the [final-admission evidence](validation/2026-11-12-final-admission-authorization/README.md).

Pairing retains its initial deadline checks and rechecks expiry after asynchronous
work at each final successful decision: before persisting approval, before returning
pending, and before consuming an approved claim to create credentials. Approval
keeps `400 invalid_pairing`; polling keeps `410 pairing_expired`. The pending guard
is confined to its branch, preserving existing code, rate, revocation and capacity
error precedence. A freshly expired decision adds no approval or credential
authority; permitted rate bookkeeping and expired-index cleanup remain. The
single-use consume-before-create order is unchanged. Valid decisions may finish
storage I/O or response delivery after expiry; no rollback or crash-atomicity claim
is added. See the [pairing expiry evidence](validation/2026-11-09-pairing-expiry.md).

An OAuth grant permits read access to the signed-in identity's paired device inventory.
Every filesystem operation must select an explicit `deviceId`; the gateway checks its
ownership and tool capability, and the agent independently checks the addressed device,
tool allowlist, request ID and deadline. A user cannot route a call to another user's
device by guessing its ID. Remote tools are limited to `mterm_list_devices`,
`mterm_read_file`, `mterm_file_info`, `mterm_list_directory`, `mterm_search_files` and
`mterm_search_content`. There is no remote write/process activation flag in this preview.

The remote root must be a specific existing local directory, not a whole drive, user
home, credential directory or UNC/device path. Credential state must be outside it.
Filesystem containment and excluded-name rules apply at the device. The local race
limitations above still apply: a hostile process with the same OS-user authority can
race filesystem changes or inspect that user's running processes. No elevation,
container isolation or handle-anchored sandbox is claimed.

### Foreground agent run locks

A failed run-lock initialization still rejects its original stat/write error. It
may remove only that attempt's newly created regular single-link lock, after the
acquired handle has confirmed closure and the canonical parent and leaf retain
their captured device/inode, mode and owner. Partial JSON is not used as ownership
proof. A successful acquisition keeps its lock for the existing owner release path.

A close-only failure retains the initialized lock. If initialization also failed,
that original error remains primary; unconfirmed closure, unknown or changed
identity, additional links and cleanup failure retain the lock for explicit
inspection. There is one guarded unlink attempt, with no initialization retry,
PID-based recovery or automatic removal of stale/preexisting locks. The pathname
checks and unlink are not atomic against a hostile same-user process, and no crash
durability or complete agent restart guarantee is added. See the
[run-lock recovery evidence](validation/2026-11-09-run-lock-recovery.md).

### Pairing, credentials and revocation

Remote mutation-lock initialization is separate from the admitted operation. A
failed descriptor inspection or nonce write preserves its original rejection.
Only confirmed handle closure plus a known, unchanged canonical parent and
regular single-link leaf identity permit one cleanup unlink. Preexisting,
redirected, replaced, additionally linked or uncertain locks remain for explicit
inspection; there is no stale-lock takeover or automatic retry. Complete JSON
bytes do not convert a rejected write into successful initialization. The
initialized operation and unconfirmed DPAPI lock-retention paths remain intact.
These pathname checks do not guarantee atomic cleanup against a hostile local
writer or recovery after a successful operation crashes. See the
[mutation-lock evidence](validation/2026-11-09-state-lock-init.md).

Pairing uses separate random verification and device codes, authenticated approval,
a five-minute expiry and single-use claim. The claim is consumed before credentials
are created: a storage failure can require explicit re-pairing, but cannot legitimately
replay the claim. Changing a paired root or gateway requires revocation and explicit
configuration rather than silently retargeting the credential.

Windows credentials use current-user DPAPI and bind the gateway, device ID and canonical
root. POSIX credentials use owner-only files/directories; that is not encrypted keyring
storage. Remote commands never read browser cookies or Codex authentication to manufacture
an identity. Pairing credentials must not be copied into a repository or exposed root.

The Windows protection helper has a fixed 30-second operation timer and a five-second
cleanup grace. Its CurrentUser scope, fixed entropy, stdin-only secret transport and
inclusive 32 KiB stdout limit remain. Success requires zero-code close with no prior
failure. Deadline, output overflow or child/stream failure latches a generic failure
before requesting termination once through the owned ChildProcess. Exit/close is
observed before treating termination as confirmed; a kill return value is insufficient.
Synchronous spawn/stdin throws are sanitized, with no retry or plaintext fallback.

If termination remains unconfirmed at grace exhaustion, only owned streams are disposed
and the owned child is unreferenced; this does not claim OS termination. A savePairing
Protect failure then retains state.lock via a module-private error marker, preserving
config/credential bytes and requiring deliberate local inspection. There is no automatic
stale-lock removal, and late events cannot silently release admission. credential()
Unprotect is read-only and has no mutation lock to retain; its generic error boundary
remains. These are event-loop timer budgets, not a hard wall-clock or OS termination
guarantee. No numeric-PID fallback or unrelated-process signal is used.

The registry stores opaque OAuth/device credentials and pairing/authorization secrets
as hashes, not raw bearer values. Authorization codes expire after one minute; access
tokens expire after one hour; grants and refresh credentials expire after seven days.
Refresh tokens rotate, and detected reuse revokes their grant. Device credentials remain
valid until revoked; automatic periodic device-token rotation is not implemented.

Device revocation denies further polling and reads. Grant revocation invalidates its
access/refresh tokens and cancels queued or delivered jobs. Revoke-all increments an
owner epoch, invalidating existing credentials, unredeemed authorization codes and
approved-but-unclaimed pairings even if subsequent cleanup is interrupted. Previously
authorized devices do not reconnect automatically after revocation; fresh pairing is
required. `remote stop` stops the owned foreground agent and is distinct from revocation.

Private management writes require the exact dashboard Origin. Consent uses a one-time
identity-bound nonce and displays the registered callback origin. Its CSP permits that
validated callback, while scripts/styles require nonces and framing is refused. OAuth
discovery is intentionally public; filesystem access is not. JWT key retrieval is bound
to the configured Cloudflare Access issuer, bounded, and rejects redirects.

### Data exposure, retention and operational limits

Requested file paths and contents leave the workstation when an authorized client calls
a tool. Cloudflare terminates TLS and the gateway can inspect and temporarily store job
arguments/results in its SQLite Durable Object. This is **not end-to-end encryption**
between the MCP client and workstation. Treat the Cloudflare account, Worker deployment,
authorized clients and chosen local writers as trusted parts of the system.

Tool results are consumed once and their contents removed after retrieval. Finished
job records expire after approximately two minutes, subject to bounded cleanup scheduling.
The audit retains at most 128 metadata events per identity with a seven-day expiry; it
omits file contents, raw tool arguments, prompts, cookies and bearer credentials. This
is operational evidence, not an immutable or compliance-certified audit service. Reading
an intentionally permitted file can still reveal secrets inside that file; filename
exclusions do not provide universal secret-content detection.

| Private staging limit | Current value |
| --- | --- |
| Supported MCP revisions | `2025-11-25`, `2025-06-18`, `2025-03-26` |
| Device wire contract | Version `1` |
| Active devices / OAuth grants per identity | 20 / 32 |
| Jobs occupying registry admission slots per device | 4 (queued, delivered or completed awaiting consumption) |
| Retained jobs in the shared registry | 200 |
| Job deadline | 20 seconds |
| Single-file read / result / agent frame | 65,536 / 262,144 / 300,000 bytes |
| Normal device polling | Every 2 seconds; bounded reconnect backoff and jitter |

The authenticated dashboard source reports `devices[*].registryAdmission` for each
returned owned device: `limit`, `queued`, `delivered`,
`completedAwaitingConsumption`, `occupied` and `remaining`. The limit remains four;
occupied is the sum of the three counted states and remaining is clamped at zero.
Four unconsumed completed results can therefore occupy every slot while the existing
active-request list is empty. Results still follow their existing single-use
consumption and retention rules.

These are registry counts. Delivered does not prove execution, and remaining device
slots do not promise admission or report the agent's transient `availableSlots` offer.
Authorization, capabilities, device presence, shared retained-job capacity and rate
checks continue to apply. Counters aggregate the authenticated owner's grants and
filter both owner and returned device IDs. Existing sessions retain their original
owner plus queued/delivered predicate and projection. The later device-observation
slice adds only the bounded object documented below to the existing public MCP
device fields; `registryAdmission` stays dashboard-only. Device-card values use text nodes.

The counters and sessions share the existing job snapshot. A dashboard read does not
consume a result or add a job transition; existing expired-row pruning and alarm
initialization remain. The row helper limits returned live rows, not total traversal
through expired rows. The [dated source evidence](validation/2026-11-10-remote-occupancy.md)
distinguishes authenticated in-memory fixtures and the actual served-script DOM
adapter from real Durable Object storage, browser/accessibility, load and deployment
qualification. Issue241 adds no such operational acceptance.

The device-observation slice under issues58/62 records an authenticated inbound
poll, its explicitly offered capacity, and the time/outcome of an accepted agent
result. These are separate observations, not a health attestation or a completed
round-trip claim. `executorHealth` remains `unknown`. Legacy capacity omission
overwrites any older explicit offer with `null` while preserving four-request
delivery compatibility. An offer can be allocated in the same poll response and
must never be presented as current free capacity. A result does not refresh the
poll timestamp or offer.

Projection uses an exact whitelist: safe nonfuture timestamps, capacity0..4/null,
and the two fixed result outcomes. It excludes device credentials, token hashes,
job/request IDs, arguments, result bodies, private paths and arbitrary error text.
An accepted result is agent-reported historical execution evidence; it cannot
establish that an agent is honest or currently healthy. Its observation is written
after successful result completion; an interrupted metadata write can leave older
or absent evidence, and no new atomic-completion guarantee is claimed.

The final admission decision requires a valid poll age in `[0, 15000)` milliseconds
after all asynchronous job/lease reads, before the first admission write. The early
check remains as a fast refusal. Negative and future timestamps cannot pass by
coercion. Dashboard presence is projected at one fresh time after its storage reads.
An explicit stale target is refused rather than silently replaced by a fresh device.
No authentication scope, agent wire version, queue limit or existing cancellation
policy changes in this slice. The existing serialized Durable Object boundary and
storage API remain intact; no new namespace, migration or deployment is performed.

Registration, pairing, refresh and tool submission have additional bounded admission/rate
checks. The single shared staging registry and polling design are not a production scale
or hostile-load certification. Latest-2026 MCP conformance, standalone SSE subscription,
resumable response replay and a persistent MCP session are not advertised.

Delivered jobs are never put back into the delivery queue after a reconnect. The agent
rejects duplicate request IDs and can retry result transmission without repeating the
filesystem operation. A lost response can therefore require a new explicit request;
this is not an exactly-once end-to-end delivery guarantee. Cancellation is cooperative,
retains a separate cancellation marker after client result consumption, and observes
deadlines at both gateway and device. An OS file read already in progress may finish
before cancellation is observed; late results are refused. No remote state-changing
filesystem or process operation is enabled.

For an admitted remote operation, a cooperative `CANCELLED` error is returned as
`DEADLINE_EXCEEDED` if its owned deadline signal has fired or the wall clock has
reached the request deadline. Otherwise it remains `CANCELLED`. Other errors already surfaced by the
tool, including validation and admission failures, retain their sanitized codes. This settlement rule also
applies when a caller cancels before expiry but pending work finishes after it; it
does not claim which signal fired first. Late successful results remain refused.
The device retains the occupied execution slot until work and cleanup settle.

### What the staging tests establish

The [final live report](validation/2026-11-02-remote-staging-smoke-final.json) passed
**11/11 checks** on Windows, finishing at 2026-11-02 01:24:29 UTC
(2026-11-01 19:24:29 Central). A dedicated Cloudflare Access service identity, the
actual deployed gateway, MCP SDK 2.3.0 and two Windows fixture roots exercised PKCE,
one-time pairing, DPAPI, SDK initialization/discovery, exact filesystem reads,
cross-device and mutation denial, root containment, and device/grant revocation.
All recorded cleanup checks passed: test grants/devices revoked, agents stopped,
SDK closed and only created local fixtures removed.

The tested code was [b90432a1bc138d59305692a9f74f110a475d0881](https://github.com/MulattoTech/MTerm-CLI/commit/b90432a1bc138d59305692a9f74f110a475d0881),
with Windows-built immutable artifact SHA-256
`97a0457b78e113c058ae8da3d3a6a54fcd93c2b35d1dd1781316c41001ac10a6`.
The final smoke used Worker version `f643872f-5fbb-44be-9e3d-a6f8f3f32aab`.
The current owner-only version `af4fd06e-c4a3-4545-ad22-31d0ae956215`, deployment
`5a0ff21c-6341-4e73-b4af-169e98b76db2`, serves that same artifact after removal
of the temporary testing identity binding. The earlier `305c89c` / `2083411f`
smoke is historical evidence, not the current recovery target.

Fourteen gateway groups additionally exercise signed identity, revocation epochs,
expiry cleanup, cancellation and storage-fault behavior with synthetic fixtures.
Full Windows gates, native Codex verification and four-platform CI passed for the
tested code. These results certify their recorded checks, not stronger OS isolation,
production scale or full parity. The [final sprint record](validation/2026-11-02-remote-sprint.md)
is authoritative for final Git merge/checkpoint state and the linked CI evidence.

**Temporary Cloudflare testing identity cleanup is complete.** Its service token
and dedicated Access service-auth policy were deleted, and `STAGING_SERVICE_ID`
is absent from the current Worker's bindings. The original owner allow policy
remains; Workers.dev and preview URLs are disabled. The SQLite registry was preserved.
MCP remains enabled with only read-only tools. At the historical 01:24 UTC
fixture closeout, no test agent or owner-paired agent remained running. The later
[owner connection checkpoint](validation/2026-11-02-owner-connection.md) records
an explicitly authorized real owner pairing and foreground online/stop/reconnect
sequence; it does not create a service or enable autostart.

Future separately authorized staging tests may temporarily configure an exact
service client ID. The verifier accepts that identity only in an explicitly staging
environment with the expected signed Access service-token claims. Remove the new
binding, policy and token after testing; fixture cleanup alone does not remove those
Cloudflare resources. Do not deploy a testing identity to production.

Service-principal acceptance is distinct from human authorization. Owner-authorized
pairing through an existing authenticated dashboard session is now observed.
Fresh Google/Access login, client consent/callback and ChatGPT connector tool use
remain unverified; plugin creation and automated ChatGPT browser access encountered
explicit blockers recorded in the owner checkpoint.
Production promotion, remote write/execute activation and full DCP/WEB acceptance
remain separate gates.


## Explicit optional packs — 2026-11-07

The [ABI 1 local pack boundary](OPTIONAL_PACKS.md) loads only when an owner supplies
`--pack-registry`. Each pack also requires `--allow-exec` and exact `--allow-pack ID`.
Registration is preview-first, changes only local metadata with explicit `--apply`,
and never starts a pack. Native help/status and missing-pack recovery remain independent.
The execution grant also enables existing general process tools; the pack allowlist
is not confinement of that authority.

Manifest and declared UTF-8 payload files are hash-pinned and checked before a call.
Those pins do not cover undeclared imports, all transitive code, or local path races.
An approved Node sidecar can access the OS user's files, network and process APIs.
No OS sandbox, third-party license approval, remote write/exec or model lane is granted.
Bounded protocol I/O, strict schemas, cancellation/deadlines and owned cleanup use the
existing process runner. Raw pack error responses omit backend stderr, but an authorized
process client can inspect shared owned-session output. See the contract for exact
limits and the existing descendant-containment limitations.

Qualification found GHSA-mrhx-c7xc-m3w5 in the prior Zod 4.6.5 production pin. This
change advances it to exact 4.6.7 and adds a bounded constrained-array regression.
The subsequent production advisory audit returned zero findings; that database result
is not an exhaustive vulnerability certification.

## Project workflow authorization — 2026-11-07

The owner delegates project implementation, configuration and qualified delivery through [OWNER_AUTHORIZATION.md](OWNER_AUTHORIZATION.md), with no repeated manual review. This is an authorization for the executor to act through legitimate owner access. It does not grant another MCP client new capabilities, disable root/identity checks, relax token/consent validation or make an untested integration accepted. The executor may select the required scoped grants and apply flags on the owner's behalf; independent review and technical security/rights evidence remain mandatory.

## Separate native Linux isolation grant — 2026-11-08

The --allow-isolated-exec flag with one fixed owner policy admits only native Linux x64 Docker JavaScript jobs. Clients cannot select a backend, image, mount, environment or privilege option. Runtime/image must already exist; no product image pull or Docker credential/configuration read occurs. Native execution and packs remain unsandboxed under separate grants. See [ISOLATION.md](parity/ISOLATION.md) for the inspected profile and threat boundary.

Ownership is journaled before create, uncertain cleanup keeps its shared capacity charge, and only exact owner-bound containers can be removed. Host-supervised cancellation is not an independent hard wall-clock guarantee after broker/daemon crash; automatic restart recovery remains open. Native Linux live containment, installed-package behavior and signed runtime/source-rights observations are mandatory distinct gates. Source notices and a clean npm advisory audit do not establish full runtime/image redistribution clearance or exhaustive security certification. Routine review/delivery is delegated; automated security and independent review remain required.

## Offline pack update checks

The explicit packs update --check command is read-only and rooted. It captures verified bounded UTF-8 payload bytes, binds every candidate location/raw hash to pinned provenance and requires complete review for contributing sources. It checks the registry raw version before and after file work. Its plan SHA is a deterministic report identity, not a signature or an activation token. Registry ABA/path changes after observation and hostile local pathname races are not prevented. No installation, download, process launch, credential access or global agent configuration occurs. The [contract](parity/PACK_UPDATES.md) distinguishes conditional previous-registration recovery from retained backup/rollback, and local license evidence from authenticated upstream rights. Existing pathname-to-Node execution and unconstrained import-closure limits remain; full CLI165 is unaccepted.

## Named remote state and environment isolation — 2026-11-12

Remote profile selection is explicit and remains independent of Codex/browser auth.
Named and development stores require a strict public `stateScope` containing their
environment and canonical directory. The protected v2 credential repeats that scope
alongside gateway, root and device identity. All local lifecycle operations check
public scope; status/inventory/stop never need to decrypt a secret. Legacy unbound
production state remains readable without migration, but development cannot adopt it.
An explicit state path cannot override a known managed environment or a bound scope.

Remote roots cannot overlap either managed environment namespace or the selected
explicit state in either direction. Setup checks this before creating state. Managed
parents must be regular directories with current-user ownership. POSIX namespace
ancestors may be readable but cannot be writable by other users; credential-bearing
leaves and profile collections remain private. Windows case and canonical short-name
aliases cannot downgrade a named store to legacy unbound state.
New bound stores record directory identities and recheck them before reads/lifecycle
admission and writes. Replaced or linked managed parents are refused; uncertain
temporary-file cleanup retains the old private file rather than deleting through a
changed path. Arbitrary historical explicit stores are not globally discoverable.

These controls prevent accidental cross-profile grant reuse. They do not sandbox a
hostile process with the same OS-user authority or close every local pathname race.
Current-user DPAPI on Windows and private mode-0600 POSIX credential files remain
the protection mechanisms. The live production bridge, its Access policy and shared
App grant are separate deployments and are not changed by this CLI feature.

Inventory is bounded, local and limited to allowlisted public runtime fields. A
recorded device ID is not fresh credential or executor readiness proof. Invalid
metadata yields an unknown pairing state. An owned stop checks state scope and lock
identity without requiring the exposed workspace to remain accessible.

## Public endpoint inspection — 2026-11-12

The separate `remote endpoint` command admits an explicit URL before any profile
selection or state-store access. Its default is offline. Explicit `--check` sends
only protocol discovery/initialization metadata, with no stored credential, cookie,
client certificate, OAuth exchange or tool invocation. Generic MCP URL support is
not added to the credential-bearing MTerm agent transport.

Original URL text is checked before normalization. Public IP admission rejects
private/local/special allocations and known transition ranges; every DNS answer
must pass. A dedicated connection lookup returns the already validated address,
with fixed family and no alternate lookup. The same pin is used for any bounded
legacy follow-up. The private HTTPS agent disables environment proxy inheritance,
explicitly requires certificate validation and retains normal hostname checks.
The request explicitly disables Node's insecure HTTP parser option.

Timers, header/body/event/depth limits, no decompression, no redirects and no
automatic fallback bound the untrusted response surface. Fixed status/error codes
replace remote error text. Only bounded safe display metadata is returned;
instructions and arbitrary metadata never affect execution or routing.

Current2026 discovery creates no MCP protocol session; server logging or other
internal state is outside this inspection. In explicit legacy mode, a matching valid
initialization result is required before a session header can authorize cleanup.
Invalid or unsolicited headers cannot cause DELETE requests. Failed or unsupported
cleanup remains visible, including uncertainty after observing a malformed session
header. Safe-character filtering also suppresses projected server metadata containing
the known session value. A successful probe is a point-in-time observation, never
a reusable authorization grant or an authenticated-readiness assertion.

This is application-level outbound policy in a trusted local Node/OS environment.
It is not an OS routing sandbox: arbitrary local routes, organization-specific
IPv6 translation, privileged runtime tampering and intentionally extended system
certificate trust are not eliminated. Public-mode restrictions are intentionally
conservative and exclude some globally reachable special-purpose services.

Tests use controlled resolver/HTTP streams and a separately owned loopback TLS
fixture. Its self-signed certificate and deliberately public synthetic key are
test data excluded from the product package. The actual inspection agent must
reject that untrusted certificate and an incorrect hostname even with the ambient
TLS-disable flag and a permissive per-request option. No CLI/environment switch
bypasses endpoint address admission for those tests.

## Exact remote-state identities — 2026-11-13

Remote profile admission and failed initialization cleanup for both run.lock and
state.lock retain filesystem device/inode identities as BigInt values. Ordinary
Number-valued metadata can round distinct 64-bit IDs to the same value, including
on Windows. Parent, leaf and descriptor comparisons now use exact integers;
link-count, mode and UID checks retain their existing meaning. These values are
internal admission metadata and do not change stored configuration, credential
formats or public JSON responses.

Cleanup still requires a confirmed closed descriptor, a known single-link regular
file and the unchanged canonical parent and leaf. A replacement, uncertain close
or failed lookup retains the lock and the original initialization error. Exact IDs
do not make pathname checks followed by unlink atomic: hostile final-check races,
inode reuse and same-inode content changes remain outside the private-directory
guarantee. No stale-lock stealing or automatic retry is added.

## Opt-in local fleet telemetry and dashboard - 2026-11-16

Fleet reporting is an opt-in local metadata channel for independently launched
MCP stdio hosts, not a remote multi-tenant telemetry service.

- The default MCP command remains stdio-only, read-only and without a new
  network listener. `--fleet-dir ABS_PATH` enables an owner-selected
  on-disk instance record with atomic updates. Operator labels and MCP client
  names are **not** verified model or user identities.
- Telemetry excludes tool arguments, files, terminal output, secrets,
  prompts, token usage and free-text exception messages. It records bounded
  tool names, response codes, durations and actual MTerm-owned job counts.
- `fleet dashboard --state-dir ABS_PATH` is separate read-only HTTP bound
  to 127.0.0.1, with strict Host/Origin checks, no permissive CORS or
  write endpoints, no-store responses, a restrictive CSP and DOM textContent
  display. Local OS users who can access the directory or loopback port can
  see this metadata.
- Readers ignore malformed, oversized or symlinked files, do not treat them
  as execution instructions, mark stale processes as stale and cap listing
  sizes. Old instance files are retained until the owner cleans them up.
- No public Cloudflare endpoint, startup daemon, shared credential or
  hosted telemetry service was enabled. This preview does NOT measure
  external Codex/MJobs work, LLM token usage, GPU utilization or billing.

See [Fleet Activity](FLEET_ACTIVITY.md) for detailed controls and limits.

## Local tool modules: unwired - 2027-01-02

`src/tools/` holds saved modules (code search, desktop input and clipboard, filesystem, git,
sequential thinking, screen image) that no command or MCP tool list loads. Before any is registered:

- Desktop, clipboard and screen capture each need their own explicit opt-in, never reachable remotely.
- The screenshot output path is not confined to the configured roots.
- The git module has not been given main's protection against hooks and repository configuration.

- The browser module is covered separately below.

## Opt-in browser tools - 2027-01-02

`--allow-browser` adds seven `mterm_browser_*` tools to a local stdio MCP session. It is off by
default, refused with `--packs-only`, and not offered to the remote agent. Each session uses a fresh
headless profile with no user cookies or downloads. Only http and https addresses are accepted.
Pages and page JavaScript can reach anything this PC can reach, including localhost and the local
network, and page text is untrusted data. Saving a screenshot needs `--allow-write`, stays inside
the configured roots and never overwrites. The tools need the optional `playwright` package, which
is a development dependency only; an installed Chromium, Edge or Chrome is used.

## Workspace memory and computer control - 2027-01-02

Off by default in the CLI and the gateway. Memory lives in an owner-named folder outside any
repository; project folders must lie inside named roots; Git state is read from files without
starting Git; obvious keys and passwords are refused, which is not a complete secret scan.
Computer control sends input and takes pictures only for windows whose titles the owner named,
refuses sign-in prompts and password managers, checks the front window before every step and what lies under every point, refuses chords that switch windows, stops
when the mouse is in the top-left corner and releases held keys. Screen text is untrusted data and
may carry instructions aimed at the model. Allowing a terminal or `*` amounts to full command access.
