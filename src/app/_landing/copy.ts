/**
 * Every word of landing page copy, in one importable place so
 * tests/landing-copy.test.ts can hold it to the house rules:
 * no hyphens in prose, "documents" never "articles", claims only
 * for what ships (see docs/design/DESIGN.md §5).
 *
 * The page's idea: every screen in Talvext opens with one plain sentence
 * that says where things stand, so the page is those sentences, each above
 * the screen it comes from. That makes one rule for this file. A `says` line
 * in SCREENS is not marketing copy to be improved. It is a quote of what the
 * sample screen in the picture shows, and tests/landing-copy.test.ts holds
 * it to src/app/_landing/shots.ts, which the capture run writes from the
 * screens themselves. Change a `says` line only by retaking the pictures.
 */

import type { ShotId } from './shots'

export const REPO_URL = 'https://github.com/islamelsayed0/TALVEXT'

/** Where a school or a charity asks for the waiver: an issue, read by hand. */
export const ISSUES_URL = `${REPO_URL}/issues/new`

export const HERO = {
  /** The h1, one line each, at every width. */
  title: ['Your office IT,', 'in plain sentences.'],
  // The assistant answers everyday IT questions and is handed the office's
  // own published documents when they match (src/lib/chat/system-prompt.ts,
  // src/lib/chat/retrieval.ts). It is not limited to them, so this never
  // says "only from your documents".
  sub: 'Talvext watches your systems, takes requests from staff and answers their everyday IT questions, using your own documents. It is built for small offices, schools and nonprofits where IT is one person.',
  primary: 'Start free',
  primarySignedIn: 'Go to dashboard',
  secondary: 'How it is built',
  note: 'The free plan needs no card. The price is waived for',
  noteLink: 'schools and nonprofits',
  // The moving background can be stopped (WCAG 2.2.2). The button says what
  // pressing it does.
  motion: { pause: 'Pause background', play: 'Play background' },

  // Screen: Dashboard (src/app/dashboard/_home/ui.tsx). Its picture is the
  // one under the headline, and `says` is that screen's opening sentence. A
  // quote, held to shots.ts like every `says` line below.
  shot: 'dashboard',
  says: 'Two systems are down and two requests are waiting. Two more came back on their own today.',
  alt: 'The Talvext dashboard for a sample law office. Under a greeting are five counts, then a list of the four things that need attention: two systems that are down and two requests that are waiting.',
  // What the pictures are, said once, beside the first one. The app cannot
  // be photographed signed in from a clone, so these are the real screen
  // components drawn with sample data, and the page says so. The caption
  // reads: lead, the sentence in quotation marks, then the rest.
  captionLead: 'The dashboard for Northwind Legal, a made up law office. It opens with one sentence:',
  captionRest:
    'Every screen opens that way, and the rest of this page is those sentences, each above its screen. These are the real screens rendered with sample data.',
} as const

export type Screen = {
  /** The anchor, and the picture in shots.ts. */
  id: Exclude<ShotId, 'dashboard'>
  /** The screen's name, as the app's menu spells it. */
  name: string
  /** A quote of the screen in the picture. See the note at the top. */
  says: string
  body: string
  /** What the picture shows, for someone who cannot see it. */
  alt: string
  caption?: string
  /** The screen goes on below the picture, so the picture fades out. */
  more?: boolean
}

export const SCREENS: Screen[] = [
  {
    // Screen: Systems (src/app/dashboard/monitors/ui.tsx).
    id: 'systems',
    name: 'Systems',
    says: '2 of 9 systems are down. 1 has not been checked yet. 1 is paused.',
    body: 'A system is a web address that Talvext checks on a schedule, as often as every five minutes on every plan. Each check records whether the address answered and how fast. When a system goes down you get an alert by email, in Discord or in Slack, and another when it is back.',
    alt: 'The Systems screen. A table of systems, each with a status, its web address, a strip of recent checks, a response time and the share of the last 30 days it was up. Client portal and Front desk printer server are down, Phone system is pending and Case management system is up.',
    more: true,
  },
  {
    // Screen: Outages (src/app/dashboard/incidents/ui.tsx). The picture is
    // the timeline on the page of one outage from that list
    // (src/app/dashboard/incidents/[id]/ui.tsx).
    id: 'outages',
    name: 'Outages',
    says: '2 outages are open. 3 were fixed this week.',
    body: 'An outage opens by itself when a system fails two checks in a row, so one missed check does not raise an alarm. It closes by itself when the system is back. Talvext writes the timeline as it happens, and a public status page gives everyone else one link to check.',
    alt: 'The timeline of one outage, written by Talvext, oldest first. The outage began on Dec 23 at 5:40 PM after two checks in a row failed. The system came back and went down again twice, and each time the outage reopened.',
    caption: 'The timeline for one of the two, the front desk printer server.',
  },
  {
    // Screen: Get support, as staff see it (src/app/dashboard/_staff/ui.tsx).
    id: 'support',
    name: 'Get support',
    says: 'What do you need help with?',
    body: 'This is the whole screen your staff see. One question, one box, one button. They say what is wrong in their own words and it goes straight to you. When Talvext already knows a system is down, it tells them IT is on it before they ask.',
    alt: 'The screen staff see. A note at the top says IT is on it: your IT team already knows something is down and is working on it. Under it is one box headed What do you need help with? and a Submit a request button.',
  },
  {
    // Screen: Tickets (src/app/dashboard/tickets/ui.tsx).
    id: 'tickets',
    name: 'Tickets',
    says: '2 tickets are open and 3 are in progress. 2 have nobody yet. 1 was resolved today.',
    body: 'Every request lands in one list with a name beside it. When nobody has picked one up the list says so, and one press takes it. Staff see only their own requests. Admins see them all.',
    alt: 'The Tickets screen. Each row has a status, what was asked, who asked, who has it and since when. The two open tickets say Nobody yet, with a Take it link beside them.',
    more: true,
  },
  {
    // Screen: Documents, as an admin sees it
    // (src/app/dashboard/articles/ui.tsx).
    id: 'documents',
    name: 'Documents',
    says: 'Staff can read the published ones, and the assistant answers from them when it is set up. 2 of 9 are drafts.',
    body: 'Write a fix down once and keep it in a folder. The assistant answers everyday IT questions, and when your published documents cover the question it uses them and names the ones it used. It never uses a draft, and it only reads documents the person asking is allowed to see.',
    alt: 'The Documents screen. Folders named Accounts, Network and Printers. Each document is marked For everyone or Only for a group, and Published or Draft.',
    caption:
      'Documents live in folders. Each one is for everyone or for a group, and it is used in answers only once it is published.',
    more: true,
  },
  {
    // Screen: Cloud costs (src/app/dashboard/_costs/ui.tsx), showing one
    // Azure subscription. The headline and the sentence under it, together.
    // The figures are the same $412 of $600 the dashboard picture shows.
    id: 'costs',
    name: 'Cloud costs',
    says: '$412 this month. That is $31.50 more than at this point in November. That is 68% of your $600 budget.',
    // The plan fact is the code's: PLAN_LIMITS gives cloud costs to Business
    // only. The last three sentences are the README's, under "What is not
    // done yet", and docs/WRITEUP.md section 7 says the same: the Azure cost
    // API was called against a real subscription once, and the federated
    // connection, the daily job and everything on AWS have not met a real
    // cloud. tests/landing-copy.test.ts reads all three.
    body: 'Connect an Azure subscription, an AWS account or both, and set a budget for each. Talvext reads the costs once a day and shows what each day cost and where the money went, and for Azure it lists ways to spend less. Either cloud can be connected without a password, with a small Terraform module you apply in your own account. Cloud costs are part of the Business plan. Reading costs from Azure was checked once against a real subscription. Connecting without a password, the daily run and everything on AWS have not been run against a real cloud yet. Their tests use answers written by hand.',
    alt: 'The Cloud costs screen: a bar chart of what each day of December has cost so far, lower on weekends, with the highest day marked at $23.20.',
    caption: 'One Azure subscription of the sample office. Each subscription or account gets its own view.',
  },
]

/** The typeset example beside the Documents picture. The assistant's screen
 * has not been rebuilt in the new look, so there is no picture of it. The
 * words are the sample office's own conversation. */
export const EXAMPLE = {
  askedBy: 'An example. Someone at the front desk asks',
  question: '“The laptop at reception will not print.”',
  answeredBy: 'The assistant answers',
  answer:
    'Try this first: open Settings, choose Printers, pick Front Desk Printer and press Reconnect. Then print a test page.',
  sourceLead: 'Answered from the document',
  source: 'How to reconnect a printer',
}

export type AlsoRow = { what: string; plain: string }

/** Live today, and each one is held to the code by
 * tests/landing-copy.test.ts. A row added here without a check there fails.
 * Kept to what someone choosing a tool asks about first. */
export const ALSO_LIVE: AlsoRow[] = [
  {
    what: 'Alerts by email, Discord and Slack',
    plain: 'When a system goes down, and again when it is back. On every plan.',
  },
  {
    what: 'Public status pages',
    plain: 'One link that shows what is down and what has recovered.',
  },
  {
    what: 'Inventory',
    plain: 'Toner, cables and spares, with whatever is running low first.',
  },
]

/** Not built, said out loud. The same test asserts each one is absent, so a
 * row here cannot outlive the day the feature ships. Empty today: Slack
 * alerts were the one row, and they shipped (docs/DECISIONS.md 2026-12-27). */
export const NOT_YET: AlsoRow[] = []

export const ALSO = {
  name: 'Also live',
  // The number is the length of the live list above, and
  // tests/landing-copy.test.ts counts it. A second sentence counts the "not
  // yet" rows whenever there are any, and the same test asks for it.
  says: '3 more things are live today.',
  columns: ['Status', 'What', 'In plain words'],
  live: 'Live',
  notYet: 'Not yet',
}

export const PRICE = {
  name: 'Price',
  // PLAN_LIMITS.free in src/lib/billing/entitlements.ts: one organization,
  // two systems. tests/landing-copy.test.ts reads the numbers from there.
  says: 'The free plan covers one organization and two systems. No card.',
  everyone: {
    title: 'For every office',
    // Billing runs against Stripe in test mode (README, "What is not done
    // yet"), which is why /pricing stays unlinked from this page.
    body: 'There is no card to enter and no trial to expire. The free plan includes tickets, alerts and the assistant on your own Anthropic, OpenAI or Google key, with no markup from Talvext. Larger plans are defined, but billing still runs in test mode, so nobody is charged yet.',
  },
  nonprofits: {
    title: 'For schools, charities and other nonprofits',
    body: 'The price of a plan is waived. Each organization is approved by hand. To ask, open an issue on the public repository and say who you are and what you would use it for. The assistant still runs on a key your organization brings, and that provider bills you for what you use.',
    cta: 'Open an issue on GitHub',
  },
}

export type BuiltRow = {
  term: string
  body: string
  link?: { href: string; label: string }
}

export const BUILT = {
  name: 'How it is built',
  says: 'Each organization’s data is separated at the database, and tests prove it on every change.',
  rows: [
    {
      term: 'Tenant isolation',
      body: 'Enforced at the database with Postgres row level security, not in application code.',
    },
    {
      term: 'Isolation tests',
      body: 'The suite runs against a real Postgres in CI, and it is verified able to fail, so a green run means something.',
    },
    {
      term: 'Migrations',
      body: 'Replayed from zero on every run, so the schema in CI is the schema you get.',
    },
    {
      term: 'CI on every change',
      body: 'Types, lint, tests and a production build, then a secret scan, a dependency audit, a migration drift check and Terraform checks.',
    },
    {
      term: 'Infrastructure as code',
      body: 'The roles that let Talvext read Azure and AWS costs are Terraform modules, formatted, validated and tested in CI with no cloud credential.',
    },
    {
      // Migration 011, and no more than it grants. The role is given a list
      // of columns, which includes identifiers and a daily check count the
      // page reads and does not print, so this does not say "only what the
      // page shows".
      term: 'Status pages',
      body: 'They read the database as an anonymous role. For status pages that role is granted read access to a fixed list of columns on four tables, not to every column, and only for organizations that turned their page on.',
    },
    {
      // Migration 013, and no more than it enforces. Its trigger is a row
      // trigger: it stops an update or a delete of a row whoever asks, and
      // lets the rows go with their organization. It does not fire on a
      // table truncation, and nothing stops the owner of the database, so
      // this does not say "every role".
      term: 'Audit log',
      body: 'Append only at the database. A trigger refuses edits and deletions of its rows by any signed in user and by Talvext’s own server code. The one exception is deleting an organization, which removes its log with it.',
    },
    {
      term: 'AI keys',
      body: 'Your provider key is stored encrypted and used on the server only. It never reaches the browser.',
    },
    {
      term: 'Accessibility',
      body: 'A public commitment to WCAG 2.2 Level AA. Accessibility lint runs in CI, axe runs over the real running app, and a keyboard pass is part of every accessibility check.',
      link: { href: '/accessibility', label: 'Read the statement' },
    },
    {
      term: 'Stack',
      body: 'Next.js and TypeScript, Supabase Postgres, Clerk and Vercel. Vitest and Playwright for tests.',
    },
  ] as BuiltRow[],
  // The real policy, as it stands in
  // supabase/migrations/20260723230000_005_tickets.sql, without its comment
  // lines. tests/landing-copy.test.ts finds it in that file word for word.
  policy: `create policy "members read own tickets, org admins read all"
on public.tickets
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and (
    submitted_by = (select public.clerk_user_id())
    or public.is_org_admin(org_id)
  )
);`,
  policyLabel: 'The row level security policy for reading tickets',
  policyCaption:
    'The policy that decides who can read a ticket, as it is written in the tickets migration.',
  trust: 'None of this asks for trust. The source is public, so every line above can be checked in the repository.',
  source: 'Read the source',
}

export const START = {
  name: 'Your office',
  // The heading of the empty Systems screen
  // (src/app/dashboard/monitors/ui.tsx), with a full stop.
  says: 'No systems yet.',
  body: 'That is the first thing Talvext will say to you. Sign in with Google, paste the address of something your office depends on, and it starts watching. There is nothing to install and no agent on your machines.',
  note: 'The free plan needs no card.',
}

/** The links in the header, on a wide screen and in the phone menu. The last
 * one leaves the site, so the header draws it as a plain link. */
export const NAV = [
  { href: '#systems', label: 'Product' },
  { href: '#price', label: 'Price' },
  { href: '#built', label: 'How it is built' },
  { href: REPO_URL, label: 'Source' },
] as const
