# Talvext operations runbook

The things a person has to do by hand. Everything else in this repository runs itself.

Related: [DECISIONS.md](DECISIONS.md) is the decision log and wins where it disagrees with the requirements. [DEPLOY_LOG.md](DEPLOY_LOG.md) is the dated record of what was deployed and what broke.

| Section | Topic |
|---|---|
| 1 | [The monitoring sweep and its scheduler](#1-the-monitoring-sweep-and-its-scheduler), with [cloud cost collection](#cloud-cost-collection-the-second-scheduled-job) |
| 2 | [Talvext monitors Talvext](#2-talvext-monitors-talvext) |
| 3 | [The operator error channel](#3-the-operator-error-channel) |
| 4 | [Backups and restore](#4-backups-and-restore) |
| 5 | [The commit hook that scans for secrets](#5-the-commit-hook-that-scans-for-secrets) |
| 6 | [Environment variables](#6-environment-variables) |
| 7 | [The domain and the Clerk production instance](#7-the-domain-and-the-clerk-production-instance) |
| 8 | [The platform AI key](#8-the-platform-ai-key) |
| 9 | [Billing and the live switch](#9-billing-and-the-live-switch) |
| 10 | [Telling customers about a change](#10-telling-customers-about-a-change) |

A note on host names. The scheduler, the outside watcher and the Clerk webhook all target `talvex-chi.vercel.app`, not the domain. That is on purpose and section 7 explains why.

---

## 1. The monitoring sweep and its scheduler

**The contract.** An outside scheduler, `cron-job.org`, sends a POST to `/api/cron/check-monitors` every five minutes with the header `Authorization: Bearer <CRON_SECRET>`. A GET runs the same sweep, for a manual run. The sweep has no entry in `vercel.json`. The one entry there is the daily cost collection described at the end of this section.

**Why this has its own section.** It has failed in production. The scheduler turned its own job off after a 405, at a time when the value it was sending no longer matched the deployment's `CRON_SECRET`. Monitoring stopped and nothing noticed.

**What watches it now.**

| Layer | Catches | Does not catch |
|---|---|---|
| The stale warning on the dashboard | A stale sweep, whenever an admin looks | Anything while nobody is looking |
| `.github/workflows/heartbeat.yml`, scheduled every 30 minutes | A stale sweep, a dead deployment, a dead database, on its next run | Anything between runs. GitHub runs schedules on a best effort basis, and in practice the runs have been several hours apart |
| Talvext monitoring itself (section 2) | A dead deployment or database, while the sweep is alive | **A dead sweep.** Its own checks are run by that same sweep |

Read the last row twice. The GitHub workflow is the real watcher.

All three read freshness, not success. A sweep that ran with failed steps still stamps the heartbeat. The failed steps go to the operator channel (section 3).

**When the workflow goes red, in order:**

1. Open `https://talvex-chi.vercel.app/api/ops/heartbeat`. A 503 with a large `ageSeconds` means the sweep is the problem, not the workflow. A 503 also comes back when the heartbeat row cannot be read, so if the age looks wrong go to step 2.
2. Open `https://talvex-chi.vercel.app/api/health`. A 503 there means the deployment or the database is the problem, not the scheduler.
3. Open the job in `cron-job.org`. Confirm it is **enabled** (it turns itself off after repeated failures), the method is **POST**, and the address is exact.
4. Compare the bearer value in the scheduler with `CRON_SECRET` in the Vercel project. This is the pair that has drifted before.
5. If you change `CRON_SECRET` in Vercel, **trigger a fresh build from a new commit**. A plain redeploy can reuse the previous deployment's environment snapshot.
6. Nothing needs replaying. Once the sweep runs, the warning clears within one interval and the workflow goes green on its next run.

**Do not** point a system at `/api/cron/check-monitors`. Without the bearer value it records as always down. With it, every check would start a sweep.

### GitHub turns the watcher off after 60 quiet days

GitHub disables a scheduled workflow in a public repository when the repository has had no activity for 60 days. This happened once. The last run was on 8 November 2026, and on 25 December 2026 the workflow was found in the state `disabled_inactivity`. Nothing announces it, and pushing a commit does not turn it back on.

```bash
gh workflow list --all          # check the state
gh workflow enable heartbeat    # turn it back on
```

On 27 December 2026 the workflow was active and its last run passed ([run](https://github.com/islamelsayed0/TALVEXT/actions/runs/52163247302)). After any break of more than a few weeks, run the first command before trusting the watcher.

### Cloud cost collection, the second scheduled job

**The contract.** Vercel Cron sends a GET to `/api/cron/collect-costs` once a day, on the schedule in `vercel.json` (`0 6 * * *`, so between 06:00 and 06:59 UTC). Vercel adds `Authorization: Bearer <CRON_SECRET>` itself from the project's own variable, so there is no second copy of the secret to keep in step. It runs on the production deployment only. A POST runs the same job.

**Why it is not part of the sweep.** It used to be. A cloud that answered slowly could hold the sweep past its 60 seconds, so the heartbeat was never written and monitoring read as dead. The sweep now makes no call to a cloud. See the entry of 26 December 2026 in the decision log.

**What one run does.** For each connection that has not been tried yet today (UTC) and whose plan includes cloud costs: one pull, the savings tips for Azure, then the cost alerts. Every attempt is stamped on the connection, so a second run later the same day skips it. That is what makes a manual run reasonable, not free of risk: two runs that overlap can both pull the same connection, because a run reads its list before it stamps. One pull can be several requests, up to five pages on AWS and a second Azure API after a 429. AWS bills the customer about a cent a request, so do not start a run while another is going.

**To run it by hand:**

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" \
  https://talvex-chi.vercel.app/api/cron/collect-costs
```

The answer is counts only: how many were due, pulled and failed for each cloud, how many were left for the next run, how many platform steps failed, and how many owed subscription cancels were asked about (`cancellations`, see section 9).

**One step that is not about cloud costs.** After its heartbeat is stamped, the same run asks Stripe again about every subscription cancel that failed earlier. It asks about four at most, the one waiting longest first, and gives each ask four seconds. It asks about fewer when the pulls used most of the run. It cannot hold the heartbeat back, because the heartbeat is already written. Section 9 says what to do with what it reports.

**Its heartbeat.** The job stamps its own row, `costs`, in `platform_heartbeat`. The sweep's row is `sweep`. Neither job can move the other's row.

```sql
select id, last_run_at, last_success_at, step_failures, duration_ms
from platform_heartbeat order by id;
```

`last_run_at` on the `costs` row should be less than a day and an hour old. One organization's failed pull does not hold `last_success_at` back. That is the organization's stale numbers, shown to its admin on the cloud costs page. `last_success_at` lags only when the job could not do its own work, such as listing the connections. That is also posted to the operator channel.

**What watches it.**

| Layer | Catches | Does not catch |
|---|---|---|
| The cloud costs page, for each organization | That organization's numbers going two days without a good pull | Anything while no admin is looking |
| The operator channel | A run whose own steps failed, or whose heartbeat could not be written | **A job that never runs.** A run that does not happen reports nothing |
| `.github/workflows/heartbeat.yml` | Nothing about this job | It reads the sweep's freshness only |

Read the middle row twice. If Vercel stops calling the job, nobody is told. Checking the `costs` row is a manual step until something outside the deployment watches it.

**First numbers.** A connection is read once right after it is saved (`src/app/api/cron/collect-costs/first-pull.ts`). That pull does not move the `costs` row and sends no alerts. If it was refused, the page says so, and connecting the same subscription or account again tries once more. A refusal by the cloud is logged as `azure.pull.failed` or `aws.pull.failed`. `costs.first_pull_failed` means the step around the pull broke. This pull writes cost rows too, so the daily job is not their only writer.

**An optional second schedule.** To shorten the wait after a refused first pull, add a job in `cron-job.org` that sends a POST to `/api/cron/collect-costs` every hour with the same bearer value as the sweep's job. A connection already tried today is skipped, so it should cost no customer anything extra. It does make this job depend on the same outside scheduler and the same copied secret as the sweep, which is why it is not the default.

**The database side.** Migration 032 adds the `costs` row. If a run ever reports `cron.costs.heartbeat_stamp_failed`, check that the row exists.

**Not yet proven.** The Azure cost API was called against a real subscription once, with a client secret, on 8 September 2026. The federated connection and everything on AWS have not met a real cloud, and the job has not been watched running on Vercel.

---

## 2. Talvext monitors Talvext

The platform monitors itself and publishes its own status page. It is a demo that is always on, and it gives a visitor something real to look at.

**The organization is a real Clerk organization**, created the normal way and copied into Postgres by the webhook. Do not insert a row into `organizations` by hand. A made up `clerk_org_id` breaks the rule every policy depends on: nobody could sign in to that organization and the webhook would never fix it. There is no seed script on purpose.

**Set up, once, about two minutes:**

1. Create an organization named `Talvext` in Clerk, signed in as the operator.
2. Confirm the sync landed. In Clerk, Webhooks, Message Attempts should show a 200 for `organization.created`. If `org_members` stays empty, the membership event is not subscribed. [DEPLOY_LOG.md](DEPLOY_LOG.md) records this exact fault as Fault 2.
3. In Talvext, switch to that organization and add three systems with a five minute interval. The free plan allows two, so this organization needs a plan that allows three:

   | Address | What it proves |
   |---|---|
   | `https://talvex-chi.vercel.app/` | The deployment serves pages |
   | `https://talvex-chi.vercel.app/api/health` | The app can reach Postgres |
   | `https://talvex-chi.vercel.app/api/ops/heartbeat` | The address the outside watcher depends on is answering |

4. Settings, Status page: turn it on with the slug `talvext`. The default slug in `tests/e2e/health.spec.mjs` must match, so change both in the same pull request. That file reads the slug from a variable named `TALVEX_SLUG`, which keeps its old spelling.
5. Settings, Notifications: set the email address so the platform's own outages go somewhere.

**Verify:** `BASE_URL=https://talvex-chi.vercel.app node tests/e2e/health.spec.mjs`

### What this is not

**Self monitoring cannot detect a dead sweep.** The three systems above are checked by the same sweep whose health is in question. When it stops, they stop being checked, and the status page freezes on whatever it last saw, which is usually all up. It looks reassuring at exactly the moment it should not.

What it does catch, while the sweep is alive, is a dead deployment or a dead database. That is worth having. It does not replace `.github/workflows/heartbeat.yml`.

A total outage takes both the checker and the checked with it. That is true of self monitoring anywhere, and it is the reason the outside watcher in section 1 is not optional.

---

## 3. The operator error channel

`OPS_DISCORD_WEBHOOK` receives Talvext's own platform failures. It must never be a customer's webhook from notification settings. Customers are alerted by email, Discord and Slack. This channel is separate from all three and is Discord only.

**Set up.** Create a channel in your own Discord server, create a webhook for it, and set the full address as `OPS_DISCORD_WEBHOOK` in the Vercel project. Then trigger a fresh build from a new commit.

When it is unset, platform errors are logged once and not posted. That is the intended behavior on a local machine.

**What it can and cannot tell you.** It runs inside the same deployment that produced the error, so it reports a failing step inside a running job. It reports nothing if the deployment is down. That case belongs to the workflow in section 1.

**Six reports are about a paid plan, and each carries a Stripe subscription id.** The id is in the report because the organization that held it may be gone. What to do with each is in section 9, under "Subscription cancels Talvext makes on its own".

| Report | It means |
|---|---|
| `clerk.org_deleted.cancel_failed` | An organization was deleted and its paid plan could not be canceled at Stripe |
| `stripe.orphan_checkout.cancel_failed` | A checkout was paid after its organization was deleted, and the cancel failed |
| `stripe.extra_subscription.cancel_failed` | An organization got a second subscription, and the cancel of the second one failed |
| `stripe.orphan_checkout.canceled` | A checkout was paid after its organization was deleted. The subscription is canceled. A charge may need a refund |
| `stripe.extra_subscription.canceled` | A second subscription for one organization is canceled. A charge may need a refund |
| `cron.costs.cancellations_failed` | The daily retry could not read or write its own table. No cancel was asked about that day |

A failed cancel is no longer lost when this report is missed. It is written to `subscription_cancellations` before Stripe is asked, and the daily job asks again until Stripe confirms. The report repeats every day until then.

---

## 4. Backups and restore

**What cannot be done.** Supabase point in time recovery is a paid add on to a paid plan, and this project's Supabase organization is on the **free** plan. The requirement "point in time recovery enabled" is **not met** and cannot be met without spending money. That is a budget decision, not an engineering one. Report the backup requirement as partly met, never as done.

One Supabase project also backs development, preview and production. There is nowhere to restore to without disturbing the only database, which is why the drill below restores into a local stack.

**What is met.** The second half of the requirement: a restore procedure that is written down and has been run once. It was run on 30 July 2026, and [DEPLOY_LOG.md](DEPLOY_LOG.md) has the result.

### Taking a dump

```bash
npm run db:dump          # writes ./backups/<UTC timestamp>/{schema,data}.sql
```

`./backups/` is ignored by git. **A dump contains every tenant row in the database.** Treat the file the way you would treat the database. Do not commit it, do not put it in a shared drive, and delete it when the drill is over.

Nothing takes a dump on a schedule. Take one by hand:

- before applying any migration that drops or rewrites a column
- before any repair of the migration history table
- before production is moved to its own Supabase project

### The restore drill

The proof is not that the commands exit with zero. It is that the **isolation suite passes against the restored data**. The suite exercises the policies, grants and triggers it has tests for. It is not a list of every constraint in the schema.

```bash
npm run db:start
# wipe the local public schema, then load the dump into it
docker exec -i supabase_db_TALVEX psql -U postgres -d postgres -q \
  -c "drop schema if exists public cascade; create schema public;"
docker exec -i supabase_db_TALVEX psql -U postgres -d postgres -q < backups/<ts>/schema.sql
docker exec -i supabase_db_TALVEX psql -U postgres -d postgres -q < backups/<ts>/data.sql
npx vitest run tests/isolation      # this passing is the proof
npm run db:reset                    # put the local stack back to migration state
```

**Expect errors on the data step.** There were seven when the drill was run on 30 July 2026, before the later migrations, all of the form `relation "storage.<table>" does not exist`. The local stack does not run the Storage service and Talvext stores no files, so those tables are empty and their absence is harmless. Any error that names a `public.` table is real and must be looked into.

### What this does not cover

| Gap | Detail |
|---|---|
| No schedule | The recovery point is whenever the operator last ran `npm run db:dump` |
| No copy elsewhere | The dump lives wherever it was written |
| No automated check | The drill is manual |

Automatic dumps into GitHub Actions artifacts were considered and **rejected**. That would put a second full copy of the tenant database somewhere with weaker access control and 90 days of retention.

**This must change before the first real customer**, together with moving production to its own Supabase project. Those two decisions move as a pair.

---

## 5. The commit hook that scans for secrets

`npm ci` runs `git config core.hooksPath .githooks`, so `.githooks/pre-commit` installs itself. It scans staged changes with `gitleaks git --staged --redact`.

**It fails closed when gitleaks is missing.** A fresh machine cannot commit until `brew install gitleaks` has run. That is on purpose: a hook that passes when the scanner is absent gives confidence without cover. To commit without scanning, say so with `git commit --no-verify`.

The hook is a convenience that catches a mistake before it enters history. **The gitleaks job in CI is the boundary**, because a local hook can be skipped and is absent on any machine that has not installed the packages.

---

## 6. Environment variables

Every variable the app reads is documented in `.env.example`. Its last section lists the main ones the scripts, CI and browser tests use. `tests/env-hygiene.test.ts` checks a fixed list of 13 names and that no value looks like a real credential. Two traps have each cost real debugging time:

- **`NEXT_PUBLIC_*` values are inlined at build time.** Changing one in the Vercel dashboard does nothing until a new build runs.
- **A plain redeploy can reuse the original deployment's environment snapshot.** After setting or changing any variable, push a commit.

Preview deployments were never fully configured, so a preview build cannot be relied on for sign in or database access. Finishing that is a dashboard task, tracked in [DEPLOY_LOG.md](DEPLOY_LOG.md).

---

## 7. The domain and the Clerk production instance

**Status: partly done.** Steps 1 and 2 were finished on 4 August 2026. `talvext.com` is attached to the Vercel project and serves the app, and `www` redirects to it. DNS is at Cloudflare with every record set to DNS only. The proxy was tried and reversed the same day, and the decision log entry of 4 August 2026 says why. Clerk still runs **development** keys, so steps 3 to 9 remain. Every step involves DNS and three dashboards, and none of it can be automated.

**Why it matters.** On a development instance, a signed out request for `/dashboard` with no browser behind it gets a **404 and not a redirect to sign in** (`x-clerk-auth-reason: protect-rewrite, dev-browser-missing`). Checked on 27 December 2026: `curl -sI https://talvext.com/dashboard` returned that 404, and the same request sent the way a browser sends it was redirected (307) toward sign in. So a person in a browser gets through, and a link preview does not. Whether a production instance answers the bare request differently has not been observed. The site also shows a development banner.

**Do the steps in order.** Several wait on DNS, and step 5 has a failure that looks like a bug somewhere else.

### Step 1. The domain is chosen: talvext.com

`talvext.com` was bought on 3 August 2026, after the rename recorded in the decision log on the same date.

The name gets written into `clerk.<domain>` and `accounts.<domain>` DNS records, a Google OAuth client and a Clerk webhook endpoint. Changing it later means doing this whole section again.

### Step 2. Vercel: attach the domain

In Vercel, open the project named `talvex`, then Settings, Domains, Add.

| Where the domain was bought | What to do |
|---|---|
| Through Vercel | Nothing more. DNS is set up for you |
| Elsewhere | Either point the name servers at Vercel, or keep your own DNS and add the records Vercel shows. Copy the values from its screen |

Vercel issues the TLS certificate itself once DNS resolves. Expect minutes, sometimes hours. Decide whether the main host is `talvext.com` or `www`, and set the other to redirect.

### Step 3. Clerk: create the production instance

In the Clerk dashboard, open the **Talvex** application (the application object kept its earlier name), then use the environment switcher at the top to **create a production instance**. This is not a new application.

Clerk offers to copy your development settings. Accept, then **check each setting anyway**. Not everything copies, and the two that matter most are in steps 4 and 5.

Clerk asks for the production domain and returns DNS records to add:

| Record | Kind | Purpose |
|---|---|---|
| `clerk.<domain>` | CNAME | The Frontend API |
| `accounts.<domain>` | CNAME | The hosted account pages |
| `clkmail`, `clk._domainkey`, `clk2._domainkey` | CNAME | Email |

These records are why this was put off. They cannot be added to a `*.vercel.app` address, because Vercel owns that zone.

**Every one of these records must be DNS only (grey cloud) in Cloudflare.** Cloudflare sets new records to Proxied by default, and a proxied `clerk.` or `accounts.` record fails Clerk's check with no error that points at the cloud icon.

Clerk verifies the records on its own screen. Give it time before assuming failure.

### Step 4. Google: your own OAuth application

The development instance used Clerk's **shared** Google credentials, which is why the consent screen says `accounts.dev`. A production instance may not use them.

1. In Google Cloud Console, create or pick a project for Talvext.
2. APIs and Services, OAuth consent screen. Choose External. Fill in the app name, a support address and a developer contact.
3. Credentials, Create Credentials, OAuth client ID, Web application.
4. **Do not guess the redirect address.** In Clerk, go to User and Authentication, Social Connections, Google, and turn off "Use shared credentials". Clerk then shows the exact redirect address. Paste that.
5. Paste the Google client ID and secret back into the same Clerk screen.

### Step 5. Supabase: third party auth, and the trap

Clerk's setup page at `dashboard.clerk.com/setup/supabase` prepares a Clerk instance for Supabase. **Run it against the production instance.** Then, in the Supabase dashboard for the project: Authentication, Third Party Auth, add a Clerk integration for the **new** domain.

**Read this part twice.** That setup adds a `role: authenticated` claim to Clerk session tokens, and **it is set per instance. It does not carry over from development.**

If you miss it, nothing looks broken. The app deploys, the domain resolves, Google sign in works, and the dashboard comes up **completely empty**. The token reaches Postgres without the role, so every policy matches nothing and every query returns zero rows. It looks the same as an account with no data, so it gets blamed on whatever screen was open.

Nothing else about the database changes. There is no migration, and the isolation suite is unaffected because it makes its own tokens against a local stack.

### Step 6. Vercel: swap exactly two variables

In the **Production** environment:

| Variable | From | To |
|---|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | `pk_test_...` | `pk_live_...` |
| `CLERK_SECRET_KEY` | `sk_test_...` | `sk_live_...` |

`CLERK_WEBHOOK_SIGNING_SECRET` waits for step 7, because it does not exist yet.

**Change nothing else.** Above all, do not rotate `API_KEY_ENCRYPTION_SECRET`. That would make every stored AI provider key unreadable, and every organization would have to add theirs again.

### Step 7. Clerk: create the webhook endpoint again

Webhook endpoints belong to an instance, so the development one does not follow you. In Clerk (production instance): Configure, Webhooks, Add Endpoint.

- **Address:** `https://talvex-chi.vercel.app/api/webhooks/clerk`. Use the `vercel.app` host, **not** the domain. Whatever sits in front of the domain, now or later, could challenge or drop webhook deliveries. That does not raise an error. It quietly stops organization sync. The outside watcher and the scheduler target the `vercel.app` host for the same reason.
- **Events:** exactly the six that `src/lib/db/clerk-sync.ts` handles: `organization.created`, `organization.updated`, `organization.deleted`, `organizationMembership.created`, `organizationMembership.updated`, `organizationMembership.deleted`.
- **Secret:** copy the new signing secret (`whsec_...`) into `CLERK_WEBHOOK_SIGNING_SECRET` in Vercel Production.

**Signing secrets are per endpoint.** Using the development value again gives a 400 on every delivery, which reads as a broken app, not a wrong secret.

### Step 8. Redeploy from a new commit

Not a plain redeploy. Both reasons are in section 6.

### Step 9. Verify, in this order

Each check rules out a cause for the next one.

1. `https://<domain>/` returns 200 and shows **no Clerk development banner**.
2. `https://<domain>/dashboard`, signed out, in a private window, **redirects to sign in on your own domain**, without passing through an `accounts.dev` address. If it passes through one, the deployment is still on development keys, so step 6 or step 8 did not take. Use a browser for this check. A bare `curl` got a 404 on the development instance, and whether production answers it differently has not been observed.
3. Google sign in shows **your** consent screen, not `accounts.dev`.
4. Create a throwaway organization. In Clerk, Webhooks, Message Attempts, confirm a 200 for **both** `organization.created` and `organizationMembership.created`. Then confirm matching rows in `public.organizations` and `public.org_members`. A missing membership row quietly turns off every admin only feature.
5. Sign in as an existing user with real data and confirm the dashboard shows it. An empty dashboard here usually means the role claim from step 5 is missing. If the claim is there, check that the organization and the membership rows from check 4 exist.
6. `BASE_URL=https://<domain> node tests/e2e/health.spec.mjs`

### Afterwards: the self monitoring systems are database rows

The three systems from section 2 point at `talvex-chi.vercel.app`. They live in the `monitors` table, so they are changed in the app (Systems, each one, Edit), not in a pull request. The old `vercel.app` address keeps working. Nothing breaks when a domain is attached. Things only become stale, which is harder to notice.

### Which `vercel.app` references may change

Make one small pull request after the Clerk production instance is live. Do not find and replace across the repository, because that would rewrite the dated records.

**These point at the running deployment and may be updated:**

| Where | What it is |
|---|---|
| `.github/workflows/heartbeat.yml` | The outside watcher's target |
| `tests/ops-heartbeat.test.ts` | Asserts the workflow contains that address, so **it changes in the same commit or CI goes red** |
| `docs/RUNBOOK.md` | The two checks in section 1 and the three addresses in section 2 |
| `tests/e2e/health.spec.mjs` | The example in its header comment |

**Leave these alone. They are dated records:** `docs/DEPLOY_LOG.md`, the dated entries in `docs/DECISIONS.md`, `docs/PHASE_0_PLAN.md` and `docs/BRD.md`.

That pull request also carries a new decision log entry that supersedes the ruling that Talvext ships on a development instance, and a deploy log entry for what happened. Neither is written in advance.

---

## 8. The platform AI key

Managed AI answers run on a key the operator pays for. They serve organizations whose plan includes answers and who have no key of their own. Chat on an organization's own key never touches it.

**The contract.** `PLATFORM_AI_PROVIDER` is `anthropic` or `openai`, and the matching key variable is `PLATFORM_ANTHROPIC_API_KEY` or `PLATFORM_OPENAI_API_KEY`. Exactly one pair is valid. If the provider is unset, not recognized, or names a provider whose key is empty, the managed path is off. Organizations entitled to it see a plain message and the request form. Nothing fails at start.

**Two layers of protection.**

| Layer | What it limits |
|---|---|
| The count in the database | Each organization against its monthly allowance. It counts the `chat_messages` rows that are the answers. Two requests at the last included answer can both pass, so an organization can go one or two over |
| The spend limit at the provider | The total across every organization, and anything a bug could leak past the count |

The first protects each customer's experience. The second protects the operator's money. Keep both.

**Set up.**

| Provider | Steps |
|---|---|
| Anthropic | Create a workspace for this product only. Set a monthly spend limit you could afford to lose. Create the key inside that workspace. Set `PLATFORM_AI_PROVIDER=anthropic` and the key as `PLATFORM_ANTHROPIC_API_KEY` |
| OpenAI | Create a project for this product only. Set a monthly budget on it, and confirm on the project's limits page that reaching the budget rejects requests. A budget that only sends an alert stops nothing. Create the key inside that project. Set `PLATFORM_AI_PROVIDER=openai` and the key as `PLATFORM_OPENAI_API_KEY` |

Then build from a new commit (section 6).

**Models.** The managed path uses its own model table, `PLATFORM_MODELS` in `src/lib/chat/providers.ts`. It is kept apart from the defaults used with a customer's own key, so changing one never changes what the other pays for.

**What the log events mean.**

| Event | Meaning |
|---|---|
| `chat.platform_key.not_configured` | An entitled organization asked while no valid provider and key pair was set. Logged once per process |
| `chat.platform_key.failed` | The provider refused the key at answer time. Usual causes: the spend limit, rate limiting, or a revoked key. Members saw the plain message and the request form. There is no retry, because a retry would spend more against the limit that is firing |

**Rotation.** Create the new key in the same workspace or project. Update the matching variable in Vercel. Build from a new commit. When the new build is live, delete the old key and watch the operator channel. A `chat.platform_key.failed` after rotation means a stale build or a wrong paste.

---

## 9. Billing and the live switch

The live site is set up with Stripe test keys. The code accepts a live key if one is configured, so test mode is a setting. Nothing in the repository enforces it.

| Task | How |
|---|---|
| Create the test catalog | `npm run stripe:seed`. It creates the products and prices, and reports what already exists when run again |
| Receive events | Point a Stripe webhook endpoint at `/api/webhooks/stripe` and set `STRIPE_WEBHOOK_SECRET`. The route answers 503 when that secret is missing |
| See which mode is in use | The billing screen says when no real charge can happen. It works that out from the key in use |

**Going live is a decision a person makes.** No code path, scheduled job or migration does it. The conditions are recorded in the decision log entry of 7 August 2026. The seed script refuses a live key unless it is run with `--live`, and refuses `--live` unless the key is live. The landing page does not link to `/pricing` until then, and `tests/pricing-page.test.ts` holds that.

### Subscription cancels Talvext makes on its own

Talvext cancels a subscription without being asked in three cases. Each one is written to the table `subscription_cancellations` first and then asked of Stripe, so a failed ask is kept. The reasons are in the decision log entry of 28 December 2026.

| Reason in the table | When |
|---|---|
| `org_deleted` | An organization that pays was deleted in Clerk |
| `orphan_checkout` | A checkout opened before the delete was paid after it |
| `extra_subscription` | An organization that already has a living subscription got a second one |

**The retry.** The daily cost collection job (section 1) asks Stripe again about every row not yet done, until Stripe confirms the cancel or says the subscription is already gone. A row that fails again is reported again that day. A POST to `/api/cron/collect-costs` runs the retry at once.

**To see what is owed.** Run this in the Supabase SQL editor. No screen shows it, and no user session can read the table.

```sql
select subscription_id, reason, recorded_at, attempts, last_attempt_at, last_error
from subscription_cancellations
where done_at is null
order by recorded_at;
```

`last_error` is the class of the last failure, such as `StripeConnectionError`. It is never Stripe's own text.

| If | Then |
|---|---|
| A `cancel_failed` report arrives | Wait for the next daily run, or send the POST. If it fails again, open the subscription in the Stripe dashboard and cancel it there. The next run finds it gone and closes the row |
| `last_error` is `StripeNotConfigured` | The deployment has no `STRIPE_SECRET_KEY` while a subscription is still being charged. Set the key and redeploy, or cancel in the Stripe dashboard |
| `last_error` is `CancelTimedOut` | Stripe did not answer in four seconds. It is asked again the next day |
| A `canceled` report arrives | Nothing is owed. Look at the customer in the Stripe dashboard. If the first invoice was paid, decide on a refund and make it there. Talvext never refunds by itself |
| A row has been owed for days | The report has been repeating daily. Cancel in the Stripe dashboard |

**What is kept, and for how long.** A finished row is removed 30 days after it was done. A row still owed is never removed. The Clerk id of a deleted organization is kept in `deleted_organizations` for 30 days, so a late payment for it can be recognized. The privacy policy says both.

**What this does not catch.** A subscription that names an organization this database never held is left alone. Another environment may share the Stripe account, and its subscriptions are not ours to cancel. A subscription with no organization named on it at all is also left alone.

### Waiving a plan for one organization

A school, a charity or another nonprofit can be given a paid plan with the price waived. The request arrives as an issue on the repository, and a person approves it. Nothing in the app approves one.

A waiver is one row in `org_plan_grants`, called a plan grant. No signed in user can write that table, so no screen can do this. The only way is `npm run grant-plan`, which uses the service role key. The Stripe webhook never touches that table, so nothing Stripe sends can remove a grant. The reasons are in the decision log entry of 27 December 2026.

**What the script needs.** Two variables, `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, for the database you mean to change. It reads `.env.local` when that file exists. It never prints the key. Its first line of output names the database host, and says `NOT local: this is a real database` when it is one. Read that line every time.

**To grant.**

1. Find the organization. For the rehearsal, use its status page slug, its Clerk id (it starts with `org_`), or its database id. A name is not accepted, because two organizations can share one.
2. Run the command with no `--confirm`. This is the rehearsal. It looks the organization up, prints what it would do, changes nothing and exits with code 2.

   ```sh
   npm run grant-plan -- grant --org riverside-school --plan pro --reason "Public school, approved by hand" --until 2027-06-30
   ```

3. Check four lines of the output: the database, the organization, the plan with its end date, and the managed AI line.
4. The rehearsal ends with the exact command to run. It names the organization by its database id and ends in `--confirm`. Copy that line and run it. It ends with `Done. Grant ... is written and in force.`

**Why the last step is a copied line.** A slug can be changed, and then taken by another organization. A command typed again with the slug could reach a different organization than the one the rehearsal showed. So a run with `--confirm` refuses a slug, changes nothing, and prints the command with the id. The database id and the Clerk id never change, and either is accepted with `--confirm`. The same holds for `revoke`.

| Option | Meaning |
|---|---|
| `--plan` | `basic`, `pro` or `business` |
| `--reason` | Required. The organization's members can read it, so write it for them |
| `--until` | Optional end date as `YYYY-MM-DD`. The grant runs through the end of that day in UTC. Leave it out for no end date |
| `--managed-ai` | Optional, and refused with `--plan basic`. See the cost note below. Off unless given |
| `--by` | Optional name recorded as the person who granted. Default `Talvext operator` |
| `--confirm` | Without it nothing is written. With it, `--org` must be the database id or the Clerk id |

**What to check after a grant.**

| Check | Expected |
|---|---|
| `npm run grant-plan -- list --org riverside-school` | The new grant, marked `[in force]` |
| The organization's Settings, Audit | A row reading "Plan waived by Talvext", with the plan and the end date, by System |
| The organization's Settings, Billing | The plan, the status "Waived", "Waived by Talvext" with the end date, a price of $0, and no card asking them to upgrade |
| Their limits | A system past the free limit of two can be added |

You cannot open another organization's screens. Ask the admin who made the request to confirm the two screens, or trust the `list` output, which reads the same rows.

**To revoke.**

```sh
npm run grant-plan -- revoke --org riverside-school --reason "Asked to stop"
```

Rehearse first, then run the line the rehearsal prints. The grant stops counting at once. The organization moves to whatever plan it pays for, or to the Free tier. Nothing is deleted: systems past the free limit stay and keep being checked, and the limit only stops new ones. Their audit log gains "Plan waiver ended by Talvext". The row stays in the table with who revoked it and why.

**To change a grant.** A grant cannot be edited. Revoke it, then grant again. That is two commands and two entries in the organization's audit log, which is the point.

**When a grant reaches its end date.** It stops counting by itself, with no job and no entry in the audit log. The row stays open until the next grant for that organization, which closes it first, or until you revoke it. `npm run grant-plan -- list` shows every open grant and marks these `[ENDED, still open]`.

**What a waived organization gets.** The plan's limits: organizations, systems, the daily digest, and cloud costs on Business. It does not get managed AI answers. Its assistant runs on its own provider key, and that provider bills it. A waived organization that also pays keeps whichever is better, limit by limit, and can cancel its subscription without losing the waived plan.

**The cost note for `--managed-ai`.** With this flag the grant also carries the plan's managed AI answers, 300 a month on Pro and Business, made on the platform key in section 8. Talvext pays the provider for every one. Give it only when you mean to carry that cost, and remember the provider spend limit in section 8 is shared by every organization. The Basic plan includes no managed answers, so the script refuses the flag with `--plan basic`, and the table refuses the pair from any other writer.

| If | Then |
|---|---|
| The script says the organization already has a grant in force | Revoke it first, then grant again |
| The script says no organization matches | Check the slug or the id. Nothing was changed |
| The script exits with code 2 | It was a rehearsal, or a confirmed run that named a slug. Run the line it printed |
| The script says the value names two organizations | One organization's slug is spelled like another's database id. Use the Clerk id of the one you mean |
| The script refuses `--managed-ai` | The plan is Basic. Leave the flag out, or grant Pro or Business |
| A grant was given to the wrong organization | Revoke it with a reason that says so. Both rows stay, and both are in that organization's audit log |
| The organization is deleted | Nothing to do for the grant. Its grants are deleted with it. A subscription it still pays for is canceled the same way as for any other organization, and a cancel that fails is kept and retried as described above |

---

## 10. Telling customers about a change

The terms and the privacy policy promise two notices, and no code sends either. The operator sends them by hand.

| Promise | Where it is made |
|---|---|
| A material change to the terms or the privacy policy is announced through the Service or by email | Terms, section 22. Privacy policy, section 12 |
| A price change is emailed to an organization's admins before it applies, and it applies from the next renewal after the notice | Terms, section 9.6 |

**Who to write to.** Talvext's database holds no email addresses. Clerk does. In the Clerk dashboard, open each organization and note the address of every member whose role is admin. For a price change, write only to organizations with a paid plan. Stripe's customer list shows which those are.

**How to send it.**

1. Write the notice in plain words: what changes, the date it takes effect, and what to do if they do not agree (stop using the Service, or cancel before the next renewal).
2. Send it from the contact address printed in the terms, with the admins in Bcc so no customer sees another's address.
3. Send a price notice at least one full billing month before the new price is set in Stripe, so every organization has a renewal after the notice at the old price.
4. Only then change the document or the price. For the terms, move `TERMS_EFFECTIVE` and the dates in the text together. `tests/billing-checkout-rules.test.ts` fails if they drift.
5. Record the date, the wording and the number of recipients in [DEPLOY_LOG.md](DEPLOY_LOG.md). That entry is the only proof the notice was given.

**Where the database lives.** The privacy policy says the database is hosted in the United States. The hosted project is in the AWS region `us-east-1`. To confirm it, open the project's settings page in the Supabase dashboard, which shows the region. Check it again before any move to a new project, because a project's region is chosen when it is created.

**A security breach is a different notice.** The privacy policy, section 8, names the New York law and its thirty day limit. That notice has its own legal form, so get advice before sending it.
