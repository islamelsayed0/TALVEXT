# Connecting Azure with no stored secret

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Feature | A second way to connect an Azure subscription for cost monitoring: workload identity federation, so no password is made or stored |
| Period | 2026-12-25 |
| Status | Built and tested locally on one branch. Not merged, not deployed, not yet run against a live Azure tenant. |
| Author | Islam Elsayed |

## Summary

Cost monitoring first shipped with the connection every Azure admin knows: a service principal and a client secret. Talvext encrypted that secret and no signed in user could read it back, but it still existed. It could leak from a backup, it had to be replaced every year, and each customer added one more.

This work adds a connection that stores nothing secret. The customer tells their own Azure tenant to trust the identity token that the hosting platform issues to the running Talvext app. Talvext presents that token, Azure checks it and answers with a short lived access token. There is no password to steal, rotate or expire.

The hard part is not the token exchange. It is that every Talvext customer trusts the same app, so the design has to stop one customer from pointing Talvext at another customer's tenant. That is solved with an audience that names the organization, built on the server from the signed in session and never from a form. The password connection still works and existing connections are untouched. 1,438 tests pass in 91 files. No call has been made to a live Azure tenant or to the hosting platform's token service yet, and that is the first open item.

## The problem

| With a stored secret | Why it matters |
|---|---|
| A long lived credential sits in the database | Encryption protects it at rest, but a secret that exists can leak |
| It expires after a year | Someone has to replace it, and a missed date stops the numbers |
| Talvext needs an expiry alert just to keep itself working | Two of the three cost alerts existed for the customer. This one existed for the credential |
| Each customer adds one more | The cost of a breach grows with the customer list |

## What was built

1. **A second connection kind.** A connection is now `secret` or `federated`. A database constraint makes the kind and the secret agree: a secret connection always has ciphertext, a federated one never has any and has no expiry date.
2. **An audience per organization.** Every identity token Talvext asks for carries an audience built from the organization's own row id. One function builds it, and it refuses anything that is not such an id.
3. **A token exchange with no secret.** The sign in to Microsoft Entra sends the platform's token as a client assertion in place of a client secret. The endpoint, the scope and the handling of the answer are shared with the password path.
4. **One place that picks the way.** The daily sweep asks for "a token for this connection" and does not know which kind it got. A federated connection never opens the secret vault.
5. **A connect screen with a choice.** The admin picks "Without a password" or "With a password". The first shows five commands that create the app registration, grant the read only cost role on one subscription, and add the trust. The commands print two ids to paste back. No password field is shown.
6. **An honest fallback.** Where the deployment cannot issue an identity token, such as local development, the choice is not offered and the screen is the password form it always was.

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
        DB[("azure_connections\nkind, tenant, appId\nno secret")]
    end
    subgraph Customer["Customer's Azure tenant"]
        App["App registration"]
        Trust["Federated credential\nissuer, subject, audience"]
        Entra["Microsoft Entra"]
        Costs["Cost Management\nread only"]
    end
    Form --> Mint
    Sweep --> Mint
    Mint -->|"request with audience"| IdP
    IdP -->|"signed token"| Mint
    Mint -->|"client assertion"| Entra
    Entra -->|"checks against"| Trust
    Trust --- App
    Entra -->|"access token, about an hour"| Sweep
    Sweep -->|"read costs"| Costs
    Sweep --- DB
```

### One sign in

```mermaid
sequenceDiagram
    participant S as Daily sweep
    participant P as Hosting platform
    participant E as Microsoft Entra (customer tenant)
    participant C as Azure Cost Management
    S->>S: Read connection: kind is federated, organization is known
    S->>P: Token please, audience names that organization
    P-->>S: Signed identity token
    S->>E: client_credentials with client_assertion
    E->>E: Issuer, subject and audience match the federated credential?
    alt All three match
        E-->>S: Access token
        S->>C: Read daily costs
        C-->>S: Cost rows
    else Any one differs
        E-->>S: Refused
        S->>S: Mark the pull failed. The page says so.
    end
```

### Why the audience is the control

Every customer's federated credential names the same issuer and the same subject, because there is one Talvext app. If those were the only checks, an admin of one organization could paste another company's tenant and appId, neither of which is secret, and Talvext would sign in as itself and read the wrong company's costs. This is the confused deputy problem.

```mermaid
flowchart TB
    A["Organization A admin pastes\norganization B's tenant and appId"] --> M["Talvext asks for a token\naudience = organization A\n(from the session, not the form)"]
    M --> E["Organization B's tenant checks the token"]
    E --> X{"Audience equals\norganization B's audience?"}
    X -->|No| R["Refused by Azure.\nNothing is saved."]
```

The audience is taken from the signed in session's organization when connecting, and from the connection's own row in the daily sweep. Nothing typed into the form can choose it.

### The data

```mermaid
erDiagram
    organizations ||--o{ azure_connections : has
    azure_connections {
        uuid id PK
        uuid org_id FK
        text subscription_id
        text tenant_id
        text client_id
        text auth_kind "secret or federated"
        text encrypted_secret "null when federated"
        timestamptz credential_expires_at "null when federated"
    }
```

A check constraint ties the last three columns together. The kind can be set when a row is created and cannot be updated, so changing how a connection signs in replaces the row. The audit log then records a disconnect and a connect.

### How the code is split

| File | Job |
|---|---|
| `src/lib/azure/federation.ts` | Pure rules: the audience, reading a token's claims for display, the setup commands |
| `src/lib/azure/workload-identity.ts` | The one place that asks the platform for a token |
| `src/lib/azure/cost-client.ts` | The token request, with a secret or with an assertion |
| `src/lib/azure/connection-token.ts` | Picks the way for one connection |
| `src/lib/db/azure.ts` | The connect step: sign in first, then write |
| `supabase/migrations/..._029_azure_federated_auth.sql` | The kind column, the constraint, the grants |

## Wireframes

### Connect step, without a password

```text
+--------------------------------------------------------------+
|  Monitors   Inventory   [Cloud costs]                        |
|                                                              |
|                     Connect Azure                            |
|   Talvext reads what one Azure subscription costs, once a    |
|   day. It can read costs and nothing else.                   |
|                                                              |
|  +--------------------------------------------------------+  |
|  | First, run these commands                              |  |
|  | They make a sign in for Talvext that can read costs... |  |
|  |                                                        |  |
|  | How Talvext signs in                                   |  |
|  | [ Without a password                              v ]  |  |
|  | Azure trusts this Talvext organization directly...     |  |
|  |                                                        |  |
|  | Subscription id                                        |  |
|  | [ 0f8c1a2b...                                       ]  |  |
|  |                                                        |  |
|  | +----------------------------------------------------+ |  |
|  | | SUB=...                                            | |  |
|  | | APP=$(az ad app create ...)                        | |  |
|  | | SP=$(az ad sp create ...)                          | |  |
|  | | az role assignment create ... Cost Management ...  | |  |
|  | | az ad app federated-credential create ...          | |  |
|  | | echo appId, echo tenant                            | |  |
|  | +----------------------------------------------------+ |  |
|  | ( Copy the commands )                                  |  |
|  +--------------------------------------------------------+  |
|  +--------------------------------------------------------+  |
|  | Then paste what it printed                             |  |
|  | appId   [                                           ]  |  |
|  | tenant  [                                           ]  |  |
|  | ( Connect Azure )  Azure can take a few minutes...     |  |
|  +--------------------------------------------------------+  |
+--------------------------------------------------------------+
```

### Connection pane on the costs page

```text
+-----------------------------+
| Connection                  |
| Subscription   0f8c1a2b...  |
| Connected      Nov 3, by .. |
| Last check     o Azure answered  today at 6:02 AM |
| Signs in       Without a password. Nothing secret is stored. |
| ( Disconnect )              |
+-----------------------------+
```

A password connection keeps its "The password expires" line and its "Replace the password" action. A federated one shows neither.

### As built

![The connect step with the commands for a connection without a password](screens/connect-without-a-password.jpg)

Rendered from the real components with sample data. The issuer, subject and ids in the picture are made up.

## Security

- **Nothing secret is stored.** A federated row has no ciphertext, and the database refuses one that does.
- **The audience is the tenant boundary.** It is built in one function from an organization row id and from nowhere else. A test asks for a token with a malformed id and checks that the platform is never called.
- **The trust shown to the customer is read from a real token.** The connect page asks the platform for a token and prints its issuer, subject and audience. If the audience that comes back is not the one asked for, the page offers only the password way. A wrong value is never printed into a customer's Azure setup.
- **The commands cannot be bent by input.** The subscription id reaches the command only when it is a whole id. The trust values are refused if they contain anything that could end the quoting.
- **Least privilege is unchanged.** The commands grant `Cost Management Reader` on one subscription. The role assignment is made by object id.
- **Errors carry a status and nothing else.** Not Azure's reply, not the token, not the platform's own error text, which can name the project.
- **The secret column is still unreadable** for every signed in user, on both kinds of row.
- **An admin cannot flip the kind or blank a secret.** The first is refused by the column grant, the second by the constraint. Both are tested against a real Postgres database.

## Decisions and tradeoffs

| Decision | Why | What it costs |
|---|---|---|
| Keep the password connection | It works everywhere, including where no identity token can be issued | Two paths to test and explain |
| A custom audience per organization, not the recommended shared one | With one app and many customers, a shared audience leaves no check that tells customers apart | Depends on Azure accepting a custom audience, which is documented as allowed and not yet proven here against a live tenant |
| Read the trust values from a token, not from configuration | The page can never drift from what Azure will actually see | One token request each time the connect page opens |
| The kind cannot be updated | A change of sign in method shows up in the audit log as a disconnect and a connect | The swap is two requests, not one transaction, as it already was for a changed service principal |
| The password path keeps its order: Azure first, database after | A refused credential never causes a database request | The federated path reads its organization id before asking Azure, because the audience needs it |
| No expiry alert for a federated connection | There is nothing that expires | None found |
| A dropdown for the choice, like the app's other forms | Six forms already offer a choice this way and none uses radio buttons | The second option is one click further away |

The full reasoning is in [DECISIONS.md](../../DECISIONS.md), entry dated 2026-12-25.

## Verification

| Check | Result |
|---|---|
| Type check | Passed |
| Lint, including the accessibility rules | Passed |
| Production build | Compiled |
| Full test suite | 1,438 passed, 1 skipped, in 91 files |
| Federation rules, token request, way selection, platform token, form parsing | 27 passed |
| Connect step and its data layer, both ways | 27 passed, 6 of them new |
| Azure tenant isolation tests against a real Postgres | 53 passed, 8 of them new |
| Keyboard pass on the connect step, the costs page and the disconnect step | Every new stop shows the focus ring. One heading order per page. No overflow at phone width. |

The skipped test is the live Azure test, which only runs when real credentials are supplied.

Not verified: switching the choice in a running browser (the preview is a static render, so the two states were rendered separately), any request to the hosting platform's token service, any sign in to a live Azure tenant, and whether the identity token is available to the scheduled sweep as well as to page requests.

## Open items

| Item | Type | Status |
|---|---|---|
| Connect one real subscription without a password and run one pull | Verify | Not started. Needs a deployed build, a subscription, and the commands run by its owner. |
| Confirm the identity token reaches the scheduled sweep | Verify | Not started. The platform's documents do not say either way. |
| Confirm Azure accepts the custom audience | Verify | Not started. Covered by the first item. |
| Apply migration 029 to the hosted database before merging | Prevent | Not started |
| The same Azure setup as Terraform, validated in CI | Feature | Built. See [The Azure setup as Terraform, checked in CI](../infra-as-code/README.md). |
| Offer existing password connections a one step move to no password | Feature | Not planned yet. Today the admin switches the choice on the replace screen. |

## Skills shown

Workload identity federation, OpenID Connect, Microsoft Entra app registrations and federated credentials, OAuth client credentials with a client assertion, confused deputy analysis in a multi tenant service, least privilege role assignment, Azure CLI, Postgres check constraints and column grants, row level security testing, TypeScript, Next.js, React, dependency injection for testable I/O, accessibility testing.
