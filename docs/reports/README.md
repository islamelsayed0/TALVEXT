# Talvext project reports

One report per piece of work: what was built and why, the architecture with diagrams, the wireframes, how it was verified, and what is still open. Decisions live in [DECISIONS.md](../DECISIONS.md); the whole system is drawn in [ARCHITECTURE.md](../ARCHITECTURE.md). A report is the readable story of one job.

| Report | Period | Status |
|---|---|---|
| [CI check up: what the pipeline catches, and the two things it was missing](ci-check-up/README.md) | 2026-12-25 | Fixed and verified. The dependency audit job runs on every pull request. |
| [Cloud cost monitoring for Azure](cloud-costs/README.md) | 2026-12-24 to 2026-12-25 | Built and tested locally. The daily job has not yet run against a live Azure subscription. |
| [Connecting Azure with no stored secret](azure-secretless/README.md) | 2026-12-25 | Built and tested locally. Not yet run against a live Azure tenant. |
| [The Azure setup as Terraform, checked in CI](infra-as-code/README.md) | 2026-12-25 | Validated and tested locally. The CI job passed on GitHub on 2026-12-27 ([run](https://github.com/islamelsayed0/TALVEXT/actions/runs/52127786238)). |
| [AWS costs on the cloud costs page](aws-costs/README.md) | 2026-12-25 | Built and tested locally. Not yet run against a live AWS account. |
| [The signed in screens, rebuilt from one shared kit](signed-in-screens/README.md) | 2026-12-27 | Merged and live. Not yet checked in a signed in session with real data. |
| [One day, three merges: a rebuilt landing page, Slack alerts, and a nonprofit waiver](release-2026-12-27/README.md) | 2026-12-27 | Merged and live. Nothing behind sign in has been checked on the live site yet. |

Each report follows the same order: summary, problem, what was built, architecture, wireframes, security, decisions and tradeoffs, verification, open items, skills shown.
