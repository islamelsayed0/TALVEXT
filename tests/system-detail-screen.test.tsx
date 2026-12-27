import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ResponseChart } from '@/app/dashboard/monitors/[id]/response-chart'
import { SystemScreen } from '@/app/dashboard/monitors/[id]/ui'
import { STATUS_LABEL } from '@/app/dashboard/monitors/ui'
import type { MonitorCheck } from '@/lib/db/types'

/**
 * One system: its status in words, its facts, its response time, its outages
 * and its recent checks. Rendered here with no session and no database: the
 * page hands the screen its rows and the two alert actions as props.
 */

type Props = ComponentProps<typeof SystemScreen>

const noop = async () => {}

const check = (over: Partial<MonitorCheck> & { id: string }): MonitorCheck => ({
  monitor_id: 'mon_1',
  org_id: 'org_1',
  checked_at: '2026-12-24T14:00:00Z',
  status: 'up',
  response_time_ms: 180,
  error_message: null,
  ...over,
})

/** Newest first, the way the page fetches them. */
const CHECKS: MonitorCheck[] = [
  check({ id: 'c4', checked_at: '2026-12-24T14:15:00Z', response_time_ms: 240 }),
  check({
    id: 'c3',
    checked_at: '2026-12-24T14:10:00Z',
    status: 'down',
    response_time_ms: null,
    error_message: 'No answer within 10 seconds',
  }),
  check({ id: 'c2', checked_at: '2026-12-24T14:05:00Z', response_time_ms: 412 }),
  check({ id: 'c1', checked_at: '2026-12-23T14:00:00Z', response_time_ms: 180 }),
]

const base: Props = {
  system: {
    id: 'mon_1',
    name: 'Client portal',
    url: 'https://portal.northwindlegal.example',
    status: 'up',
    lastCheckedAt: '2026-12-24T14:15:00Z',
    intervalSeconds: 300,
  },
  uptime: 99.5,
  cert: null,
  pausedUntil: null,
  pauseHours: [1, 4, 8, 24],
  checks: CHECKS,
  outages: [],
  actions: { pause: noop, resume: noop },
}

const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(SystemScreen, { ...base, ...over }))

const chart = (checks: MonitorCheck[]) =>
  renderToStaticMarkup(createElement(ResponseChart, { checks }))

/** Visible text only, without the form replay script React appends. */
const text = (html: string) =>
  html
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

const count = (html: string, needle: string) => html.split(needle).length - 1

const headers = (html: string) =>
  [...html.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map((m) => text(m[1]))

describe('the system screen', () => {
  it('has one h1, the system name, inside the main landmark', () => {
    const html = render()
    expect(count(html, '<h1')).toBe(1)
    expect(html).toMatch(/<h1[^>]*>Client portal<\/h1>/)
    expect(count(html, 'id="main-content"')).toBe(1)
  })

  it('leads back to Systems above the title, and on to edit and delete', () => {
    const html = render()
    const back = html.indexOf('href="/dashboard/monitors"')
    expect(back).toBeGreaterThan(-1)
    expect(back).toBeLessThan(html.indexOf('<h1'))
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/monitors\/mon_1\/edit"[^>]*>Edit<\/a>/)
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/monitors\/mon_1\/delete"[^>]*>Delete<\/a>/)
  })

  it('says the status in words, for every status', () => {
    for (const status of ['up', 'down', 'pending', 'paused'] as const) {
      const words = text(render({ system: { ...base.system, status } }))
      expect(words).toContain(STATUS_LABEL[status])
    }
  })

  it('says when it was last checked, or that it has not been', () => {
    expect(text(render())).toMatch(/Last checked Dec 24, 14:15 UTC \./)
    expect(
      text(render({ system: { ...base.system, lastCheckedAt: null }, checks: [] })),
    ).toContain('Not checked yet.')
  })

  it('calls things systems and outages, never monitors and incidents', () => {
    const words = text(
      render({
        outages: [
          {
            id: 'inc_1',
            status: 'resolved',
            opened_at: '2026-12-20T10:00:00Z',
            resolved_at: '2026-12-20T11:12:00Z',
            reopenCount: 2,
          },
        ],
      }),
    )
    expect(words).not.toMatch(/monitor|incident|latency/i)
  })

  it('writes its copy with no hyphens and no capitals only labels', () => {
    for (const html of [render(), render({ pausedUntil: 'Dec 24, 6:00 PM', checks: [], outages: [] })]) {
      expect(text(html)).not.toMatch(/[A-Za-z]-[A-Za-z]/)
      expect(html).not.toMatch(/class="[^"]*\buppercase\b/)
    }
  })

  it('lists the facts it has, and a certificate only when there is one', () => {
    const plain = text(render())
    expect(plain).toContain('https://portal.northwindlegal.example')
    expect(plain).toContain('99.50%')
    expect(plain).toContain('Every 5 minutes')
    // The newest check, not the slowest or the first.
    expect(plain).toMatch(/Response time, last check\s+240 ms/)
    expect(plain).not.toContain('Certificate')

    const withCert = text(
      render({
        cert: { expiresAt: '2027-01-05T00:00:00Z', when: 'in 12 days', tone: 'pending' },
      }),
    )
    expect(withCert).toContain('Certificate expires')
    expect(withCert).toContain('in 12 days')
  })

  it('offers to pause alerts, with every length on offer', () => {
    const html = render()
    expect(count(html, 'id="pause-hours"')).toBe(1)
    expect(html).toMatch(/<label[^>]*for="pause-hours"[^>]*>Pause alerts for<\/label>/)
    for (const hours of [1, 4, 8, 24]) {
      expect(html).toContain(`<option value="${hours}"`)
    }
    expect(html).toMatch(/<button[^>]*>Pause<\/button>/)
    expect(text(html)).not.toContain('Alerts paused')
  })

  it('shows the paused banner in place of the pause control, with the way back', () => {
    const html = render({ pausedUntil: 'Dec 24, 6:00 PM' })
    const banner = /<div role="status"[^>]*>([\s\S]*?)<\/div>/.exec(html)
    expect(banner).not.toBeNull()
    expect(text(banner![1])).toContain('Alerts paused until Dec 24, 6:00 PM')
    expect(html).toMatch(/<button[^>]*>Resume alerts<\/button>/)
    expect(html).not.toContain('id="pause-hours"')
  })

  it('says why a pause was refused', () => {
    expect(render({ pauseError: 'Pick one of the offered durations.' })).toMatch(
      /role="alert"[^>]*>Pick one of the offered durations\.</,
    )
  })

  it('heads both tables, and shows each check result as a word', () => {
    const html = render()
    expect(headers(html)).toEqual([
      'Began',
      'Status',
      'Lasted',
      'Down again',
      'Checked',
      'Result',
      'Response time',
      'What went wrong',
    ])
    const words = text(html)
    expect(words).toContain(STATUS_LABEL.up)
    expect(words).toContain(STATUS_LABEL.down)
    expect(words).toContain('No answer within 10 seconds')
  })

  it('says what each list is for when it is empty', () => {
    const words = text(render({ checks: [], outages: [] }))
    expect(words).toContain('No outages on this system.')
    expect(words).toContain('No checks recorded yet.')
  })

  it('links each outage to its own page', () => {
    const html = render({
      outages: [
        {
          id: 'inc_1',
          status: 'resolved',
          opened_at: '2026-12-20T10:00:00Z',
          resolved_at: '2026-12-20T11:12:00Z',
          reopenCount: 2,
        },
      ],
    })
    expect(html).toContain('href="/dashboard/incidents/inc_1"')
    const words = text(html)
    expect(words).toContain('Dec 20, 10:00 UTC')
    expect(words).toContain('1h 12m')
    expect(words).toContain('2 times')
    expect(words).not.toContain('No outages on this system.')
  })
})

describe('the response time chart', () => {
  it('draws one line with a text alternative that carries the numbers', () => {
    const html = chart(CHECKS)
    expect(count(html, '<polyline')).toBe(1)
    const label = /<svg[^>]*role="img"[^>]*aria-label="([^"]*)"/.exec(html)
    expect(label).not.toBeNull()
    expect(label![1]).toContain('Response time across the last 4 checks')
    expect(label![1]).toContain('Slowest 412 milliseconds')
    expect(label![1]).toContain('latest 240 milliseconds')
    expect(label![1]).toContain('1 check failed')
    // One thin line, no fill under it.
    expect(html).toMatch(/<polyline[^>]*fill="none"[^>]*stroke-width="2"/)
    expect(html).not.toContain('Gradient')
  })

  it('marks a failed check with its own shape and says so in words', () => {
    const html = chart(CHECKS)
    // The diamond: a turned square, where a check that answered is round.
    expect(count(html, 'rotate-45')).toBe(1)
    expect(count(html, 'rounded-full')).toBe(3)
    const words = text(html)
    expect(words).toContain('A diamond marks a failed check, 1 here.')
    expect(words).toContain('got no answer at all')
  })

  it('does not explain a mark that is not on the chart', () => {
    const html = chart(CHECKS.filter((c) => c.status === 'up'))
    expect(html).not.toContain('rotate-45')
    expect(text(html)).toContain('No check failed.')
    expect(text(html)).not.toContain('diamond')
  })

  it('says what is missing in words when there is no line to draw', () => {
    const none = chart([])
    expect(none).not.toContain('<svg')
    expect(text(none)).toContain('No checks yet.')

    const one = chart([CHECKS[0]])
    expect(one).not.toContain('<svg')
    expect(text(one)).toContain('One check has answered so far, in 240 ms.')

    const unanswered = chart([
      check({ id: 'x1', status: 'down', response_time_ms: null }),
      check({ id: 'x2', status: 'down', response_time_ms: null }),
    ])
    expect(unanswered).not.toContain('<svg')
    expect(text(unanswered)).toContain('None of the last 2 checks got an answer')
  })

  it('says response time, never latency', () => {
    expect(text(chart(CHECKS))).not.toMatch(/latency/i)
  })
})
