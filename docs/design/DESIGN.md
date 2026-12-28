# Talvext — Master Design Document

The single entry point for how Talvext looks and why. It defines the design
language, the token system, the component vocabulary, and the screen inventory,
and points to the detailed handoffs and the decision log for the rest. If a
design question is not answered here, the order is: this document → the relevant
handoff → `docs/DECISIONS.md` → ask.

Source of truth for values is [`src/app/globals.css`](../../src/app/globals.css);
this document describes and indexes it, it does not restate every number. The
rules below are enforced by [`tests/design-tokens.test.ts`](../../tests/design-tokens.test.ts).

---

## 1. Principles

Talvext is used by small offices (medical, legal, small IT) and the one person
who keeps their systems running. That person is often non technical and a little
anxious around IT tools. Every screen answers to that.

- **One screen, one obvious action, no jargon.** If a screen fails that, it gets
  rebuilt. This is the rule the landing page states out loud, and it governs the
  Help app in particular.
- **Calm over dense.** Flat surfaces, generous space, a single accent. Colour is
  used sparingly and always means something.
- **Honest by default.** Screens show real data with honest empty states.
  Nothing is faked to look fuller than it is; the landing page shows renders of
  the real screens with sample data, says so, and only advertises what
  actually ships.
- **Dark only.** One palette, set statically. See §6 and the 2026-07-25 decision.

---

## 2. Foundations — the token system

All colour, type, radii, shadows, and fonts live as CSS custom properties in
`:root`, mapped to Tailwind utilities through `@theme inline`. **Components never
hardcode a hex value or a raw shadow**; they read a token or a component class.
The only sanctioned literals in component markup are translucent white/black for
glass (e.g. `bg-white/[0.14]`) and blue rgba, because the reserved rule guards
the status hues, not neutrals or the accent.

### Colour

| Group | Tokens (utilities) | Notes |
| --- | --- | --- |
| Page | `background`, page gradient, glow | `--background #0b0a08` |
| Text | `foreground`, `secondary-foreground`, `chip-text`, `muted-foreground`, `quiet`, `link` | Every pair clears WCAG AA on its background |
| Accent | `primary`, `primary-hover`, `primary-foreground`, `accent-text` | The **single** accent, blue. Primary actions and one word of emphasis only |
| Surfaces | `card`, `card-foreground`, `card-hover`, `border`, `card-border`, `divider`, `tile`, `tile-border` | Cards are flat; only chrome is glass |
| Fields | `field`, `field-focus`, `input`, `field-text`, `placeholder`, `ring` | |
| Status (reserved) | `status-up` (green), `status-down` (red), `status-pending` (amber), `status-paused` (grey) | **Meaning only.** Green/amber/red may not be used decoratively or redefined |
| Washes | `wash-up`, `wash-down`, `wash-accent` | Translucent status/accent fills behind icons and chips |

### Type

Two families. **Geist** is the body/UI face and the default on `<body>`.
**General Sans** (`font-display`) is the display face for headings, self hosted
via `next/font/local` ([`src/lib/fonts/general-sans.ts`](../../src/lib/fonts/general-sans.ts)).
**Geist Mono** (`font-mono`) is for numbers, timestamps, and code-like labels.

Named type roles exist as tokens for sizes reused across screens:
`text-wordmark`, `text-brand`, `text-title`, `text-kpi`, `text-subhead`,
`text-column`, `text-section`, `text-chip`. One-off display sizes (the landing
hero, section headings) use Tailwind utilities with `clamp()`.

### Radii, shadows, motion

- **Radii:** `rounded-tile` (14), `rounded-button` (12), `rounded-field` (11),
  `rounded-card` (20), `rounded-kpi` (18), `rounded-nested` (16), `rounded-nav`
  (9), `rounded-mini` (8). Pills use `rounded-full`.
- **Shadows:** `shadow-tile`, `shadow-primary`, `shadow-card`, `shadow-cta`
  (the landing CTA glow). First class so Turbopack emits them deterministically —
  arbitrary `shadow-[…]` utilities are avoided on purpose (see §6).
- **Motion:** `animate-fade-up` (mount), `animate-pulse-dot` (live status).
  Everything is disabled under `prefers-reduced-motion`.

---

## 3. Component vocabulary

Reusable treatments live as component classes in `globals.css` (`@layer
components`), so their values sit in one place.

| Class | Where | What |
| --- | --- | --- |
| `.dash-lit` | Signed in screens and the screens before the app | Three soft lights on the page color, under a fine grain that keeps them from showing stripes |
| `.glass` / `.glass-accent` | Dashboard chrome | The one translucent treatment: nav pill, org pill, the accent `Ask Talvext` pill. Cards stay flat |
| `.nav-item` | Nav pills | Neutral, lifting to an inset highlight when `aria-current="page"` |
| `.landing-backdrop` / `.landing-hero-video` / `.landing-hero-overlay` | Landing | The moving background behind the hero only: the muted video, and the fade that ends it partway down the first picture |
| `.landing-shot` | Landing | The frame around each rendered screen |
| `.landing-header` | Landing | Clear over the hero, solid once the page has scrolled under it or the phone menu is open |

Shared UI primitives (Card, StatusDot, KpiCard, Sparkline, badges, etc.) live in
[`src/app/dashboard/_overview/ui.tsx`](../../src/app/dashboard/_overview/ui.tsx)
and are imported across the dashboard screens.

---

## 4. Screen inventory

| Surface | Route | Spec / reference |
| --- | --- | --- |
| **Sign in / sign up** | `/sign-in`, `/sign-up` | Handoff: [`docs/design/README.md`](README.md). Clerk widget themed via `appearance`; chrome owns the layout |
| **Dashboard (admin)** | `/dashboard`, `/monitors`, `/incidents`, `/tickets`, `/settings` | Handoff: [`docs/design/handoff/README.md`](handoff/README.md) |
| **Help (end user)** | `/dashboard/help` and children | Same handoff, "Screens — End user". The plainest surface: one screen, one action |
| **Landing (public)** | `/` | This document, §5 |

Reference renders for every screen are in
[`docs/design/screenshots/`](screenshots/). The `*-dark.png` set was retaken
2026-08-04 after the Talvext rename, except four captures that need staged
state to reproduce (`monitors-empty`, `incidents-empty`, `tickets-empty`, and
`tickets-queue-member`): those predate the rename, show the old wordmark, and
are kept as dated references until an empty org and a member session are next
staged. `*-light.png` predate the dark-only decision and are historical, as
are the `before-`/`after-` process captures.

Detail pages, forms, and the chat experience are still on pre-reskin styling and
are tracked as follow-up work, not yet part of the locked design.

---

## 5. Landing page (`/`)

The public page ([`src/app/page.tsx`](../../src/app/page.tsx), a server
component, with two small client parts in `src/app/_landing/`: the header and
the hero background).

- **The idea:** every signed in screen opens with one sentence that says how
  things stand. The page is those sentences, each set large above the screen
  that says it.
- **Structure:** header, hero with the dashboard, then Systems, Outages, Get
  support, Tickets, Documents, Cloud costs, Also live, Price, How it is built,
  Your office, and the page's own footer.
- **Copy lives in one module:** every prose string is in
  [`src/app/_landing/copy.ts`](../../src/app/_landing/copy.ts), guarded by
  `tests/landing-copy.test.ts`: no hyphens, no claim the code cannot back, and
  every row under Also live mapped to a check against the code.
- **Pictures are renders of the real screens** with sample data, and the page
  says so. They are WebP in three cuts (phone, tablet, laptop) at two
  densities, with sizes declared in
  [`src/app/_landing/shots.ts`](../../src/app/_landing/shots.ts). That file
  also records the sentence each screen showed when it was captured, and a test
  compares it with the copy, so a stale picture fails the build.
- **Background:** a muted, looping, self hosted video (`public/landing/hero.mp4`)
  behind the hero only. It has a pause button, pauses while off screen, and is
  not fetched under reduced motion or data saving.
- **No sound:** the video file has no audio track. Tests read the file and fail
  if it gains one, or if the page gains any audio element or audio code.
- **Verification:** `tests/e2e/landing.spec.mjs` runs against a live app: the
  sections in order, the pictures loaded with the right cut per width, no
  sideways scroll and no layout shift at eight widths, the phone menu, and 44 px
  touch targets.

---

## 6. Rules (enforced)

1. **No hardcoded hex in components.** Read a token or a component class.
   Exceptions: neutral white/black rgba for glass, and blue rgba for the accent.
2. **Reserved status colour.** Green, amber, and red carry status meaning only,
   and exist only as the `--status-*` tokens. No decorative use, no new ones.
3. **Contrast.** Every text/background pair meets WCAG AA (BRD D5).
4. **Dark only.** No `[data-theme="light"]`; the `:root` tokens are the one
   palette. The `dark` variant is kept as a harmless safety net.
5. **First-class utilities over arbitrary `[]`.** Shadows, gradients, and
   animations are declared in `@theme` so Tailwind v4 under Turbopack emits them
   deterministically. Fragile arbitrary utilities were the cause of the dev
   stylesheet going stale while the production build was correct.
6. **No hyphens in user-facing copy.** Use en dashes or rewrite (CLAUDE.md).

---

## 7. Related documents

- [`docs/design/handoff/README.md`](handoff/README.md) — full dashboard + Help handoff
- [`docs/design/README.md`](README.md) — sign-in handoff
- [`docs/DECISIONS.md`](../DECISIONS.md) — the decision log (dark-only, landing pulled forward, etc.)
- [`docs/BRD.md`](../BRD.md) — product requirements
- [`src/app/globals.css`](../../src/app/globals.css) — the tokens themselves
- [`tests/design-tokens.test.ts`](../../tests/design-tokens.test.ts) — the guard
