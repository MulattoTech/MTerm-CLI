# The MTerm-CLI gateway and updater (`manager/`)

`manager/` holds the gateway that runs on the owner's PC and **Update MTerm-CLI**, which keeps its Desktop Commander
current. Start at [manager/README.md](../manager/README.md) and [manager/updater/README.md](../manager/updater/README.md).
The admin page that shows the gateway stays in MTechLabs-Access, which manages the M-TechLabs website.

This is not the six-tool staging gateway in `gateway/`.

## Change record: the move

- **UTC date:** 2027-01-02
- **Provider / model:** Anthropic Claude / unknown (self-reported)
- **Base:** MTerm-CLI `5f1998d`; source MTechLabs-Access `integrations/mcp-manager` on `main`, brought over with its history, up to its PRs 61 and 66
- **Decision:** the owner asked for everything about the MTerm-CLI tool to live in this repository
- **Changed after the copy:** the repository root that upstream qualification uses, the paths the updater uses for itself and for its record, the runbook's location note, one
  test for those paths, and `.github/workflows/manager.yml`
- **Tests:** `npm test` in `manager/` on Windows: 487 passed, 2 skipped. The root roadmap, parity and capability checks
  pass; the root build and tests were left to CI
- **Roadmap:** no stage change. The code moved and gained no capability
- **Next, not done:** point the installed updater clone and desktop button at this repository, move the gateway changes
  still open in MTechLabs-Access, then remove `integrations/mcp-manager` there
