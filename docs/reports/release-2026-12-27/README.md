# One day, three merges: a rebuilt landing page, Slack alerts, and a nonprofit waiver

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Work | A new landing page, a third alert channel, a way to waive the price for one organization, and the fixes two reviews asked for |
| Date | 2026-12-27 |
| Status | Merged and live. Three pull requests, three database migrations. Nothing behind sign in has been checked on the live site yet. |
| Author | Islam Elsayed |

## Summary

Three pull requests went to production in one afternoon, in order, each with its database migration applied before its merge.

1. Pull request 88 rebuilt the landing page, carried the rebuilt signed in screens, rewrote the docs and revised the terms and privacy pages. Two independent reviews held it back until their findings were answered. One of those findings was a real fault: an organization that held a stored AI key could not be deleted.
2. Pull request 89 added Slack as a third alert channel beside email and Discord, free on every plan.
3. Pull request 90 added a way to give one organization a paid plan with the price waived. It is meant for schools and nonprofits and each grant is made by hand.

The live database went from 26 tables and 32 migrations to 27 tables and 35 migrations. Every table has row level security on.

## Problem

Four things were wrong at the start of the day.

- The landing page showed pictures of screens that no longer existed, and it described the product in general words instead of what it does.
- The landing page and the README offered a waived price to schools and nonprofits, with no code behind the offer.
- Alerts reached email and Discord only. Many small offices use Slack.
- Nobody outside the project had read the release branch with the aim of breaking it.

## What was built

### The landing page

Every signed in screen opens with one sentence that states how things stand, such as "2 outages are open. 3 were fixed this week." The landing page is made of those sentences. Each one sits above the screen that says it, and the screen is a render of the real component with sample data. The page says the data is a sample.

![The top of the landing page on a laptop: the headline over a moving background, with the dashboard below](screens/landing-desktop.jpg)

What else changed:

- The moving background stays behind the top of the page. It has a pause button, and it does not load for a visitor who asked for reduced motion or data saving.
- The page cannot make a sound. The video file has no audio track and a test reads the file to keep it that way.
- Pictures are served as WebP in three cuts (phone, tablet, laptop), each at two densities, with their size declared so nothing shifts while the page loads. The 42 picture files total about 1.7 MB. A phone loads a 21 KB or 48 KB hero picture.
- The page is about 11 screens long on a laptop and about 14 on a phone.
- Two claims in the first draft were false and were removed: that the assistant answers only from your documents, and a cloud cost forecast the product does not make.

### Slack alerts

An admin pastes a Slack incoming webhook address on the notification settings screen. From then on every alert that goes to email or Discord also goes to that Slack channel: an outage opening, an outage closing, a certificate close to expiry, and a cloud cost alert.

### The nonprofit waiver

A new table records that one organization has been given a plan with the price waived: which plan, why, who approved it, and an optional end date. The plan in force is the better of the plan the organization pays for and an open grant. Grants are made from a terminal with one script, never from a screen.

### What the reviews found

Two reviewers read the release branch separately. Both said it was not ready. Each finding was checked against the code before anything changed. The full list with what was declined is in the [decision log](../../DECISIONS.md).

| Finding | What was done |
|---|---|
| An organization holding a stored AI key could not be deleted | Fixed in migration 035. The test that should have caught it never stored a key, so it now does |
| Deleting an organization left its paid plan running | The subscription is canceled first. If the payment provider refuses, the delete still happens and the operator is told which subscription to cancel by hand |
| A long conversation could send old messages to the assistant in place of the newest 40 | Fixed, with a test |
| A ticket draft could go to a different AI provider than the one that answered | Fixed, with a test |
| Some touch targets were under 44 px on wide touch screens | Fixed on five controls, with a test that covers every such control |
| The docs said the outside watcher runs every 30 minutes | Measured: it ran hours apart and was switched off by its host for 48 days. The docs now state the measured figures |
| About thirty statements in the docs and legal pages claimed more than the code does | Each was cut back to what the code does |

## Architecture

### Where an alert goes

Each channel is tried on its own. One channel failing does not stop the others.

```mermaid
flowchart LR
    E["Event\noutage opens or closes\ncertificate near expiry\ncloud cost alert"] --> D["Dispatch"]
    D --> M["Email"]
    D --> C["Discord channel"]
    D --> S["Slack channel"]
    S --> V{"Address under\nhooks.slack.com/services ?"}
    V -->|No| X["Not sent"]
    V -->|Yes| P["Posted\nno redirects followed\n5 second limit"]
```

### Which plan is in force

```mermaid
flowchart TD
    B["org_billing\nwritten by payment events"] --> R["Resolve entitlements"]
    G["org_plan_grants\nwritten only by the operator script"] --> O{"Open grant?\nnot revoked, not past its end date"}
    O -->|Yes| R
    O -->|No| N["Grant ignored"]
    R --> P["Plan in force =\nthe better of the two"]
    P --> F["Feature gates"]
    B --> K["Cancel and add on screens\nread the paid plan only"]
```

The grant lives in its own table so that no payment event can erase it.

### Deleting an organization

```mermaid
sequenceDiagram
    participant A as Sign in provider
    participant W as Webhook
    participant S as Payment provider
    participant D as Database
    participant O as Operator channel
    A->>W: organization deleted
    W->>D: read the subscription id
    W->>S: cancel the subscription
    alt cancel refused
        W->>O: report the subscription to cancel by hand
    end
    W->>D: delete the organization
    D-->>D: rows cascade, key trail and grants included
```

### The order of a release

The pipeline fails a pull request if a migration already on the main branch is missing from the live database. So each migration went to the live database while its pull request was still open, and the merge came after.

```mermaid
flowchart LR
    T["Full test run\nlocal database"] --> C["CI green"]
    C --> M["Migration applied\nto the live database"]
    M --> G["Merge"]
    G --> L["Live site checked"]
```

## Wireframes

### The landing page

```
+----------------------------------------------------------------+
| Talvext     Product  Price  How it is built  Source   Start free|
|                                                                |
|  Your office IT,                                               |
|  in plain sentences.              (moving background)          |
|                                                                |
|      Talvext watches your systems, takes requests ...          |
|      [ Start free ] [ How it is built ]      [ Pause background ]|
|  +----------------------------------------------------------+  |
|  |  The dashboard, rendered with sample data                |  |
|  +----------------------------------------------------------+  |
|                                                                |
|  Systems     The sentence the Systems screen opens with        |
|              +--------------------------------------------+    |
|              |  The Systems screen                        |    |
|              +--------------------------------------------+    |
|  Outages / Get support / Tickets / Documents / Cloud costs     |
|              (same pattern: sentence, then the screen)         |
|                                                                |
|  Also live   three rows, each checked against code by a test   |
|  Price       free plan, waiver for schools and nonprofits      |
|  How it is built / Your office / footer                        |
+----------------------------------------------------------------+
```

The same page on a tablet held upright and on a folding phone, closed:

![The landing page on a tablet held upright](screens/landing-ipad-portrait.jpg)

![The landing page on a folding phone, closed](screens/landing-foldable-closed.jpg)

### Slack on the notification settings screen

```
  Discord webhook URL
  [ https://discord.com/api/webhooks/...                  ]
  From your channel settings under Integrations. Leave empty
  to turn Discord alerts off.

  Slack webhook URL
  [ https://hooks.slack.com/services/...                  ]
  From your Slack app settings under Incoming Webhooks. Leave
  empty to turn Slack alerts off.
```

### A waived plan on the billing screen

```
  Plan            Pro
  Term            Waived by Talvext until June 30, 2027.
                  After June 30, 2027 this organization moves to
                  the Free tier. Nothing is deleted.
                  Managed AI answers are not part of the waiver.
                  The assistant runs on your own AI provider key.
```

### Granting a waiver

```
npm run grant-plan -- grant  --org <slug or id> --plan pro --reason "..." --confirm
npm run grant-plan -- revoke --org <slug or id> --reason "..." --confirm
npm run grant-plan -- list   [--org <slug or id>]
```

Without `--confirm` nothing is written. The script shows what it would do and stops.

## Security

- **The Slack address is a capability.** Anyone holding it can post to that channel. Only an admin can write it. The database accepts only an address under `https://hooks.slack.com/services/`, and the application checks the same rule before saving and again before every send, so a changed row cannot point alerts at another host. Redirects are refused.
- **No user session can write a grant.** Row level security lets members read their own organization's grant. The table has no write policy. The operator script uses the service role, requires a reason, and writes an audit log entry for every grant and every revocation.
- **A grant keeps its history.** A row can change once, when it is revoked. It cannot be edited and cannot be deleted while its organization exists.
- **A grant cannot hide a subscription.** Deleting an organization reads the subscription from the billing row and never asks which plan is in force. Five tests run the real delete against the database with a grant in place.
- **Managed AI is off by default in a grant.** A waived organization brings its own AI key unless the operator includes managed answers on purpose.
- **The landing page collects nothing.** It has no form, no email address and no audio.

## Decisions and tradeoffs

- **Real renders over drawn mockups.** The pictures are the real components with sample data. A picture that goes stale is treated as a false claim, so a test compares each large sentence with what its screen showed when it was captured.
- **A pause button the design did not have.** Motion that runs longer than five seconds needs a way to stop it under WCAG 2.2.2. The button was added for that reason.
- **Slack is not a paid feature.** Getting told about an outage is the core of the product, so no alert channel sits behind a plan.
- **A script, not an admin screen.** Waivers will be rare and each one is a judgment. A screen would need its own role, its own tests and its own attack surface. A script that leaves an audit trail does the job with none of that.
- **Two reviewer requests were declined.** Both asked for a different shape for the faint marks that stand for checks not yet run. That look was approved and the marks differ by lightness, not by hue alone, so it stays.
- **Out of order migrations.** Migration 033 reached the live database after 034 and 035 because its pull request merged last. It depends on neither.

## Verification

| Check | Result |
|---|---|
| Pull request 88, full run against a local database | 126 files and 2,477 tests passed, 1 skipped |
| Pull request 89, run without the database | 102 files and 1,885 tests passed, 1 skipped. The database tests ran in CI |
| Pull request 90, full run against a database built from all 35 migrations | 131 files and 2,716 tests passed, 1 skipped |
| Tenant isolation suite after the third merge | 742 tests in 27 files, 26 of which use the database |
| Type check, lint and production build | Passed on each branch |
| CI on each pull request | Every check passed before the merge |
| Migration 035, before the fix | Deleting an organization that held a key failed with a null actor error, reproduced locally |
| Migration 035, after the fix | The same delete succeeds, and an admin deleting a key still leaves a trail row |
| Live database after the third merge | 27 tables, 27 with row level security, 35 migrations recorded |
| Landing page widths | No sideways scroll at 320, 344, 390, 673, 717, 768, 1180 and 1440 px |
| Landing page keyboard pass | 26 stops on a laptop width and 22 on a phone width, each with a visible 2 px focus ring |
| Landing page text contrast over the video | Measured against the brightest frame. The lowest is 5.75 to 1 for the headline and 6.17 to 1 for the small print |
| Accessibility scan of the landing page | 0 violations, run on a local preview of the page |
| Live site after each deploy | Home, pricing, terms, privacy, sign in, status page, health check and heartbeat answered with 200 |
| Live landing page in a browser | No console errors, one main heading, a skip link, every picture loaded, video muted |
| Devices, in the simulator | Phone, folding phone (closed, half open and open), tablet upright and sideways |

## Open items

| Item | Why it is open |
|---|---|
| Nothing behind sign in was checked on the live site | The dashboard, the Slack field and a waived billing screen need a signed in session |
| No Slack message has been sent from the live site | It needs a real Slack webhook address |
| No grant has been made on the live site | None has been requested yet |
| The outside watcher runs hours apart | Its host does not keep to the schedule. A scheduler outside that host would fix it |
| A ticket draft travels in the page address | Disclosed on the privacy page. A fix needs a small table for drafts held on the server |
| No notice of the terms change was sent | Four organizations existed, none on a paid plan |
| The terms and privacy pages have not been read by an attorney | The pages say so at the top |
| The accessibility scan ran on a preview, not the live app | The end to end suite needs sign in keys this checkout does not hold |

## Skills shown

PostgreSQL row level security, database migrations applied ahead of a deploy, triggers and constraints, CI with a migration drift guard, Stripe subscription lifecycle, webhook handling, Next.js server components, responsive images, WCAG 2.2 AA, tenant isolation testing, release sequencing across three pull requests, technical writing.
