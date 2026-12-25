# Cloud costs: the screens

Date: 2026-12-24. Branch: `feat/azure-cost-screens`, cut from `v2`.

## Why

Azure cost monitoring (BRD F23) had its engine built in August: a vault for
the credential, a daily pull, and the tables. It had no screen, so nobody
could connect a subscription or see a number. This adds the screens, in the
glass look the redesign uses.

## Where it lives

A third tab under Computers, called Cloud costs, at `/dashboard/costs`. It
is a page somebody reads, not a setting, and it sits beside the other things
an office runs. Admins only: spend is money data, scoped like billing.

## What the person sees

```
                  $412 this month
   That is $38.20 more than at this point in November.
          That is 69% of your $600 budget.
                Updated today at 6:02 AM.

  +-- Day by day ---------------------------------+
  |  columns, one per day of the month            |
  |  > See the numbers as a table                 |
  +-----------------------------------------------+
  +-- Where it went ------------------------------+
  |  Virtual Machines   ##########        $212.40 |
  |  Storage            ####               $88.10 |
  +-----------------------------------------------+
  +-- Budget ---------+  +-- Connection ----------+
  |  ● Within budget  |  |  subscription, who     |
  |  [ 600 ] ( Save ) |  |  connected it, expiry  |
  +-------------------+  |  Replace    Disconnect |
                         +------------------------+
```

States, each with its own headline:

- **Not on Business.** Says cloud costs come with the Business plan, with a
  link to Billing. Nothing is stored.
- **Not connected.** "Connect Azure", what it does, one button.
- **Connected, nothing pulled yet.** "Waiting on Azure". The sweep pulls
  within minutes; Azure itself can lag a day on a new subscription.
- **First pull failed.** Says so, and what to check.
- **Numbers.** As drawn above.
- **Stale** (no success in two days, the rule already in `costs.ts`). The
  numbers stay, under a line that says since when Azure has not answered.

## The connect step

`/dashboard/costs/connect`. Two steps on one page:

1. One Azure CLI command to copy. It makes a service principal that can read
   costs on one subscription and nothing else.
2. Three values to paste back (appId, tenant, password), and the date the
   password expires.

On submit: the plan is checked first, then the values are tried against
Azure with one sign in. A refused credential never reaches the database.
The secret is encrypted before it is stored and cannot be read back by
anyone, including the admin who pasted it. Errors come back on the page
with the three ids kept and the secret cleared; nothing goes in the URL.

## Rules

- Money is shown in the subscription's own currency. Subscriptions are never
  added together: they can bill in different currencies.
- "This month" is the month it is now in the office's timezone. Azure's day
  buckets are used as they come.
- The comparison is against the same point last month, not all of it.
- Budget states carry a shape and a word: Within budget, Close to budget (80%
  and up), Over budget.
- The password's expiry is warned at 14 days, the threshold the table's own
  comment names. The screens say "password" for the service principal's
  secret, because that is the name Azure prints it under.
- Disconnecting deletes the credential and keeps the history. It asks first.
- Reconnecting with the same service principal replaces the secret in place.
  A different one replaces the row and carries the budget over.

## The chart

One series, so one color (the primary blue, checked against the dark ground
with the dataviz validator) and no legend. Columns at most 24px wide with a
4px rounded top, hairline gridlines, clean axis numbers, a label on the
highest day only. Hovering a column shows its day and amount. Every number
is also in a table under the chart, which is what a keyboard or a screen
reader uses.

## Approaches considered

1. **A tab in Settings.** It would sit next to Billing and API keys, where
   the other pasted secret lives. Rejected: Settings is where things are set
   up, and this is read every week.
2. **A tab under Computers (chosen).** One place for what the office runs
   and what it costs. The connect step is a sub page of it.
3. **A pane on Today.** Rejected for now: Today is for what needs a person.
   A blown budget may earn a place there later; a normal month does not.

## Not built here

- Budget alert emails and expiry emails. The columns exist; nothing sends.
- AWS or Google Cloud.
- A connect button that signs in to Microsoft (see docs/future_update.md).
