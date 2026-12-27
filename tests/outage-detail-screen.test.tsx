import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { OutageScreen } from '@/app/dashboard/incidents/[id]/ui'
import { IncidentBadge } from '@/app/dashboard/incidents/ui'
import { STATUS_LABEL } from '@/app/dashboard/tickets/ui'

/**
 * One outage: whether it is still going, what happened and when, the system
 * it happened to, and the tickets about it. Rendered here with no session and
 * no database: the page hands the screen its rows as props.
 */

type Props = ComponentProps<typeof OutageScreen>

const EVENTS: Props['events'] = [
  { id: 'e1', type: 'opened', at: '2026-12-24T14:02:00Z', detail: 'Two checks failed in a row.' },
  { id: 'e2', type: 'recovered', at: '2026-12-24T14:20:00Z', detail: null },
  { id: 'e3', type: 'reopened', at: '2026-12-24T14:31:00Z', detail: 'Failed again within the hour.' },
  { id: 'e4', type: 'recovered', at: '2026-12-24T15:10:00Z', detail: null },
  { id: 'e5', type: 'resolved', at: '2026-12-24T15:14:00Z', detail: null },
]

const base: Props = {
  outage: {
    systemId: 'mon_1',
    systemName: 'Client portal',
    systemUrl: 'https://portal.northwindlegal.example',
    open: false,
    openedAt: '2026-12-24T14:02:00Z',
    resolvedAt: '2026-12-24T15:14:00Z',
    duration: '1h 12m',
  },
  events: EVENTS,
  isAdmin: true,
  createTicketHref: '/dashboard/help/ticket?title=Outage%3A+Client+portal&incident_id=inc_1',
  tickets: [],
}

const OPEN: Props['outage'] = {
  ...base.outage,
  open: true,
  resolvedAt: null,
  duration: '14m',
}

const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(OutageScreen, { ...base, ...over }))

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const count = (html: string, needle: string) => html.split(needle).length - 1

const headers = (html: string) =>
  [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]))

/** The word the outages screens use for a status, whatever it is today. */
const badgeWord = (status: 'open' | 'resolved') =>
  text(renderToStaticMarkup(createElement(IncidentBadge, { status })))

describe('the outage screen', () => {
  it('has one h1 inside the main landmark', () => {
    const html = render()
    expect(count(html, '<h1')).toBe(1)
    expect(html).toMatch(/<h1[^>]*>Client portal<\/h1>/)
    expect(count(html, 'id="main-content"')).toBe(1)
  })

  it('leads back to Outages above the title, and on to the system', () => {
    const html = render()
    const back = html.indexOf('href="/dashboard/incidents"')
    expect(back).toBeGreaterThan(-1)
    expect(back).toBeLessThan(html.indexOf('<h1'))
    expect(html).toContain('href="/dashboard/monitors/mon_1"')
  })

  it('says in words that it is over, and how long it lasted', () => {
    const words = text(render())
    expect(words).toContain(badgeWord('resolved'))
    expect(words).toContain('It lasted 1h 12m.')
    expect(words).toContain('Dec 24, 15:14 UTC')
    expect(words).not.toContain('so far')
  })

  it('says in words that it is still going, and for how long', () => {
    const words = text(render({ outage: OPEN }))
    expect(words).toContain(badgeWord('open'))
    expect(words).toContain('Down for 14m so far.')
    expect(words).toMatch(/Resolved\s+Not yet/)
    expect(words).not.toContain('It lasted')
  })

  it('lists what happened, oldest first, each event with a word', () => {
    const html = render()
    expect(headers(html).slice(0, 3)).toEqual(['When', 'What', 'Details'])
    const order = ['Outage began', 'System came back', 'Down again', 'Outage resolved'].map(
      (label) => html.indexOf(label),
    )
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const words = text(html)
    expect(words).toContain('Dec 24, 14:02 UTC')
    expect(words).toContain('Two checks failed in a row.')
  })

  it('pairs every event with a shape, so down and back are not told apart by color alone', () => {
    const html = render()
    // Two went down (diamonds), three came back (circles): five marks for
    // five events, each beside its word.
    const rows = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'))
    expect(count(rows, 'aria-hidden')).toBe(5)
    expect(count(rows, 'rotate-45')).toBe(2)
  })

  it('shows an event it has no words for under the name it was stored with', () => {
    const words = text(
      render({ events: [{ id: 'e9', type: 'escalated', at: '2026-12-24T14:05:00Z', detail: null }] }),
    )
    expect(words).toContain('escalated')
  })

  it('says so when nothing was recorded', () => {
    expect(text(render({ events: [] }))).toContain('Nothing is recorded for this outage.')
  })

  it('calls things systems and outages, never monitors and incidents', () => {
    for (const html of [render(), render({ outage: OPEN }), render({ events: [] })]) {
      expect(text(html)).not.toMatch(/monitor|incident/i)
    }
  })

  it('writes its copy with no hyphens and no capitals only labels', () => {
    for (const html of [render(), render({ outage: OPEN, events: [] })]) {
      expect(text(html)).not.toMatch(/[A-Za-z]-[A-Za-z]/)
      expect(html).not.toMatch(/class="[^"]*\buppercase\b/)
    }
  })

  it('lets the IT team open a ticket about it, as the one primary action', () => {
    const html = render()
    expect(count(html, 'pill-primary')).toBe(1)
    expect(html).toMatch(
      /<a[^>]*pill-primary[^>]*href="\/dashboard\/help\/ticket\?title=Outage%3A\+Client\+portal&amp;incident_id=inc_1"[^>]*>Open a ticket about this<\/a>/,
    )
    expect(text(html)).toContain('No tickets about this outage yet.')
  })

  it('lists the tickets about it, each with its status as a word', () => {
    const html = render({
      tickets: [
        { id: 't1', title: 'Portal down for clients', status: 'in_progress' },
        { id: 't2', title: 'Follow up with the host', status: 'resolved' },
      ],
    })
    expect(html).toContain('href="/dashboard/tickets/t1"')
    expect(html).toContain('href="/dashboard/tickets/t2"')
    const words = text(html)
    expect(words).toContain(STATUS_LABEL.in_progress)
    expect(words).toContain(STATUS_LABEL.resolved)
    expect(words).not.toContain('No tickets about this outage yet.')
    expect(headers(html).slice(3)).toEqual(['Ticket', 'Status'])
  })

  it('draws no ticket action and no empty list for someone who cannot open one', () => {
    const html = render({ isAdmin: false })
    expect(html).not.toContain('pill-primary')
    expect(html).not.toContain('/dashboard/help/ticket')
    expect(text(html)).not.toContain('Tickets about this outage')
  })

  it('leaves the address out when the system has since been deleted', () => {
    const words = text(render({ outage: { ...base.outage, systemUrl: '' } }))
    expect(words).not.toContain('https://')
  })
})
