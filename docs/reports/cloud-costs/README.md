# Cloud cost monitoring for Azure

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Feature | Cloud costs (requirement F23): daily Azure spend, a budget, three alerts, and Azure's own savings suggestions |
| Period | 2026-12-24 to 2026-12-25 |
| Status | Built and tested locally on two branches. Not merged, not deployed, not yet run against a live Azure subscription. |
| Author | Islam Elsayed |

## Summary

A small office that runs a few things in Azure usually learns what they cost when the invoice arrives. This feature gives the office's admin one page that says what the subscription has cost this month, which services the money went to, and how that compares with a budget they set. It then tells them, by email and Discord, when the month passes the budget, when a day costs far more than normal, and when the credential it reads with is about to expire.

Talvext reads the numbers with a read only Azure role, once a day, on a schedule that already existed. The credential is encrypted before it is stored and no signed in user can read it back. The full test suite passes with the feature in place: 1,397 tests in 90 files, including the tenant isolation suite that runs against a real Postgres database. What has not happened yet is a pull against a real subscription. Every Azure call in the tests is a recorded shape, not a live answer.

## The problem

Talvext already watches a small office's systems, opens incidents, and alerts people. Cloud spend was the gap: the people this product is for do not open the Azure portal, and Azure's own budget alerts need someone to configure them there.

Three constraints shaped the work:

1. **Talvext must not be able to change anything in the customer's cloud.** It gets a role that can read costs and nothing else.
2. **A cost number that is wrong is worse than no number.** A day with no data is never drawn as zero, two subscriptions are never added together, and a budget is never compared with a month Azure has not reported.
3. **No new moving parts.** No queue, no worker, no extra scheduler. The pull rides the monitoring sweep that already runs every five minutes.

## What was built

**The connect step.** The admin copies one Azure CLI command from the page, runs it in their own terminal, and pastes back three values. The command creates a service principal with the `Cost Management Reader` role on one subscription. Talvext signs in to Azure once with those values before saving them, so a mistyped or refused credential is never stored.

**The daily pull.** Once per day per connection, the sweep asks Azure Cost Management for actual cost by day and by service, covering a trailing window because Azure restates recent days as usage settles. It stores one row per day: the total, the currency, and the ten largest services. Writing the same day twice gives the same row.

**The page.** A headline that is the answer ("$427 this month"), a comparison with the same point last month, a day by day chart, cost by service, the budget, and the connection's health. The chart is rendered on the server with no chart library and no script, and the same numbers are available as a table.

**The alerts.** After each pull, three checks run. Each can send one alert.

| Alert | Sent when | How often |
|---|---|---|
| Budget | The month to date reaches the budget | Once per month per subscription |
| Unusual day | A finished day costs far more than a typical one | Once per day at most |
| Password expiry | The credential expires in 14 days, in 3 days, or has expired | Once per threshold |

**The savings suggestions.** With the token it already holds, the pull asks Azure Advisor for its cost recommendations and stores the current set. The page lists the five most valuable under "Ways to spend less", in Azure's own words, with Azure's estimate beside each. It needs no extra permission, and Talvext reads the advice without ever acting on it. A year is claimed only when Azure gives a yearly figure.

**What "unusual" means.** A day is compared with the median of the fourteen days before it. All three of these must hold: the day cost at least one and a half times that median, it cost at least 5 more in the subscription's currency, and it sits beyond the subscription's own normal swing (the median plus three scaled median absolute deviations). The median is used so one earlier spike does not raise the bar for the next. Today is never judged, because it is still filling in.

## Architecture

### Where the feature sits

```mermaid
flowchart LR
  admin([Office admin])
  subgraph vercel[Next.js app on Vercel]
    page[Cloud costs page<br/>server rendered]
    connect[Connect action]
    sweep[Monitoring sweep<br/>every five minutes]
  end
  subgraph supabase[Supabase Postgres with row level security]
    conn[(azure_connections<br/>encrypted credential, budget, ledgers)]
    costs[(azure_daily_costs<br/>one row per day)]
    tips[(azure_recommendations<br/>the current set)]
    settings[(org_notification_settings)]
  end
  entra[Microsoft Entra ID<br/>token endpoint]
  cm[Azure Cost Management<br/>read only]
  advisor[Azure Advisor<br/>read only]
  mail[Email provider]
  discord[Discord webhook]

  admin -->|signed in through Clerk| page
  admin -->|pastes three values| connect
  connect -->|one sign in to prove them| entra
  connect -->|stores ciphertext| conn
  page -->|reads own organization only| costs
  page --> conn
  sweep -->|service role, decrypts in memory| conn
  sweep --> entra
  sweep -->|actual cost by day and service| cm
  sweep -->|upsert| costs
  sweep -->|cost recommendations| advisor
  sweep -->|replace the set| tips
  page --> tips
  sweep --> settings
  sweep --> mail
  sweep --> discord
```

### One day in the life of a connection

```mermaid
sequenceDiagram
  participant S as Sweep
  participant DB as Postgres
  participant E as Entra ID
  participant A as Cost Management and Advisor
  participant N as Email and Discord

  S->>DB: Which connections have not been tried today?
  S->>DB: Is this organization's plan entitled?
  S->>E: Token for the service principal (one attempt)
  E-->>S: Bearer token, held in memory only
  S->>A: Cost by day and service, trailing window
  A-->>S: Rows, paged
  S->>DB: Upsert one row per day
  S->>DB: Stamp the pull as ok or failed
  S->>A: Advisor cost recommendations (same token, one attempt)
  S->>DB: Replace the stored set, or leave it if Azure refused
  Note over S: Alerts run after the pull, whatever it did
  S->>S: Password expiry check (runs even if the pull failed)
  S->>S: Budget check and unusual day check (only after a good pull)
  S->>N: Send what is due
  S->>DB: Stamp a ledger only for alerts that were attempted
```

### The data

```mermaid
erDiagram
  organizations ||--o{ azure_connections : has
  organizations ||--o{ azure_daily_costs : has
  organizations ||--o{ azure_recommendations : has
  azure_connections {
    uuid id
    uuid org_id
    text subscription_id
    text tenant_id
    text client_id
    text encrypted_secret "not readable by signed in users"
    timestamptz credential_expires_at
    numeric monthly_budget
    timestamptz last_pull_at "written by the sweep only"
    text last_pull_status "written by the sweep only"
    date budget_alerted_for_month "ledger"
    text credential_alerted_threshold "ledger"
    date anomaly_alerted_for_day "ledger"
  }
  azure_recommendations {
    uuid org_id
    text subscription_id
    text recommendation_id
    text impact
    text problem "Azure's words"
    text solution "Azure's words"
    text resource_name
    numeric annual_savings_amount
    timestamptz last_seen_at
  }
  azure_daily_costs {
    uuid org_id
    text subscription_id
    date day
    numeric total_cost
    text currency
    jsonb by_service "ten largest services"
  }
```

Cost rows are keyed by subscription, not by connection. Disconnecting removes the credential and keeps the history. Recommendations are the opposite: they are removed with the connection, because nothing could refresh them.

### How the code is split

| Layer | Files | Rule it keeps |
|---|---|---|
| Pure rules | `src/lib/azure/costs.ts`, `src/lib/azure/alerts.ts`, `src/lib/azure/advisor.ts`, `src/app/dashboard/_costs/lib.ts` | No input or output. Every money rule and alert rule is testable with plain values. |
| Azure calls | `src/lib/azure/cost-client.ts` | The only module that holds the secret and the token. Errors are built from the HTTP status alone. Nothing here logs. |
| Database access | `src/lib/db/azure.ts` | The single typed data layer. No query is written inside a component. |
| Scheduled work | `src/app/api/cron/check-monitors/route.ts`, `azure-alerts.ts`, `azure-advice.ts` | Reads, sends, stamps. The alert step and the advice step take their side effects as arguments so their order can be tested without a database. |
| Words | `src/lib/azure/format.ts`, `src/lib/notifications/cost-alerts.ts` | The page and the emails import the same wording for a day, an amount and an unusual day, so they cannot disagree. |
| Screens | `src/app/dashboard/costs/`, `src/app/dashboard/_costs/ui.tsx`, `chart.tsx` | Server components. The page fetches and the screen decides what may be claimed. |

## Wireframes

### Cloud costs page

```text
+----------------------------------------------------------------------+
| Talvext      |          Monitors    Inventory   [Cloud costs]        |
| [Org name]   |                                                       |
|              |                $427 this month                        |
| Today        |   That is $50.78 more than at this point in November. |
| Computers  < |          That is 71% of your $600 budget.             |
| Library      |               Updated today at 6:02 AM.               |
|              |                                                       |
|              |  +--------------------------------------------------+ |
|              |  | December, day by day                             | |
|              |  |  $50 |            $48.09                         | |
|              |  |  $25 | # # # # # # # # # # # # # # #              | |
|              |  |   $0 +----------------------------------------   | |
|              |  |       Dec 1     8      15      22      29        | |
|              |  |  > See every day as a table                      | |
|              |  +--------------------------------------------------+ |
|              |  +--------------------------------------------------+ |
|              |  | Where it went                                    | |
|              |  | Virtual Machines  ====================  $201.05  | |
|              |  | SQL Database      =========             $86.40   | |
|              |  | Storage           ======                $63.74   | |
|              |  | Everything else   ==                    $13.92   | |
|              |  +--------------------------------------------------+ |
|              |  +--------------------------------------------------+ |
|              |  | Ways to spend less                               | |
|              |  | Right size or shut down idle VMs    $494 a year  | |
|              |  |   On frontdesk-vm                                | |
|              |  | Delete disks not attached...        $115 a year  | |
|              |  | Azure Advisor's own suggestions, checked today   | |
|              |  +--------------------------------------------------+ |
|              |  +----------------------+  +------------------------+ |
|              |  | Budget               |  | Connection             | |
|              |  | (o) Within budget    |  | Subscription           | |
|              |  | 71% of your $600...  |  | Connected Nov 3, by... | |
|              |  | [==========----]     |  | (o) Azure answered     | |
|              |  | One alert goes out...|  | The password expires...| |
|              |  | [ 600 ] [Save budget]|  | [Replace] [Disconnect] | |
| Settings     |  +----------------------+  +------------------------+ |
+----------------------------------------------------------------------+
```

Notices appear between the headline and the chart when they apply: "Behind" when Azure has not answered for two days, "Unusual day" with the same sentence the email carries, "Disconnected" when the history is shown without a live connection. Every notice pairs its color with a shape and a text label.

### Connect step

```text
+----------------------------------------------------------------+
|              Monitors    Inventory   [Cloud costs]             |
|                                                                |
|                       Connect Azure                            |
|   Talvext reads what one Azure subscription costs, once a      |
|   day. It can read costs and nothing else.                     |
|                                                                |
|  +----------------------------------------------------------+  |
|  | First, run one command                                   |  |
|  | Subscription id  [                                    ]  |  |
|  | +------------------------------------------------------+ |  |
|  | | az ad sp create-for-rbac --name talvext-cost-reader  | |  |
|  | |   --role "Cost Management Reader"                    | |  |
|  | |   --scopes /subscriptions/<the id typed above>       | |  |
|  | +------------------------------------------------------+ |  |
|  | [Copy the command]                                       |  |
|  +----------------------------------------------------------+  |
|  +----------------------------------------------------------+  |
|  | Then paste what it printed                               |  |
|  | appId                     [                           ]  |  |
|  | tenant                    [                           ]  |  |
|  | password                  [                           ]  |  |
|  | The password expires on   [ date                      ]  |  |
|  |                                                          |  |
|  | [Connect Azure]  Talvext signs in to Azure once to check |  |
|  |                  these. Nothing is saved if Azure says   |  |
|  |                  no.                                     |  |
|  +----------------------------------------------------------+  |
+----------------------------------------------------------------+
```

The field labels are the words Azure prints (`appId`, `tenant`, `password`), so the admin matches them by eye. The title of the second pane is paraphrased here.

### Budget alert email

```text
Subject: [Talvext] Azure spend passed the December budget

Azure has cost $612.40 so far in December. The budget you set is $600.00.

Subscription: Subscription ending 7c41
Spent so far: $612.40
Budget: $600.00

This is the only budget email for December.
See the days and the services behind it: <link to the cloud costs page>
```

### As built

Rendered from the real components with sample data. The organization, the person and the subscription id are invented.

![Cloud costs page with sample data](screens/cloud-costs.jpg)

![Connect step with sample data](screens/connect.jpg)

## Security

- **Least privilege in the customer's cloud.** The service principal holds `Cost Management Reader` on one subscription. It cannot create, change or delete a resource.
- **The credential is write only for people.** It is encrypted before the insert. The ciphertext column is left out of the grant that signed in users read through, so even the admin who pasted it cannot read it back. Only the scheduled sweep decrypts it, in memory, for the length of one request.
- **Tenant isolation is enforced by the database.** Both tables have row level security scoped to the member's organization. An admin of one organization cannot read or write another's connection or costs, and that is proven by tests that run as real database users, not by code review.
- **Column level grants split what an admin may write from what only the sweep may write.** An admin can set a budget. An admin cannot mark a pull as successful or mark an alert as already sent. The isolation suite proves each refused column, including the two added for alerts.
- **Nothing sensitive in an address or a log.** Pasted values travel in the request body. The subscription id never appears in a URL. Log events carry a name and a status, never an amount, an address or an identifier. Alert emails name a subscription by its last four characters.
- **One attempt, no retry storm.** A failed pull costs one day of freshness and the page says so.

## Decisions and tradeoffs

| Decision | Why | What it costs |
|---|---|---|
| Ride the existing five minute sweep | No new scheduler or queue to run and monitor | The pull shares a time budget with monitoring checks |
| Store daily totals and the ten largest services only | Enough to answer "what did it cost and where did it go" | No per resource detail |
| Compute unusual days from stored rows | Azure has no API that lists cost anomalies, only an email rule that needs a write role | The rule is simpler than Azure's own model |
| Use the median, not the mean, as the baseline | One earlier spike should not hide the next | Needs at least seven days of history before it can judge |
| Stamp an alert ledger only when a send was attempted | An office with no alert address hears about a passed budget the day it sets one | A provider outage after the attempt is not retried |
| Changing the budget or the expiry date clears that alert's ledger, in a database trigger | The admin never needs a grant on a ledger column | One more trigger to maintain |
| Judge password expiry even when the pull failed | An expired credential is the likeliest reason a pull fails | None found |
| Show Azure's recommendations in Azure's words | What the admin reads matches the Azure portal, and a vendor's advice is not rewritten | Those sentences do not follow the product's own copy rules |
| Recommendations are a current set, removed with the connection | Stale advice about someone's resources is worse than none | No history of what was suggested and when |
| A stored client secret, for now | It is the path every Azure admin already knows | A long lived secret exists. Replacing it with a federated credential is the next piece of work |

The full reasoning for each is in [DECISIONS.md](../../DECISIONS.md), entries dated 2026-12-24 and 2026-12-25.

## Verification

All of this ran on 2026-12-25 on the savings branch, which sits on top of the alerts branch, with Node 22 and a local Supabase stack in Docker.

| Check | Result |
|---|---|
| Type check (`tsc --noEmit`, strict) | Pass |
| Lint, including the accessibility rules | Pass |
| Production build | Pass |
| Full test suite | 1,397 passed, 1 skipped, in 90 files |
| Azure tenant isolation tests | 45 passed |
| Alert rules, alert wording, alert step | 22, 14 and 11 passed |
| Savings suggestions: parsing, ranking, wording, the daily step, the Azure call | 24 passed |
| Keyboard pass on the rendered screens | Every control shows the 2px focus ring. One h1, one main landmark. |
| Secret scan before each commit | No leaks found |

The one skipped test is the live Azure test. It needs real credentials and is skipped by design when they are absent.

An independent review of the screens before the first commit found eleven problems in the money rules and the forms. Nine were fixed with tests. Two were recorded as known limits: replacing a service principal with a different one is a delete followed by an insert, not one atomic step, and the tab strip sits differently on the older pages.

The isolation suite showed one unrelated failure in roughly one run in ten. The cause was traced to the local database gateway dropping a request, with matching timestamps in its log, and reproduced on commits that predate this feature. The tests were left unchanged.

## Open items

| Item | Type | Status |
|---|---|---|
| Run the connect step and one pull against a real Azure subscription | Verify | Not started. Needs a subscription and the app's environment keys. |
| Apply migrations 026, 027 and 028 to the hosted database before merging | Prevent | Not started. The sweep would ask for columns that are not there. |
| Signed in browser pass with the accessibility scanner | Verify | Not started. The local clone has no auth keys. |
| Replace the stored secret with a federated credential | Prevent | Built as a second way to connect. See [Connecting Azure with no stored secret](../azure-secretless/README.md). |
| The Azure side setup as Terraform, validated in CI | Feature | Planned |
| AWS cost monitoring | Feature | Planned |

## Skills shown

Azure Cost Management API, Azure Advisor API, Microsoft Entra service principals and role assignment, least privilege design, Postgres row level security and column grants, database triggers, TypeScript, Next.js server components, scheduled jobs, alert deduplication, robust statistics for anomaly detection, test design against a real database, WCAG 2.2 AA.
