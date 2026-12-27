# Talvext in one page

Author: Islam Elsayed

Talvext is a multi tenant web app that runs a small office's IT in one place: it watches their systems, opens an outage when one goes down, alerts the right person, takes support requests, and shows what Azure and AWS cost.

## What I built

1. **Tenant isolation enforced by the database.** Row level security is on for all 26 tables, and 26 test files run against a real Postgres to prove one organization cannot read another. See `tests/isolation/`.
2. **A CI pipeline with five jobs on every pull request.** Type check, lint, tests and a production build. A secret scan. A dependency audit. A check that every merged migration is applied to the live database. Terraform checks. See `.github/workflows/ci.yml`.
3. **Terraform checked in CI with no cloud credential.** Two modules, one for Azure and one for AWS, with 15 Terraform tests that run against mocked providers. See `infra/`.
4. **Cloud connections that store no secret.** Azure and AWS trust a short lived token through workload identity federation, and each organization gets its own audience so one customer cannot reach another's account. See `src/lib/azure/federation.ts`.
5. **Cloud cost monitoring for two clouds.** A daily job reads Azure Cost Management and AWS Cost Explorer with read only access, then alerts on a passed budget or an unusual day. See `src/app/api/cron/collect-costs/`.
6. **Monitoring and alerting.** A sweep every 5 minutes, an outage only after two failed checks in a row, alerts by email and Discord, and a watcher on GitHub every 30 minutes in case the sweep itself dies. See `src/lib/monitoring/incident-engine.ts`.
7. **An accessibility gate for WCAG 2.2 AA.** Status is always a shape and a word, never color alone. An axe scan of 11 pages fails on any serious finding, with no rule excluded. See `tests/e2e/accessibility.spec.mjs`.
8. **Secrets handled on purpose.** Customer AI keys are encrypted with AES 256 GCM before they reach the database, and no signed in user can read them back. See `src/lib/chat/encryption.ts`.

## By the numbers

| What | Count |
|---|---|
| Database tables, all with row level security | 26 |
| Database migrations | 32 |
| Test files | 124 |
| Tests | More than 2,300 |
| Tests in the tenant isolation suite | More than 650, in 26 files |
| CI jobs on every pull request | 5 |
| Terraform modules, and their tests | 2 and 15 |
| Browser test specs | 14 |
| Dated entries in the decision log | More than 70 |

## What has not run for real yet

Cloud cost monitoring is built and tested with recorded answers. It has not yet read a live Azure subscription or AWS account. Billing runs in Stripe test mode. The full list is in the [README](../README.md#what-is-not-done-yet).

## Where to look

| | |
|---|---|
| The live site | https://talvext.com |
| The diagrams | [ARCHITECTURE.md](ARCHITECTURE.md) |
| How each part works | [WRITEUP.md](WRITEUP.md) |

## Skills shown

TypeScript, Next.js, React, PostgreSQL, row level security, Supabase, Clerk, GitHub Actions, Terraform, Azure (Microsoft Entra, Cost Management), AWS (IAM, STS, Cost Explorer), Stripe, Vitest, Playwright, axe, Tailwind CSS, gitleaks, Vercel.
