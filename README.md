# Talvext

One place for a small office's IT: it watches their systems, opens an outage when one goes down, alerts the right person, takes support requests, and shows what Azure and AWS cost.

**Live:** https://talvext.com · **Its own status page:** https://talvext.com/status/talvext · **One page summary:** [docs/SUMMARY.md](docs/SUMMARY.md) · **Author:** Islam Elsayed

![The dashboard: what is down, what is waiting, the systems with their recent checks](docs/reports/signed-in-screens/screens/dashboard.jpg)

| Systems, for the IT admin | Get support, for staff |
|---|---|
| ![The Systems list with a strip of recent checks for each system](docs/reports/signed-in-screens/screens/systems.jpg) | ![The request box a member of staff sees first](docs/reports/signed-in-screens/screens/get-support.jpg) |

These are the real screens rendered with sample data for a made up office. They are not captures of a signed in session.

## What I built

| What | The numbers | Where to look |
|---|---|---|
| Tenant isolation enforced by the database | Row level security on all 29 tables. 28 test files and more than 700 tests. 27 of the files run against a real Postgres | `supabase/migrations/`, `tests/isolation/` |
| A CI pipeline | 5 jobs on every pull request: quality, secret scan, dependency audit, migration check, Terraform. Terraform runs once for each module, so 6 runs | `.github/workflows/ci.yml` |
| Terraform, checked with no cloud credential | 2 modules a customer applies in their own cloud, with 15 Terraform tests on mocked providers. Validated and tested, not yet applied to a live account | `infra/` |
| Cloud connections that store no secret | AWS, and Azure on the recommended path, trust a short lived token. Each organization has its own audience. Azure also accepts a client secret, stored encrypted | `src/lib/azure/federation.ts`, `src/lib/aws/sts.ts` |
| Cloud cost monitoring | 2 clouds, read once a day, with budget and unusual day alerts. AWS grants one read action. Azure grants the built in role Cost Management Reader, which reads cost data and can also open support requests | `src/app/api/cron/collect-costs/` |
| Monitoring and alerting | A sweep every 5 minutes, an outage after 2 failed checks in a row, and an outside watcher scheduled every 30 minutes. GitHub runs schedules on a best effort basis, so in practice its runs have been hours apart | `src/lib/monitoring/`, `.github/workflows/heartbeat.yml` |
| Accessibility checked against WCAG 2.2 AA | An axe scan of 11 pages with no rule excluded, run by hand before a release and not yet in CI. Status is a shape and a word, never color alone | `tests/e2e/accessibility.spec.mjs`, `src/components/status-mark.tsx` |
| Secrets handling | Customer AI keys encrypted with AES 256 GCM. A secret scan in the commit hook and on every pull request | `src/lib/chat/encryption.ts`, `.githooks/pre-commit` |

In total: 36 database migrations, and more than 2,300 tests in 138 files.

## How it fits together

```mermaid
flowchart LR
    person["Admin or staff<br/>in a browser"]
    visitor["Visitor<br/>no sign in"]
    clerk["Clerk<br/>sign in and organizations"]
    sched["Outside scheduler<br/>every 5 minutes"]
    watcher["GitHub Actions<br/>watcher scheduled every 30 minutes,<br/>in practice hours apart"]

    subgraph app["One Next.js app on Vercel"]
        pages["Signed in screens"]
        status["Public status page"]
        sweep["Monitoring sweep"]
        beat["Heartbeat address"]
        costs["Cost collection<br/>once a day"]
    end

    db[("Supabase Postgres<br/>row level security on every table")]
    alerts["Email, Discord and Slack"]
    clouds["Azure and AWS<br/>no stored secret when federated"]

    person --> clerk
    person --> pages
    visitor --> status
    pages -->|"the person's own token"| db
    status -->|"anonymous, a few columns"| db
    sched --> sweep
    sweep --> db
    sweep --> alerts
    watcher --> beat
    beat --> db
    costs --> clouds
    costs --> db
```

The full diagrams, the terms and the tables are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). How each part works is in [docs/WRITEUP.md](docs/WRITEUP.md).

| Part | Choice |
|---|---|
| App | One Next.js 16 app in TypeScript, on Vercel |
| Database | Supabase Postgres |
| Sign in | Clerk, with Clerk Organizations as the tenants |
| Alerts | Resend for email, Discord and Slack webhooks. All three are on every plan |
| AI | Each organization brings its own key for Anthropic, OpenAI or Google |
| Billing | Stripe, set up with test keys |
| Tests | Vitest, and Playwright with axe |

## Key decisions and what they cost

| Decision | What was traded away | Entry |
|---|---|---|
| Tenant isolation is proven against a real Postgres, not mocks | Tests need Docker, and they fail when the database is not running | [22 July 2026](docs/DECISIONS.md#2026-07-22--isolation-is-proven-against-an-ephemeral-local-supabase-stack-with-self-minted-jwts) |
| Clouds are connected with no stored secret, on the recommended path | A harder setup for the customer, and trust in the host's token service | [25 December 2026](docs/DECISIONS.md#2026-12-25--a-second-way-to-connect-azure-workload-identity-federation-no-stored-secret) |
| Cost collection is its own job, and a partial answer is refused whole | Numbers arrive once a day, and a failed pull shows old numbers | [26 December 2026](docs/DECISIONS.md#2026-12-26--cloud-cost-collection-is-its-own-job-and-an-unfinished-azure-answer-is-refused-whole) |
| A ticket is taken by its owner, never assigned, and the database settles a tie | No assignment by a manager, no teams, no priority | [26 December 2026](docs/DECISIONS.md#2026-12-26--a-ticket-can-have-one-owner-taken-never-assigned-and-the-take-is-the-databases) |
| The migration check is never merged past | A blocked pull request has to be reshaped until the check is green | [30 July 2026](docs/DECISIONS.md#2026-07-30--the-migration-drift-guard-is-never-merged-over) |

## What is not done yet

| Limit | Detail |
|---|---|
| Cloud costs have barely met a real cloud | The Azure cost API was called against a real subscription once, in September 2026. The federated connection, the daily job and everything on AWS have not. Their tests use answers written by hand |
| The rebuilt screens are not yet checked signed in | They were tested as static renders with sample data |
| Billing takes no real money | The live site is set up with Stripe test keys. Nothing in the code forces test mode: it would accept live keys |
| The live site uses a Clerk development instance | Checked on 27 December 2026: a signed out browser that opens `/dashboard` is redirected toward sign in, but a request with no browser behind it, such as `curl -sI https://talvext.com/dashboard` or a link preview, gets a 404 |
| One database backs every environment | Only the tests use a separate local database |
| No point in time recovery | Backups are a manual dump with a restore that was run once |

## Run it locally

You need Node 22, npm, Docker for the local database, and [gitleaks](https://github.com/gitleaks/gitleaks) for the commit hook.

```sh
npm ci              # install packages and point git at the commit hook
npm run db:start    # start a local Postgres and apply every migration from zero
npm test            # every unit test and the tenant isolation suite
npm run dev         # the app, which needs .env.local
npm run db:stop     # stop the local database
```

Copy `.env.example` to `.env.local` and fill it in. That file documents every variable the app reads. Its last section lists the main ones the scripts, CI and browser tests use.

## For nonprofits and schools

Schools, charities and other nonprofits can use Talvext without paying for a plan. Each request is read and approved by hand.

To ask, open an issue on this repository. Say who you are and what you would use it for.

One cost stays yours. The assistant runs on an AI provider key that your organization brings, and that provider bills you for what you use.

How it works: an approved organization gets a plan grant, a row in a table that only the operator can write, with `npm run grant-plan`. The app gives the organization the better of that grant and whatever it pays for, so nothing Stripe sends can remove it, and its admins see "Plan waived by Talvext" in their audit log and "Waived by Talvext" on the billing screen. The operator's steps are in [docs/RUNBOOK.md](docs/RUNBOOK.md#waiving-a-plan-for-one-organization).

The free plan already covers one organization and two systems with no request needed.

## Where to read more

| Document | What is in it |
|---|---|
| [docs/SUMMARY.md](docs/SUMMARY.md) | One page: what was built, by the numbers |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | The diagrams, the terms, the screens, the tables and a map of the code |
| [docs/WRITEUP.md](docs/WRITEUP.md) | Each part of the system: what it is, how it works, why, and how to check it |
| [docs/DECISIONS.md](docs/DECISIONS.md) | The dated decision log, newest first. It wins where it disagrees with the requirements |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | What a person has to do by hand to run it |
| [docs/DEMO.md](docs/DEMO.md) | A ten minute walk through of the live app |
| [docs/reports/](docs/reports/README.md) | One report per piece of work, with pictures and open items |
| [docs/BRD.md](docs/BRD.md) | The original requirements |
