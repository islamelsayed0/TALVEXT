# The signed in screens, rebuilt from one shared kit

| | |
|---|---|
| Project | Talvext, a multi tenant IT operations platform |
| Work | Ten signed in screens rebuilt to one approved look, from a shared set of parts |
| Date | 2026-12-27 |
| Status | Built, tested and reviewed. Open as a pull request. Not yet checked in a signed in session with real data. |
| Author | Islam Elsayed |

## Summary

The dashboard had been redesigned and approved, and the other signed in screens had been approved as sketches beside it. The sketches were never built. The live app showed the new dashboard next to seven screens in the older card layout, and a review of the live site made the gap plain.

This job closes that gap. Get support, My requests, Tickets, Documents, Inventory, Systems and Outages, plus the page behind a ticket, a system and an outage, now draw from one shared kit that was taken out of the dashboard. An outside review of the first pass found 2 blocking faults and 13 lesser ones. All 15 were dealt with before the branch was pushed.

## Problem

Three things were wrong at the start.

1. **The app did not match what was approved.** Only one screen carried the approved look. Each of the others had its own copy of headings, tables and filters, so they had drifted apart.
2. **The sketches promised things the app cannot do.** They showed routing to teams, adding a picture, a board view of tickets and departments on documents. None of those exist behind the screen.
3. **A screen could not be tested without a session.** Each page mixed fetching with markup, so a test of what a screen shows needed a signed in user and a database.

## What was built

| Screen | What changed |
|---|---|
| Get support | One request box whose label is the page title, a short recent list, and two quiet doors to Documents and the assistant |
| My requests | A plain table with Recent and All, in the requester's words (Waiting, Done) |
| Tickets | Six filters with counts, one table, and the owner control inside the row |
| Documents | A file organizer. A folder is the document's category and opens in place |
| Inventory | A plain table. The search box is always wide enough to show its whole hint |
| Systems | Filters by state, and a strip of recent checks for each system |
| Outages | Open and fixed this week, with how long each has lasted |
| Dashboard | A new Systems section that carries the same strip of recent checks |
| Ticket, system, outage | The same look, with a response time chart on the system page |

Four rules held across all of them.

- **Nothing is drawn that is not real.** A control from a sketch with nothing behind it was left out.
- **A sentence only claims what the data supports.** The line under each title is built from counts, and it says "up" only for systems that are up.
- **One clock.** Lists and the pages behind them show the organization's time in the same words.
- **A phone keeps the data.** Where a column is hidden on a narrow screen, its value rides in the quiet line under the row's name.

## Architecture

Each route is split in two. The page fetches and decides. A pure screen component draws. The screen takes plain values and server actions as props, so it can be rendered in a unit test and in a static preview.

```mermaid
flowchart LR
  subgraph route[One route]
    page[page.tsx<br/>fetches, checks the role, decides]
    screen[Screen component in ui.tsx<br/>pure, takes values and actions]
  end
  db[(Typed data layer<br/>row level security)]
  kit[Shared kit<br/>head, filters, table panel, cells, links]
  shell[Dashboard shell<br/>menu, top bar, assistant button]
  tests[Unit tests<br/>render to static markup]
  preview[Local preview<br/>same components, sample data]

  db --> page
  page --> screen
  kit --> screen
  shell --> screen
  screen --> tests
  screen --> preview
```

The kit is small on purpose. It holds the parts every screen repeats and nothing a single screen owns.

```mermaid
flowchart TB
  kit[Shared kit]
  kit --> head[ScreenPage and ScreenHead<br/>the main landmark and the one h1]
  kit --> seg[SegTabs<br/>filters with counts, as links]
  kit --> panel[TablePanel and SectionHead<br/>the glass surface a table sits on]
  kit --> cells[Cell, link and pill classes<br/>one spelling for every table]
```

## Wireframes

These are the real components rendered with sample data for a made up law office. They are static renders, not captures of a signed in session.

### Dashboard

![The dashboard with tickets, outages, the new Systems section and cloud costs](screens/dashboard.jpg)

### Systems

![The Systems list with a strip of recent checks and the response time for each system](screens/systems.jpg)

A solid mark is a check that answered. A hollow mark of the same height is one that failed. A history that is still short keeps the full width, with a faint mark for each check that has not happened yet. The strip does not depend on color, and a hidden sentence gives the same checks in words.

### Tickets

![The ticket queue with six filters and one table](screens/tickets.jpg)

### A ticket

![One ticket with its conversation and the facts beside it](screens/ticket.jpg)

### Documents

![Documents grouped into folders by category](screens/documents.jpg)

### Inventory

![The inventory table with a search box and a running low filter](screens/inventory.jpg)

### Get support

![The request box a member of staff sees first](screens/get-support.jpg)

### Systems on a phone

![The Systems list at phone width, with the hidden columns carried under each name](screens/systems-phone.jpg)

## Accessibility

The site publishes a commitment to WCAG 2.2 Level AA, so each of these was checked and not assumed.

| Rule | How it is met |
|---|---|
| No state by color alone | Every status is a shape and a word. In the recent checks strip a failed check is a hollow mark and an answered one is solid |
| One h1 and one main landmark | Both live in the kit, so a screen cannot have two or none. A test counts them |
| Focus always visible | 232 tab stops on six screens at two widths, each with a solid 2 pixel ring |
| Focus not hidden | The scrolling column keeps room for the assistant button, so a focused row is never under it |
| No sideways scroll | 50 of 50 preview pages hold at 320 pixels wide |
| Touch targets | Row links and filters are 44 pixels tall on narrow screens |

The focus rule caught a real fault. On a phone, a row that took focus at the bottom of the screen sat half under the assistant button. The automated accessibility scan does not test for that. The keyboard pass did.

## Decisions and tradeoffs

- **Folders replace the category filter on Documents.** A row of category pills and a list of category folders say the same thing twice. The folders stayed. An address that carries a category still narrows the list, so old links work.
- **The disclosure element, not a script.** A folder opens with the browser's own `details` element. It works with the keyboard and with scripting off. The cost is less control over the open and close motion.
- **Sketch controls were dropped, not stubbed.** A button that does nothing teaches people not to trust buttons. The line "goes to the right team" became "goes straight to your IT team" because there are no teams yet.
- **Old outage wording is translated when shown.** The timeline used to store "monitor" and "incident". New events are stored in the product's words. The three old sentences are mapped when displayed, so no stored row was rewritten.
- **Hidden columns are carried, not scrolled.** A table that scrolls sideways on a phone hides data behind a gesture. The values moved under the row name. One detail table with long failure text still scrolls inside its own box.

## Verification

| Check | Result |
|---|---|
| Type check | Clean |
| Lint, including accessibility rules | Clean |
| Unit and isolation tests against a local database | 123 files and 2,338 tests passed, 1 skipped |
| Production build | Clean |
| Keyboard pass on the static preview | 232 stops, all with a visible ring, none clipped or covered |
| Width check on the static preview | 50 of 50 pages hold at 320 pixels |
| Outside review | 2 blocking and 13 lesser findings, all 15 dealt with |

The outside review found no role or tenant leak and no missing form field or action. Its most serious finding was a false all clear: a system that had never been checked was described as "not down". The sentence is now built from all four counts.

## Open items

| Item | Type | Status |
|---|---|---|
| Check every screen in a signed in session with real data | Verify | Not done. The checks above ran on static renders of the real components |
| Run the browser test specs against a running signed in app | Verify | Not done. Two specs had selectors updated and none were run |
| Check in Safari | Verify | Not done |
| Retake the landing page pictures from the running app | Follow up | Waits for this work to be live |
| Rebuild settings, the assistant chat, and the add and edit forms | Follow up | Not started |
| Use the product's words in alert emails and chat alerts | Follow up | Not started. They still say "monitor" |

## Skills shown

React server components, Next.js App Router, TypeScript, Tailwind, component design, WCAG 2.2 AA, keyboard and focus testing, responsive tables, unit testing with Vitest, Playwright, code review response.
