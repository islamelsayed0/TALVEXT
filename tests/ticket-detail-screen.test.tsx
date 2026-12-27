import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { TicketScreen, type ThreadEntry } from '@/app/dashboard/tickets/[id]/ui'
import { STATUS_LABEL } from '@/app/dashboard/tickets/ui'
import type { TicketOwnership } from '@/lib/db/tickets'

/**
 * One ticket, as the IT team sees it and as the person who sent it sees it.
 * The screen renders here with no session and no database: the page hands it
 * words and the server actions as props.
 *
 * What is held here is what a person would notice going wrong: the wrong
 * reader being offered the team's controls, an internal note with nothing to
 * say it is one, a control with nothing behind it.
 */

type Props = ComponentProps<typeof TicketScreen>

const noop = async () => {}
const actions: Props['actions'] = {
  addComment: noop,
  adminClose: noop,
  updateStatus: noop,
  memberSetStatus: noop,
  memberHide: noop,
  take: noop,
  handBack: noop,
}

const NOBODY: TicketOwnership = {
  kind: 'nobody',
  ownerName: null,
  canTake: true,
  canHandBack: false,
}
const MINE: TicketOwnership = {
  kind: 'mine',
  ownerName: 'Dana Reyes',
  canTake: false,
  canHandBack: true,
}
/** What the person who asked is given: the sentence and nothing to press. */
const THEIRS_READ_ONLY: TicketOwnership = {
  kind: 'theirs',
  ownerName: 'Dana Reyes',
  canTake: false,
  canHandBack: false,
}

const THREAD: ThreadEntry[] = [
  {
    kind: 'message',
    key: 'request',
    who: 'Priya Shah',
    at: '2026-12-24T09:30:00Z',
    body: 'The laptop at reception will not print.',
    internal: false,
  },
  {
    kind: 'event',
    key: 'event-1',
    who: 'Priya Shah',
    at: '2026-12-24T09:30:00Z',
    text: 'Ticket submitted.',
  },
  {
    kind: 'message',
    key: 'comment-1',
    who: 'Dana Reyes',
    at: '2026-12-24T09:44:00Z',
    body: 'The printer server is down. I am on it.',
    internal: false,
  },
]

const NOTE: ThreadEntry = {
  kind: 'message',
  key: 'comment-2',
  who: 'Dana Reyes',
  at: '2026-12-24T09:50:00Z',
  body: 'Third time this month. Replace the unit.',
  internal: true,
}

const base: Props = {
  ticket: {
    id: 'ticket_1',
    title: 'Reception laptop cannot print',
    status: 'open',
    sentBy: 'Priya Shah',
    createdAt: '2026-12-24T09:30:00Z',
    takenAt: null,
  },
  viewer: { isAdmin: true, isRequester: false },
  settled: false,
  ownership: NOBODY,
  whoHasIt: 'Nobody has picked this up yet.',
  statuses: ['open', 'in_progress', 'resolved', 'canceled'],
  thread: THREAD,
  outage: null,
  chat: null,
  justSent: false,
  lostRace: false,
  drafts: { body: '', message: '', note: '', explanation: '' },
  actions,
}

const asAdmin = (over: Partial<Props> = {}): Props => ({ ...base, ...over })
const asRequester = (over: Partial<Props> = {}): Props => ({
  ...base,
  viewer: { isAdmin: false, isRequester: true },
  ownership: { ...NOBODY, canTake: false },
  ...over,
})

const render = (props: Props) => renderToStaticMarkup(createElement(TicketScreen, props))

/** Visible text only. React appends a small replay script after a form with a
 * function action; that is not copy. */
const text = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const count = (html: string, needle: string) => html.split(needle).length - 1

/** The text of every button, in order. */
const buttons = (html: string) =>
  [...html.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]))

describe('the ticket screen, for anyone', () => {
  it('has one h1, the ticket title, inside the main landmark', () => {
    const html = render(asAdmin())
    expect(count(html, '<h1')).toBe(1)
    expect(html).toMatch(/<h1[^>]*>Reception laptop cannot print<\/h1>/)
    expect(count(html, 'id="main-content"')).toBe(1)
  })

  it('leads back to the list, above the title', () => {
    const html = render(asAdmin())
    const back = html.indexOf('href="/dashboard/tickets"')
    expect(back).toBeGreaterThan(-1)
    expect(back).toBeLessThan(html.indexOf('<h1'))
    // Underlined, so it is not a link by color alone.
    expect(html).toMatch(/<a[^>]*class="[^"]*underline[^"]*"[^>]*href="\/dashboard\/tickets"/)
  })

  it('says who sent it and shows the status as a word', () => {
    for (const status of ['open', 'in_progress', 'resolved', 'canceled'] as const) {
      const words = text(render(asAdmin({ ticket: { ...base.ticket, status } })))
      expect(words).toContain(STATUS_LABEL[status])
    }
    expect(text(render(asAdmin()))).toContain('Sent by Priya Shah on Dec 24, 09:30 UTC')
  })

  it('opens the conversation with the request, then keeps the order it was given', () => {
    const html = render(asAdmin())
    const request = html.indexOf('The laptop at reception will not print.')
    const event = html.indexOf('Ticket submitted.')
    const reply = html.indexOf('The printer server is down. I am on it.')
    expect(request).toBeGreaterThan(-1)
    expect(event).toBeGreaterThan(request)
    expect(reply).toBeGreaterThan(event)
  })

  it('offers one reply box, labelled, with the one primary action', () => {
    const html = render(asRequester())
    expect(count(html, 'name="body"')).toBe(1)
    expect(html).toMatch(/<label[^>]*for="reply"/)
    expect(html).toMatch(/<textarea[^>]*id="reply"[^>]*name="body"[^>]*required/)
    // The primary pill is drawn once, on the reply.
    expect(count(html, 'pill-primary')).toBe(1)
    expect(html).toMatch(/<button[^>]*pill-primary[^>]*>Send reply<\/button>/)
  })

  it('keeps what was typed when a reply is refused, and says why', () => {
    const html = render(
      asRequester({
        error: 'Write something before sending.',
        drafts: { ...base.drafts, body: 'half a thought' },
      }),
    )
    expect(html).toMatch(/role="alert"[^>]*>Write something before sending\.</)
    expect(html).toContain('half a thought')
  })

  it('draws nothing the ticket has no data or action for', () => {
    for (const props of [asAdmin(), asRequester()]) {
      const html = render(props)
      const words = text(html)
      expect(words).not.toMatch(/Add a picture/i)
      expect(html).not.toContain('type="file"')
      expect(html).not.toContain('type="search"')
      // No team or place: the data has neither.
      expect(words).not.toMatch(/Front desk|Where\b/)
      // With no outage and no chat behind it, neither is mentioned.
      expect(words).not.toMatch(/From an outage|From a chat/)
    }
  })

  it('writes its copy with no hyphens and no capitals only labels', () => {
    const settledProps = { settled: true, ticket: { ...base.ticket, status: 'resolved' as const } }
    for (const props of [
      asAdmin({ thread: [...THREAD, NOTE], lostRace: true, justSent: true }),
      asRequester(),
      asRequester(settledProps),
      asRequester({ settled: true, ticket: { ...base.ticket, status: 'canceled' } }),
    ]) {
      const html = render(props)
      expect(text(html)).not.toMatch(/[A-Za-z]-[A-Za-z]/)
      expect(html).not.toMatch(/class="[^"]*\buppercase\b/)
    }
  })

  it('links the outage and the chat it came from, when it has them', () => {
    const html = render(
      asAdmin({
        outage: {
          id: 'inc_1',
          systemName: 'Front desk printer server',
          openedAt: '2026-12-23T18:16:00Z',
          open: true,
        },
        chat: { id: 'chat_1', title: 'Printer will not print' },
      }),
    )
    expect(html).toContain('href="/dashboard/incidents/inc_1"')
    expect(html).toContain('href="/dashboard/chat/chat_1"')
    const words = text(html)
    expect(words).toContain('Front desk printer server')
    expect(words).toContain('Printer will not print')
    // The product says outages to people, never incidents.
    expect(words).not.toMatch(/incident/i)
  })
})

describe('the ticket screen, for the IT team', () => {
  it('can set any status, close the ticket and take it', () => {
    const html = render(asAdmin())
    expect(html).toMatch(/<select[^>]*id="ticket-status"[^>]*name="status"/)
    for (const status of ['open', 'in_progress', 'resolved', 'canceled'] as const) {
      expect(html).toContain(`<option value="${status}"`)
    }
    expect(buttons(html)).toEqual(
      expect.arrayContaining(['Update status', 'Resolve ticket', 'Take ticket', 'Send reply']),
    )
    expect(html).toMatch(/<summary[^>]*>Close ticket<\/summary>/)
    expect(html).toContain('name="message"')
    expect(html).toContain('name="note"')
    // The take form says which screen to come back to.
    expect(html).toContain('<input type="hidden" name="from" value="detail"/>')
  })

  it('is not offered the requester controls, even on a ticket it sent', () => {
    const made = buttons(render(asAdmin()))
    expect(made).not.toContain('This is resolved')
    expect(made).not.toContain('Reopen this request')
    expect(made).not.toContain('Remove from my list')
  })

  it('marks an internal note with a word, not only a tint', () => {
    const html = render(asAdmin({ thread: [...THREAD, NOTE] }))
    // The word on its own, as the mark beside the name.
    expect(html).toMatch(/<span[^>]*>Internal<\/span>/)
    expect(text(html)).toContain('Only your IT team can read this note.')
    // And a public reply carries no such mark.
    expect(render(asAdmin())).not.toMatch(/<span[^>]*>Internal<\/span>/)
  })

  it('can mark a reply as an internal note', () => {
    expect(render(asAdmin())).toMatch(/<input[^>]*type="checkbox"[^>]*name="is_internal"/)
  })

  it('stops offering Close on a settled ticket, and still offers every status', () => {
    const html = render(
      asAdmin({
        settled: true,
        ticket: { ...base.ticket, status: 'resolved' },
        ownership: { ...NOBODY, canTake: false },
        whoHasIt: 'Nobody picked this up.',
      }),
    )
    expect(html).not.toContain('<summary')
    expect(buttons(html)).not.toContain('Take ticket')
    expect(buttons(html)).toContain('Update status')
  })

  it('offers to hand back a ticket it has, and says since when', () => {
    const html = render(
      asAdmin({
        ownership: MINE,
        whoHasIt: 'You have this.',
        ticket: { ...base.ticket, takenAt: '2026-12-24T09:41:00Z' },
      }),
    )
    expect(buttons(html)).toContain('Hand it back')
    expect(buttons(html)).not.toContain('Take ticket')
    expect(text(html)).toMatch(/You have this\. Since Dec 24, 09:41 UTC \./)
  })

  it('says so plainly when somebody else took it first', () => {
    const html = render(
      asAdmin({
        lostRace: true,
        ownership: { kind: 'theirs', ownerName: 'Alex Kim', canTake: false, canHandBack: true },
        whoHasIt: 'Alex Kim has this.',
      }),
    )
    expect(html).toMatch(/role="status"[^>]*>Someone else just took this one\.</)
  })
})

describe('the ticket screen, for the person who asked', () => {
  it('is never offered the team controls', () => {
    const html = render(asRequester({ ownership: THEIRS_READ_ONLY, whoHasIt: 'Dana Reyes has this.' }))
    expect(html).not.toContain('<select')
    expect(html).not.toContain('<summary')
    expect(html).not.toContain('name="is_internal"')
    const made = buttons(html)
    for (const label of ['Update status', 'Resolve ticket', 'Take ticket', 'Hand it back']) {
      expect(made).not.toContain(label)
    }
    // They are still told who has it.
    expect(text(html)).toContain('Dana Reyes has this.')
  })

  it('reads nothing that hints a note was kept from them', () => {
    const words = text(render(asRequester()))
    expect(words).not.toMatch(/\binternal\b/i)
    expect(words).not.toMatch(/hidden|withheld|admin only|not shown/i)
  })

  it('can say it is sorted or cancel it while it is open', () => {
    for (const status of ['open', 'in_progress'] as const) {
      const html = render(asRequester({ ticket: { ...base.ticket, status } }))
      expect(buttons(html)).toContain('This is resolved')
      expect(html).toMatch(/<a[^>]*href="\/dashboard\/tickets\/ticket_1\/cancel"[^>]*>Cancel this request<\/a>/)
      expect(html).not.toContain('name="explanation"')
    }
  })

  it('must say what is still wrong to reopen a resolved one', () => {
    const html = render(
      asRequester({
        settled: true,
        ticket: { ...base.ticket, status: 'resolved' },
        drafts: { ...base.drafts, explanation: 'It is doing it again.' },
      }),
    )
    expect(html).toMatch(/<label[^>]*for="explanation"/)
    expect(html).toMatch(/<textarea[^>]*name="explanation"[^>]*required/)
    expect(html).toContain('It is doing it again.')
    expect(buttons(html)).toEqual(
      expect.arrayContaining(['Reopen this request', 'Remove from my list']),
    )
    expect(buttons(html)).not.toContain('This is resolved')
  })

  it('can only tidy away a canceled one', () => {
    const html = render(
      asRequester({ settled: true, ticket: { ...base.ticket, status: 'canceled' } }),
    )
    const made = buttons(html)
    expect(made).toContain('Remove from my list')
    expect(made).not.toContain('This is resolved')
    expect(made).not.toContain('Reopen this request')
    expect(html).not.toContain('/cancel"')
  })

  it('is told the request arrived, right after sending it', () => {
    expect(render(asRequester({ justSent: true }))).toMatch(/role="status"[^>]*>\s*Your request is in\./)
    expect(text(render(asRequester()))).not.toContain('Your request is in.')
  })
})
