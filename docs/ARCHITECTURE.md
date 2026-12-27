# Talvext architecture

Two diagrams: the platform, then the cloud side. The narrative that explains
why it is shaped this way is in [WRITEUP.md](WRITEUP.md); the rulings behind
each choice are in [DECISIONS.md](DECISIONS.md).

## The platform

```mermaid
flowchart LR
    User["Signed in user"]
    Visitor["Anonymous visitor"]
    Clerk["Clerk<br/>sessions, organizations, roles"]

    subgraph App["Talvext, one Next.js app on Vercel"]
        Screens["Server components<br/>and server actions"]
        Hook["/api/webhooks/clerk<br/>signature verified"]
        Status["/status/:slug<br/>public, cached, limited in the proxy"]
        Sweep["/api/cron/check-monitors<br/>bearer token, fails closed"]
        Costs["/api/cron/collect-costs<br/>bearer token, fails closed"]
        Beat["/api/ops/heartbeat<br/>public: 200 fresh, 503 stale"]
    end

    subgraph DB["Postgres, row level security is the tenant boundary"]
        Tenant[("Tenant tables<br/>monitors, incidents, tickets,<br/>documents, inventory, audit log")]
        Vault[("org_api_keys<br/>ciphertext only; encrypted_key<br/>withheld from every session")]
        Pulse[("platform_heartbeat<br/>one row per job, belongs to no tenant")]
    end

    Scheduler["cron-job.org<br/>every 5 minutes"]
    Daily["Vercel Cron<br/>once a day"]
    Clouds["Azure Cost Management,<br/>AWS Cost Explorer"]
    Watcher["GitHub Actions<br/>every 30 minutes, outside the deployment"]
    Targets["The URLs each org asked us to watch"]
    Providers["Anthropic, OpenAI, Google"]
    Channels["Resend email, Discord webhooks"]

    User --> Clerk
    Clerk -- "session token, forwarded<br/>as the database access token" --> Screens
    User --> Screens
    Visitor --> Status

    Clerk -. "orgs and memberships" .-> Hook
    Hook -- "service role: the only writer<br/>of tenancy itself" --> Tenant

    Screens == "as the caller: authenticated role,<br/>RLS decides every row" ==> Tenant
    Status == "as anon: column scoped grants,<br/>gated on the public flag" ==> Tenant

    Screens -- "server only, decrypted<br/>in request scope" --> Vault
    Screens -- "grounded in what the caller<br/>could already read" --> Providers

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

## Reading it

**The two thick edges are the whole tenancy story.** Both cross the Postgres
boundary, and neither one trusts application code to decide what comes back.
The signed in path arrives as `authenticated` carrying the caller's own Clerk
token, so row level security resolves their organization and filters. The public
status page path arrives as `anon`, which holds no policy on anything except
rows whose organization has opted its page public, and column grants cap what
even those rows can reveal to an id, a name, and a slug.

**The dotted edge feeds the only writer of tenancy itself.** Organizations and
memberships arrive from Clerk by webhook, and that route writes on the service
role. No user session holds a verb that writes a role. That is why the role
stored in the database can be trusted as the authority over the role asserted
in the token.

**Two jobs run without a person, and they share nothing but a table.** An
external scheduler presents a bearer token every five minutes and the sweep
route fails closed without it. The sweep checks whichever monitors are due,
decides incidents, sends alerts, and stamps its heartbeat row. Once a day
Vercel Cron calls the cost collection route with the same kind of token. It
reads what each connected Azure subscription and AWS account cost, stores the
days, sends the cost alerts, and stamps a heartbeat row of its own. The sweep
makes no call to a cloud, so a cloud that answers slowly can cost the cost job
a run and cannot touch the stamp that says monitoring is alive
([DECISIONS.md](DECISIONS.md), 2026-12-26). One read happens outside that
schedule: saving a new connection starts a single pull for it, through the
same code, so its first numbers do not wait a day. That pull stamps no
heartbeat and sends no alert.

**The watcher is deliberately outside the box.** Talvext also monitors Talvext,
but those monitors are checked by the same sweep whose health is in question, so
they freeze on green when it dies. The GitHub workflow is the only thing in this
diagram that can observe the sweep's death, because it is the only thing that
does not depend on the sweep being alive.

**The vault has no edge to the browser, and that is the point.** A provider key
is encrypted before it reaches Postgres, the ciphertext column is withheld from
every signed in session's select grant, and decryption happens on the server in
request scope at the moment of a provider call.

**What the diagram leaves out**, so nobody reads it as complete: the incident
state machine that turns each check result into at most one action, the audit
log triggers that write from inside the same transaction as the change they
record, and the daily digest. All three ride the edges already drawn.

## The cloud side

How Talvext reads a customer's Azure bill without holding a secret of theirs.
The longer account, with the sequence and the refusal cases, is in
[reports/azure-secretless](reports/azure-secretless/README.md) and
[reports/infra-as-code](reports/infra-as-code/README.md).

```mermaid
flowchart LR
    Admin["Org admin<br/>connects a subscription"]

    subgraph Cust["The customer's Azure tenant"]
        TF["Terraform module<br/>infra/azure-cost-reader<br/>applied once by the customer"]
        Reg["App registration with one<br/>federated credential:<br/>issuer, subject, one audience"]
        Role["Cost Management Reader<br/>on one subscription"]
        Entra["Microsoft Entra"]
        Api["Cost Management and Advisor<br/>read only"]
    end

    subgraph App["Talvext, the same Next.js app"]
        Connect["Connect form<br/>tenant, app id, subscription"]
        Mint["Token request<br/>audience names this organization,<br/>taken from the session"]
        Pull["Daily cost pull<br/>rides the five minute sweep"]
        Screens["Cloud costs screens<br/>and the dashboard"]
    end

    Idp["Hosting platform<br/>identity token service"]

    subgraph DB["Postgres, row level security is the tenant boundary"]
        Conn[("azure_connections<br/>kind, tenant, app id<br/>no secret when federated")]
        Costs[("azure_daily_costs<br/>azure_recommendations")]
    end

    CI["GitHub Actions<br/>fmt, validate, terraform test<br/>holding no cloud credential"]

    TF --> Reg
    TF --> Role
    CI -. "checks every pull request" .-> TF

    Admin --> Connect
    Connect == "as the caller: RLS decides" ==> Conn
    Connect --> Mint
    Pull --> Mint

    Mint -- "asks for a signed token" --> Idp
    Idp -- "identity token" --> Mint
    Mint -- "client assertion" --> Entra
    Entra -. "issuer, subject and audience<br/>must all match" .-> Reg
    Entra -- "access token, about an hour" --> Pull

    Pull -- "read costs" --> Api
    Role -. "is the only permission" .-> Api
    Pull -- "service role" --> Costs
    Screens == "as the caller: RLS decides" ==> Costs
```

### Reading it

**There is no secret on the federated path, so there is none to leak.** The
connection row holds a tenant id, an app id and a subscription id, all of
which are identifiers. At pull time Talvext asks its hosting platform for a
short lived signed token and presents that to the customer's own directory.
The customer's federated credential decides whether to honor it.

**The audience is the tenant boundary on the Azure side.** Each federated
credential names exactly one audience, and that audience names one Talvext
organization. The token request takes the organization from the signed in
session, never from the form. An admin of one organization who pastes another
organization's tenant and app id gets a token for their own audience, and
Azure refuses it. Nothing is saved.

**The permission is one role on one subscription.** The Terraform module
grants Cost Management Reader at subscription scope and nothing else. It
cannot read resources, change them, or see another subscription.

**The customer runs the Terraform, not Talvext.** The module creates the app
registration, the federated credential and the role assignment inside the
customer's tenant with the customer's own sign in. CI formats, validates and
tests it on every pull request with mocked providers, so the pipeline never
holds a cloud credential.

**The thick edges are the same two rules as the platform diagram.** Screens
read cost rows as the caller and row level security filters them. The pull is
the one writer, and it writes on the service role from the scheduled sweep.

**A second kind of connection exists and is not drawn.** A client secret,
encrypted before it reaches Postgres and withheld from every session, for a
tenant that cannot use federation. It replaces the token request with a
vault read and rides every other edge.

### What this diagram does not yet prove

Stated here so the picture is not read as a claim.

- **None of it has run against a live subscription.** The module has not
  been applied to a real tenant and the federated sign in has not been
  exercised from the deployed function. The tests use fixtures.
- **The cost pull shares the monitoring sweep's sixty seconds.** A slow pull
  can delay the heartbeat that says monitoring is alive. It is due to become
  its own scheduled job with its own heartbeat.
- **A pull that stops at its page limit is stored as complete.** It should be
  rejected and the last complete day kept.

