# CI check up: what the pipeline catches, and the two things it was missing

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Work | A test of every CI check, run by hand, with the gaps closed |
| Date | 2026-12-25 |
| Status | Fixed and verified locally. The new job has not yet run on GitHub. One item needs a manual step. |
| Author | Islam Elsayed |

## Summary

Every check in the pipeline was run by hand to see what it really catches. The secret scan, the type check, the lint, the tests and the migration guard all behave as designed. Two gaps came out of it.

First, CI had no dependency audit. Run by hand, `npm audit` reported 22 known advisories on the main branch, 3 of them critical, including one in the web framework. All 22 are now fixed and a new CI job keeps it that way.

Second, the scheduled workflow that watches the production monitor from outside had been switched off by GitHub for inactivity. Its last run was 2026-11-08. It needs one command to turn back on, and the runbook now says so.

## What was tested

| Check | How it was tested | Result |
|---|---|---|
| Lock file matches `package.json` | `npm ci` from clean | Passed |
| Type check | `npx tsc --noEmit` | Passed |
| Lint, including accessibility rules | `npm run lint` | Passed |
| Tests, including tenant isolation | `npm test` against a local database | 81 files, 1,105 tests passed. Tenant isolation: 22 files, 453 tests |
| Secret scan | gitleaks over all 219 commits on every branch | No leaks |
| Migration guard | Run with its secret removed | Exits 1 with a clear message. It fails closed |
| Dependency audit | `npm audit` on main | 22 advisories: 3 critical, 9 high, 10 moderate. No CI job existed |
| Production build | `npm run build` | Passed. Not in CI yet |
| Workflow state on GitHub | `gh workflow list --all` | CI active. Heartbeat disabled for inactivity |
| Last CI run on GitHub | `gh run list` | 2026-09-08, all three jobs green |

## What was fixed

### Dependencies brought to zero advisories

| Package | From | To | Why |
|---|---|---|---|
| next | 16.2.11 | 16.5.3 | Critical advisory in the framework. Also clears the advisories in sharp and postcss that ship with it |
| eslint-config-next | 16.2.11 | 16.5.3 | Kept in step with next |
| playwright | 1.54.1 | 1.66.1 | High advisory |
| vitest | 4.1.10 | 4.1.12 | Clears a critical advisory in vite, which it brings in |
| Transitive packages | | | Refreshed inside their existing ranges |

After the change: `npm audit` reports 0, the type check, lint and build pass, and all 1,105 tests pass.

### A dependency audit job in CI

```mermaid
flowchart LR
    PR["Pull request"] --> Q["quality\ntypes, lint, tests"]
    PR --> S["secret-scan\nour code"]
    PR --> D["dependency-audit\nother people's code"]
    PR --> M["migration-drift\nthe shared database"]
    D --> G{"High or critical\nin what ships?"}
    G -->|Yes| Red["Merge blocked"]
    G -->|No| Sum["Dev tool advisories\nwritten to the summary"]
```

The job fails a pull request when a package that ships to users has a high or critical advisory. Advisories in dev tools are reported in the run summary and do not block. The gate was proven both ways: it exits 0 on the fixed tree and 1 on the tree before the fix.

A test in the suite fails if the gate is ever disarmed with `|| true`, `continue-on-error` or a missing level.

### The heartbeat workflow

GitHub disables a scheduled workflow in a public repository after 60 days without activity. The heartbeat is the outside watcher for the production monitoring sweep, so this removed the one check designed to notice a dead deployment. The runbook now records the cause, the check and the one command that turns it back on.

## Decisions and tradeoffs

| Decision | Why | What it costs |
|---|---|---|
| Fix the tree before adding the gate | A gate that starts red gets switched off | The upgrade and the gate arrive together in one change |
| Block only on production packages | A lint plugin advisory should not stop an unrelated fix | Dev tool advisories depend on someone reading the summary |
| No scheduled audit | Scheduled workflows are the kind GitHub switches off | An advisory published in a quiet week waits for the next pull request |

## Not verified

- The new job has not run on GitHub. Nothing has been pushed.
- The Playwright specs in `tests/e2e` were not run against 1.66.1. They need a signed in app and a downloaded browser, and they are not in CI.
- The migration guard was not run against the hosted database. That needs a secret that stays with the repository owner.
- The lock file was written with npm 11 because npm 10.9.9 crashed while resolving one update. A clean `npm ci` with npm 10, which is what CI uses, installs it without error.

## Open items

| Item | Type | Status |
|---|---|---|
| Turn the heartbeat workflow back on | Mitigate | Waiting for the owner. One command, in the runbook |
| Push the branch and watch all four jobs run on GitHub | Verify | Waiting for a decision to push |
| Add the production build to CI | Prevent | Not started. It is the first item on the pipeline's own later list |
| Run the Playwright specs against the new version | Verify | Not started |

## Skills shown

GitHub Actions, CI pipeline review, npm audit, dependency upgrades, gitleaks, supply chain security, least privilege job permissions, fail closed guards, runbook writing.
