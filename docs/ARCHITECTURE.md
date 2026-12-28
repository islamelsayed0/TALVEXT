# Talvext architecture

This page is the map. It has the terms, two diagrams, the ways into the database, the scheduled jobs, the screens, the tables and where the code lives.

How each part works step by step, and why it was built that way, is in [WRITEUP.md](WRITEUP.md). The dated decisions are in [DECISIONS.md](DECISIONS.md).

## The system in one paragraph

Talvext is one Next.js app on Vercel with one Postgres database on Supabase. People sign in through Clerk, and each Clerk organization is one tenant. What a signed in person reads and writes reaches the database carrying that person's own token, and the database decides which rows they may see. A short list of server steps uses the service role instead, and "Three ways into the database" below names them. Two scheduled jobs run with no person present: one checks the systems every five minutes, one reads cloud costs once a day. A workflow on GitHub watches the first job from outside.

## The terms

| Term | Plain meaning |
|---|---|
| Tenant, organization | One customer's office. All of its data carries its organization id |
| Row level security (RLS) | A Postgres feature. The database checks every row against a rule before it returns or changes it |
| Policy | One of those rules. For example: a row is visible when its organization is the caller's organization |
| Grant | Permission for a database role to use a verb (select, insert, update, delete) on a table or on named columns |
| Database role | Who the database thinks is asking. Talvext uses three: `authenticated`, `anon` and the service role |
| Service role | A database role that skips every policy. Only the server code listed in `src/lib/db/admin.ts` may use it |
| Session token | A signed note from Clerk that says who the user is and which organization is active. Also called a JWT |
| Claim | One field inside that token, such as the organization id |
| Webhook | A request another service sends to Talvext when something changes there. Its signature is its proof |
| Migration | A numbered SQL file that changes the database. They are applied in order |
| Trigger | A database function that runs by itself when a row changes |
| Sweep | The job that checks every system that is due, every five minutes |
| Heartbeat | A row a job stamps each time it runs, so something else can tell it is alive |
| Bearer token | A shared secret sent in a request header. The scheduled routes refuse any request without it |
| Bring your own key | The customer supplies their own AI provider key. Talvext stores it encrypted and uses it for them |
| Workload identity federation | A cloud trusts a short lived token from Talvext's host in place of a stored password |
| Audience | A field in that token. Each organization gets its own, which is what keeps customers apart in the cloud |

## The platform

```mermaid
flowchart LR
    User["Signed in user"]
    Visitor["Anonymous visitor"]
    Clerk["Clerk<br/>sessions, organizations, roles"]
    Stripe["Stripe<br/>test mode"]

    subgraph App["Talvext, one Next.js app on Vercel"]
        Screens["Dashboard screens,<br/>server actions, /api/chat"]
        Hook["/api/webhooks/clerk<br/>signature verified"]
        Pay["/api/webhooks/stripe<br/>signature verified"]
        Status["/status/:slug<br/>public, cached, rate limited"]
        Sweep["/api/cron/check-monitors<br/>bearer token, fails closed"]
        Costs["/api/cron/collect-costs<br/>bearer token, fails closed"]
        Beat["/api/ops/heartbeat<br/>public: 200 fresh, 503 stale"]
    end

    subgraph DB["Postgres, row level security is the tenant boundary"]
        Tenant[("Tenant tables<br/>systems, outages, tickets, documents,<br/>inventory, cloud costs, audit log")]
        Vault[("org_api_keys<br/>the ciphertext column is withheld<br/>from every user session")]
        Billing[("org_billing<br/>plan and limits written<br/>by the Stripe webhook")]
        Pulse[("platform_heartbeat<br/>one row per job, no tenant")]
    end

    Scheduler["cron-job.org<br/>every 5 minutes"]
    Daily["Vercel Cron<br/>once a day"]
    Clouds["Azure Cost Management,<br/>AWS Cost Explorer"]
    Watcher["GitHub Actions<br/>scheduled every 30 minutes, in practice<br/>hours apart, outside the deployment"]
    Targets["The addresses each<br/>organization asked to watch"]
    Providers["Anthropic, OpenAI, Google"]
    Channels["Resend email,<br/>Discord and Slack webhooks"]

    User --> Clerk
    Clerk -- "session token, forwarded<br/>as the database access token" --> Screens
    User --> Screens
    Visitor --> Status

    Clerk -. "organizations and memberships" .-> Hook
    Hook -- "service role: the only writer of<br/>organizations, members and roles" --> Tenant
    Stripe -. "subscription events" .-> Pay
    Pay -- "service role" --> Billing

    Screens == "as the caller: authenticated role,<br/>RLS decides every row" ==> Tenant
    Status == "as anon: named columns only,<br/>only for opted in organizations" ==> Tenant

    Screens -- "server only, decrypted<br/>for one call" --> Vault
    Screens -- "grounded in documents<br/>the caller can read" --> Providers

    Scheduler --> Sweep
    Sweep -- "service role" --> Tenant
    Sweep --> Pulse
    Sweep --> Targets
    Sweep --> Channels
    Daily --> Costs
    Costs -- "service role" --> Tenant
    Costs -- "its own row" --> Pulse
    Costs --> Clouds
    Costs --> Channels
    Watcher --> Beat
    Beat --> Pulse
```

Route and table names in the diagram are the real ones. The screens say Systems and Outages. The routes and tables behind them still say monitors and incidents.

### How to read it

**The two thick arrows are the tenancy story.** Both cross into Postgres, and neither trusts application code to decide what comes back. A signed in request arrives as `authenticated` with the caller's own Clerk token, so the policies filter to their organization. The public status page arrives as `anon`, which can read a few named columns and only for organizations that turned their page on.

**The dotted arrow from Clerk feeds the only writer of organizations, members and roles.** They arrive by webhook, and that route writes with the service role. No user session can write a role. That is why the role stored in the database is trusted over the role in the token. One membership column is open to an admin's session: the tags that decide who sees which documents (migration 014).

**Two jobs run with no person present.** An outside scheduler calls the sweep every five minutes. Vercel Cron calls cost collection once a day. Both routes refuse a request without the bearer token, including when the token was never configured. The sweep makes no call to a cloud, so a slow cloud cannot delay the stamp that says monitoring is alive.

**The watcher sits outside on purpose.** Talvext also monitors itself, but those checks are run by the same sweep. If the sweep dies they freeze on their last result. The GitHub workflow is the only thing here that does not depend on the sweep being alive.

**The key table has no arrow to the browser.** A provider key is encrypted before it reaches Postgres. The ciphertext column is left out of every user session's select grant. An admin's session can read the rest of the row: the provider, the last four characters, who added it and when. The key is decrypted on the server, for one provider call.

**What the diagram leaves out.** The outage engine that turns each check into at most one action, the triggers that write the audit log in the same transaction as the change, the daily digest email, and the first check and first cost pull that run right after a save. All of them use arrows already drawn.

## Three ways into the database

| Role | Who arrives as it | What it can reach | Client in the code |
|---|---|---|---|
| `authenticated` | Every signed in person | Rows of their own organization, by policy. Admin only tables also check the member's stored role | `createOrgScopedClient` in `src/lib/db/client.ts` |
| `anon` | The public status page, the heartbeat endpoint and `/api/health` | A few named columns of organizations that turned their status page on, and the sweep's heartbeat row | `createAnonClient` in `src/lib/db/client.ts` |
| Service role | Webhooks, the two scheduled jobs, and a short list of server reads and writes | Everything. It skips every policy | `createAdminClient` in `src/lib/db/admin.ts` |

The comment at the top of `src/lib/db/admin.ts` lists every file allowed to use the service role. Any use outside that list is treated as a tenant isolation bug.

Not every caller on that list runs with no person present. Six kinds of step use the service role inside a signed in request: reading plan limits and the managed AI count, saving chat messages, recording acceptance of the terms and the one open checkout session at checkout, decrypting a stored key or secret for one call, the first check after a system is added, and the first cost pull after a cloud is connected. Each one is a table no user session may write, or a read that has to see past one organization.

One tool outside the app also uses the service role: `scripts/grant-plan.ts`, which the operator runs from a terminal to waive a plan for one organization. It builds its own client, and it is the only writer of `org_plan_grants`.

## Scheduled work

| Job | Route | Called by | How often | Heartbeat row |
|---|---|---|---|---|
| Monitoring sweep | `/api/cron/check-monitors` | `cron-job.org`, an outside scheduler | Every 5 minutes | `sweep` |
| Cloud cost collection | `/api/cron/collect-costs` | Vercel Cron, from `vercel.json` | Once a day at 06:00 UTC | `costs` |
| Outside watcher | `/api/ops/heartbeat` | `.github/workflows/heartbeat.yml` | Scheduled every 30 minutes. GitHub runs schedules on a best effort basis, and in practice the runs have been hours apart | Reads `sweep` |

The sweep also sends the daily digest and the certificate expiry warnings, and removes raw check rows older than 30 days. Each route sets itself a limit of 60 seconds.

The cost job carries one step that is not about cloud costs. After it stamps its heartbeat, it asks Stripe again about every subscription cancel that failed earlier, a few each run (`src/app/api/cron/collect-costs/billing-recovery.ts`). It is there because that job is the one schedule Vercel runs for this project. It runs after the heartbeat so that a slow Stripe cannot make the job look dead.

## The cloud side

How Talvext reads a customer's cloud bill without holding a secret of theirs. The longer accounts are in [reports/azure-secretless](reports/azure-secretless/README.md), [reports/aws-costs](reports/aws-costs/README.md) and [reports/infra-as-code](reports/infra-as-code/README.md).

```mermaid
flowchart LR
    Admin["Organization admin<br/>connects a cloud account"]

    subgraph Azure["The customer's Azure tenant"]
        AzTF["Terraform module<br/>infra/azure-cost-reader"]
        AzReg["App registration with one<br/>federated credential:<br/>issuer, subject, one audience"]
        AzRole["Cost Management Reader<br/>on one subscription"]
        Entra["Microsoft Entra"]
        AzApi["Cost Management and Advisor<br/>read only"]
    end

    subgraph Aws["The customer's AWS account"]
        AwsTF["Terraform module<br/>infra/aws-cost-reader"]
        AwsIdp["IAM identity provider<br/>with one audience"]
        AwsRole["Role with one action:<br/>ce:GetCostAndUsage"]
        Sts["AWS Security Token Service"]
        Ce["Cost Explorer"]
    end

    subgraph App["Talvext, the same Next.js app"]
        Connect["Connect form<br/>identifiers only"]
        Mint["Token request<br/>audience names this organization,<br/>taken from the session"]
        First["First pull<br/>right after a save"]
        Job["/api/cron/collect-costs<br/>once a day"]
        Screens["Cloud costs screen<br/>and the dashboard"]
    end

    Idp["Vercel identity<br/>token service"]

    subgraph DB["Postgres, row level security is the tenant boundary"]
        Conn[("azure_connections<br/>aws_connections<br/>identifiers, no secret when federated")]
        Rows[("azure_daily_costs<br/>azure_recommendations<br/>aws_daily_costs")]
    end

    CI["GitHub Actions<br/>fmt, validate, terraform test<br/>holding no cloud credential"]

    AzTF --> AzReg
    AzTF --> AzRole
    AwsTF --> AwsIdp
    AwsTF --> AwsRole
    CI -. "checks every pull request" .-> AzTF
    CI -. "checks every pull request" .-> AwsTF

    Admin --> Connect
    Connect == "as the caller: RLS decides" ==> Conn
    Connect --> First
    First --> Mint
    Job --> Mint

    Mint -- "asks for a signed token" --> Idp
    Idp -- "identity token" --> Mint
    Mint -- "token as proof" --> Entra
    Entra -. "issuer, subject and audience<br/>must all match" .-> AzReg
    Entra -- "access token" --> Job
    Mint -- "token as proof" --> Sts
    Sts -. "audience and subject<br/>must both match" .-> AwsRole
    Sts -- "credentials for 15 minutes" --> Job

    Job -- "read costs" --> AzApi
    AzRole -. "is the only permission" .-> AzApi
    Job -- "read costs" --> Ce
    AwsRole -. "is the only permission" .-> Ce
    Job -- "service role" --> Rows
    Screens == "as the caller: RLS decides" ==> Rows
```

### How to read it

**There is no secret on the federated path, so there is none to leak.** A connection row holds identifiers: a tenant id, an app id and a subscription id for Azure, an account id and a role's full name (its ARN) for AWS. At pull time Talvext asks Vercel for a short lived signed token and presents it to the customer's own cloud. The customer's cloud decides whether to accept it.

**The audience is the tenant boundary on the cloud side.** Every customer trusts the same app, so the issuer and subject of the token are the same for all of them. The audience is not. It names one Talvext organization, and the token request takes that organization from the signed in session, never from the form. An admin who pastes another organization's identifiers gets a token for their own audience, and the other customer's cloud refuses it.

**The permission is as small as each cloud allows.** On Azure it is one role, Cost Management Reader, on one subscription. On AWS it is one action, `ce:GetCostAndUsage`, which only reads. The Azure role is built in and a little wider than reading: it reads cost data and can also open support requests.

**The customer runs the Terraform, not Talvext.** Each module creates the trust inside the customer's cloud with the customer's own sign in. CI formats, validates and tests both modules with mocked providers, so the pipeline never holds a cloud credential.

**The thick arrows follow the same two rules as the platform diagram.** Screens read cost rows as the caller, and policies limit them to admins of that organization. Two things write cost rows, both with the service role: the daily job, and the first pull that runs once right after an admin saves a connection.

**One more kind of Azure connection exists and is not drawn.** A client secret, encrypted before it reaches Postgres and withheld from every user session, for a tenant that cannot use federation. It replaces the token request with a read of the encrypted secret. AWS has no such option.

### What this diagram does not prove

| Open item | Detail |
|---|---|
| No live run of what ships | Neither module has been applied to a real tenant or account. The Azure cost API was called against a real subscription once, with a client secret, on 8 September 2026. The federated connection, the scheduled job and everything on AWS have not met a real cloud. Their tests use answers written by hand |
| The token inside a scheduled run | That Vercel hands the identity token to a scheduled job is read from its documentation, not observed |
| Nothing outside watches the daily job | If Vercel stops calling it, the `costs` heartbeat row stops moving and nobody is told. Each organization's page reports stale numbers two days later |
| Azure Advisor paging | The list of savings tips stops at three pages without saying so |

## The screens

The menu uses the words an office uses. The routes and tables keep the older names.

| Screen | Route | Who sees it | What it is for |
|---|---|---|---|
| Dashboard | `/dashboard` | Admin | One sentence that says whether anything is wrong, then what needs a person |
| Systems | `/dashboard/monitors` | Admin | The addresses Talvext checks, with recent checks and uptime for about the last 30 days |
| Outages | `/dashboard/incidents` | Admin | Opened by Talvext after two failed checks in a row, closed when the system answers again |
| Tickets | `/dashboard/tickets` | Admin. Staff see their own as My requests | The request queue. A ticket has at most one owner |
| Documents | `/dashboard/articles` | Admin. Staff read them at `/dashboard/help/articles` | Help articles in folders by category |
| Inventory | `/dashboard/inventory` | Admin | Stock on hand, with a list of what is running low |
| Cloud costs | `/dashboard/costs` | Admin, on the Business plan | What Azure or AWS cost this month, a budget, and alerts |
| Get support | `/dashboard/help` | The staff home | A request box, the person's recent requests, and the assistant |
| Settings | `/dashboard/settings/...` | Admin | AI providers, notifications, status page, members, billing, usage and the audit log |

The public status page, the pricing page and the legal pages need no sign in.

## The tables

All 29 tables have row level security turned on in the migration that creates them.

| Area | Tables |
|---|---|
| Tenancy | `organizations`, `org_members` |
| Monitoring | `monitors`, `monitor_checks`, `monitor_daily_rollups`, `incidents`, `incident_events` |
| Support | `tickets`, `ticket_comments`, `ticket_events`, `articles`, `chat_conversations`, `chat_messages` |
| Keys and settings | `org_api_keys`, `api_key_events`, `org_notification_settings` |
| Inventory | `inventory_items` |
| Record of actions | `audit_log` |
| Cloud costs | `azure_connections`, `azure_daily_costs`, `azure_recommendations`, `aws_connections`, `aws_daily_costs` |
| Billing | `org_billing`, `stripe_webhook_events`, `org_plan_grants` |
| Billing recovery | `subscription_cancellations`, `deleted_organizations` |
| Platform | `platform_heartbeat` |

The two billing recovery tables belong to no organization, on purpose. One holds a subscription cancel Talvext still owes Stripe. The other holds the Clerk id of an organization that was deleted. Both must outlive the organization they are about, so neither follows it by cascade. No user session holds any verb on either, and rows are removed 30 days after they stop being needed.

## Where the code lives

| Path | What is there |
|---|---|
| `src/app/dashboard/` | The signed in screens. Each route's `page.tsx` fetches and decides, and its `ui.tsx` draws |
| `src/app/dashboard/_shell/` | The frame and the shared kit every screen is built from |
| `src/app/dashboard/nav-items.ts` | The menu for each role, as data |
| `src/app/api/cron/` | The two scheduled routes |
| `src/app/api/webhooks/` | The Clerk and Stripe receivers |
| `src/app/api/ops/heartbeat/`, `src/app/api/health/` | The two public health answers |
| `src/app/status/[slug]/` | The public status page |
| `src/lib/db/` | The typed data layer. Screens and actions read and write through it |
| `src/lib/monitoring/` | The check, the outage engine, the bearer check and the freshness rules |
| `src/lib/notifications/` | Email, Discord, Slack, the daily digest and the one place alerts fan out |
| `src/lib/chat/` | The assistant: retrieval, providers, encryption and the key read |
| `src/lib/azure/`, `src/lib/aws/` | The cloud clients and the federation rules |
| `src/lib/billing/` | Plans, limits, Stripe and the managed AI allowance |
| `src/proxy.ts` | Sign in protection for `/dashboard` and the status page rate limit |
| `supabase/migrations/` | 36 migrations, applied in order |
| `infra/` | The two Terraform modules |
| `tests/` | Unit tests. `tests/isolation/` needs the local database. `tests/e2e/` needs a running app |
| `.github/workflows/` | `ci.yml` with five jobs, and `heartbeat.yml`, the outside watcher |
