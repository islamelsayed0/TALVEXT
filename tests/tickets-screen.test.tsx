import { existsSync, readFileSync } from 'node:fs'

import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  hiddenNote,
  MyRequestsScreen,
  myRequestsSentence,
  QUEUE_FILTERS,
  queueEmptyText,
  queueSentence,
  sameFilter,
  ticketNote,
  TicketsScreen,
  type QueueRow,
} from '@/app/dashboard/tickets/ui'
import type { TicketListFilter, TicketOwnership } from '@/lib/db/tickets'

/**
 * The two ticket lists: the IT team's queue and one person's own requests.
 * Both render here with no session and no database, which is one of the
 * rules: the screens take rows that are already words, and the take action
 * as a prop.
 */

type QueueProps = ComponentProps<typeof TicketsScreen>
type MineProps = ComponentProps<typeof MyRequestsScreen>

const NOBODY: TicketOwnership = {
  kind: 'nobody',
  ownerName: null,
  canTake: true,
  canHandBack: false,
}
const SETTLED: TicketOwnership = { ...NOBODY, canTake: false }
const MINE: TicketOwnership = {
  kind: 'mine',
  ownerName: 'Dana Reyes',
  canTake: false,
  canHandBack: true,
}
const THEIRS: TicketOwnership = {
  kind: 'theirs',
  ownerName: 'Alex Kim',
  canTake: false,
  canHandBack: true,
}

const row = (over: Partial<QueueRow> & { id: string }): QueueRow => ({
  title: `Ticket ${over.id}`,
  note: null,
  status: 'open',
  from: 'Priya Shah',
  via: null,
  ownership: NOBODY,
  settled: false,
  since: 'Dec 22',
  sinceIso: '2026-12-22T15:00:00Z',
  ...over,
})

const ALL: TicketListFilter = { kind: 'all' }

const tabs = (current: TicketListFilter, counts: number[]) =>
  QUEUE_FILTERS.map((view, i) => ({
    key: view.key,
    label: view.label,
    count: counts[i],
    href: `/dashboard/tickets?view=${view.key}`,
    current: sameFilter(view.filter, current),
  }))

const queue: QueueProps = {
  sentence: '2 tickets are open and 1 is in progress. 1 has nobody yet.',
  tabs: tabs(ALL, [5, 1, 2, 1, 1, 1]),
  filter: ALL,
  rows: [
    row({
      id: 't1',
      title: 'Reception laptop cannot print',
      note: 'Clients are waiting on their documents.',
      ownership: THEIRS,
    }),
    row({ id: 't2', title: 'New mouse for Dana', via: 'Raised in a chat' }),
    row({ id: 't3', status: 'in_progress', ownership: MINE }),
    row({ id: 't4', status: 'resolved', ownership: SETTLED, settled: true }),
    row({ id: 't5', status: 'canceled', ownership: SETTLED, settled: true }),
  ],
  lostRace: false,
  newHref: '/dashboard/help',
  takeAction: async () => {},
}

const renderQueue = (over: Partial<QueueProps> = {}) =>
  renderToStaticMarkup(createElement(TicketsScreen, { ...queue, ...over }))

const mine: MineProps = {
  sentence: 'Your recent requests. 1 is still open.',
  tabs: [
    { key: 'recent', label: 'Recent', count: 2, href: '/dashboard/tickets', current: true },
    { key: 'all', label: 'All', count: 5, href: '/dashboard/tickets?show=all', current: false },
  ],
  rows: [
    {
      id: 'm1',
      title: 'Reception laptop cannot print',
      tone: 'pending',
      status: 'Waiting',
      updated: 'Today, 9:44 AM',
      updatedIso: '2026-12-24T14:44:00Z',
    },
    {
      id: 'm2',
      title: 'Badge will not open the back door',
      tone: 'up',
      status: 'Done',
      updated: 'Dec 17',
      updatedIso: '2026-12-17T16:00:00Z',
    },
  ],
  note: hiddenNote(3, 7),
  newHref: '/dashboard/help',
}

const renderMine = (over: Partial<MineProps> = {}) =>
  renderToStaticMarkup(createElement(MyRequestsScreen, { ...mine, ...over }))

/** Visible text only: tags out, entities back. React appends a small form
 * replay script after a form with a function action; that is not copy. */
const text = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/** The cells of one body row, by the ticket it links to. */
const cellsOf = (html: string, id: string) => {
  const tr = [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/g)]
    .map((m) => m[0])
    .find((r) => r.includes(`href="/dashboard/tickets/${id}"`))
  return [...(tr ?? '').matchAll(/<td\b[\s\S]*?<\/td>/g)].map((m) => m[0])
}

const headers = (html: string) =>
  [...html.matchAll(/<th\b([^>]*)>(.*?)<\/th>/g)].map((m) => ({
    name: text(m[2]),
    attrs: m[1],
  }))

// ---------------------------------------------------------------------------

describe('queueSentence', () => {
  const base = { total: 9, open: 0, inProgress: 0, nobody: 0, resolvedToday: 0 }

  it('counts what is open and what is in progress, agreeing in number', () => {
    expect(queueSentence({ ...base, open: 2, inProgress: 1 })).toBe(
      '2 tickets are open and 1 is in progress.',
    )
    expect(queueSentence({ ...base, open: 1, inProgress: 3 })).toBe(
      '1 ticket is open and 3 are in progress.',
    )
    expect(queueSentence({ ...base, open: 1 })).toBe('1 ticket is open.')
    expect(queueSentence({ ...base, inProgress: 2 })).toBe(
      '2 tickets are in progress.',
    )
  })

  it('says so when nothing is open, and when there are no tickets at all', () => {
    expect(queueSentence(base)).toBe('No tickets are open.')
    expect(queueSentence({ ...base, total: 0 })).toBe('No tickets yet.')
  })

  it('adds who has nobody and what was resolved today only when there are any', () => {
    expect(queueSentence({ ...base, open: 4, nobody: 1 })).toBe(
      '4 tickets are open. 1 has nobody yet.',
    )
    expect(
      queueSentence({ ...base, open: 4, inProgress: 2, nobody: 2, resolvedToday: 1 }),
    ).toBe(
      '4 tickets are open and 2 are in progress. 2 have nobody yet. 1 was resolved today.',
    )
    expect(queueSentence({ ...base, resolvedToday: 3 })).toBe(
      'No tickets are open. 3 were resolved today.',
    )
  })
})

describe('ticketNote', () => {
  it('shows what the person wrote under the name', () => {
    expect(ticketNote('New mouse', 'The old one double clicks.')).toBe(
      'The old one double clicks.',
    )
  })

  it('does not repeat the name when the message begins with it', () => {
    // A request from the one text box has its first sentence as its name.
    expect(
      ticketNote(
        'The printer will not print',
        'The printer will not print. It says offline every morning.',
      ),
    ).toBe('It says offline every morning.')
    expect(ticketNote('The printer will not print', 'The printer will not print')).toBeNull()
    expect(ticketNote('Is the wifi down?', 'Is the wifi down? I cannot load anything.')).toBe(
      'I cannot load anything.',
    )
  })

  it('carries on from a name that was cut short, and says it is a continuation', () => {
    expect(
      ticketNote('My laptop keeps showing a blue…', 'My laptop keeps showing a blue screen'),
    ).toBe('…screen')
  })

  it('is nothing for an empty description', () => {
    expect(ticketNote('Anything', '  \n ')).toBeNull()
    expect(ticketNote('Anything', null)).toBeNull()
  })

  it('only drops the name when the message really repeats it, never part of a word', () => {
    // A name and a description typed apart: "VPN" is not repeated here, it
    // is the start of another word, and cutting it would change the product.
    expect(ticketNote('VPN', 'VPNClient stopped responding')).toBe(
      'VPNClient stopped responding',
    )
    expect(ticketNote('Printer', 'Printers on floor 2 are all offline')).toBe(
      'Printers on floor 2 are all offline',
    )
    // A dot inside a number is not the end of the name either.
    expect(ticketNote('Update to 16', 'Update to 16.2 failed twice')).toBe(
      'Update to 16.2 failed twice',
    )
    // The repeat still goes when the name ends at a space, a mark or the end.
    expect(ticketNote('VPN', 'VPN: the client stopped responding')).toBe(
      'the client stopped responding',
    )
    expect(ticketNote('VPN', 'vpn is down again')).toBe('is down again')
    expect(ticketNote('VPN', 'VPN.')).toBeNull()
  })

  it('still carries on from a name cut short inside a word', () => {
    // The cut mark says the name is the start of the message, wherever the
    // cut fell.
    expect(ticketNote('https://intranet.example/a/very/long…', 'https://intranet.example/a/very/long/path is broken')).toBe(
      '…/path is broken',
    )
  })
})

describe('the queue', () => {
  it('has one h1, the main landmark, and the sentence under the title', () => {
    const html = renderQueue()
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Tickets<\/h1>/)
    expect(html).toContain('id="main-content"')
    expect(text(html)).toContain(queue.sentence)
  })

  it('is one real table with the five column headers', () => {
    const html = renderQueue()
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(headers(html).map((h) => h.name)).toEqual([
      'Status',
      'What',
      'From',
      'Who has it',
      'Since',
    ])
    for (const h of headers(html)) expect(h.attrs, h.name).toContain('scope="col"')
  })

  it('says every status in a word beside its shape', () => {
    const html = renderQueue()
    for (const word of ['Open', 'In progress', 'Resolved', 'Canceled']) {
      expect(html, word).toMatch(
        new RegExp(`<span aria-hidden="true"[^>]*></span>${word}</span>`),
      )
    }
  })

  it('keeps every view as a filter, with its count, the one in force marked', () => {
    expect(QUEUE_FILTERS.map((v) => v.label)).toEqual([
      'All',
      'Nobody yet',
      'Open',
      'In progress',
      'Resolved',
      'Canceled',
    ])
    const html = renderQueue({ tabs: tabs({ kind: 'nobody' }, [5, 1, 2, 1, 1, 1]) })
    const nav = /<nav aria-label="Filter tickets"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
    const links = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    expect(links.map((m) => text(m[2]))).toEqual([
      'All 5',
      'Nobody yet 1',
      'Open 2',
      'In progress 1',
      'Resolved 1',
      'Canceled 1',
    ])
    expect(links.filter((m) => m[1].includes('aria-current')).map((m) => text(m[2]))).toEqual([
      'Nobody yet 1',
    ])
  })

  it('makes the title the link, with one quiet line under it at most', () => {
    const [, what] = cellsOf(renderQueue(), 't1')
    expect(what).toMatch(
      /<a[^>]*href="\/dashboard\/tickets\/t1"[^>]*>Reception laptop cannot print<\/a>/,
    )
    expect(what).toContain('Clients are waiting on their documents.')
    // Two lines exist in the markup. The wide table shows the first alone;
    // the second, who asked, is for the narrow one.
    const lines = [...what.matchAll(/<p class="([^"]*)"/g)].map((m) => m[1])
    expect(lines).toHaveLength(2)
    expect(lines[0]).not.toMatch(/(^|\s)(max-)?(sm|md|lg|xl):hidden\b/)
    expect(lines[0].split(' ')).toContain('lg:line-clamp-1')
    expect(lines[1].split(' ')).toContain('lg:hidden')
  })

  it('names who asked, and how it was raised when not by hand', () => {
    const html = renderQueue()
    expect(text(cellsOf(html, 't1')[2])).toBe('Priya Shah')
    expect(text(cellsOf(html, 't2')[2])).toBe('Priya Shah Raised in a chat')
  })

  it('shows when each was raised, as a time element', () => {
    const since = cellsOf(renderQueue(), 't1')[4]
    expect(since).toMatch(/<time dateTime="2026-12-22T15:00:00Z">Dec 22<\/time>/i)
  })

  it('offers the new ticket link as the one primary action', () => {
    const html = renderQueue()
    expect(html).toMatch(
      /<a class="[^"]*\bpill-primary\b[^"]*"[^>]*href="\/dashboard\/help"[^>]*>New ticket<\/a>/,
    )
    expect(html.match(/pill-primary/g)).toHaveLength(1)
  })

  it('says the lost race plainly, as a status and not an alert', () => {
    const html = renderQueue({ lostRace: true })
    expect(html).toMatch(/<p role="status"[^>]*>Someone else just took that one\.<\/p>/)
    expect(html).not.toContain('role="alert"')
    expect(renderQueue()).not.toContain('role="status"')
  })

  it('says nothing about the lost race that a filter could make untrue', () => {
    // On Nobody yet the ticket has just left the list, so the notice may not
    // point at a row or a name: it has to read true with no rows at all.
    const html = renderQueue({ lostRace: true, rows: [], filter: { kind: 'nobody' } })
    const notice = /<p role="status"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? ''
    expect(text(notice)).toBe('Someone else just took that one.')
    expect(text(notice)).not.toMatch(/name|shows|below|row/i)
  })

  it('says what an empty view means, inside the table', () => {
    expect(queueEmptyText({ kind: 'all' })).toBe(
      'No tickets yet. When someone asks for help, their request shows up here.',
    )
    expect(queueEmptyText({ kind: 'nobody' })).toBe(
      'Nothing is waiting for someone to pick it up.',
    )
    expect(queueEmptyText({ kind: 'status', status: 'open' })).toBe(
      'No tickets with this status right now.',
    )
    const html = renderQueue({ rows: [], filter: { kind: 'nobody' } })
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(html).toMatch(
      /<td colSpan="5"[^>]*>Nothing is waiting for someone to pick it up\.<\/td>/i,
    )
  })

  it('leaves out what is not built: no board switch, no search, no avatars or flags', () => {
    expect(existsSync('src/app/dashboard/tickets/board')).toBe(false)
    const html = renderQueue()
    const copy = text(html)
    expect(copy).not.toContain('Board')
    expect(copy).not.toContain('To sort')
    expect(html).not.toMatch(/type="search"|<img\b|<select\b/)
    // The only inputs are the hidden fields of the take forms.
    expect(html).not.toMatch(/<input\b(?![^>]*type="hidden")/)
  })
})

describe('who has it, in the queue', () => {
  const who = (id: string, over: Partial<QueueProps> = {}) =>
    cellsOf(renderQueue(over), id)[3]
  const buttons = (html: string) =>
    [...html.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map((m) => text(m[1]))

  it('nobody yet: says so and offers Take it', () => {
    expect(text(who('t2'))).toBe('Nobody yet Take it')
    expect(buttons(who('t2'))).toEqual(['Take it'])
  })

  it('names the ticket in the button s accessible name, starting with the visible label', () => {
    expect(who('t2')).toContain('aria-label="Take it: New mouse for Dana"')
  })

  it('escapes a hostile title in that accessible name', () => {
    const html = renderQueue({
      rows: [row({ id: 'x', title: '"><script>alert(1)</script>' })],
    })
    expect(html).not.toContain('<script>alert')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('taken by me: says You, with nothing to press', () => {
    expect(text(who('t3'))).toBe('You')
    expect(buttons(who('t3'))).toEqual([])
  })

  it('taken by someone else: their name as plain text, with nothing to press', () => {
    expect(text(who('t1'))).toBe('Alex Kim')
    expect(buttons(who('t1'))).toEqual([])
  })

  it('settled and never taken: says Nobody, without the promise or the button', () => {
    expect(text(who('t4'))).toBe('Nobody')
    expect(buttons(who('t4'))).toEqual([])
  })

  it('carries the ticket and the view it was pressed in, never a path', () => {
    expect(who('t2')).toContain('name="id" value="t2"')
    expect(who('t2')).toContain('name="from" value="list"')
    expect(who('t2')).not.toMatch(/name="(who|status)"/)
    expect(who('t2', { filter: { kind: 'nobody' } })).toContain(
      'name="who" value="nobody"',
    )
    expect(who('t2', { filter: { kind: 'status', status: 'open' } })).toContain(
      'name="status" value="open"',
    )
    expect(who('t2', { filter: { kind: 'nobody' } })).not.toMatch(/value="\/|value="http/)
  })

  it('gives the button 44px on a narrow screen and an underline everywhere', () => {
    const button = /<button\b[^>]*>/.exec(who('t2'))?.[0] ?? ''
    expect(button).toMatch(/\bmax-lg:py-3\b/)
    expect(button).toMatch(/\bmax-lg:leading-5\b/)
    expect(button).toMatch(/\bunderline\b/)
  })
})

describe('the queue on a narrow screen', () => {
  // Five fixed columns once squeezed the ticket title to zero width on a
  // phone: a list of statuses with nothing named.
  const html = renderQueue()
  const hidden = (name: string) =>
    /\bmax-(sm|lg):hidden\b/.exec(headers(html).find((h) => h.name === name)!.attrs)?.[0]

  it('gives up From below the wide table and Since on a phone, never the status, the title or who has it', () => {
    expect(hidden('From')).toBe('max-lg:hidden')
    expect(hidden('Since')).toBe('max-sm:hidden')
    for (const name of ['Status', 'What', 'Who has it']) {
      expect(hidden(name), name).toBeUndefined()
    }
    const cells = cellsOf(html, 't1')
    expect(cells[2]).toMatch(/<td class="[^"]*\bmax-lg:hidden\b/)
    expect(cells[4]).toMatch(/<td class="[^"]*\bmax-sm:hidden\b/)
    for (const i of [0, 1, 3]) expect(cells[i]).not.toMatch(/<td class="[^"]*:hidden/)
  })

  it('still says who asked, and when, where those columns are gone', () => {
    const what = cellsOf(html, 't1')[1]
    expect(what).toMatch(
      /<p class="[^"]*\blg:hidden\b[^"]*">From Priya Shah<span class="sm:hidden">, <time[^>]*>Dec 22<\/time><\/span><\/p>/,
    )
  })

  it('keeps what the person wrote under the title, held to two lines', () => {
    // Similar names are told apart by what was written, and on a phone there
    // is no other place for it. Two lines at most, so a row stays a row.
    const note = /<p class="([^"]*)">Clients are waiting on their documents\.<\/p>/.exec(
      cellsOf(html, 't1')[1],
    )
    const classes = (note?.[1] ?? '').split(' ')
    expect(classes).toContain('line-clamp-2')
    expect(classes).not.toContain('max-lg:hidden')
    // A long address or error code with no spaces breaks instead of
    // widening the table.
    expect(classes).toContain('[overflow-wrap:anywhere]')
    // The row with nothing written gets no empty line.
    expect([...cellsOf(html, 't3')[1].matchAll(/<p\b/g)]).toHaveLength(1)
  })

  it('keeps room for the title, and scrolls the table inside its panel instead of the page', () => {
    expect(cellsOf(html, 't1')[1]).toMatch(/<td class="[^"]*\bmax-sm:min-w-24\b/)
    expect(html).toMatch(/<div class="glass-panel overflow-x-auto[^"]*"><table/)
  })
})

describe('myRequestsSentence', () => {
  const base = { shown: 4, hidden: 0, open: 1, showAll: false }

  it('says which requests the list holds and how many are still open', () => {
    expect(myRequestsSentence(base)).toBe('Your recent requests. 1 is still open.')
    expect(myRequestsSentence({ ...base, open: 3 })).toBe(
      'Your recent requests. 3 are still open.',
    )
    expect(myRequestsSentence({ ...base, open: 0 })).toBe(
      'Your recent requests. None are open.',
    )
    expect(myRequestsSentence({ ...base, showAll: true })).toBe(
      'Everything you have asked for. 1 is still open.',
    )
  })

  it('tells an empty list apart from a list whose rows are only out of view', () => {
    expect(myRequestsSentence({ shown: 0, hidden: 0, open: 0, showAll: false })).toBe(
      'You have not sent a request yet.',
    )
    expect(myRequestsSentence({ shown: 0, hidden: 2, open: 0, showAll: false })).toBe(
      'No recent requests.',
    )
  })
})

describe('hiddenNote', () => {
  it('says what the recent view leaves out, and never that it was deleted', () => {
    expect(hiddenNote(0, 7)).toBeNull()
    expect(hiddenNote(1, 7)).toBe(
      '1 finished request is not shown here. It finished more than 7 days ago, or you removed it from your list. Choose All to see it.',
    )
    expect(hiddenNote(3, 7)).toContain('3 finished requests are not shown here.')
    expect(hiddenNote(3, 7)).not.toMatch(/delet/i)
  })
})

describe('my requests', () => {
  it('has one h1, named as the menu names the page for staff', () => {
    const html = renderMine()
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>My requests<\/h1>/)
    expect(html).toContain('id="main-content"')
    expect(text(html)).toContain(mine.sentence)
  })

  it('is one real table with the columns the data has', () => {
    const html = renderMine()
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(headers(html).map((h) => h.name)).toEqual(['Status', 'What', 'Last update'])
    for (const h of headers(html)) expect(h.attrs, h.name).toContain('scope="col"')
  })

  it('says each state in a word beside its shape, and links each request', () => {
    const html = renderMine()
    for (const word of ['Waiting', 'Done']) {
      expect(html, word).toMatch(
        new RegExp(`<span aria-hidden="true"[^>]*></span>${word}</span>`),
      )
    }
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/tickets\/m1"[^>]*>Reception laptop cannot print<\/a>/,
    )
    expect(cellsOf(html, 'm2')[2]).toMatch(
      /<time dateTime="2026-12-17T16:00:00Z">Dec 17<\/time>/i,
    )
  })

  it('offers Recent and All with their counts, through the show parameter', () => {
    const html = renderMine()
    const nav = /<nav aria-label="Filter my requests"[\s\S]*?<\/nav>/.exec(html)?.[0] ?? ''
    const links = [...nav.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)]
    expect(links.map((m) => text(m[2]))).toEqual(['Recent 2', 'All 5'])
    expect(links[0][1]).toContain('aria-current')
    expect(links[1][1]).toContain('href="/dashboard/tickets?show=all"')
    expect(text(html)).toContain('3 finished requests are not shown here.')
  })

  it('says what the screen is for when nothing was ever sent, and offers the way to ask', () => {
    const html = renderMine({
      rows: [],
      tabs: null,
      note: null,
      sentence: 'You have not sent a request yet.',
    })
    expect(html).not.toContain('aria-label="Filter my requests"')
    expect(text(html)).toContain(
      'When you ask for help, your request shows up here so you can follow along and add details.',
    )
    expect(html).toMatch(
      /<a class="[^"]*\bunderline\b[^"]*"[^>]*href="\/dashboard\/help"[^>]*>Ask for help<\/a>/,
    )
  })

  it('points at All when the recent view is empty but older requests exist', () => {
    const html = renderMine({ rows: [], sentence: 'No recent requests.' })
    expect(text(html)).toContain(
      'Nothing to show here. Choose All to see your older requests.',
    )
    expect(html).toContain('aria-label="Filter my requests"')
  })

  it('leaves out what the list has no data or action for', () => {
    const html = renderMine()
    const copy = text(html)
    for (const absent of ['Who has it', 'Add a note', 'Close ticket', 'Reopen']) {
      expect(copy, absent).not.toContain(absent)
    }
    expect(html).not.toMatch(/<button\b|<form\b|<input\b/)
  })
})

describe('the rules every screen keeps', () => {
  const ui = readFileSync('src/app/dashboard/tickets/ui.tsx', 'utf8')
  const page = readFileSync('src/app/dashboard/tickets/page.tsx', 'utf8')

  it('writes no hyphens into copy, in any state', () => {
    const states = [
      renderQueue(),
      renderQueue({ lostRace: true }),
      renderQueue({ rows: [] }),
      renderQueue({ rows: [], filter: { kind: 'nobody' } }),
      renderQueue({ rows: [], filter: { kind: 'status', status: 'resolved' } }),
      renderMine(),
      renderMine({ rows: [] }),
      renderMine({ rows: [], tabs: null, note: null }),
    ]
    for (const html of states) expect(text(html)).not.toContain('-')
    for (const n of [0, 1, 2]) {
      expect(queueSentence({ total: n, open: n, inProgress: n, nobody: n, resolvedToday: n })).not.toContain('-')
      expect(myRequestsSentence({ shown: n, hidden: n, open: n, showAll: false })).not.toContain('-')
      expect(hiddenNote(n, 7) ?? '').not.toContain('-')
    }
  })

  it('never removes the focus ring', () => {
    expect(ui).not.toContain('outline-none')
    expect(page).not.toContain('outline-none')
  })

  it('leaves the corners of a wrapped filter row to the kit', () => {
    // The kit rounds a long row by itself on a phone. A second copy of the
    // same rule here could drift from it.
    expect(ui).not.toContain('rounded-[20px]')
    const nav = /<nav aria-label="Filter tickets" class="([^"]*)"/.exec(renderQueue())?.[1] ?? ''
    expect(nav.split(' ').filter((c) => c === 'max-[700px]:rounded-[20px]')).toHaveLength(1)
    expect(nav.split(' ')).toContain('mt-5')
  })

  it('keeps the data layer and the actions out of the screens', () => {
    // Types are erased; anything else from the data layer would need a
    // session to import.
    const imports = [...ui.matchAll(/^import (type )?[^;]*? from '([^']+)'/gm)]
    for (const [, typeOnly, from] of imports) {
      if (from.startsWith('@/lib/db')) expect(typeOnly, from).toBe('type ')
      expect(from).not.toMatch(/actions|@clerk/)
    }
    expect(page).toContain('takeAction={takeTicketAction}')
  })

  it('counts resolved today on the same clock the rows are written in', () => {
    // The dates in the table are the organization's. A count of "today" on
    // another clock would disagree with them every evening west of Greenwich.
    expect(page).toContain('summarizeTickets(tickets, nowMs, timeZone)')
    expect(page).not.toMatch(/summarizeTickets\([a-z]+, nowMs\)/)
  })

  it('keeps the page to fetching and deciding: no markup of its own', () => {
    expect(page).not.toMatch(/<(main|table|div|h1|p|nav)\b/)
  })
})
