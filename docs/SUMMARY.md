# Talvext in one page

Author: Islam Elsayed

Talvext is a multi tenant web app that runs a small office's IT in one place: it watches their systems, opens an outage when one goes down, alerts the right person, takes support requests, and shows what Azure and AWS cost.

## What I built

1. **Tenant isolation enforced by the database.** Row level security is on for all 27 tables. The isolation suite has 27 test files, and 26 of them run against a real Postgres to prove one organization cannot read another. The other checks that the scheduled routes refuse a request with no secret, and needs no database. See `tests/isolation/`.
2. **A CI pipeline with five jobs on every pull request.** Type check, lint, tests and a production build. A secret scan. A dependency audit. A check that every merged migration is applied to the live database. Terraform checks, which run once for each module, so six runs in all. See `.github/workflows/ci.yml`.
3. **Terraform checked in CI with no cloud credential.** Two modules, one for Azure and one for AWS, with 15 Terraform tests that run against mocked providers. They are validated and tested, and not yet applied to a live account. See `infra/`.
4. **Cloud connections that store no secret.** AWS, and Azure on the recommended path, trust a short lived token through workload identity federation, and each organization gets its own audience so one customer cannot reach another's account. Azure also accepts a client secret, stored encrypted, for a tenant that cannot use federation. See `src/lib/azure/federation.ts`.
5. **Cloud cost monitoring for two clouds.** A daily job reads Azure Cost Management and AWS Cost Explorer, then alerts on a passed budget or an unusual day. On AWS the permission is one read action. On Azure it is the built in role Cost Management Reader, which reads cost data and can also open support requests. See `src/app/api/cron/collect-costs/`.
6. **Monitoring and alerting.** A sweep every 5 minutes, an outage only after two failed checks in a row, alerts by email, Discord and Slack, and a watcher on GitHub in case the sweep itself dies. The watcher is scheduled every 30 minutes, GitHub runs schedules on a best effort basis, and in practice its runs have been hours apart. See `src/lib/monitoring/incident-engine.ts`.
7. **Accessibility checked against WCAG 2.2 AA.** Status is always a shape and a word, never color alone. An axe scan of 11 pages fails on any serious finding, with no rule excluded. The scan and a keyboard pass are run by hand before a release, and are not yet in CI. See `tests/e2e/accessibility.spec.mjs`.
8. **Secrets handled on purpose.** Customer AI keys are encrypted with AES 256 GCM before they reach the database, and no signed in user can read them back. See `src/lib/chat/encryption.ts`.

## By the numbers

| What | Count |
|---|---|
| Database tables, all with row level security | 27 |
| Database migrations | 35 |
| Test files | 135 |
| Tests | More than 2,300 |
| Tests in the tenant isolation suite | More than 700, in 27 files, 26 of which use the database |
| CI jobs on every pull request | 5 definitions, 6 runs |
| Terraform modules, and their tests | 2 and 15 |
| Browser test specs | 14 |
| Dated entries in the decision log | More than 70 |

## What has not run for real yet

Cloud cost monitoring is built, and tested with answers written by hand. The Azure cost API was called against a real subscription once, in September 2026. The federated connection, the daily job and everything on AWS have not met a real cloud. Billing is set up with Stripe test keys. The full list is in the [README](../README.md#what-is-not-done-yet).

## Where to look

| | |
|---|---|
| The live site | https://talvext.com |
| The diagrams | [ARCHITECTURE.md](ARCHITECTURE.md) |
| How each part works | [WRITEUP.md](WRITEUP.md) |

## Skills shown

TypeScript, Next.js, React, PostgreSQL, row level security, Supabase, Clerk, GitHub Actions, Terraform, Azure (Microsoft Entra, Cost Management), AWS (IAM, STS, Cost Explorer), Stripe, Vitest, Playwright, axe, Tailwind CSS, gitleaks, Vercel.
