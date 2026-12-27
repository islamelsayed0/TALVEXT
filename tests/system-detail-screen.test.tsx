import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  ResponseChart,
  chartLines,
  chartSpan,
  chartWords,
} from '@/app/dashboard/monitors/[id]/response-chart'
import { SystemScreen } from '@/app/dashboard/monitors/[id]/ui'
import { STATUS_LABEL } from '@/app/dashboard/monitors/ui'
import { CRUMB, ROW_NAME } from '@/app/dashboard/_shell/table'
import type { MonitorCheck } from '@/lib/db/types'

/**
 * One system: its status in words, its facts, its response time, its outages
 * and its recent checks. Rendered here with no session and no database: the
 * page hands the screen its rows and the two alert actions as props.
 */

type Props = ComponentProps<typeof SystemScreen>

const noop = async () => {}

// Thursday in the office: 2:16 PM in New York. Every time on the screen is
// said on this clock, the one the Systems and Outages lists use.
const NOW = Date.parse('2026-12-24T19:16:00Z')
const ZONE = 'America/New_York'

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
  nowMs: NOW,
  timeZone: ZONE,
}

const render = (over: Partial<Props> = {}) =>
  renderToStaticMarkup(createElement(SystemScreen, { ...base, ...over }))

const chart = (checks: MonitorCheck[], timeZone = ZONE) =>
  renderToStaticMarkup(createElement(ResponseChart, { checks, timeZone }))

/**
 * Checks from their response times, oldest first as a person reads them and
 * handed back newest first as the page fetches them. A check with no time is
 * one that failed with no answer; `failedAt` marks answers that were failures.
 */
const timed = (times: Array<number | null>, failedAt: number[] = []): MonitorCheck[] =>
  times
    .map((ms, i) =>
      check({
        id: `t${i}`,
        checked_at: new Date(Date.parse('2026-12-24T10:00:00Z') + i * 300_000).toISOString(),
        status: ms === null || failedAt.includes(i) ? 'down' : 'up',
        response_time_ms: ms,
      }),
    )
    .reverse()

/** The same checks, oldest first, as the wording helper takes them. */
const words = (times: Array<number | null>, failedAt: number[] = []) =>
  chartWords([...timed(times, failedAt)].reverse(), ZONE)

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

  it('lets a long name wrap in the line above the title, and in the title', () => {
    // 120 characters with no space is a name the form allows. Nothing here
    // may hold it on one line: at 320px that would push the page sideways.
    const name = 'x'.repeat(120)
    const html = render({ system: { ...base.system, name } })
    expect(html).toContain(`<p class="${CRUMB}"><a`)
    expect(CRUMB).toContain('[overflow-wrap:anywhere]')
    expect(html).toMatch(
      new RegExp(`<h1 class="[^"]*\\[overflow-wrap:anywhere\\][^"]*">${name}</h1>`),
    )
    expect(html.indexOf(`<p class="${CRUMB}">`)).toBeLessThan(html.indexOf('<h1'))
  })

  it('says the status in words, for every status', () => {
    for (const status of ['up', 'down', 'pending', 'paused'] as const) {
      const words = text(render({ system: { ...base.system, status } }))
      expect(words).toContain(STATUS_LABEL[status])
    }
  })

  it('says when it was last checked, or that it has not been', () => {
    expect(text(render())).toMatch(/Last checked today, 9:15 AM \./)
    expect(
      text(render({ system: { ...base.system, lastCheckedAt: null }, checks: [] })),
    ).toContain('Not checked yet.')
  })

  it('says every time on the organization clock, as the lists do, never in UTC', () => {
    const outage = {
      id: 'inc_1',
      status: 'resolved',
      opened_at: '2026-12-20T10:00:00Z',
      resolved_at: '2026-12-20T11:12:00Z',
      reopenCount: 0,
    }
    const html = render({
      outages: [outage],
      cert: { expiresAt: '2027-01-05T17:00:00Z', when: 'in 12 days', tone: 'pending' },
    })
    const words = text(html)
    expect(words).not.toContain('UTC')
    expect(words).not.toMatch(/\b\d\d:\d\d\b(?! [AP]M)/)
    // The fact and the newest check: today, with the time of day. The head
    // says the same inside a sentence, so its "today" has no capital.
    expect(html.split('<time dateTime="2026-12-24T14:15:00Z">Today, 9:15 AM</time>').length - 1).toBe(
      2,
    )
    expect(html).toContain('<time dateTime="2026-12-24T14:15:00Z">today, 9:15 AM</time>')
    // An outage from another day: the date and the time, as on Outages.
    expect(html).toContain('<time dateTime="2026-12-20T10:00:00Z">Dec 20, 5:00 AM</time>')
    // Each check, newest first. The oldest was yesterday.
    expect(html).toContain('<time dateTime="2026-12-24T14:10:00Z">Today, 9:10 AM</time>')
    expect(html).toContain('<time dateTime="2026-12-23T14:00:00Z">Dec 23, 9:00 AM</time>')
    // A certificate that runs out next year says which year.
    expect(html).toContain('<time dateTime="2027-01-05T17:00:00Z">Jan 5, 2027, 12:00 PM</time>')

    // Another office, another clock: the same instant reads differently.
    expect(text(render({ timeZone: 'Europe/London' }))).toMatch(/Last checked today, 2:15 PM \./)
  })

  it('says how long an outage ran in the words the Outages list uses', () => {
    const outage = {
      id: 'inc_1',
      status: 'resolved',
      opened_at: '2026-12-20T10:00:00Z',
      resolved_at: '2026-12-20T11:12:00Z',
      reopenCount: 0,
    }
    const done = text(render({ outages: [outage] }))
    expect(done).toContain('1 hour 12 minutes')
    expect(done).not.toContain('1h 12m')
    expect(done).not.toContain('so far')

    // Still going, seven minutes in. The column is headed for both kinds.
    const going = render({
      outages: [{ ...outage, status: 'open', opened_at: '2026-12-24T19:09:00Z', resolved_at: null }],
    })
    expect(text(going)).toContain('7 minutes so far')
    expect(text(going)).not.toMatch(/7m|ongoing/)
    expect(headers(going)).toContain('How long')
    expect(headers(going)).not.toContain('Lasted')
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
      'How long',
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
    expect(words).toContain('Dec 20, 5:00 AM')
    expect(words).toContain('1 hour 12 minutes')
    expect(words).toContain('2 times')
    expect(words).not.toContain('No outages on this system.')
    expect(html).toContain(`<a class="${ROW_NAME}" href="/dashboard/incidents/inc_1">`)
  })

  it('carries how often an outage came back under its start on a phone, where that column is hidden', () => {
    const outage = {
      id: 'inc_1',
      status: 'resolved',
      opened_at: '2026-12-20T10:00:00Z',
      resolved_at: '2026-12-20T11:12:00Z',
      reopenCount: 2,
    }
    const html = render({ outages: [outage] })
    expect(html).toMatch(/<th scope="col" class="[^"]*max-sm:hidden[^"]*">Down again<\/th>/)
    expect(html).toMatch(/<p class="[^"]*\bsm:hidden\b[^"]*">Down again 2 times<\/p>/)
    expect(render({ outages: [{ ...outage, reopenCount: 1 }] })).toMatch(
      /<p class="[^"]*\bsm:hidden\b[^"]*">Down again 1 time<\/p>/,
    )
    // An outage that stayed fixed has nothing to carry.
    expect(render({ outages: [{ ...outage, reopenCount: 0 }] })).not.toMatch(
      /<p[^>]*>Down again/,
    )
  })
})

describe('the response time chart', () => {
  it('draws one line with a text alternative that carries the numbers', () => {
    const html = chart(CHECKS)
    expect(count(html, '<polyline')).toBe(1)
    const label = /<svg[^>]*role="img"[^>]*aria-label="([^"]*)"/.exec(html)
    expect(label).not.toBeNull()
    expect(label![1]).toContain('Response time across the last 4 checks')
    expect(label![1]).toContain('Slowest 412 milliseconds.')
    expect(label![1]).toContain('The latest took 240 milliseconds.')
    expect(label![1]).toContain('1 check failed.')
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

describe('the response time chart on the organization clock', () => {
  const at = (iso: string, id: string) => check({ id, checked_at: iso })
  const axis = (html: string) =>
    /<p aria-hidden="true"[^>]*><span>([^<]*)<\/span><span>([^<]*)<\/span><\/p>/.exec(html)!.slice(1)
  const label = (html: string) => /aria-label="([^"]*)"/.exec(html)![1]

  it('labels the ends with a time of day when every check is from one day', () => {
    // Newest first. 9:05 AM and 2:15 PM in the office, the same day.
    const html = chart([at('2026-12-24T19:15:00Z', 'b'), at('2026-12-24T14:05:00Z', 'a')])
    expect(axis(html)).toEqual(['9:05 AM', '2:15 PM'])
    expect(label(html)).toContain(
      'Response time across the last 2 checks, 9:05 AM to 2:15 PM on Dec 24.',
    )
  })

  it('labels the ends with the dates when the checks span more than one day', () => {
    const html = chart(CHECKS)
    expect(axis(html)).toEqual(['Dec 23', 'Dec 24'])
    expect(label(html)).toContain('Response time across the last 4 checks, Dec 23 to Dec 24.')
  })

  it('decides what one day is on the organization clock, not in UTC', () => {
    // 6:30 PM and 7:30 PM in New York on the 24th: one day there, two in UTC.
    const evening = [at('2026-12-25T00:30:00Z', 'b'), at('2026-12-24T23:30:00Z', 'a')]
    expect(axis(chart(evening))).toEqual(['6:30 PM', '7:30 PM'])
    // The same two checks, read in London, fall either side of midnight.
    expect(axis(chart(evening, 'Europe/London'))).toEqual(['Dec 24', 'Dec 25'])
    // 10 PM on the 23rd and 7 AM on the 24th in New York: one day in UTC.
    const overnight = [at('2026-12-24T12:00:00Z', 'b'), at('2026-12-24T03:00:00Z', 'a')]
    expect(axis(chart(overnight))).toEqual(['Dec 23', 'Dec 24'])
  })
})

describe('the two ends of the chart, in words', () => {
  it('says the time of day for one day and the dates for more', () => {
    expect(chartSpan('2026-12-24T14:05:00Z', '2026-12-24T19:15:00Z', ZONE)).toEqual({
      from: '9:05 AM',
      to: '2:15 PM',
      words: '9:05 AM to 2:15 PM on Dec 24',
    })
    expect(chartSpan('2026-12-23T14:00:00Z', '2026-12-24T14:15:00Z', ZONE)).toEqual({
      from: 'Dec 23',
      to: 'Dec 24',
      words: 'Dec 23 to Dec 24',
    })
  })

  it('adds the year when the checks are not from the same one', () => {
    // A system paused for a year: the same date twice would be no span at all.
    expect(chartSpan('2025-12-24T15:00:00Z', '2026-12-24T15:00:00Z', ZONE)).toEqual({
      from: 'Dec 24, 2025',
      to: 'Dec 24, 2026',
      words: 'Dec 24, 2025 to Dec 24, 2026',
    })
  })
})

describe('the response time line', () => {
  it('joins neighbouring checks that have a time', () => {
    expect(chartLines([90, 120])).toEqual({ lines: ['0,25 100,0'], alone: [] })
  })

  it('breaks at a check with no time instead of drawing through it', () => {
    // Two answers with a failure between them are two points, not a trend.
    expect(chartLines([90, null, 120])).toEqual({ lines: [], alone: [0, 2] })
    expect(chartLines([100, 200, null, 100, 200])).toEqual({
      lines: ['0,50 25,0', '75,50 100,0'],
      alone: [],
    })
    expect(chartLines([null, 100, 200, null, 50])).toEqual({
      lines: ['25,50 50,0'],
      alone: [4],
    })

    expect(count(chart(timed([90, null, 120])), '<polyline')).toBe(0)
    expect(count(chart(timed([100, 200, null, 100, 200])), '<polyline')).toBe(2)
  })

  it('still shows an answer that stands alone, however many checks there are', () => {
    // Past 24 checks the round dots are left off. One between two failures
    // has no line through it either, so its dot is the only mark it has.
    const many = [...Array.from({ length: 27 }, () => 100), null, 140, null]
    const html = chart(timed(many))
    expect(count(html, '<polyline')).toBe(1)
    expect(count(html, 'rounded-full')).toBe(1)
    expect(count(html, 'rotate-45')).toBe(2)
  })

  it('measures against the slowest real answer, and survives all of them being instant', () => {
    expect(chartLines([0, 0])).toEqual({ lines: ['0,100 100,100'], alone: [] })
  })
})

describe('the response time chart in words', () => {
  const caption = (times: Array<number | null>, failedAt: number[] = []) => {
    const w = words(times, failedAt)
    if (!w.line) throw new Error(`no line for ${JSON.stringify(times)}`)
    return w.caption
  }
  const summary = (times: Array<number | null>, failedAt: number[] = []) => {
    const w = words(times, failedAt)
    if (!w.line) throw new Error(`no line for ${JSON.stringify(times)}`)
    return w.summary
  }

  it('says what the latest check did, not what the last answer was', () => {
    expect(caption([90, 120])).toContain('The latest took 120 ms.')

    // The last two checks got no answer. 120 ms is not the latest anything.
    const late = caption([90, 120, null, null])
    expect(late).not.toContain('The latest took')
    expect(late).toContain('The latest got no answer. The last time recorded was 120 ms.')
    expect(summary([90, 120, null, null])).toContain(
      'The latest got no answer. The last time recorded was 120 milliseconds.',
    )
    expect(text(chart(timed([90, 120, null, null])))).toContain(
      'The latest got no answer. The last time recorded was 120 ms.',
    )

    // It answered, and the answer was a failure.
    expect(caption([90, 120, 300], [2])).toContain('The latest failed after 300 ms.')
  })

  it('counts the failed checks that got no answer', () => {
    expect(caption([90, 120, null])).toContain(
      'A diamond marks a failed check, 1 here. It is on the bottom line because it got no answer at all.',
    )
    expect(caption([90, 120, null, null])).toContain(
      'A diamond marks a failed check, 2 here. Both are on the bottom line because they got no answer at all.',
    )
    expect(caption([null, 90, null, 120, null])).toContain(
      'A diamond marks a failed check, 3 here. All 3 are on the bottom line because they got no answer at all.',
    )
    expect(caption([90, 300, 120, null], [1])).toContain(
      'A diamond marks a failed check, 2 here. One of them is on the bottom line because it got no answer at all.',
    )
    expect(caption([null, 90, 300, 120, null], [2])).toContain(
      'A diamond marks a failed check, 3 here. 2 of them are on the bottom line because they got no answer at all.',
    )
    // A failure that answered is on the line, so nothing is said of the floor.
    const answered = caption([90, 300, 120], [1])
    expect(answered).toContain('A diamond marks a failed check, 1 here.')
    expect(answered).not.toContain('bottom line')

    expect(summary([90, 120, null, null])).toContain('2 checks failed. 2 checks got no answer.')
    expect(summary([90, 300, 120], [1])).toMatch(/1 check failed\.$/)
    expect(summary([90, 120])).toMatch(/None failed\.$/)
  })

  it('agrees in number when there is one check, and one millisecond', () => {
    const instead = (times: Array<number | null>) => {
      const w = words(times)
      if (w.line) throw new Error(`a line for ${JSON.stringify(times)}`)
      return w.text
    }
    expect(instead([null])).toBe(
      'The one check so far got no answer, so there is no response time to draw yet.',
    )
    expect(text(chart(timed([null])))).not.toContain('last 1 check')
    expect(instead([null, null])).toBe(
      'None of the last 2 checks got an answer, so there is no response time to draw yet.',
    )
    expect(summary([1, 1])).toContain('Slowest 1 millisecond. The latest took 1 millisecond.')
  })

  it('reports the slowest answer there was, never a number it made up', () => {
    // Two instant answers. The scale needs a floor of 1 to divide by; the
    // words and the axis label must not borrow it.
    expect(summary([0, 0])).toContain('Slowest 0 milliseconds. The latest took 0 milliseconds.')
    const html = chart(timed([0, 0]))
    expect(html).toMatch(/<p aria-hidden="true"[^>]*>0 ms<\/p>/)
    expect(html).not.toContain('Slowest 1 ')
  })

  it('writes no hyphens and no old names', () => {
    for (const times of [[90, 120], [90, 120, null, null], [null], [null, null], [0, 0], [90]]) {
      const w = words(times)
      const all = w.line ? `${w.summary} ${w.caption}` : w.text
      expect(all).not.toMatch(/[A-Za-z]-[A-Za-z]/)
      expect(all).not.toMatch(/monitor|incident|latency/i)
    }
  })
})
