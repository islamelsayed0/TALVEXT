import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { OutageScreen } from '@/app/dashboard/incidents/[id]/ui'
import { CRUMB, ROW_NAME } from '@/app/dashboard/_shell/table'
import { IncidentBadge, outageDetail } from '@/app/dashboard/incidents/ui'
import { STATUS_LABEL } from '@/app/dashboard/tickets/ui'
import { EVENT_DETAIL } from '@/lib/monitoring/incident-engine'

/**
 * One outage: whether it is still going, what happened and when, the system
 * it happened to, and the tickets about it. Rendered here with no session and
 * no database: the page hands the screen its rows as props.
 */

type Props = ComponentProps<typeof OutageScreen>

/**
 * The sentences as they sit in the database for every outage recorded before
 * the product said "system" and "outage". Kept here word for word: a test
 * that the screen never says monitor or incident means nothing unless the
 * fixture is what production really stores.
 */
const STORED = {
  opened: 'Two checks in a row failed. Downtime counts from the first failed check.',
  recovered: 'The monitor responded normally again.',
  resolved: 'Resolved automatically after the monitor recovered.',
  reopened:
    'The monitor went down again within 30 minutes of recovering, so this incident reopened.',
}

// One outage that came back, fell over again and came back for good, as the
// checks write it: coming back and being resolved are two events at one time.
const EVENTS: Props['events'] = [
  { id: 'e1', type: 'opened', at: '2026-12-24T14:02:00Z', detail: STORED.opened },
  { id: 'e2', type: 'recovered', at: '2026-12-24T14:20:00Z', detail: STORED.recovered },
  { id: 'e3', type: 'resolved', at: '2026-12-24T14:20:00Z', detail: STORED.resolved },
  { id: 'e4', type: 'reopened', at: '2026-12-24T14:31:00Z', detail: STORED.reopened },
  { id: 'e5', type: 'recovered', at: '2026-12-24T15:14:00Z', detail: STORED.recovered },
  { id: 'e6', type: 'resolved', at: '2026-12-24T15:14:00Z', detail: STORED.resolved },
]

// 10:28 AM in the office, the day it happened. Every time on the screen is
// said on this clock, the one the Outages list uses.
const NOW = Date.parse('2026-12-24T15:28:00Z')
const ZONE = 'America/New_York'

const base: Props = {
  outage: {
    systemId: 'mon_1',
    systemName: 'Client portal',
    systemUrl: 'https://portal.northwindlegal.example',
    open: false,
    openedAt: '2026-12-24T14:02:00Z',
    resolvedAt: '2026-12-24T15:14:00Z',
  },
  nowMs: NOW,
  timeZone: ZONE,
  events: EVENTS,
  isAdmin: true,
  createTicketHref: '/dashboard/help/ticket?title=Outage%3A+Client+portal&incident_id=inc_1',
  tickets: [],
}

const OPEN: Props['outage'] = {
  ...base.outage,
  open: true,
  resolvedAt: null,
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

  it('lets a long name wrap in the line above the title, and in the title', () => {
    const systemName = 'x'.repeat(120)
    const html = render({ outage: { ...base.outage, systemName } })
    expect(html).toContain(`<p class="${CRUMB}"><a`)
    expect(CRUMB).toContain('[overflow-wrap:anywhere]')
    expect(html).toMatch(
      new RegExp(`<h1 class="[^"]*\\[overflow-wrap:anywhere\\][^"]*">${systemName}</h1>`),
    )
  })

  it('says in words that it is over, and how long it lasted', () => {
    const words = text(render())
    expect(words).toContain(badgeWord('resolved'))
    expect(words).toContain('It lasted 1 hour 12 minutes.')
    expect(words).toMatch(/Lasted\s+1 hour 12 minutes/)
    expect(words).toContain('Today, 10:14 AM')
    expect(words).not.toContain('so far')
  })

  it('says in words that it is still going, and for how long', () => {
    const words = text(render({ outage: OPEN }))
    expect(words).toContain(badgeWord('open'))
    // From 9:02 AM to now, 10:28 AM, in the words the Outages list uses.
    expect(words).toContain('Down for 1 hour 26 minutes so far.')
    expect(words).toMatch(/Going for\s+1 hour 26 minutes/)
    expect(words).not.toMatch(/\d+h \d+m/)
    expect(words).toMatch(/Resolved\s+Not yet/)
    expect(words).not.toContain('It lasted')
  })

  it('lists what happened, oldest first, each event with a word', () => {
    const html = render()
    expect(headers(html).slice(0, 3)).toEqual(['When', 'What', 'Details'])
    const order = ['Outage began', 'System came back', 'Outage resolved', 'Down again'].map(
      (label) => html.indexOf(label),
    )
    expect(order.every((at) => at > -1)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const words = text(html)
    expect(words).toContain('Today, 9:02 AM')
    expect(words).toContain('Two checks in a row failed.')
  })

  it('says every time on the organization clock, as the Outages list does, never in UTC', () => {
    const html = render()
    const words = text(html)
    expect(words).not.toContain('UTC')
    expect(words).not.toMatch(/\b\d\d:\d\d\b(?! [AP]M)/)
    // When it began: in the facts, and on the first line of what happened.
    expect(html.split('<time dateTime="2026-12-24T14:02:00Z">Today, 9:02 AM</time>').length - 1).toBe(2)
    expect(html).toContain('<time dateTime="2026-12-24T14:31:00Z">Today, 9:31 AM</time>')
    // Another day, and another office.
    const later = text(render({ nowMs: Date.parse('2026-12-26T15:00:00Z') }))
    expect(later).toContain('Dec 24, 9:02 AM')
    expect(text(render({ timeZone: 'Europe/London' }))).toContain('Today, 2:02 PM')
  })

  it('says the stored details in the words the product uses now', () => {
    const words = text(render())
    expect(words).toContain(EVENT_DETAIL.recovered)
    expect(words).toContain(EVENT_DETAIL.resolved)
    expect(words).toContain(EVENT_DETAIL.reopened)
    expect(words).not.toContain(STORED.recovered)
    expect(words).not.toContain(STORED.resolved)
    expect(words).not.toContain(STORED.reopened)
    // Under the event on a narrow screen and in its own column on a wide
    // one: both copies are translated, not one of them.
    expect(count(render(), EVENT_DETAIL.reopened)).toBe(2)
  })

  it('shows a detail it does not know exactly as it was stored', () => {
    const odd = 'The monitor was checked by hand.'
    const words = text(
      render({ events: [{ id: 'e9', type: 'opened', at: '2026-12-24T14:05:00Z', detail: odd }] }),
    )
    expect(words).toContain(odd)
  })

  it('pairs every event with a shape, so down and back are not told apart by color alone', () => {
    const html = render()
    // Two went down (diamonds), four came back (circles): six marks for
    // six events, each beside its word.
    const rows = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'))
    expect(count(rows, 'aria-hidden')).toBe(6)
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

  it('invites a ticket only while there is none', () => {
    const invite = 'Open a ticket to track the work this outage needs.'
    expect(text(render())).toContain(invite)
    const linked = text(
      render({ tickets: [{ id: 't1', title: 'Portal down for clients', status: 'open' }] }),
    )
    expect(linked).not.toContain(invite)
    expect(linked).toContain('Portal down for clients')
    // Nobody who cannot open one is invited to.
    expect(text(render({ isAdmin: false }))).not.toContain(invite)
  })

  it('lists the tickets about it, each with its status as a word', () => {
    const html = render({
      tickets: [
        { id: 't1', title: 'Portal down for clients', status: 'in_progress' },
        { id: 't2', title: 'Follow up with the host', status: 'resolved' },
      ],
    })
    expect(html).toContain(`<a class="${ROW_NAME}" href="/dashboard/tickets/t1">`)
    expect(html).toContain(`<a class="${ROW_NAME}" href="/dashboard/tickets/t2">`)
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

describe('the words for a stored detail', () => {
  it('turns each old sentence into the one written today', () => {
    expect(outageDetail(STORED.recovered)).toBe(EVENT_DETAIL.recovered)
    expect(outageDetail(STORED.resolved)).toBe(EVENT_DETAIL.resolved)
    expect(outageDetail(STORED.reopened)).toBe(EVENT_DETAIL.reopened)
    // This one never said monitor or incident, so it is the same sentence.
    expect(outageDetail(STORED.opened)).toBe(EVENT_DETAIL.opened)
  })

  it('leaves the sentences written today alone', () => {
    for (const detail of Object.values(EVENT_DETAIL)) {
      expect(outageDetail(detail)).toBe(detail)
    }
  })

  it('matches a whole sentence exactly, and shows anything else as stored', () => {
    expect(outageDetail('The monitor responded normally again')).toBe(
      'The monitor responded normally again',
    )
    expect(outageDetail(`${STORED.recovered} Twice.`)).toBe(`${STORED.recovered} Twice.`)
    expect(outageDetail('constructor')).toBe('constructor')
    expect(outageDetail('')).toBe('')
    expect(outageDetail(null)).toBeNull()
  })
})
