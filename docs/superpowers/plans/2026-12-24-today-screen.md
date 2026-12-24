# Today Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the admin Overview at `/dashboard` with Today, one list of what needs the IT person plus what was handled without them, and shrink the admin menu to Today, Computers, Library, Settings.

**Architecture:** A pure logic module (`_today/lib.ts`) turns the incidents, tickets and monitors the page already fetches into three lists and a headline. The server page renders them with the app's existing Card, StatusText and link styles. The menu stays data in `nav-items.ts`; each item gains an optional list of extra routes it lights up on.

**Tech Stack:** Next.js App Router server components, TypeScript strict, Tailwind theme tokens, Vitest. Node 22 from `~/services/runtimes/node-v22.24.0/bin`.

**Spec:** `docs/superpowers/specs/2026-12-24-today-screen-design.md`

## Global Constraints

- No schema change, no new query module. Read through `src/lib/db/` only.
- Nothing shown without a real source. Stale monitoring says "System health is unknown", never "All calm".
- No state by color alone: every status is `StatusText` (shape, word, color).
- One `h1`, `<main id="main-content">`, logical heading order. No `outline-none`.
- User facing copy: short sentences, no hyphens.
- Members' menu and pages unchanged. `tests/isolation/` untouched.
- Branch `v2`. No push, merge or deploy.

## Review Focus

1. A monitor failed its last check but no incident is open yet: the headline must not say "All calm". Expected: "Nothing needs you yet" and a line saying Talvext is checking again. (Task 1 test.)
2. A ticket raised for an outage that is still open: listed once, inside the outage row. Expected: no separate ticket row. (Task 1 test.)
3. An incident resolved at 11:50 PM yesterday in the organization's zone, which is already today in UTC: not counted as handled today. (Task 1 test.)
4. More recoveries today than the 25 the data layer returns: the count reads "25 or more", not a wrong exact number. (Task 1 test.)
5. A ticket whose incident already resolved: it still needs you and is listed on its own. (Task 1 test.)

---

### Task 1: Today logic

**Files:**
- Create: `src/app/dashboard/_today/lib.ts`
- Test: `tests/today.test.ts`

**Interfaces (produces):**

```ts
export type NeedsYouItem =
  | { kind: 'incident'; id: string; title: string; since: string; linkedTickets: number; reopenCount: number }
  | { kind: 'ticket'; id: string; title: string; since: string; source: string }

export function buildNeedsYou(input: {
  openIncidents: Array<{ id: string; monitorName: string; opened_at: string; reopenCount: number }>
  tickets: Array<{ id: string; title: string; status: string; created_at: string; incident_id: string | null; conversation_id: string | null }>
}): NeedsYouItem[]

export type HandledItem = { id: string; title: string; durationMs: number; at: string }

export function buildHandledToday(input: {
  resolvedIncidents: Array<{ id: string; monitorName: string; opened_at: string; resolved_at: string | null }>
  nowMs: number
  timeZone: string
  fetchLimit: number
}): { items: HandledItem[]; capped: boolean }

export function unconfirmedDown(input: {
  monitors: Array<{ id: string; name: string; status: string }>
  openIncidentMonitorIds: string[]
}): string[]

export type TodayHeadline = { tone: 'unknown' | 'calm' | 'watching' | 'needs'; title: string; subtitle: string }

export function todayHeadline(input: {
  down: number; waiting: number; inProgress: number; handled: number
  handledCapped: boolean; watching: string[]; sweepStale: boolean
}): TodayHeadline

export function clockLabel(iso: string, timeZone: string): string  // "8:56 AM"
```

Rules the tests pin:

- `buildNeedsYou`: incidents first, newest `opened_at` first; then tickets with status `open`, oldest `created_at` first. A ticket with status `open` or `in_progress` whose `incident_id` is an open incident is not listed and adds 1 to that incident's `linkedTickets`. `source` comes from `ticketSource` in `_overview/lib`.
- `buildHandledToday`: keeps rows whose `resolved_at` falls on the same calendar day as `nowMs` in `timeZone` (use `zonedWallClock` from `@/lib/db/usage`), newest first. `capped` is true when `resolvedIncidents.length >= fetchLimit` and every row is today.
- `unconfirmedDown`: names of monitors with status `down` and no open incident.
- `todayHeadline`, first match wins:
  - `sweepStale` → `unknown`, "System health is unknown", "Monitoring has not run recently, so these numbers are stale. Nothing here reflects the last few minutes."
  - `down + waiting > 0` → `needs`, "1 thing needs you" / "N things need you", subtitle joins the non zero parts with " · ": "N down", "N waiting", "N in progress", "N handled today" ("25 or more handled today" when capped).
  - `watching.length > 0` → `watching`, "Nothing needs you yet", "X failed its last check. Talvext is checking again." (names through `joinNames`; "X and Y failed their last check.").
  - else → `calm`, "All calm", "Nothing is down and nobody is waiting." plus " N handled today." when `handled > 0`.

- [ ] Step 1: write `tests/today.test.ts` covering each rule above and the five Review Focus cases.
- [ ] Step 2: run `npx vitest run tests/today.test.ts`; expect failure (module missing).
- [ ] Step 3: implement `_today/lib.ts`.
- [ ] Step 4: run the test file; expect pass.

### Task 2: Four item menu

**Files:**
- Modify: `src/app/dashboard/nav-items.ts`, `src/app/dashboard/_shell/dashboard-shell.tsx` (NavRow only), `tests/dashboard-nav.test.ts`, `tests/e2e/dashboard-sidebar.spec.mjs` (label list)
- Create: `src/app/dashboard/computers-tabs.ts`, `src/app/dashboard/computers-nav.tsx`
- Modify: `src/app/dashboard/monitors/page.tsx`, `src/app/dashboard/inventory/page.tsx` (render the tab strip under the heading)

**Interfaces (produces):**

```ts
export type NavItem = { label: string; href: string; exact?: boolean; also?: readonly string[] }
export function navItemOwns(item: NavItem, pathname: string): boolean
export const COMPUTERS_TABS = [
  { href: '/dashboard/monitors', label: 'Monitors' },
  { href: '/dashboard/inventory', label: 'Inventory' },
]
```

`ADMIN_NAV` becomes: Today `/dashboard` (exact, also incidents and tickets), Computers `/dashboard/monitors` (also inventory), Library `/dashboard/articles`. Settings stays the shell's own row. `isNavItemActive` keeps its signature and tests.

- [ ] Step 1: update `tests/dashboard-nav.test.ts`: the admin label list, `navItemOwns` cases (Today on `/dashboard/incidents/abc`, Computers on `/dashboard/inventory`, Today not on `/dashboard/monitors`), Billing no longer in the menu but still in `SETTINGS_TABS`, `COMPUTERS_TABS` pinned.
- [ ] Step 2: run it; expect failure.
- [ ] Step 3: implement; `ComputersNav` is written the way `settings/nav.tsx` is.
- [ ] Step 4: run it; expect pass.

### Task 3: Today page

**Files:**
- Modify: `src/app/dashboard/page.tsx` (rewritten), `src/lib/db/incidents.ts` (export `RESOLVED_LIMIT`)
- Create: `src/app/dashboard/_today/ui.tsx`
- Modify: `src/app/dashboard/_overview/lib.ts`, `_overview/ui.tsx`, `tests/overview.test.ts` (remove what only the old page used)
- Modify: `docs/DECISIONS.md` (the redesign, and Billing leaving the menu)

**UI checklist** (Today against the admin list pages: each is a server page with the shared holder, a title block and Cards of rows; reference `incidents/page.tsx`; 5 members of 6 candidates in `src/app/dashboard`, the old Overview set aside as the page being replaced; read 2026-12-24)

- [ ] page holder: `<main id="main-content" className="mx-auto w-full max-w-[1360px] flex-1 animate-fade-up px-8 pt-[30px] pb-[72px]">`, 5 of 5, 5 files
- [ ] admin gate: `await requireAdmin()` first, 4 of 5 (tickets serves both roles)
- [ ] title block: `div.mb-[22px]` holding `h1.text-title.text-foreground` and `p.mt-1.5.text-[14px].text-quiet`, 5 of 5. The h1 is the headline; the p is its subtitle.
- [ ] section label: `text-section text-quiet uppercase` with `mb-3`, the mechanism from incidents (2 of 2 there). Written as `h2` here: CLAUDE.md rule 11 asks for a logical heading order and Today has no other headings. Reported as a difference from the family's `div`.
- [ ] list of rows: the shared `Card` from `_overview/ui` with `pb-2`, rows `flex items-center gap-3.5 border-t border-divider px-[22px] py-3.5 first:border-t-0`, the incidents ResolvedRow mechanism
- [ ] status on a row: `StatusText` from `@/components/status-mark`, down → "Down 14m", pending → "Waiting 2d", up on handled rows. Never a bare mark outside a headed list.
- [ ] row link: `text-[13px] font-semibold text-accent-text`, "View incident" / "View ticket", the incidents card link. Each carries an `aria-label` with the row title.
- [ ] times: durations through `shortAge` and `formatDuration`; clock times in the organization's zone through `clockLabel`, `font-mono text-[13px]`/`text-[12px] text-quiet` as incidents writes them
- [ ] empty: no empty cards. No monitors yet → the existing "No monitors yet" / "Add your first monitor" copy in one Card.
- [ ] more links: a `nav` of the Settings tab pill style, "All incidents", "All tickets", "Staff view"
- [ ] colour, radius and type through theme tokens only; no new literal sizes beyond those the reference writes
- [ ] not copied from incidents: its card grid for open incidents, its "reopened N×" chip wording stays theirs, its TODO comments

Steps:

- [ ] Step 1: rewrite `page.tsx`; metadata title "Today — Talvext".
- [ ] Step 2: delete what only the old Overview used from `_overview/lib.ts` and `_overview/ui.tsx`, and their tests. Keep everything another file imports.
- [ ] Step 3: add the DECISIONS entry.
- [ ] Step 4: `npx tsc --noEmit`, `npm run lint`, `npx supabase start`, `npm test`, `npm run build`, `npx supabase stop`. All green.
- [ ] Step 5: browser pass and keyboard pass on `/dashboard`; then one `ui-consistency:verifying` check by an agent that did not write the page.
