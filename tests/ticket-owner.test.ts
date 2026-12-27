import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// The tickets data layer imports Clerk for its session bound functions; the
// pure helpers under test here never touch it.
vi.mock('@clerk/nextjs/server', () => ({ auth: vi.fn() }))

// The two database functions, stood in for. What is under test in this file
// is everything around them: how their answers and refusals are read. That
// they refuse the right callers is proved against a real Postgres in
// tests/isolation/ticket-owner-isolation.test.ts and nowhere else.
const rpc = vi.fn()
vi.mock('@/lib/db/client', () => ({
  createOrgScopedClient: async () => ({ client: { rpc }, orgId: 'org_1' }),
}))

import { TicketScreen } from '@/app/dashboard/tickets/[id]/ui'
import { ownershipSentence } from '@/app/dashboard/tickets/owner-ui'
import { TicketsScreen } from '@/app/dashboard/tickets/ui'
import {
  describeOwnership,
  filterTickets,
  handBackTicket,
  needsOwner,
  ownerNameFrom,
  parseTicketListFilter,
  takeTicket,
  ticketListFilterQuery,
  TICKET_STATUSES,
  TicketValidationError,
  type TicketListFilter,
  type TicketOwnership,
} from '@/lib/db/tickets'

/**
 * Ticket ownership as the SCREENS read it (migration 031).
 *
 * The database is the authority on who may take a ticket and who may hand
 * one back. What lives in TypeScript is a restatement, used to decide which
 * buttons to draw and what sentence to show, and these tests pin that
 * restatement so it cannot drift into offering a button the database will
 * refuse or hiding one it would allow.
 */

const ADMIN = { userId: 'user_admin', isAdmin: true }
const OTHER_ADMIN = { userId: 'user_admin_2', isAdmin: true }
const MEMBER = { userId: 'user_member', isAdmin: false }

const free = { status: 'open', owned_by: null }
const mineRow = { status: 'open', owned_by: ADMIN.userId }

// ---------------------------------------------------------------------------

describe('needsOwner', () => {
  it('is true for a ticket nobody has that is still in play', () => {
    expect(needsOwner({ status: 'open', owned_by: null })).toBe(true)
    expect(needsOwner({ status: 'in_progress', owned_by: null })).toBe(true)
  })

  it('is false once somebody has it', () => {
    expect(needsOwner({ status: 'open', owned_by: 'user_1' })).toBe(false)
  })

  it('is false for a settled ticket, even one nobody ever took', () => {
    // Otherwise every ticket resolved before this feature existed would sit
    // in the "Nobody yet" view forever and bury the ones that need a person.
    expect(needsOwner({ status: 'resolved', owned_by: null })).toBe(false)
    expect(needsOwner({ status: 'canceled', owned_by: null })).toBe(false)
  })
})

describe('the queue filter', () => {
  it('reads the nobody view off the query string', () => {
    expect(parseTicketListFilter({ who: 'nobody' })).toEqual({ kind: 'nobody' })
  })

  it('reads every status', () => {
    for (const status of TICKET_STATUSES) {
      expect(parseTicketListFilter({ status })).toEqual({ kind: 'status', status })
    }
  })

  it('falls back to everything for anything it does not recognise', () => {
    // A mistyped or stale link shows the whole queue, never an empty one.
    for (const params of [
      {},
      { status: '' },
      { status: 'archived' },
      { who: 'everyone' },
      { who: 'user_admin' },
    ]) {
      expect(parseTicketListFilter(params)).toEqual({ kind: 'all' })
    }
  })

  it('shows one view at a time: nobody wins over a status sent with it', () => {
    expect(parseTicketListFilter({ who: 'nobody', status: 'resolved' })).toEqual({
      kind: 'nobody',
    })
  })

  it('round trips through the query string', () => {
    const filters: TicketListFilter[] = [
      { kind: 'all' },
      { kind: 'nobody' },
      ...TICKET_STATUSES.map(
        (status): TicketListFilter => ({ kind: 'status', status }),
      ),
    ]
    for (const filter of filters) {
      const query = new URLSearchParams(ticketListFilterQuery(filter))
      expect(
        parseTicketListFilter({
          status: query.get('status') ?? undefined,
          who: query.get('who') ?? undefined,
        }),
      ).toEqual(filter)
    }
  })

  it('narrows a list to the tickets that still need somebody', () => {
    const tickets = [
      { id: 'free', status: 'open', owned_by: null },
      { id: 'free-wip', status: 'in_progress', owned_by: null },
      { id: 'taken', status: 'open', owned_by: 'user_1' },
      { id: 'done', status: 'resolved', owned_by: null },
      { id: 'withdrawn', status: 'canceled', owned_by: null },
    ]
    expect(filterTickets(tickets, { kind: 'nobody' }).map((t) => t.id)).toEqual([
      'free',
      'free-wip',
    ])
    expect(
      filterTickets(tickets, { kind: 'status', status: 'open' }).map((t) => t.id),
    ).toEqual(['free', 'taken'])
    expect(filterTickets(tickets, { kind: 'all' })).toHaveLength(5)
  })
})

describe('ownerNameFrom', () => {
  const names = new Map([['user_1', 'Sam Okafor']])

  it('is null when nobody has the ticket', () => {
    expect(ownerNameFrom({ owned_by: null }, names)).toBeNull()
  })

  it('is the resolved name of whoever has it', () => {
    expect(ownerNameFrom({ owned_by: 'user_1' }, names)).toBe('Sam Okafor')
  })

  it('never reads an owner whose name is unknown as nobody', () => {
    // A failed name lookup must not make a taken ticket look free.
    const name = ownerNameFrom({ owned_by: 'user_unresolved' }, names)
    expect(name).toBeTruthy()
    expect(name).not.toMatch(/nobody/i)
  })
})

describe('describeOwnership', () => {
  it('unassigned, seen by an admin: nobody has it and they may take it', () => {
    expect(describeOwnership(free, ADMIN, null)).toEqual({
      kind: 'nobody',
      ownerName: null,
      canTake: true,
      canHandBack: false,
    })
  })

  it('taken by me: it is mine and I may hand it back', () => {
    expect(describeOwnership(mineRow, ADMIN, 'Alex Admin')).toEqual({
      kind: 'mine',
      ownerName: 'Alex Admin',
      canTake: false,
      canHandBack: true,
    })
  })

  it('taken by someone else, seen by an admin: named, and I may clear it', () => {
    expect(describeOwnership(mineRow, OTHER_ADMIN, 'Alex Admin')).toEqual({
      kind: 'theirs',
      ownerName: 'Alex Admin',
      canTake: false,
      canHandBack: true,
    })
  })

  it('member view of a taken ticket: named, with nothing to do', () => {
    expect(describeOwnership(mineRow, MEMBER, 'Alex Admin')).toEqual({
      kind: 'theirs',
      ownerName: 'Alex Admin',
      canTake: false,
      canHandBack: false,
    })
  })

  it('member view of a free ticket: nobody yet, and no take', () => {
    const ownership = describeOwnership(free, MEMBER, null)
    expect(ownership.kind).toBe('nobody')
    expect(ownership.canTake).toBe(false)
    expect(ownership.canHandBack).toBe(false)
  })

  it('never offers a take on a ticket somebody has, to anyone', () => {
    for (const viewer of [ADMIN, OTHER_ADMIN, MEMBER]) {
      expect(describeOwnership(mineRow, viewer, 'Alex Admin').canTake).toBe(false)
    }
  })

  it('does not offer a take on a settled ticket', () => {
    for (const status of ['resolved', 'canceled']) {
      expect(
        describeOwnership({ status, owned_by: null }, ADMIN, null).canTake,
      ).toBe(false)
    }
  })

  it('still lets a settled ticket be handed back by whoever has it', () => {
    const settled = { status: 'resolved', owned_by: ADMIN.userId }
    expect(describeOwnership(settled, ADMIN, 'Alex Admin').canHandBack).toBe(true)
  })

  it('names an owner even when no name could be resolved', () => {
    const ownership = describeOwnership(mineRow, OTHER_ADMIN, null)
    expect(ownership.kind).toBe('theirs')
    expect(ownership.ownerName).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------
// The two wrappers around the database functions.

describe('takeTicket', () => {
  beforeEach(() => rpc.mockReset())

  it('passes the ticket id and nothing else', async () => {
    rpc.mockResolvedValue({ data: 'taken', error: null })
    await takeTicket('ticket_1')
    // No owner, no org: there is no argument to forge one through.
    expect(rpc).toHaveBeenCalledWith('take_ticket', { p_ticket_id: 'ticket_1' })
  })

  it('returns each outcome the database can answer', async () => {
    for (const outcome of ['taken', 'already_yours', 'already_taken']) {
      rpc.mockResolvedValue({ data: outcome, error: null })
      expect(await takeTicket('ticket_1')).toBe(outcome)
    }
  })

  it('returns the lost race as a value, not as a thrown error', async () => {
    rpc.mockResolvedValue({ data: 'already_taken', error: null })
    await expect(takeTicket('ticket_1')).resolves.toBe('already_taken')
  })

  it('turns a role refusal into a message a form can show', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'only an admin can take a ticket' },
    })
    await expect(takeTicket('ticket_1')).rejects.toBeInstanceOf(
      TicketValidationError,
    )
  })

  it('treats an unknown and a malformed ticket id the same way', async () => {
    for (const error of [
      { code: '42501', message: 'ticket not found' },
      { code: '22P02', message: 'invalid input syntax for type uuid: "x"' },
    ]) {
      rpc.mockResolvedValue({ data: null, error })
      await expect(takeTicket('x')).rejects.toBeInstanceOf(TicketValidationError)
    }
  })

  it('rethrows anything it does not recognise rather than hiding a fault', async () => {
    const fault = { code: '08006', message: 'connection failure' }
    rpc.mockResolvedValue({ data: null, error: fault })
    await expect(takeTicket('ticket_1')).rejects.toBe(fault)
  })

  it('refuses an outcome this build has never heard of', async () => {
    rpc.mockResolvedValue({ data: 'assigned_to_a_team', error: null })
    await expect(takeTicket('ticket_1')).rejects.toThrow(/does not know/)
  })
})

describe('handBackTicket', () => {
  beforeEach(() => rpc.mockReset())

  it('passes the ticket id and nothing else', async () => {
    rpc.mockResolvedValue({ data: 'handed_back', error: null })
    await handBackTicket('ticket_1')
    expect(rpc).toHaveBeenCalledWith('hand_back_ticket', {
      p_ticket_id: 'ticket_1',
    })
  })

  it('returns both outcomes', async () => {
    for (const outcome of ['handed_back', 'not_held']) {
      rpc.mockResolvedValue({ data: outcome, error: null })
      expect(await handBackTicket('ticket_1')).toBe(outcome)
    }
  })

  it('turns a refusal into a message a form can show', async () => {
    rpc.mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'ticket not found' },
    })
    await expect(handBackTicket('ticket_1')).rejects.toBeInstanceOf(
      TicketValidationError,
    )
  })
})

// ---------------------------------------------------------------------------
// Rendering. Four states on each of the two screens, drawn by the screens
// people actually open (TicketsScreen and TicketScreen), from what
// describeOwnership really answers. A flag that drifted, or a screen that
// stopped reading it, fails here.

const NOBODY: TicketOwnership = describeOwnership(free, ADMIN, null)
const MINE: TicketOwnership = describeOwnership(mineRow, ADMIN, 'Alex Admin')
const THEIRS: TicketOwnership = describeOwnership(mineRow, OTHER_ADMIN, 'Alex Admin')
const MEMBER_FREE: TicketOwnership = describeOwnership(free, MEMBER, null)
const MEMBER_TAKEN: TicketOwnership = describeOwnership(mineRow, MEMBER, 'Alex Admin')
const SETTLED_FREE: TicketOwnership = describeOwnership(
  { status: 'resolved', owned_by: null },
  ADMIN,
  null,
)

const TITLE = 'Printer on floor 2 is jammed'
const noop = async () => {}

/** The whole queue, holding the one ticket. */
function queuePage(
  ownership: TicketOwnership,
  filter: TicketListFilter = { kind: 'all' },
  settled = false,
  title = TITLE,
): string {
  return renderToStaticMarkup(
    createElement(TicketsScreen, {
      sentence: '1 ticket is open.',
      tabs: [],
      filter,
      rows: [
        {
          id: 'ticket_1',
          title,
          note: null,
          status: settled ? 'resolved' : 'open',
          from: 'Priya Shah',
          via: null,
          ownership,
          settled,
          since: 'Dec 26',
          sinceIso: '2026-12-26T14:00:00Z',
        },
      ],
      lostRace: false,
      newHref: '/dashboard/help',
      takeAction: noop,
    }),
  )
}

/** The Who has it cell of that ticket's row: the fourth of five. */
function cell(
  ownership: TicketOwnership,
  filter: TicketListFilter = { kind: 'all' },
  settled = false,
): string {
  const html = queuePage(ownership, filter, settled)
  const row = [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/g)]
    .map((m) => m[0])
    .find((r) => r.includes('href="/dashboard/tickets/ticket_1"'))
  const cells = [...(row ?? '').matchAll(/<td\b[\s\S]*?<\/td>/g)].map((m) => m[0])
  expect(cells).toHaveLength(5)
  return cells[3]
}

type PanelOptions = {
  settled?: boolean
  /** When it was taken, as the database stores it. */
  takenAt?: string
  lostRace?: boolean
  /** The reader: the IT team by default, or the person who asked. */
  reader?: 'admin' | 'requester'
}

/** The whole ticket page. */
function ticketPage(ownership: TicketOwnership, extra: PanelOptions = {}): string {
  const settled = extra.settled ?? false
  const requester = extra.reader === 'requester'
  return renderToStaticMarkup(
    createElement(TicketScreen, {
      // The morning of December 27 in New York.
      nowMs: Date.parse('2026-12-27T15:00:00Z'),
      timeZone: 'America/New_York',
      ticket: {
        id: 'ticket_1',
        title: TITLE,
        status: settled ? 'resolved' : 'open',
        sentBy: 'Priya Shah',
        createdAt: '2026-12-26T13:00:00Z',
        takenAt: extra.takenAt ?? null,
      },
      viewer: { isAdmin: !requester, isRequester: requester },
      settled,
      ownership,
      // The sentence the page passes, from the same helper.
      whoHasIt: ownershipSentence(ownership, settled),
      statuses: TICKET_STATUSES,
      thread: [],
      outage: null,
      chat: null,
      justSent: false,
      lostRace: extra.lostRace ?? false,
      drafts: { body: '', message: '', note: '', explanation: '' },
      actions: {
        addComment: noop,
        adminClose: noop,
        updateStatus: noop,
        memberSetStatus: noop,
        memberHide: noop,
        take: noop,
        handBack: noop,
      },
    }),
  )
}

/** The Who has it fact on the ticket page: its name and everything under it. */
function panel(ownership: TicketOwnership, extra: PanelOptions = {}): string {
  const html = ticketPage(ownership, extra)
  const fact = /<dt[^>]*>Who has it<\/dt><dd[^>]*>[\s\S]*?<\/dd>/.exec(html)?.[0]
  expect(fact, 'the Who has it fact').toBeTruthy()
  return fact ?? ''
}

/** Visible text only: tags out, entities back. React appends a small form
 * replay script after any form with a function action; that is not copy. */
function text(html: string): string {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

const buttons = (html: string) =>
  [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]))

/** The form a button sits in. */
const formOf = (html: string, label: string) =>
  [...html.matchAll(/<form\b[\s\S]*?<\/form>/g)]
    .map((m) => m[0])
    .find((f) => buttons(f).includes(label)) ?? ''

describe('the Who has it cell in the queue', () => {
  it('unassigned: says Nobody yet and offers Take it', () => {
    const html = cell(NOBODY)
    expect(text(html)).toBe('Nobody yet Take it')
    expect(buttons(html)).toEqual(['Take it'])
  })

  it('names the ticket in the button s accessible name, starting with the visible label', () => {
    // One "Take it" per free ticket: without the title they are all the same
    // two words to a screen reader. Starting with the visible label keeps
    // speech input working.
    const html = cell(NOBODY)
    expect(html).toContain('aria-label="Take it: Printer on floor 2 is jammed"')
  })

  it('escapes a hostile title in that accessible name', () => {
    const html = queuePage(NOBODY, { kind: 'all' }, false, '"><script>alert(1)</script>')
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('taken by me: says You, with nothing to press', () => {
    const html = cell(MINE)
    expect(text(html)).toBe('You')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('taken by someone else: shows their name, with nothing to press', () => {
    const html = cell(THEIRS)
    expect(text(html)).toBe('Alex Admin')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('settled and never taken: says Nobody, without the promise or the button', () => {
    const html = cell(SETTLED_FREE, { kind: 'all' }, true)
    expect(text(html)).toBe('Nobody')
    expect(buttons(html)).toEqual([])
  })

  it('offers no take to anyone the database would refuse', () => {
    // canTake is false for a member and for every ticket somebody has. The
    // queue is an admin screen, but the cell must follow the flag and not
    // the screen it happens to be on.
    for (const ownership of [MEMBER_FREE, MEMBER_TAKEN, MINE, THEIRS, SETTLED_FREE]) {
      expect(ownership.canTake).toBe(false)
      const whole = queuePage(ownership)
      expect(buttons(whole)).toEqual([])
      expect(whole).not.toContain('<form')
    }
  })

  it('carries the ticket and the view it was pressed in, so the action can come back to it', () => {
    expect(cell(NOBODY)).toContain('name="id" value="ticket_1"')
    expect(cell(NOBODY)).toContain('name="from" value="list"')
    expect(cell(NOBODY)).not.toMatch(/name="(who|status)"/)
    expect(cell(NOBODY, { kind: 'nobody' })).toContain('name="who" value="nobody"')
    expect(cell(NOBODY, { kind: 'status', status: 'open' })).toContain(
      'name="status" value="open"',
    )
    // Never a path or a URL: the action rebuilds the address from these.
    expect(cell(NOBODY, { kind: 'nobody' })).not.toMatch(/value="\/|value="http/)
  })

  it('gives the button 44px under a thumb', () => {
    // A link sized button: 20px of line and 12px of padding above and below
    // on a narrow screen.
    const button = /<button\b[^>]*>/.exec(cell(NOBODY))?.[0] ?? ''
    expect(button).toMatch(/class="[^"]*\bmax-lg:py-3\b/)
    expect(button).toMatch(/class="[^"]*\bmax-lg:leading-5\b/)
  })
})

describe('the Who has it fact on the ticket', () => {
  it('unassigned, admin: the plain line and a Take ticket button', () => {
    const html = panel(NOBODY)
    expect(text(html)).toContain('Nobody has picked this up yet.')
    expect(buttons(html)).toEqual(['Take ticket'])
  })

  it('taken by me: says so and offers Hand it back', () => {
    const html = panel(MINE, { takenAt: '2026-12-26T14:02:00Z' })
    expect(text(html)).toContain('You have this.')
    expect(text(html)).toContain('Since Dec 26 at 9:02 AM .')
    expect(html).toContain('<time dateTime="2026-12-26T14:02:00Z"')
    expect(buttons(html)).toEqual(['Hand it back'])
  })

  it('taken by someone else, admin: names them and offers Hand it back', () => {
    const html = panel(THEIRS)
    expect(text(html)).toContain('Alex Admin has this.')
    expect(buttons(html)).toEqual(['Hand it back'])
  })

  it('says since when only for a ticket somebody has', () => {
    // A ticket handed back keeps no owner; a stale time must not sit beside
    // "nobody".
    expect(text(panel(NOBODY, { takenAt: '2026-12-26T14:02:00Z' }))).not.toContain('Since')
  })

  it('member view, taken: who has it, and no button of any kind', () => {
    const html = panel(MEMBER_TAKEN, { reader: 'requester' })
    expect(text(html)).toContain('Alex Admin has this.')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('member view, free: the plain line, and no take button', () => {
    const html = panel(MEMBER_FREE, { reader: 'requester' })
    expect(text(html)).toContain('Nobody has picked this up yet.')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('member view: no take or hand back anywhere on the page, not only in the fact', () => {
    for (const ownership of [MEMBER_FREE, MEMBER_TAKEN]) {
      const whole = ticketPage(ownership, { reader: 'requester' })
      expect(buttons(whole)).not.toContain('Take ticket')
      expect(buttons(whole)).not.toContain('Hand it back')
      // The two ownership forms are the only ones that say where to come
      // back to.
      expect(whole).not.toContain('name="from"')
    }
  })

  it('settled and never taken: past tense, nothing to press', () => {
    const html = panel(SETTLED_FREE, { settled: true })
    expect(text(html)).toContain('Nobody picked this up.')
    expect(text(html)).not.toContain('yet')
    expect(buttons(html)).toEqual([])
  })

  it('says the lost race plainly, as a status and not an alert', () => {
    const html = panel(THEIRS, { lostRace: true })
    expect(html).toMatch(/role="status"[^>]*>Someone else just took this one\./)
    expect(html).not.toContain('role="alert"')
    // And still says whose it is now.
    expect(text(html)).toContain('Alex Admin has this.')
    // Nowhere on the page is it raised as an error.
    expect(ticketPage(THEIRS, { lostRace: true })).not.toContain('role="alert"')
  })

  it('does not claim a lost race on a ticket that is mine', () => {
    // A stale notice in the address after I took it later must not lie.
    const whole = ticketPage(MINE, { lostRace: true })
    expect(whole).not.toContain('Someone else')
    expect(whole).not.toContain('role="status"')
  })

  it('is a named fact under a heading below the page h1, and no h1 of its own', () => {
    const whole = ticketPage(NOBODY)
    expect(whole.match(/<h1\b/g)).toHaveLength(1)
    const heading = whole.indexOf('>About this ticket</h2>')
    expect(heading).toBeGreaterThan(whole.indexOf('<h1'))
    expect(whole.indexOf('>Who has it</dt>')).toBeGreaterThan(heading)
    expect(panel(NOBODY)).not.toMatch(/<h[1-6]\b/)
  })

  it('gives both buttons a 44px floor on a narrow screen', () => {
    for (const html of [panel(NOBODY), panel(MINE)]) {
      const made = [...html.matchAll(/<button\b[^>]*>/g)].map((m) => m[0])
      expect(made).toHaveLength(1)
      expect(made[0]).toMatch(/class="[^"]*\bmax-lg:min-h-11\b/)
    }
  })

  it('carries the ticket and comes back to the ticket page, not the queue', () => {
    const take = formOf(panel(NOBODY), 'Take ticket')
    const handBack = formOf(panel(MINE), 'Hand it back')
    for (const form of [take, handBack]) {
      expect(form).toContain('<input type="hidden" name="id" value="ticket_1"/>')
      expect(form).toContain('<input type="hidden" name="from" value="detail"/>')
      // Never a path or a URL: the action rebuilds the address itself.
      expect(form).not.toMatch(/value="\/|value="http/)
      expect(form).not.toMatch(/name="(who|status)"/)
    }
  })
})

describe('the copy', () => {
  const everyState: Array<[TicketOwnership, boolean, 'admin' | 'requester']> = [
    [NOBODY, false, 'admin'],
    [SETTLED_FREE, true, 'admin'],
    [MINE, false, 'admin'],
    [THEIRS, false, 'admin'],
    [MEMBER_FREE, false, 'requester'],
    [MEMBER_TAKEN, false, 'requester'],
  ]

  it('has a sentence for every state', () => {
    for (const [ownership, settled] of everyState) {
      expect(ownershipSentence(ownership, settled)).toMatch(/\.$/)
    }
  })

  it('carries no hyphens, in any state, on either screen', () => {
    // The product copy rule. The owner here has a plain name on purpose, so
    // a hyphen found below is ours and not somebody's surname.
    for (const [ownership, settled, reader] of everyState) {
      for (const html of [
        cell(ownership, { kind: 'all' }, settled),
        panel(ownership, {
          settled,
          reader,
          lostRace: true,
          takenAt: '2026-12-26T14:02:00Z',
        }),
      ]) {
        expect(text(html)).not.toContain('-')
      }
    }
  })

  it('never shows a raw user id', () => {
    // Not even when no name could be found for whoever has it.
    const unnamed = describeOwnership(mineRow, OTHER_ADMIN, null)
    for (const [ownership, settled, reader] of [
      ...everyState,
      [unnamed, false, 'admin'] as const,
    ]) {
      expect(queuePage(ownership, { kind: 'all' }, settled)).not.toContain('user_')
      expect(ticketPage(ownership, { settled, reader })).not.toContain('user_')
    }
  })
})

// ---------------------------------------------------------------------------
// The queue on a narrow screen. Five fixed columns once squeezed the ticket
// title to zero width on a phone: a list of statuses with nothing named. The
// queue is a real table now (TicketsScreen in tickets/ui.tsx), and the rule
// is the same one: the narrow table gives up From and Since, never the
// status, the title or who has it. tests/tickets-screen.test.tsx holds the
// same rule against the rendered screen.

describe('the queue on a narrow screen', () => {
  const ui = readFileSync(
    join(process.cwd(), 'src/app/dashboard/tickets/ui.tsx'),
    'utf8',
  )
  const queue = ui.slice(
    ui.indexOf('export function TicketsScreen'),
    ui.indexOf('// ----- One person'),
  )

  it('keeps the five column table for wide screens only', () => {
    expect(queue).toMatch(/className=\{`\$\{TH\} max-lg:hidden`\}>\s*From\s*<\/th>/)
    expect(queue).toMatch(/className=\{`\$\{TH\} max-sm:hidden`\}>\s*Since\s*<\/th>/)
  })

  it('gives the ticket room on its line, and scrolls the table inside its panel', () => {
    expect(queue).toContain('max-sm:min-w-24')
    expect(queue).toContain('<TablePanel>')
  })

  it('still says who asked when the From column is gone', () => {
    expect(queue).toMatch(/lg:hidden`\}>\s*From \{row\.from\}/)
  })

  it('hides the two extra columns, never who has it or the status', () => {
    expect(queue).toMatch(/className=\{TH\}>\s*Status\s*<\/th>/)
    expect(queue).toMatch(/className=\{TH\}>\s*Who has it\s*<\/th>/)
    // A header and its cell for From. What the person wrote stays under the
    // title at every width.
    expect(queue.match(/max-lg:hidden/g)).toHaveLength(2)
    // A header and its cell for Since.
    expect(queue.match(/max-sm:hidden/g)).toHaveLength(2)
  })
})
