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

// The buttons post to server actions, which drag in next/cache and
// next/navigation. Rendering only needs something to put in `action`.
vi.mock('@/app/dashboard/tickets/actions', () => ({
  takeTicketAction: async () => {},
  handBackTicketAction: async () => {},
}))

import {
  OwnerCell,
  OwnerPanel,
  ownershipSentence,
} from '@/app/dashboard/tickets/owner-ui'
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
// Rendering. Four states on each of the two screens.

const NOBODY: TicketOwnership = describeOwnership(free, ADMIN, null)
const MINE: TicketOwnership = describeOwnership(mineRow, ADMIN, 'Alex Admin')
const THEIRS: TicketOwnership = describeOwnership(mineRow, OTHER_ADMIN, 'Alex Admin')
const MEMBER_FREE: TicketOwnership = describeOwnership(free, MEMBER, null)
const MEMBER_TAKEN: TicketOwnership = describeOwnership(mineRow, MEMBER, 'Alex Admin')

function cell(
  ownership: TicketOwnership,
  filter: TicketListFilter = { kind: 'all' },
  settled = false,
): string {
  return renderToStaticMarkup(
    createElement(OwnerCell, {
      ticketId: 'ticket_1',
      ticketTitle: 'Printer on floor 2 is jammed',
      ownership,
      settled,
      filter,
    }),
  )
}

function panel(
  ownership: TicketOwnership,
  extra: { settled?: boolean; since?: string; lostRace?: boolean } = {},
): string {
  return renderToStaticMarkup(
    createElement(OwnerPanel, {
      ticketId: 'ticket_1',
      ownership,
      settled: extra.settled ?? false,
      since: extra.since,
      lostRace: extra.lostRace,
    }),
  )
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

describe('the Who has it cell in the queue', () => {
  it('unassigned: says Nobody yet and offers Take it', () => {
    const html = cell(NOBODY)
    expect(text(html)).toContain('Nobody yet')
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
    const html = renderToStaticMarkup(
      createElement(OwnerCell, {
        ticketId: 'ticket_1',
        ticketTitle: '"><script>alert(1)</script>',
        ownership: NOBODY,
        settled: false,
        filter: { kind: 'all' },
      }),
    )
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('taken by me: says You, with nothing to press', () => {
    const html = cell(MINE)
    expect(text(html)).toBe('You')
    expect(buttons(html)).toEqual([])
  })

  it('taken by someone else: shows their name, with nothing to press', () => {
    const html = cell(THEIRS)
    expect(text(html)).toBe('Alex Admin')
    expect(buttons(html)).toEqual([])
  })

  it('settled and never taken: says Nobody, without the promise or the button', () => {
    const settled = describeOwnership({ status: 'resolved', owned_by: null }, ADMIN, null)
    const html = cell(settled, { kind: 'all' }, true)
    expect(text(html)).toBe('Nobody')
    expect(buttons(html)).toEqual([])
  })

  it('carries the view it was pressed in, so the action can come back to it', () => {
    expect(cell(NOBODY)).toContain('name="from" value="list"')
    expect(cell(NOBODY, { kind: 'nobody' })).toContain('name="who" value="nobody"')
    expect(cell(NOBODY, { kind: 'status', status: 'open' })).toContain(
      'name="status" value="open"',
    )
    // Never a path or a URL: the action rebuilds the address from these.
    expect(cell(NOBODY, { kind: 'nobody' })).not.toMatch(/value="\/|value="http/)
  })

  it('gives the button a 44px floor', () => {
    expect(cell(NOBODY)).toMatch(/<button[^>]*class="[^"]*\bmin-h-11\b/)
  })
})

describe('the Who has it panel on the ticket', () => {
  it('unassigned, admin: the plain line and a Take ticket button', () => {
    const html = panel(NOBODY)
    expect(text(html)).toContain('Nobody has picked this up yet.')
    expect(buttons(html)).toEqual(['Take ticket'])
  })

  it('taken by me: says so and offers Hand it back', () => {
    const html = panel(MINE, { since: 'Dec 26, 14:02 UTC' })
    expect(text(html)).toContain('You have this.')
    expect(text(html)).toContain('Since Dec 26, 14:02 UTC.')
    expect(buttons(html)).toEqual(['Hand it back'])
  })

  it('taken by someone else, admin: names them and offers Hand it back', () => {
    const html = panel(THEIRS)
    expect(text(html)).toContain('Alex Admin has this.')
    expect(buttons(html)).toEqual(['Hand it back'])
  })

  it('member view, taken: who has it, and no button of any kind', () => {
    const html = panel(MEMBER_TAKEN)
    expect(text(html)).toContain('Alex Admin has this.')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('member view, free: the plain line, and no take button', () => {
    const html = panel(MEMBER_FREE)
    expect(text(html)).toContain('Nobody has picked this up yet.')
    expect(buttons(html)).toEqual([])
    expect(html).not.toContain('<form')
  })

  it('settled and never taken: past tense, nothing to press', () => {
    const settled = describeOwnership({ status: 'resolved', owned_by: null }, ADMIN, null)
    const html = panel(settled, { settled: true })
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
  })

  it('does not claim a lost race on a ticket that is mine', () => {
    // A stale notice in the address after I took it later must not lie.
    expect(panel(MINE, { lostRace: true })).not.toContain('Someone else')
  })

  it('is a labelled section with a heading below the page h1, and no h1 of its own', () => {
    const html = panel(NOBODY)
    expect(html).toMatch(/<h2[^>]*>Who has it<\/h2>/)
    expect(html).not.toContain('<h1')
  })

  it('gives both buttons a 44px floor', () => {
    for (const html of [panel(NOBODY), panel(MINE)]) {
      expect(html).toMatch(/<button[^>]*class="[^"]*\bmin-h-11\b/)
    }
  })

  it('comes back to the ticket page, not the queue', () => {
    expect(panel(NOBODY)).toContain('name="from" value="detail"')
  })
})

describe('the copy', () => {
  const everyState: Array<[TicketOwnership, boolean]> = [
    [NOBODY, false],
    [NOBODY, true],
    [MINE, false],
    [THEIRS, false],
    [MEMBER_FREE, false],
    [MEMBER_TAKEN, false],
  ]

  it('has a sentence for every state', () => {
    for (const [ownership, settled] of everyState) {
      expect(ownershipSentence(ownership, settled)).toMatch(/\.$/)
    }
  })

  it('carries no hyphens, in any state, on either screen', () => {
    // The product copy rule. The owner here has a plain name on purpose, so
    // a hyphen found below is ours and not somebody's surname.
    for (const [ownership, settled] of everyState) {
      for (const html of [
        cell(ownership, { kind: 'all' }, settled),
        panel(ownership, { settled, lostRace: true, since: 'Dec 26, 14:02 UTC' }),
      ]) {
        expect(text(html)).not.toContain('-')
      }
    }
  })

  it('never shows a raw user id', () => {
    for (const [ownership, settled] of everyState) {
      expect(cell(ownership, { kind: 'all' }, settled)).not.toContain('user_')
      expect(panel(ownership, { settled })).not.toContain('user_')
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
    // A header and its cell for From, and the note that gives way to the
    // From line on a narrow screen.
    expect(queue.match(/max-lg:hidden/g)).toHaveLength(3)
    // A header and its cell for Since.
    expect(queue.match(/max-sm:hidden/g)).toHaveLength(2)
  })
})
