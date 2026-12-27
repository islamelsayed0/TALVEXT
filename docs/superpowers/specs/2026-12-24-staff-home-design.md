# The staff home: design note

Date: 2026-12-24. Branch: `v2`. Follows the Today screen
(`2026-12-24-today-screen-design.md`) and uses its look.

## Why

The redesign plan gives staff one screen with one obvious action. The Help
home it replaces offered seven choices before help arrived. The person at the
front desk has one question, "how do I tell someone this is broken?", and a
second one later, "did anyone see it?".

## What the person sees

```
            Hi, Dana
  Nothing is known to be down right now. If something
  is not working for you, tell your IT team below.

  +------------------------------------------------+
  | What is wrong?                                 |
  | [ one text box                               ] |
  | ( Send to IT )                                 |
  +------------------------------------------------+
  +------------------------------------------------+
  | Lately                                         |
  | The front desk printer will not print  ■ In progress
  |   Your IT team is working on it.               |
  | New mouse for the second exam room     ○ Waiting
  |   Sent on Dec 22. Waiting on your IT team.     |
  +------------------------------------------------+
        ( My requests ) ( Documents ) ( Ask the assistant )
```

## Rules

- Address stays `/dashboard/help`. Members land here; admins reach it from
  Today as the staff view.
- Headline: "Hi, {first name}" on a normal day. "IT is on it" when any
  incident is open, with a sentence saying IT already knows. No link to the
  incident: members cannot open one.
- "Nothing is known to be down right now" appears only while monitoring is
  fresh. Never "your computer is working": nothing watches it.
- One text box. The summary is the first sentence of the message, cut at a
  word at 80 characters. The whole message is the description. Sending lands
  on the new request with its confirmation, as the full form does.
- While typing, guides that might already answer appear under the box (the
  same suggestions the full form shows). The send works with no JavaScript.
- Lately: the person's own latest four requests, most recently touched
  first, each with a shape, a word and a sentence. An admin sees only the
  ones they sent themselves. More than four: a line linking to all of them.
- Doors: My requests always. Documents when at least one published document
  is readable. Ask the assistant only when asking is open.
- Assistant notes (answers spent, unavailable, admin with no key) are one
  quiet line under the doors.
- No video background below the `md` width, here or on Today.

## Approaches considered

1. **A button that opens the old two question form.** Closest to the plan's
   sketch, least work. Rejected: it is still a second page and a subject
   line, which the plan's own Mobbin note calls wrong for a front desk.
2. **The text box on the home itself (chosen).** Asking and checking status
   in one place, the pattern the plan cites. Costs one small server action
   and a rule for making the summary.
3. **Send everything through the assistant first.** Rejected: the owner said
   no chat with the end user, and it fails closed when there is no key.

## Not done here

- A signed in pass in a real browser, with keyboard and axe. The clone has
  no `.env.local`, so pictures are static renders with sample data.
- "Fixed at 9:14" lines from an automatic fix. Nothing fixes anything yet.
