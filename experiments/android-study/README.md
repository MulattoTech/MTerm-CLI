# Restore the Android preview

The December 12, 2026 preview spans three repositories. Each has a separate `archive/android-20261212` branch. Start with the CLI. Both integrations depend on its MCP interface. The game study in this directory is optional and lives on the separate `archive/android-study-20261212` branch.

| Change | Original base | Archived tip | Setup and verification |
| --- | --- | --- | --- |
| [MTerm-CLI comparison](https://github.com/MulattoTech/MTerm-CLI/compare/main...archive/android-20261212) | `a5d32486dc1cb18cb077aa42622599332b2ff3cc` | `432539555e5a3d97bd0052002589f947fc65491f` | [CLI, ADB and MCP](https://github.com/MulattoTech/MTerm-CLI/blob/432539555e5a3d97bd0052002589f947fc65491f/docs/ANDROID.md) |
| [MTechLabs-Access comparison](https://github.com/MulattoTech/MTechLabs-Access/compare/main...archive/android-20261212) | `a7032dcd602161ed7cafff2cb0ee0284d98d868c` | `c6d92170d6ab20671f7e15386d8ed623175e2096` | [Manager and dashboard](https://github.com/MulattoTech/MTechLabs-Access/blob/c6d92170d6ab20671f7e15386d8ed623175e2096/integrations/mcp-manager/ANDROID.md) |
| [Satelligence comparison](https://github.com/MulattoTech/Satelligence/compare/main...archive/android-20261212) | `ad59579ef3c12864064cbab179a8ef4ddb7e9ec3` | `0b59f026e4b57639296f9b8d83061054cb5c7cb5` | [Satelligence adapter](https://github.com/MulattoTech/Satelligence/blob/0b59f026e4b57639296f9b8d83061054cb5c7cb5/docs/mterm-android-adapter.md) |

## Bring it back for review

Use the comparison links to inspect the changes. If the base still matches and repository policy allows the checks, open a pull request for each desired branch. Keep the archive intact. Review and qualify the CLI before accepting either integration. No release or dashboard deployment is implied.

If main has moved, start from a clean, current clone in each repository. The following PowerShell example selects only the original commits and also works with clones configured to fetch only main. Replace the two SHA values with the corresponding row above for the other repositories. First check the current main for work that may already have landed, including squash merges. Skip any integrated changes.

```powershell
$base = 'a5d32486dc1cb18cb077aa42622599332b2ff3cc'
$tip = '432539555e5a3d97bd0052002589f947fc65491f'
git fetch origin refs/heads/archive/android-20261212
if ($LASTEXITCODE -ne 0 -or (git rev-parse FETCH_HEAD) -ne $tip) { throw 'Verify the archive tip' }
git fetch origin refs/heads/main
if ($LASTEXITCODE -ne 0) { throw 'Fetch main before proceeding' }
git log --reverse --oneline "$base..$tip"
git cherry FETCH_HEAD $tip $base
# After review, use this pair only when the whole series is still needed.
git switch -c review/android-20261212 FETCH_HEAD
if ($LASTEXITCODE -ne 0) { throw 'Choose a fresh review branch' }
git cherry-pick "$base..$tip"
```

Inspect conflicts on the review branch. Use `git cherry-pick --abort` to cancel a conflicted series. Reconcile the CLI handoff and regenerate its roadmap review against the new sources. Rebuild the dashboard assets and test the manager against the matching CLI build. Follow the setup and verification links above before proposing any merge. Keep grants off until a specific local test is approved. Check repository workflow costs and policy before publishing or opening a pull request.

The Satelligence adapter and a local test emulator completed a reversible Home → Settings → Home sequence. Hosted clients, production rollout and autonomous game decisions remain unverified. No account profiles, installer packages, private captures or replay corpora are needed to run the offline study tests.

## Optional read-only study

[Compare the study alone](https://github.com/MulattoTech/MTerm-CLI/compare/archive/android-20261212...archive/android-study-20261212). To reuse it after restoring the CLI, review and cherry-pick only the study commit above the archived CLI tip. It adds no installed CLI command. From this directory run the following with Node 24 and Python 3.12.

```sh
node --test observe.test.mjs reference.test.mjs
python -B -m unittest checks
```

The tests use invented unit names, boards, pixel patterns and compressed messages. The observer labels possible phases and counts visible markers. A banner can be stale. A column match cannot establish a map, a unit identity or a safe move. The experiment cannot send input. It is specific to one 1080 × 1920 portrait layout and uses Windows OCR.

For an optional local observation, build the CLI first and read [the device and privacy guidance](../../docs/ANDROID.md). Use only an authorized test instance. Set `MTERM_STUDY_ADB` to the absolute trusted ADB executable and `MTERM_STUDY_SERIAL` to the selected device. Run `node observe.mjs --observe 1` with the expected app already in front. Each invocation is limited to 1–30 samples. Exit before entering sensitive screens. OCR can miss prompts. The observer prints candidate summaries and keeps frames in memory.

The optional `research.py SNAPSHOT OUTPUT [REPLAY ...]` importer reads local configuration and base64/gzip replay files. Invoke it with Python, using inputs you are permitted to process and a new private output path outside the checkout. It retains selected labels, geometry, counts and digests. Keep the output private. Set `MTERM_STUDY_REFERENCE` only to a trusted local output if you need reference matching. Without it, live observation uses no reference identities or formations. Neither the importer nor the offline tests fetch data.
