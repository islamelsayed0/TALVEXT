# Today screen: short design

Date: 2026-12-24. Branch: `v2`. Approved by Islam on a voice call the same day.

## Intent and why

Talvext stops being a dashboard the IT person checks and becomes the technician
that already handled it. The first piece is the IT home screen, **Today**. It
answers one question within five seconds: does anything need me? That is the
pass test in the redesign plan (build order step 2), and it is why Today goes
first.

## Goals

- One list of what needs the IT person, whatever the source: a system that is
  down, or a request nobody has picked up.
- A short record of what Talvext handled today without them.
- The admin menu shrinks from eight items to four: Today, Computers, Library,
  Settings.
- Real data only. Nothing is shown that has no source (the repo's standing rule).

## Non goals for this slice

- The staff screen (next slice) and the three homepage glitch fixes (their own
  branch after that). The homepage is not redesigned.
- The helper on computers, fixes, fix levels, and any new table. Today reads
  what exists.
- The prototype's printer fixing itself: there is no data behind it until the
  helper exists.
- Rebuilding Monitors, Inventory, Documents, Incidents or Tickets. They stay as
  they are and stay reachable.
- Certificate expiry and low supplies as "needs you" rows. Later, once the
  first list is proven.

## Anti goals

- Saying "All calm" from stale data. When monitoring has not run, the headline
  says health is unknown (the lesson recorded in `_overview/lib.ts`).
- Saying the same thing twice. A ticket raised for an outage that is still open
  folds into that outage's row.
- State by color alone. Every row carries a shape and a word (CLAUDE.md rule 9).

## What the IT person sees

```
2 things need you
1 down · 1 waiting · 3 handled today

NEEDS YOU
 ◆ Down 14m        Booking site                    View incident
                   A ticket is open for it.
 ○ Waiting 2d      New mouse for Dana              View ticket

1 in progress                                      View tickets

HANDLED TODAY WITHOUT YOU
 ● Booking site    came back after 6m              8:56 AM

All incidents · All tickets · Staff view
```

Rules:

- **Needs you** = every open incident (newest outage first), then every ticket
  with status `open` (longest waiting first). A ticket linked to an incident
  that is still open is not listed on its own.
- **In progress** = count of tickets with status `in_progress`, as one quiet
  line. They are already someone's, so they do not count as needing you.
- **Handled today without you** = incidents that resolved today. Incidents are
  opened and resolved only by the monitoring sweep, so each one recovered with
  nobody acting. "Today" is the organization's own day (its timezone setting).
- Headline: "All calm" when nothing needs you, "1 thing needs you", "N things
  need you". With stale monitoring: "System health is unknown" and the existing
  stale sentence, whatever the lists say.
- Nothing at all to show: the headline and one sentence, no empty cards.

## Menu

| Item | Goes to | Also lit on |
|---|---|---|
| Today | `/dashboard` | incidents, tickets |
| Computers | `/dashboard/monitors` | inventory |
| Library | `/dashboard/articles` | |
| Settings | existing Settings row | |

Monitors and Inventory get a two tab strip (the Settings tabs pattern) so both
live under Computers. Billing leaves the menu and stays a Settings tab. That
reverses the F13 follow up ruling, recorded in `docs/DECISIONS.md`. Help leaves
the admin menu; Today links to it as "Staff view". Members' menu is unchanged.

## Approaches considered

1. **Today first, old pages re-homed under the four item menu (chosen).** One
   new page, one data file change, no schema change. Proves the five second
   test early and leaves every existing page working.
2. **New shell and all four sections at once.** Closer to the prototype in one
   step, but it rebuilds five working pages before the idea is tested.
3. **Add Today beside the Overview and keep the eight item menu.** Safest, but
   it keeps the duplication the redesign exists to remove.

## Decided by Islam

Keep every feature. Dark liquid glass look and the existing colors. Homepage
stays. No chat with the end user. Build on `v2`; nothing pushed, merged or
deployed without his review.

## Left to the builder (Claude's calls)

- Written in the existing app's components and theme values, not the
  prototype's literal sizes.
- Times shown in the organization's timezone; durations in the existing
  compact form (14m, 2h, 6d).
- The Overview page code that nothing else uses is removed with its tests; the
  shared helpers other pages import stay.

## Revision 1: the look (2026-12-24)

The first build followed the flat admin list pages and the owner rejected it
as generic. The look now follows the approved prototype instead:

- The landing page's cable video sits behind the content column, with the
  same vignette. Poster only when reduced motion is asked for.
- The headline is the answer at display size in General Sans ("Two need
  you", "All calm"), with the word it turns on in the accent blue, and one
  sentence under it.
- Each thing that needs a person is a glass pane: status with shape and
  word, title, a sentence of context, one blue pill button.
- "Already in hand" and "Handled today without you" are quieter panes with
  smaller titles and aligned rows.
- Copy is sentences. No fragments joined with dots, no all caps labels.

References looked at: the approved prototype, and the home screens of
incident.io, Attio, Plane, Front and ClickUp on Mobbin. What carried over
from them is restraint: one clear answer at the top, few surfaces, real
actions on the items.

Competitors looked at after that: Zendesk's agent dashboard, Jira Service
Management, incident.io, Linear and the AWS health page. Taken from them:

- A request says who asked ("Dana Reyes asked on Dec 22.").
- Under the headline, how fresh the picture is ("Checked 2 minutes ago."),
  absent when monitoring is stale or there is nothing to monitor.
- Four panes at most. From six items on, the first four keep a pane and the
  rest are rows under "Also waiting on you". Five items get five panes.
