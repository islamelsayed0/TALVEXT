# AWS costs on the cloud costs page

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Feature | AWS spend beside Azure spend on the cloud costs page, connected with no stored secret |
| Period | 2026-12-25 |
| Status | Built and tested locally on one branch. Not merged, not deployed, not yet run against a live AWS account. |
| Author | Islam Elsayed |

## Summary

The cloud costs page now shows an AWS account the same way it shows an Azure subscription: what the month has cost, each day as a bar, where the money went, a budget, and alerts for a passed budget and an unusual day. An organization can have both clouds connected and move between them on one page.

AWS is connected without a password or an access key, and there is no other way offered. The customer's account trusts the identity token that the hosting platform issues to the running Talvext app. Talvext trades that token for credentials that last fifteen minutes, asks one question, and keeps nothing. The database row for a connection holds an account id and the name of a role.

Two things shaped the design more than the code did. Every customer trusts the same app, so an audience that names the organization is what keeps one customer out of another's account. And AWS charges the customer about one cent for every cost request, so the app asks once a day for each account and says so on the connect page.

1,600 tests pass in 101 files, 154 of them new. No request has been made to AWS, and no AWS account, role or key was created for this work. That is the first open item.

## The problem

| Before | Why it matters |
|---|---|
| Cloud costs meant Azure only | A small IT shop often has clients on both clouds, and half the bill was missing |
| The usual way to read AWS costs is a long lived access key | A key that exists can leak, and it has to be rotated by hand |
| One app serves every customer | Without a check that tells customers apart, one admin could point Talvext at another company's account |
| AWS bills for each cost request | A page that asks on every visit would run up the customer's own bill |

## What was built

1. **A connection with nothing secret in it.** Two new tables hold AWS connections and daily cost rows. The connection table has no column a secret could be stored in, and a test reads the list of columns to keep it that way.
2. **A sign in by token exchange.** Talvext asks the hosting platform for an identity token whose audience names one organization, and presents it to the AWS Security Token Service. AWS answers with temporary credentials. They are used for one request and never stored, logged or returned in an error.
3. **A request signer written by hand.** AWS requests are signed with Signature Version 4 using the standard library's crypto. The signer reproduces the worked example AWS publishes, down to the final signature.
4. **A Cost Explorer client.** One request asks for daily cost grouped by service from the first day of last month up to yesterday. A long answer is followed page by page, up to five pages.
5. **A daily pull in the existing sweep.** Each account is pulled once per UTC day. The attempt is stamped whether it worked or not, so a refused account is tried again tomorrow and not every five minutes.
6. **The same two alerts.** A passed budget and an unusual day are judged by the functions Azure already uses and sent with the same message builders, which now take the name of the cloud.
7. **Three screens.** The costs page lists AWS accounts beside Azure subscriptions. A connect page prints five commands and asks for one value back. A disconnect page says what is left behind in AWS.
8. **The setup as Terraform.** A module creates the same three AWS objects as the commands, with tests that run against a mocked provider.

## Architecture

### Who trusts whom

```mermaid
flowchart LR
    subgraph Platform["Hosting platform"]
        IdP["Identity token service"]
    end
    subgraph Talvext["Talvext app"]
        Form["Connect form"]
        Sweep["Daily sweep"]
        Mint["Ask for a token\naudience = this organization"]
        DB[("aws_connections\naccount id, role\nno secret")]
    end
    subgraph Customer["Customer's AWS account"]
        Provider["IAM identity provider\nissuer, one audience"]
        Role["Role: talvext cost reader\ntrusts audience AND subject"]
        STS["Security Token Service"]
        CE["Cost Explorer\none read action"]
    end
    Form --> Mint
    Sweep --> Mint
    Mint -->|"request with audience"| IdP
    IdP -->|"signed token"| Mint
    Mint -->|"token and role"| STS
    STS -->|"checks against"| Role
    Role --- Provider
    STS -->|"credentials, fifteen minutes"| Sweep
    Sweep -->|"one signed request"| CE
    Sweep --- DB
```

### One daily pull

```mermaid
sequenceDiagram
    participant S as Daily sweep
    participant P as Hosting platform
    participant T as AWS Security Token Service
    participant C as AWS Cost Explorer
    S->>S: Account not pulled yet today, and the plan includes cloud costs?
    S->>P: Token please, audience names the row's organization
    P-->>S: Signed identity token
    S->>T: Assume the role with this token
    T->>T: Audience and subject both match the role's trust policy?
    alt Both match
        T-->>S: Temporary credentials
        S->>C: Daily cost by service, last month to yesterday
        C-->>S: Cost rows
        S->>S: Store one row per day. Stamp the pull as answered.
        S->>S: Judge the budget and the newest day. Send at most one alert each.
    else Either differs
        T-->>S: Refused
        S->>S: Stamp the pull as refused. Try again tomorrow.
    end
```

### Why the audience is the control

Every customer's role names the same issuer and the same subject, because there is one Talvext app. A role name and an account id are not secrets. If the issuer and subject were the only checks, an admin of one organization could paste another company's role and Talvext would read the wrong company's costs. This is the confused deputy problem.

```mermaid
flowchart TB
    A["Organization A admin pastes\norganization B's role"] --> M["Talvext asks for a token\naudience = organization A\n(from the session, not the form)"]
    M --> E["Organization B's account checks the token"]
    E --> X{"Audience equals\norganization B's audience?"}
    X -->|No| R["Refused by AWS.\nNothing is saved."]
```

The audience is taken from the signed in session's organization when connecting, and from the connection's own row in the daily sweep. The form supplies the role and nothing that could choose the audience. The role's trust policy checks the audience and the subject together, each with an exact match.

### The data

```mermaid
erDiagram
    organizations ||--o{ aws_connections : has
    organizations ||--o{ aws_daily_costs : has
    aws_connections {
        uuid id PK
        uuid org_id FK
        text account_id "twelve digits"
        text role_arn "a role in that same account"
        text created_by
        timestamptz last_pull_at "written by the sweep"
        text last_pull_status "written by the sweep"
        numeric monthly_budget "set by an admin"
        date budget_alerted_for_month "written by the sweep"
        date anomaly_alerted_for_day "written by the sweep"
    }
    aws_daily_costs {
        uuid org_id FK
        text account_id
        date day
        numeric total_cost
        text currency
        jsonb by_service
    }
```

The table itself refuses an account id that is not twelve digits, a value that is not a plain role, and a role that lives in a different account from the row. An admin can insert a connection, change its role or its budget, and delete it. Every other column belongs to the sweep and has no write grant for a signed in user.

### How the code is split

| File | Job |
|---|---|
| `src/lib/aws/sigv4.ts` | Signs one request. Pure, no network |
| `src/lib/aws/sts.ts` | Trades an identity token for temporary credentials |
| `src/lib/aws/costs.ts` | Pure rules: which days to ask for, how to read an answer |
| `src/lib/aws/cost-explorer.ts` | The one signed request, and its paging |
| `src/lib/aws/federation.ts` | Pure rules: what a role looks like, the trust policy, the setup commands |
| `src/lib/cloud/words.ts` | The name of each cloud and of its billing unit |
| `src/lib/db/aws.ts` | The connect step: organization first, AWS second, database last |
| `src/app/api/cron/check-monitors/aws-pull.ts` | One account's daily pull, with its network and database handed in |
| `supabase/migrations/..._030_aws_cost_monitoring.sql` | Tables, policies, grants, checks, audit trigger |
| `infra/aws-cost-reader` | The same AWS setup as a Terraform module |

## Wireframes

### Costs page with both clouds connected

```text
+--------------------------------------------------------------+
|  Monitors   Inventory   [Cloud costs]                        |
|                                                              |
|                    $390 this month                           |
|   That is $45.67 more than at this point in November.        |
|   That is 65% of your $600 budget.                           |
|                 Updated today at 6:02 AM.                    |
|                                                              |
|  Azure subscription ending 7c41  [AWS account ending 3377]   |
|                                                              |
|  +--------------------------------------------------------+  |
|  | December, day by day                                   |  |
|  |  ||||||||||  |  |||||                                  |  |
|  |  > See every day as a table                            |  |
|  +--------------------------------------------------------+  |
|  +--------------------------------------------------------+  |
|  | Where it went                                          |  |
|  | Amazon Elastic Compute Cloud        ==========  $167.02|  |
|  | Amazon Relational Database Service  ======       $97.60|  |
|  +--------------------------------------------------------+  |
|  +---------------------------+ +--------------------------+  |
|  | Budget                    | | Connection               |  |
|  | o Within budget           | | Account     4829...      |  |
|  | [ 600 ] ( Save budget )   | | Role        arn:aws:...  |  |
|  |                           | | Last check  o AWS answered|  |
|  |                           | | Signs in    Without a    |  |
|  |                           | |             password     |  |
|  |                           | | Newest day  Yesterday    |  |
|  |                           | | ( Disconnect )           |  |
|  +---------------------------+ +--------------------------+  |
|   ( Connect another subscription ) ( Connect another AWS     |
|                                      account )               |
+--------------------------------------------------------------+
```

### Connect step

```text
+--------------------------------------------------------------+
|                       Connect AWS                            |
|   Talvext reads what one AWS account costs, once a day. It   |
|   can read costs and nothing else, and it stores no password |
|   or access key.                                             |
|                                                              |
|  +--------------------------------------------------------+  |
|  | First, run these commands                              |  |
|  | +----------------------------------------------------+ |  |
|  | | ACCOUNT=$(aws sts get-caller-identity ...)         | |  |
|  | | aws iam create-open-id-connect-provider ...        | |  |
|  | | aws iam create-role ... (audience AND subject)     | |  |
|  | | aws iam put-role-policy ... ce:GetCostAndUsage     | |  |
|  | | echo "role: ..."                                   | |  |
|  | +----------------------------------------------------+ |  |
|  | ( Copy the commands )                                  |  |
|  +--------------------------------------------------------+  |
|  +--------------------------------------------------------+  |
|  | Two things to know                                     |  |
|  | Cost Explorer has to be turned on once, by hand...     |  |
|  | AWS charges your account about one cent each time...   |  |
|  +--------------------------------------------------------+  |
|  +--------------------------------------------------------+  |
|  | Then paste the role it printed                         |  |
|  | role  [                                             ]  |  |
|  | ( Connect AWS )  Nothing is saved if AWS says no.      |  |
|  +--------------------------------------------------------+  |
+--------------------------------------------------------------+
```

### Where AWS cannot be connected

```text
+--------------------------------------------------------------+
|                       Connect AWS                            |
|  +--------------------------------------------------------+  |
|  | AWS cannot be connected here                           |  |
|  | - Not available                                        |  |
|  | Talvext connects to AWS without a password...          |  |
|  | Nothing is wrong with your AWS account, and nothing    |  |
|  | was changed. There is no password way to fall back on. |  |
|  +--------------------------------------------------------+  |
|                 ( Back to cloud costs )                      |
+--------------------------------------------------------------+
```

There is no form on this screen. A form that could never succeed would be worse than a plain sentence.

### As built

![The costs page for an AWS account, with an Azure subscription and a second AWS account also connected](screens/costs-aws-account.jpg)

![The connect step for AWS, with the commands and the one field](screens/connect-aws.jpg)

Rendered from the real components with sample data. The account ids, the issuer, the subject and the amounts in the pictures are made up.

## Security

- **Nothing secret is stored.** A connection row is an account id and a role. There is no ciphertext column, because there is nothing to encrypt.
- **The audience is the tenant boundary.** It is built by one function from an organization row id. A test pastes a role from another account and checks that the token is still asked for the signed in organization.
- **AWS is asked before the database is written.** A refused role is never stored. A test checks that no write has happened at the moment AWS is asked.
- **Temporary credentials go nowhere.** Tests check that they are absent from everything written to the database, from every error, and from what the sweep stamps.
- **Errors carry a status and nothing else.** A refusal is described from the status code alone. The reply body is not read, so it cannot be echoed.
- **The identity token travels in the request body.** It is never placed in an address, where it could be logged along the way.
- **One permission.** The role's policy allows `ce:GetCostAndUsage` and no other action. No managed policy is attached.
- **An organization cannot forge its own freshness.** The pull stamps and both alert ledgers have no write grant for a signed in user, so an admin cannot mark a failed connection as healthy or replay an alert.
- **Members see none of it.** Connections and costs are readable by an organization's admins only, and an admin claim inside a token does not change that. The role is read from the database.
- **The commands cannot be bent by input.** The values printed into them are refused if they contain anything that could end the quoting, and the only thing the shell fills in is the account id.

## Decisions and tradeoffs

| Decision | Why | What it costs |
|---|---|---|
| No password way for AWS | A key that does not exist cannot leak and never needs rotating | AWS cannot be connected where the deployment cannot issue an identity token, which includes local development |
| The audience names the organization | With one app and many customers, it is the only check that tells customers apart | Depends on AWS accepting a custom audience as a client id, which is documented and not yet proven here against a live account |
| One request per account per day | AWS charges the customer about one cent for each request | Numbers are up to a day old |
| At most five pages per pull | Each page is a billed request, so the bound is a spending limit | A very large account gets no numbers at all: an answer that is still unfinished at the bound is refused whole, and the page shows the numbers as stale. A wrong low total is never shown |
| The newest day is yesterday | Whether AWS accepts a range that ends in the future could not be confirmed, so the request never contains one | The day in progress is not shown, where Azure shows it |
| Connecting does not ask for costs | Proving the role with the token exchange is free | A role with the trust right and the permission wrong is only found at the first pull |
| A signer written by hand | Two requests do not justify a large dependency, and the Azure client is written by hand too | The signer is ours to keep correct. It is pinned to the published example |
| Alerts shared with Azure through a cloud name | One rule for a passed budget and an unusual day, in one place | The shared step still carries Azure in its file and function names |
| A role can be changed in place | The budget and the pull history survive, and there is no secret whose swap needs proving | Unlike Azure, a change of role is one audit entry and not a disconnect and a connect |
| Long service names get a wider column, and wrap on a phone | AWS names services at length, and a cut name is not a readable one | A small change to a part of the page Azure also uses |

The full reasoning is in [DECISIONS.md](../../DECISIONS.md), entry dated 2026-12-25.

## Verification

| Check | Result |
|---|---|
| Type check | Passed |
| Lint, including the accessibility rules | Passed |
| Production build | Compiled |
| Full test suite | 1,600 passed, 1 skipped, in 101 files |
| Signer, token exchange, cost reader, trust rules, connect step, daily pull, screen rules | 91 passed in 7 new files |
| AWS tenant isolation tests against a real Postgres | 56 passed |
| Terraform module, from the app's suite | 15 passed, 7 of them new |
| Terraform module, its own tests with a mocked provider | 9 passed. Format check, validate and a locked init also passed |
| Terraform tests after widening the policy on purpose | 2 failed, as they should. The change was then undone |
| Keyboard pass on ten renders at two widths | Every stop shows the focus ring. One top heading and one main region per page. No overflow at phone width |

The skipped test is the live Azure test, which only runs when real credentials are supplied.

### Checked against AWS documents

- The token exchange needs no AWS credentials. Its parameters, the shape of its answer and its error codes.
- A session can be as short as 900 seconds.
- The Cost Explorer request: its address, its headers, the date format, that the start date is included and the end date is not, grouping by service, the shape of the answer and its page token.
- The identity provider command: the address is required and must be https, and the thumbprint is optional.
- The names of the audience and subject condition keys, and that they are written with the issuer's address without its scheme.
- The signing steps, and that temporary credentials add a session token header.
- That each Cost Explorer request is billed at one cent, that Cost Explorer cannot be switched on through the API, and that its numbers take about a day to appear.

### Not verified

- Any request to AWS at all. Every test uses a stand in for the network.
- The signing name of the cost service, and that the token exchange accepts a form post. Both are from memory.
- How many rows one page of an answer holds, and how the service answers before Cost Explorer is switched on.
- Whether a management account reports the costs of every account under it.
- Whether the identity token is available to the scheduled sweep as well as to page requests.
- The commands on the connect page, which have been read and tested as text and never run.
- The Terraform module against a live account, and the CI job on the hosting service.

## Open items

| Item | Type | Status |
|---|---|---|
| Connect one real AWS account and run one pull | Verify | Not started. Needs a deployed build, an account with Cost Explorer on, and the commands run by someone who manages it |
| Confirm the two details taken from memory | Verify | Not started. Covered by the first item |
| Apply migration 030 to the hosted database before merging | Prevent | Not started |
| Tell the admin in plain words when an account is too large for one pull, and raise the bound for it | Fix | Not started. Today the pull fails closed and the page shows stale numbers |
| An account that already has an identity provider for the same issuer | Fix | Not started. The first command fails there. The provider needs the new audience added instead |
| Check the names of the two CI checks against branch protection | Prevent | Not started. The job is now a matrix, so each check carries its module's name |
| Savings suggestions for AWS | Feature | Not planned. Azure Advisor has no counterpart wired in here |
| Accounts outside the commercial AWS partition | Feature | Not planned |

## Skills shown

AWS IAM roles and trust policies, OpenID Connect federation, the AWS Security Token Service, Signature Version 4 request signing, the Cost Explorer API, confused deputy analysis in a multi tenant service, least privilege, cost aware API design, Postgres row level security, column grants and check constraints, audit triggers, Terraform with mocked provider tests, GitHub Actions matrix jobs, TypeScript, Next.js, React, dependency injection for testable I/O, accessibility testing.
