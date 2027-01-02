# GUI usage-meter qualification — 2026-12-31 (Central)

Implementation commit: f6898d0f1cb3bb0059ef6e6bf4db4ade966a043a.

- Synthetic checks: 21 passed in isolated worktree; 21 passed again after fast-forwarding local GUI source.
- Verified: 0/100 percent, 72 percent estimate, color thresholds, stale/future data, missing/duplicate accounts, invalid values, PowerShell parsing, WPF control and card-template instantiation.
- Four distinct provider account readings were matched to existing local records and written to the ignored local snapshot. No account identities, percentages, credentials, or snapshot/history files are included in Git.
- Existing desktop shortcut target and arguments were checked before changing to the user-invoked visible GUI launcher; verified shortcut after saving. Prior shortcut retained in ignored local runtime directory.
- No workers restarted, no authentication changes, and no MTerm-CLI source or runtime changes.
- Not qualified: full interactive visual inspection or actual shortcut launch in this turn. Existing GUI must be closed and reopened to load updated source. 10,000 is an assumed quota, not verified provider limit. The timer refreshes local data, not the provider.
