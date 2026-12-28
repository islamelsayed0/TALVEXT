# How Talvext works, part by part

Author: Islam Elsayed

This page explains each part of the system in the same four steps: what it is, how it works, why it was built that way, and how to check it yourself. The pictures are in [ARCHITECTURE.md](ARCHITECTURE.md), which also has a table of terms. The dated decisions are in [DECISIONS.md](DECISIONS.md).

Two notes before reading.

- The screens say Systems and Outages. The code, the routes and the tables still say monitors and incidents. They are the same things.
- Every check command below is run from the repository root. Tests under `tests/isolation/` need the local database, started with `npm run db:start`. The other tests need nothing running.

| Part | Jump to |
|---|---|
| 1 | [Tenancy and row level security](#1-tenancy-and-row-level-security) |
| 2 | [Sign in and organizations](#2-sign-in-and-organizations) |
| 3 | [The monitoring sweep and the outage engine](#3-the-monitoring-sweep-and-the-outage-engine) |
| 4 | [Alerts](#4-alerts) |
| 5 | [Tickets and ownership](#5-tickets-and-ownership) |
| 6 | [The assistant, documents and bring your own key](#6-the-assistant-documents-and-bring-your-own-key) |
| 7 | [Cloud costs for Azure and AWS](#7-cloud-costs-for-azure-and-aws) |
| 8 | [Terraform and CI](#8-terraform-and-ci) |
| 9 | [Billing and metering](#9-billing-and-metering) |
| 10 | [Accessibility](#10-accessibility) |
| | [Smaller parts](#smaller-parts), [Four faults that changed the rules](#four-faults-that-changed-the-rules), [What is not done](#what-is-not-done) |

---

## 1. Tenancy and row level security

**What it is.** Many organizations share one database, and the database itself refuses to show one organization's rows to another.

**How it works.**

1. Row level security is a Postgres feature. When it is on for a table, the database tests every row against a rule, called a policy, before it returns or changes that row. Every one of the 29 tables turns it on in the migration that creates the table.
2. A signed in request carries the person's Clerk session token to the database. A token is a signed note that says who the person is and which organization is active. Each fact inside it is called a claim.
3. The function `clerk_active_org_id()` in migration 001 reads the organization claim. Clerk writes that claim in two shapes, so the function reads both.
4. Each policy compares a row's `org_id` with that claim. The shape is the same on every tenant table:

   ```sql
   org_id in (select id from public.organizations
              where clerk_org_id = (select public.clerk_active_org_id()))
   ```

5. Policies decide rows. Grants decide verbs and columns. A grant is permission for a database role to select, insert, update or delete, on a whole table or on named columns. For example, an admin may update `org_members.tags` and no other column of that table (migration 014), and nobody signed in may select the encrypted key column of `org_api_keys` (migration 007).
6. The app reaches the database through one client, `createOrgScopedClient` in `src/lib/db/client.ts`. It throws `MissingActiveOrgError` when the session has no organization, before any query runs.
7. A second client, `createAdminClient` in `src/lib/db/admin.ts`, uses the service role, which skips every policy. The comment at the top of that file lists every caller allowed to use it: the webhooks, the scheduled jobs, and a few narrow server reads and writes. Some of those run inside a signed in request, such as saving a chat message, reading plan limits, or the first cost pull after a cloud is connected.

**Why this way, and what it cost.** A tenant filter written in application code works until one query forgets it, and nothing reports the miss. A policy in the database cannot be forgotten by a new query. The cost is that every new table needs its policies and grants written by hand, and a test file to prove them. A second cost: a session with no organization matches no rows, which looks exactly like an empty account. That is why the client refuses to run without one.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npm run db:start` then `npx vitest run tests/isolation` | 28 test files. 27 run against a real Postgres built from the migrations, and `cron-route-auth.test.ts` needs no database. Tokens are made in both claim shapes |
| Open `tests/isolation/tenant-isolation.test.ts` | Two organizations, real rows written first, then each tries to read the other's |
| Open `tests/isolation/org-table-grants.test.ts` | An admin who tries to change a role is refused with error `42501` and the row is unchanged |

The suite does not skip when the database is missing. It fails and prints the command that starts it.

---

## 2. Sign in and organizations

**What it is.** Clerk handles sign in, and each Clerk organization is one tenant in Talvext.

**How it works.**

1. A person signs in with Clerk, with Google sign in turned on. `src/proxy.ts` sends anyone without a session away from `/dashboard` and `/select-org`. The rule itself is one function in `src/lib/auth/routes.ts`.
2. Every session must have an active organization. The organization switcher hides the personal workspace, and a session without an organization is sent to `/select-org`.
3. Supabase is set up to trust Clerk's tokens directly. This is called third party auth. The app forwards the Clerk token as the database access token, so there is no second sign in and no copied user table.
4. When an organization or a membership changes in Clerk, Clerk sends a webhook, which is a request it makes to Talvext. `src/app/api/webhooks/clerk/route.ts` checks its signature and rejects anything unsigned.
5. `src/lib/db/clerk-sync.ts` applies six event types to `organizations` and `org_members` with the service role. Clerk's admin becomes `admin`. Everyone else becomes `member`. When an organization is deleted, the same step first writes down that its Stripe subscription must be canceled, then asks Stripe to cancel it, then deletes the organization (`src/lib/billing/org-deletion.ts`). The note is kept in a table that does not go with the organization. If Stripe did not confirm, the operator channel is told and the daily job asks again until it does.
6. When a policy needs to know whether the caller is an admin, it calls `is_org_admin()` from migration 005. That function reads the `org_members` row. It does not read the role claim in the token.

**Why this way, and what it cost.** The token says what Clerk believed when it issued the token. The `org_members` row is written only by the webhook, and no user session holds a verb that can change a role, so it is the safer authority. The cost is a short gap: a brand new organization exists in Clerk a moment before the webhook lands, and screens show it as empty until then. The schema accepts four roles (owner, admin, technician, member) but the product assigns only two today.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/clerk-sync.test.ts` | Each event type maps to the right write, and a repeat delivery is harmless |
| `npx vitest run tests/auth-routes.test.ts` | Which paths need a session |
| `npx vitest run tests/isolation/org-table-grants.test.ts` | No signed in session can write a role |

**Not done.** The live site still runs on a Clerk development instance. Checked on 27 December 2026: a signed out browser that opens `/dashboard` is redirected toward sign in, but a request with no browser behind it, such as `curl -sI https://talvext.com/dashboard` or a link preview, gets a 404. The steps to move are in [RUNBOOK.md](RUNBOOK.md), section 7.

---

## 3. The monitoring sweep and the outage engine

**What it is.** A job checks each system on a timer, and a small set of rules decides when a failure is a real outage.

**How it works.**

1. An outside scheduler calls `/api/cron/check-monitors` every five minutes. The request carries a shared secret in a header, called a bearer token. `isAuthorizedCronRequest` in `src/lib/monitoring/cron-auth.ts` compares it in constant time and refuses everything when no secret is configured.
2. The sweep finds every active row in `monitors` whose interval has passed. The shortest interval is five minutes.
3. `runMonitorCheck` in `src/lib/monitoring/check.ts` sends a GET. An answer in the 200 range within 10 seconds means up. Anything else means down.
4. Before each request, and before each redirect, the check resolves the host name and refuses private and internal addresses. This stops a customer from pointing a check at Talvext's own network.
5. The result is written to `monitor_checks`.
6. `decide` in `src/lib/monitoring/incident-engine.ts` turns one result into at most one action. It reads no database and sends nothing, so it is easy to test. Its rules:

   | Situation | Action |
   |---|---|
   | First failed check | Stamp `monitors.failing_since` and wait |
   | Next check also fails | Open an outage, dated from the first failure |
   | Next check passes | A blip. Clear the stamp, open nothing |
   | A check passes while an outage is open | Close the outage. No person is needed |
   | Down again within 30 minutes of closing | Reopen the same outage |

7. The sweep performs the writes to `incidents` and `incident_events`, then sends alerts.
8. It removes raw checks older than 30 days and keeps daily totals in `monitor_daily_rollups`.
9. Last, it stamps the `sweep` row in `platform_heartbeat`. A heartbeat is a row a job writes each time it runs, so something else can tell the job is alive.
10. Three things read that stamp. The dashboard shows a stale warning in place of its usual sentence when the stamp is older than 15 minutes. `/api/ops/heartbeat` answers 200 when fresh and 503 when stale. `.github/workflows/heartbeat.yml` calls that address from GitHub. It is scheduled every 30 minutes, but GitHub runs schedules on a best effort basis. Measured over the 1,126 scheduled runs from 30 July to 27 December 2026, the usual gap was hours, the longest while the workflow was on was 11.9 hours, and GitHub switched it off for 47.9 days (8 November to 25 December) after 60 quiet days in the repository. So a dead sweep is noticed within hours, not minutes. An outside scheduler calling the same address would fix this.
11. A new system gets one check right after it is saved (`src/lib/monitoring/first-check.ts`), so it does not sit at Pending until the next sweep. If that first check fails it does not count toward the two in a row. Only the sweep's checks do.

**Why this way, and what it cost.** Waiting for a second failure means one dropped request does not page anyone. The cost is time: an outage usually opens five to ten minutes after the system really went down, and one sweep later when a run starts just before a system is due. The outage is dated from the first failure, so the recorded length stays true. The scheduler is outside the app because the hosting plan allows a scheduled call only once a day. The cost of that is a second copy of the secret, which has drifted once and stopped monitoring. The heartbeat and the outside watcher exist because of that fault.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/incident-engine.test.ts` | The rules in the table, driven through whole sequences of checks |
| `npx vitest run tests/monitor-url.test.ts` | Which addresses a check refuses |
| `npx vitest run tests/sweep-heartbeat.test.ts tests/ops-heartbeat.test.ts` | Fresh and stale, and that the workflow calls the real address |
| `npx vitest run tests/isolation/cron-route-auth.test.ts` | Both scheduled routes refuse a request without the token |
| `curl -i https://talvext.com/api/ops/heartbeat` | The live answer |

**Not done.** The address check resolves a name, and then the request resolves it again. An attacker who changes the DNS answer between the two could still reach an internal address. This is written down as an accepted risk.

---

## 4. Alerts

**What it is.** When an outage opens, reopens or closes, the organization is told by email, in Discord and in Slack. Those three are the channels, and all three are on every plan.

**How it works.**

1. An admin sets an email address, a Discord webhook address and a Slack webhook address in Settings, Notifications. They are stored in `org_notification_settings`, which only admins can read.
2. After the sweep writes an outage change, it calls `notifyIncidentEvent` in `src/lib/notifications/dispatch.ts`. That is the one place alerts fan out.
3. Email goes through Resend (`email.ts`). Discord gets a card (`discord.ts`). Slack gets the same words as a message made from that card (`slack.ts`), with the state said in words and no color. Each channel is tried on its own, so one that fails does not stop the others.
4. A reopen inside the cooldown sends nothing, so a system that flaps does not flood the channel. The cooldown never holds an open or a close. Email for opens and for closes are two settings an admin can switch off.
5. An admin can pause alerts for one system for up to 24 hours (migration 021). Checks still run and outages still open. Only the messages are held. The database enforces the 24 hour limit.
6. The same sweep warns when a system's TLS certificate is 14 days from expiry, 3 days from expiry, and expired, once each (migration 020).
7. On plans that include it, the sweep also sends one digest a day, by email only, at the time and in the time zone the organization chose. A day with nothing to report sends none.
8. Talvext's own failures go to a separate operator channel through `src/lib/ops/report.ts`. A customer's channel never receives them.
9. A Slack address is only ever `https://hooks.slack.com/services/` and what follows it. The form refuses anything else in words, the sender checks again before every post, and a database constraint holds the same rule (migration 034). The server makes the request, so this is also what stops the field being pointed at an internal address.

**Why this way, and what it cost.** A failed send is logged and dropped. It never fails the sweep, because the outage record matters more than the message about it. The cost is that a lost alert is not retried. Outage alerts are on every plan, because a monitoring product that cannot tell someone their site is down is broken, not cheaper. Slack is included in that. The BRD made it a paid extra, and the 2026-12-27 decision removed the gate.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/notifications.test.ts` | Which channel fires for which event, and the cooldown |
| `npx vitest run tests/slack.test.ts tests/slack-settings.test.ts` | Which addresses the Slack field accepts and refuses, what the message says, and that one channel failing does not stop the others |
| `npx vitest run tests/maintenance-windows.test.ts tests/cert-alerts.test.ts tests/digest.test.ts` | Paused alerts, certificate warnings and the digest |
| Settings, Notifications, Send a test | A real message to every saved channel |

**Not done.** Alert emails and the Discord and Slack messages still say "monitor" where the screens now say "system". A webhook address is shown in full to an admin on the settings screen and is stored as plain text, readable only by admins of that organization. The Discord post has no time limit. The Slack post has one, of five seconds. The Send a test button has no rate limit.

---

## 5. Tickets and ownership

**What it is.** Staff send requests, the IT team works them, and each ticket shows who has it.

**How it works.**

1. A member of staff writes a request on Get support. It becomes a row in `tickets` with their user id in `submitted_by`. The insert policy pins that column to the caller, so it cannot be forged.
2. A member sees only their own tickets. An admin sees every ticket in the organization. Both rules are policies from migration 005.
3. A ticket is open, in progress, resolved or canceled. Admins change the status. A member can mark their own ticket resolved, cancel it, or reopen it with a reason, through the database function `member_set_ticket_status` (migration 019).
4. Creating a ticket, changing its status and changing its owner each write a row to `ticket_events` through a trigger. Hiding a closed ticket from your own list does not. A trigger is a database function that runs by itself when a row changes. No user can write that trail directly.
5. Ownership is two columns from migration 031, `owned_by` and `taken_at`. No user session has a grant to write them.
6. An admin presses Take ticket. That calls the database function `take_ticket()`, which runs one statement: update the ticket where `owned_by` is null.
7. If two admins press it at the same moment, the second waits for the first, finds the ticket taken, and updates nothing. The function returns `already_taken` and the screen says someone else just took it.
8. Hand it back clears the owner. There is no way to assign a ticket to another person or pass it straight across.
9. An outage page has a button to open a ticket about that outage, so the two stay linked.

**Why this way, and what it cost.** "Who has this" matters for a team of three, and it needs no priority field and no new role. The check lives in the database because a check in application code is a read followed by a write, and two people can both read "free". Inside one statement there is no gap. The cost is that the feature is narrow on purpose: no assignment by a manager, no teams, no priority, no board.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/isolation/ticket-owner-isolation.test.ts` | Two takes at once, one winner, and no owner from another organization |
| `npx vitest run tests/isolation/ticket-isolation.test.ts tests/isolation/ticket-lifecycle-isolation.test.ts` | Who can see and change which ticket |
| `npx vitest run tests/ticket-owner.test.ts tests/tickets-screen.test.tsx` | The words and controls on the screens |

---

## 6. The assistant, documents and bring your own key

**What it is.** Staff can ask an assistant that answers from the organization's own help articles, using an AI provider key the organization supplies.

**How it works.**

1. An admin writes articles in Documents. Each is a row in `articles` with a category and a status of draft or published. The screen groups them into folders by category.
2. An article can be limited to an audience. Admins tag members, articles carry audience tags, and a member sees a published article when its audience is empty or shares a tag with them. That rule is a policy in migration 014.
3. An admin adds a key for Anthropic, OpenAI or Google in Settings, AI providers. This is called bring your own key.
4. `src/lib/chat/encryption.ts` encrypts the key with AES 256 GCM before it reaches Postgres. The secret that does the encrypting lives only in the server's environment. `org_api_keys` stores the ciphertext and the last four characters.
5. When someone asks a question, `src/lib/chat/retrieval.ts` picks search terms from the message and looks for up to three matching articles. It runs on the asking person's own database client, so the policies have already removed anything they could not open.
6. `src/lib/chat/key-vault.ts` reads and decrypts the key with the service role, for that one call.
7. The provider is called from the server. The reply and the ids of the articles used are written to `chat_messages` by the server. Users have no write grant on that table.
8. The reply is shown as plain text with the source articles under it. If the assistant cannot help, the conversation can become a ticket with a drafted title and summary.

**Why this way, and what it cost.** Because retrieval runs as the caller, the assistant cannot quote an article the person could not read themselves. No filter in application code has to remember to apply. The cost is plain term matching. There are no embeddings, so a question worded very differently from the article may find nothing. Replies are not streamed, so a long one arrives all at once. Bringing a key means the organization pays its own provider and Talvext carries no AI cost for them. The cost of that is the weight of holding someone's key, which is why it is encrypted, withheld from every user session, and never logged. Changing the encryption secret makes every stored key unreadable.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/encryption.test.ts` | A changed ciphertext fails to decrypt |
| `npx vitest run tests/chat-provider-log-scrub.test.ts` | A key planted in a request and in a provider error reaches no log line |
| `npx vitest run tests/isolation/chat-grounding-isolation.test.ts tests/isolation/article-isolation.test.ts` | A member without the tag gets no article and no citation |
| `npx vitest run tests/isolation/api-key-isolation.test.ts` | No signed in session can read the ciphertext |

---

## 7. Cloud costs for Azure and AWS

**What it is.** One page shows what an Azure subscription or an AWS account has cost this month, and Talvext reads those numbers without storing a password for either cloud.

**How it works.**

1. Workload identity federation means a cloud trusts a short lived signed token from Talvext's host in place of a stored password. The token has an issuer (who signed it), a subject (which app it is for) and an audience (who it is meant for).
2. The customer creates the trust in their own cloud, with the commands on the connect page or with the Terraform modules in `infra/`.
   - Azure: an app registration with one federated credential, and the role Cost Management Reader on one subscription.
   - AWS: an identity provider and a role whose only action is `ce:GetCostAndUsage`.
3. The admin pastes identifiers into the connect form. For Azure that is a tenant id, an app id and a subscription id. For AWS it is the role's full name (its ARN). None of these is a secret. They are stored in `azure_connections` or `aws_connections`.
4. To read costs, `mintFederationAssertion` in `src/lib/azure/workload-identity.ts` asks Vercel for a token. The audience is built by `federationAudience` from the organization's own row id, which comes from the signed in session or the connection row. It never comes from the form.
5. Azure exchanges the token for an access token. AWS exchanges it for credentials that last 15 minutes (`src/lib/aws/sts.ts`).
6. Talvext reads the costs: Cost Management for Azure, Cost Explorer for AWS. A failed pull is not retried. One pull can still be several requests: AWS answers in up to five pages, and when Azure answers 429 the pull asks a second Azure API once.
7. `/api/cron/collect-costs` runs once a day from Vercel Cron. It skips a connection already tried that UTC day, takes the oldest attempt first, and stops starting new ones after 35 seconds. Two runs that overlap could both pull the same connection, because a run reads its list before it stamps. Whatever it did not reach is still due on the next run. After its heartbeat, the same run asks Stripe again about subscription cancels that failed earlier (section 9).
8. Rows go to `azure_daily_costs` and `aws_daily_costs`. Azure savings tips from Azure Advisor go to `azure_recommendations`. Only admins of the organization can read them.
9. An answer that is not complete fails the whole pull, and the last complete numbers stay.
10. Three alerts use the same email, Discord and Slack channels: the month passed its budget, a day cost far more than usual, and an Azure client secret is about to expire.
11. A new connection is read once right after it is saved (`first-pull.ts`), so the page does not sit empty for a day. That makes two writers of the cost rows: this pull and the daily job.
12. The job stamps its own heartbeat row, `costs`. The monitoring sweep imports no cloud code at all.

**Why this way, and what it cost.**

- A secret that is never stored cannot leak from a backup and never needs rotating. The cost is a harder setup for the customer, and trust in the host's token service.
- Every customer trusts the same app, so the issuer and subject are the same for all of them. Without a per organization audience, an admin could type another customer's identifiers and read their bill. The audience closes that, and it is the customer's own cloud that refuses the wrong token.
- AWS bills the customer about a cent for each cost request. That is why there is one pull a day and no retry.
- A low total is worse than no total, because an admin would set a budget against it and never get an alert. That is why an unfinished answer is refused whole.
- Cost collection used to run inside the monitoring sweep. A slow cloud could hold the sweep past its time limit so that the heartbeat was never written. It is now a separate job.
- Azure can also be connected with a client secret, for a tenant that cannot use federation. The secret is encrypted the same way as an AI key. AWS has no such option.
- Cloud costs is part of the Business plan only.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/azure-federation.test.ts tests/aws-federation.test.ts` | The audience rule and the trust each cloud must hold |
| `npx vitest run tests/cost-collection-separation.test.ts` | The sweep's imports contain no cloud client |
| `npx vitest run tests/first-pull.test.ts tests/azure-pull.test.ts tests/aws-pull.test.ts` | The pull, the stamps, and the refusal of a partial answer |
| `npx vitest run tests/isolation/azure-isolation.test.ts tests/isolation/aws-isolation.test.ts tests/isolation/cost-collection-isolation.test.ts` | One organization cannot read or reach another's connection or costs |

**Not done.** The Azure cost API was called against a real subscription once, with a client secret, on 8 September 2026. The federated connection, the daily job and everything on AWS have not run against a real cloud. Their tests use answers written by hand. Whether Vercel gives the identity token to a scheduled job is read from its documentation and not yet observed. Nothing outside the deployment watches the `costs` heartbeat row.

---

## 8. Terraform and CI

**What it is.** The cloud setup a customer applies is written as code, and every pull request is checked by five automated jobs before it can merge. One of them runs once for each Terraform module, so GitHub shows six runs.

**How it works.**

Terraform is a tool that creates cloud resources from files, so the setup can be read, reviewed and removed. CI is the set of checks GitHub runs on each pull request.

| Terraform module | What it creates in the customer's cloud |
|---|---|
| `infra/azure-cost-reader/` | An app registration, its service principal, one federated credential, and one role assignment on one subscription |
| `infra/aws-cost-reader/` | An identity provider, one role with an exact match trust policy, and one inline policy with one action |

Neither creates a password, a key or a user. `terraform destroy` removes the access.

| CI job in `.github/workflows/ci.yml` | What it does |
|---|---|
| `quality` | Starts a real Postgres from the migrations, then runs the type check, lint, every Vitest test and the production build. The browser specs in `tests/e2e/` are not part of it |
| `secret-scan` | Runs gitleaks with the full git history fetched, so a secret in an older commit is found too |
| `dependency-audit` | Fails on a high or critical advisory in a package that ships to users |
| `migration-drift` | Compares the migration files with what the hosted database has recorded as applied |
| `terraform` | For each module: format check, provider download from the committed lock file, validate, and `terraform test` with mocked providers |

Three more guards sit around CI.

- `.githooks/pre-commit` scans staged changes with gitleaks. It refuses the commit when gitleaks is not installed.
- `tests/env-hygiene.test.ts` fails when `.env.example` holds anything shaped like a real credential, or when a browser visible variable name contains `SECRET`, `SERVICE_ROLE` or `PRIVATE`.
- `.github/workflows/heartbeat.yml` is the outside watcher from part 3.

**Why this way, and what it cost.**

- A mistake in these modules lands in someone else's cloud, so they get the same checks as application code. The Azure module has 6 tests and the AWS module has 9. They fail if the role is widened or a shared audience is accepted.
- The Terraform job uses mocked providers and never plans against a real cloud, so the pipeline holds no cloud credential. The cost is that it cannot prove the module applies cleanly to a real tenant.
- The migration check exists because merged code twice assumed a table change the live database did not have. Its rule is strict: when it is red, the work is reshaped until it is green, and it is never merged past.
- The local commit hook is a convenience, because anyone can skip it. The CI secret scan is the real boundary.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/infra-terraform.test.ts tests/ci-dependency-audit.test.ts tests/precommit-hook.test.ts tests/migration-drift.test.ts tests/env-hygiene.test.ts` | The modules create no secret, and each guard is wired as described |
| `cd infra/azure-cost-reader && terraform init -backend=false && terraform test` | The least privilege tests. Needs Terraform 1.7.0 or newer. 1.9.8 is the version CI pins |
| The Actions tab of the repository | The last run of each job |

On 27 December 2026 all six runs passed on `main` ([run](https://github.com/islamelsayed0/TALVEXT/actions/runs/52127786238)) and on [pull request 88](https://github.com/islamelsayed0/TALVEXT/pull/88) for this branch ([run](https://github.com/islamelsayed0/TALVEXT/actions/runs/52157346155)).

**Not done.** The browser specs in `tests/e2e/` do not run in CI. They are run by hand against a running app.

---

## 9. Billing and metering

**What it is.** Plans set limits, Stripe handles payment in test mode, and a usage page counts what each organization uses.

**How it works.**

1. The plan limits live in one place, `PLAN_LIMITS` in `src/lib/billing/entitlements.ts`.

   | Plan | Organizations | Systems | Managed AI answers a month | Daily digest | Cloud costs |
   |---|---|---|---|---|---|
   | Free | 1 | 2 | 0 | No | No |
   | Basic | 1 | 15 | 0, or 300 with the add on | Yes | No |
   | Pro | 1 | No limit | 300 | Yes | No |
   | Business | 10 | No limit | 300 | Yes | Yes |

2. An organization with no row in `org_billing` is on the free plan. That is the normal case.
3. To upgrade, an admin accepts the terms on the billing screen. The acceptance is recorded first, and only then is a Stripe checkout session created. An organization has one open checkout at a time. The session is recorded on the billing row, a second admin is sent to the same one, and a second subscription that lands anyway is canceled and reported.
4. Stripe reports the result by webhook to `/api/webhooks/stripe`. The route checks the signature, and refuses everything when its secret is not configured.
5. `src/lib/db/stripe-sync.ts` writes the plan and its limits to `org_billing` with the service role. It does not write what the event says. It reads the subscription from Stripe as it is at that moment and writes that, so an event delivered late cannot write the past, and an old subscription's event cannot replace the current one. Each event id is recorded in `stripe_webhook_events`, so a repeat delivery changes nothing.
6. A limit in the app asks `getEntitlements` or `resolveEntitlements`, which turn the billing row into plain answers such as how many systems are allowed.
7. A nonprofit can be given a plan with the price waived. That is a row in `org_plan_grants`, written only by an operator running `npm run grant-plan`. The same resolver reads it and answers with the better of the two, limit by limit: what the organization pays for, and what it was granted. The Stripe webhook never reads or writes that table, so a canceled subscription cannot take a granted plan away. Each grant and each revocation is written to the organization's audit log by a trigger.
8. A managed AI answer is one made on Talvext's own provider key, for a plan that includes them. A waived plan does not include them unless the grant says so. The count is the number of `chat_messages` rows marked `platform` this month. At the limit, the assistant points to the request form. Nothing is charged and nothing upgrades by itself. Answers made on the organization's own key are never counted.
9. Settings, Usage shows messages, tokens, checks and seats from `src/lib/db/usage.ts`. It only displays. Nothing is billed from it.

**Why this way, and what it cost.** The page a browser lands on after checkout is not trusted, because anyone can type that address. Only the signed webhook changes a plan. Limits are copied onto the billing row at write time, so a check reads one row and still works when Stripe is unreachable. A late payment keeps its limits while Stripe retries the card, and drops to free only when Stripe gives up. Alerts are on every plan. A waiver lives in its own table because the webhook rewrites the plan and its limits on every event, so a waiver stored on the billing row would last until the next event. It is granted by a script and not a screen because a screen would need a role above every tenant, and this app has none.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/billing-entitlements.test.ts` | The table above, number for number |
| `npx vitest run tests/stripe-sync.test.ts tests/stripe-webhook-route.test.ts tests/stripe-mode.test.ts` | Events map to the right plan, and bad signatures are refused |
| `npx vitest run tests/isolation/billing-isolation.test.ts tests/isolation/managed-ai-isolation.test.ts` | Only an organization's own admins read its billing row, and nobody signed in can write it |
| `npx vitest run tests/isolation/plan-grant-isolation.test.ts` | No signed in user can write a plan grant, one organization cannot read another's, and a grant outlives a canceled subscription |
| `npx vitest run tests/grant-plan-script.test.ts` | The operator script refuses bad arguments, writes nothing without `--confirm`, and writes only when the organization is named by an id that cannot change |
| `npx vitest run tests/isolation/billing-recovery-isolation.test.ts` | A failed cancel outlives its organization and is asked again until Stripe confirms, a late event changes nothing, and a second subscription is canceled |
| `npx vitest run tests/billing-actions.test.ts tests/billing-screens.test.ts tests/org-limit-gate.test.tsx` | A waived plan cannot be bought again from a stale form, both cancel screens name the same next plan, and an admin over the organization limit still reaches Billing |

**Not done.** The live site is set up with Stripe test keys. The code would accept live keys, so test mode is a setting and not something the repository enforces. Going live is a manual switch behind recorded conditions, and the landing page does not link to the pricing page until then. A waived plan is granted from a terminal and not from a screen, and none has been granted on the live site. A grant that reaches its end date stops counting but writes no audit entry of its own. Two things write `org_billing`: the Stripe webhook writes the plan and its limits, and checkout writes the latest acceptance of the terms and the one open checkout session, one of each per organization. A cancel that failed is asked again once a day and not sooner. A subscription Talvext cancels by itself is never refunded by itself: the operator is told, and decides.

---

## 10. Accessibility

**What it is.** The site publishes a commitment to WCAG 2.2 Level AA at `/accessibility`, and tests hold the parts of it that a test can hold.

**How it works.**

| Rule | How it is kept |
|---|---|
| No state by color alone | `src/components/status-mark.tsx` gives each state its own shape: circle for up, diamond for down, ring for pending, square for in progress, bar for paused. Each one sits beside a word. `tests/status-color-alone.test.ts` fails if two states share a shape |
| Focus is always visible | One `:focus-visible` rule in `globals.css`. The utility class `outline-none` would silently beat it, so `tests/a11y-foundation.test.ts` fails if that class appears anywhere |
| One h1 and one main region per page | The shared kit in `src/app/dashboard/_shell/table.tsx` provides both, and a skip link in the root layout jumps to the main region |
| Lint | `eslint-plugin-jsx-a11y` runs in the CI lint step |
| A scan of the running app | `tests/e2e/accessibility.spec.mjs` runs axe on 8 public pages and 3 signed in pages. Any finding rated serious or critical fails it. No rule is excluded. Without a saved sign in session it reports the 3 signed in pages as skipped. It is run by hand, not in CI |
| A keyboard pass | axe does not check that a focus ring exists, so each change is tabbed through by hand |

**Why this way, and what it cost.** A public commitment that nothing checks goes stale without anyone noticing. Putting the first four rules in tests and lint means CI fails when one breaks. The cost is that the last two are not automated gates: the scan and the keyboard pass depend on someone running them. Whether a focus ring is hidden under another element is found only by using the keyboard. The last keyboard pass found exactly that fault on a phone, where a focused row sat half under the assistant button.

**Check it yourself.**

| Command | What it proves |
|---|---|
| `npx vitest run tests/a11y-foundation.test.ts tests/status-color-alone.test.ts tests/design-rules.test.ts` | The focus rule, the shapes and the look and feel rules |
| `BASE_URL=http://localhost:3000 node tests/e2e/accessibility.spec.mjs` | The axe scan, against an app you have running |
| Press Tab through any page | Every stop shows a ring |

**Not done.** The axe scan is run by hand, not in CI. The rebuilt screens were checked as static renders with sample data and have not been scanned in a signed in session. Safari has not been checked.

---

## Smaller parts

| Part | What it is | Where |
|---|---|---|
| Audit log | An append only record of sensitive actions. Triggers write it in the same transaction as the change. A trigger refuses every update, and every delete except the one that removes a whole organization. That holds for the service role too. An entry made by a webhook has no actor, and an entry about a deleted system or inventory item keeps its name | Migration 013, `tests/isolation/audit-log-isolation.test.ts` |
| Public status page | A page anyone can open for an organization that turned it on. It reads as `anon`, which can select a few named columns and nothing else | Migration 011, `src/app/status/[slug]/`, `tests/isolation/status-page-isolation.test.ts` |
| Inventory | Stock on hand with a minimum level. Running low is worked out when read, never stored. Admin only | Migration 016, `tests/isolation/inventory-isolation.test.ts` |
| Rate limits | A sliding window held in memory, per server instance | `src/lib/rate-limit.ts`, `tests/rate-limit.test.ts` |
| Logging | One module writes every log line as one line of JSON, and takes only flat values, so no object or stack trace can be logged. Callers pass names, counts and error class names. The exception: the two webhooks and the sweep log a database error message as text, and one Stripe sync error can hold a Clerk organization id | `src/lib/log.ts`, `tests/log.test.ts` |
| Screens | Each route's `page.tsx` fetches and decides. A pure component in `ui.tsx` draws, so it can be tested with no session and no database | `src/app/dashboard/`, the `*-screen.test.tsx` files |

---

## Four faults that changed the rules

Each of these is recorded in [DECISIONS.md](DECISIONS.md) or [DEPLOY_LOG.md](DEPLOY_LOG.md).

**The claim that could write the column.** Migration 001 let a caller whose token said admin insert and update membership rows. A later ruling made the `org_members` row the authority on roles. Together those meant a token claim could write the very column every other check trusted. No application path ever used those policies. Migration 014 removed them when member tags became the first real user write on that table. The lesson kept: when a rule changes, walk it back through everything written before it.

**The rate limit anyone could skip.** The limiter picked a caller's address from the first entry of the `x-forwarded-for` header. A client writes that entry itself, so a new value on each request meant a new bucket each time. The fix in `src/lib/rate-limit.ts` prefers headers the host sets and falls back to the last hop. The bucket map is also capped, and when full it forgives everyone, because refusing real callers would turn a limit into an outage.

**The check that is never merged past.** The migration check went red on a branch for a reason that was understood and would have cleared two merges later. Merging anyway was allowed by GitHub. The answer taken was a branch holding only the migration file, merged by itself, so the check went green because the gap had really closed. A guard that is overridden once for a good reason only needs a good reason the next time.

**The sweep that stopped and nobody knew.** The outside scheduler turned its own job off after an error, at a time when its copy of the secret no longer matched. Monitoring stopped. Every screen kept showing its last values, so the dashboard reported health from data that had stopped updating. The fixes were the heartbeat row, the stale warning that replaces the dashboard sentence, and the watcher on GitHub. Talvext monitoring itself does not cover this, because those checks are run by the same sweep.

---

## What is not done

| Area | Open |
|---|---|
| Cloud costs | One call to the Azure cost API against a real subscription, in September 2026. No run of the federated connection, the daily job or anything on AWS against a real cloud |
| Signed in screens | Rebuilt and tested as static renders. Not yet checked in a signed in session with real data. Settings, the assistant chat and the add and edit forms still have the older look |
| Billing | Stripe test keys only. A waived plan is granted by an operator script, not from a screen, and none has been granted on the live site |
| Sign in | Clerk development instance on the live site |
| Database | One Supabase project backs development, preview and production. No point in time recovery on the free plan |
| Backups | A manual dump. The restore was run once, on 30 July 2026, and the isolation suite passed against the restored data |
| Rate limits | In memory, per server instance |
| Browser tests | Run by hand, not in CI |
| Requirements | Where the build differs from [BRD.md](BRD.md), the difference is an entry in the decision log, which wins |
