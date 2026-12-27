import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { ROW_NAME } from '@/app/dashboard/_shell/table'
import {
  OutagesScreen,
  lastedWords,
  outagesSentence,
  parseOutagesTab,
  whenLabel,
  type OutagesScreenItem,
  type OutagesTab,
} from '@/app/dashboard/incidents/ui'

/**
 * The Outages screen, rendered from fixtures with no database and nobody
 * signed in. Checked for what a person would notice: the two counts, the
 * state of each outage in a word, when it began and how long it ran, the
 * link to its record, and that nothing is drawn with nothing behind it.
 */

// Friday afternoon in the office: 2:16 PM in New York.
const NOW = Date.parse('2026-12-25T19:16:00Z')
const ZONE = 'America/New_York'

const outage = (over: Partial<OutagesScreenItem> = {}): OutagesScreenItem => ({
  id: 'out-1',
  monitorName: 'Client portal',
  opened_at: '2026-12-25T19:02:00Z',
  resolved_at: null,
  reopenCount: 0,
  ...over,
})

const open = [
  outage(),
  outage({
    id: 'out-2',
    monitorName: 'Front desk printer server',
    opened_at: '2026-12-23T23:16:00Z',
    reopenCount: 2,
  }),
]
const fixed = [
  outage({
    id: 'out-3',
    monitorName: 'Email',
    opened_at: '2026-12-25T14:00:00Z',
    resolved_at: '2026-12-25T14:04:00Z',
  }),
  outage({
    id: 'out-4',
    monitorName: 'Office WiFi',
    opened_at: '2026-12-22T15:00:00Z',
    resolved_at: '2026-12-22T16:12:00Z',
    reopenCount: 1,
  }),
  outage({
    id: 'out-5',
    monitorName: 'Phone system',
    opened_at: '2026-12-21T15:00:00Z',
    resolved_at: '2026-12-21T15:02:00Z',
  }),
]

const render = (
  input: Partial<{
    open: OutagesScreenItem[]
    fixed: OutagesScreenItem[]
    fixedCapped: boolean
    tab: OutagesTab
  }> = {},
) =>
  renderToStaticMarkup(
    <OutagesScreen
      open={input.open ?? open}
      fixed={input.fixed ?? fixed}
      fixedCapped={input.fixedCapped ?? false}
      tab={input.tab ?? 'open'}
      nowMs={NOW}
      timeZone={ZONE}
    />,
  )

/** The text of a rendered page, tags removed, as a reader meets it. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const headers = (html: string) =>
  [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])

describe('the sentence under the title', () => {
  it('says both counts, agreeing in number', () => {
    expect(outagesSentence({ open: 2, fixed: 3, capped: false })).toBe(
      '2 outages are open. 3 were fixed this week.',
    )
    expect(outagesSentence({ open: 1, fixed: 1, capped: false })).toBe(
      '1 outage is open. 1 was fixed this week.',
    )
    expect(outagesSentence({ open: 0, fixed: 0, capped: false })).toBe(
      'No outages are open. None were fixed this week.',
    )
  })

  it('does not state a total it cannot know', () => {
    expect(outagesSentence({ open: 0, fixed: 25, capped: true })).toBe(
      'No outages are open. At least 25 were fixed this week.',
    )
  })
})

describe('how long and when', () => {
  it('writes how long an outage ran in whole words', () => {
    expect(lastedWords(20_000)).toBe('under a minute')
    expect(lastedWords(60_000)).toBe('1 minute')
    expect(lastedWords(14 * 60_000)).toBe('14 minutes')
    expect(lastedWords(60 * 60_000)).toBe('1 hour')
    expect(lastedWords(72 * 60_000)).toBe('1 hour 12 minutes')
    expect(lastedWords(44 * 60 * 60_000)).toBe('1 day 20 hours')
    expect(lastedWords(48 * 60 * 60_000)).toBe('2 days')
  })

  it('adds the year when it is not this one, so an old outage is not mistaken for a recent one', () => {
    expect(whenLabel('2025-12-23T23:16:00Z', NOW, ZONE)).toBe('Dec 23, 2025, 6:16 PM')
    // New Year's Eve in the office is still last year at 2 AM UTC.
    expect(whenLabel('2027-01-01T02:00:00Z', NOW, ZONE)).toBe('Dec 31, 9:00 PM')
    expect(whenLabel('2027-01-01T12:00:00Z', NOW, ZONE)).toBe('Jan 1, 2027, 7:00 AM')
  })

  it('says when on the organization clock: today with the time, else the date and the time', () => {
    expect(whenLabel('2026-12-25T19:02:00Z', NOW, ZONE)).toBe('Today, 2:02 PM')
    expect(whenLabel('2026-12-23T23:16:00Z', NOW, ZONE)).toBe('Dec 23, 6:16 PM')
    // 3 AM in London on the 26th is still the 25th in the office.
    expect(whenLabel('2026-12-26T03:00:00Z', NOW, ZONE)).toBe('Today, 10:00 PM')
  })
})

describe('the Outages screen, open list', () => {
  const html = render()

  it('has one h1, the main landmark and the sentence from the real counts', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Outages<\/h1>/)
    expect(html).toContain('id="main-content"')
    expect(text(html)).toContain('2 outages are open. 3 were fixed this week.')
  })

  it('counts both lists in the filters and marks the one in force', () => {
    const nav = /<nav aria-label="Filter outages"[\s\S]*?<\/nav>/.exec(html)![0]
    expect(text(nav).trim()).toBe('Open 2 Fixed this week 3')
    expect(nav).toContain('href="/dashboard/incidents?tab=fixed"')
    expect(nav.match(/aria-current="true"/g)).toHaveLength(1)
    const current = /<a[^>]*aria-current="true"[^>]*>/.exec(nav)![0]
    expect(current).toContain('href="/dashboard/incidents"')
  })

  it('is a real table with a header for every column', () => {
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(html).not.toMatch(/<th\b(?![^>]*scope="col")/)
    // Not "Lasted": these have not ended.
    expect(headers(html)).toEqual(['Status', 'What went down', 'Started', 'How long'])
  })

  it('says the state of every open outage in a word beside its shape', () => {
    expect(
      html.match(/<span aria-hidden="true"[^>]*><\/span>Down<\/span>/g),
    ).toHaveLength(2)
    expect(html).not.toContain('>Fixed</span>')
  })

  it('links each outage to its record', () => {
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/incidents\/out-1"[^>]*>Client portal<\/a>/)
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/incidents\/out-2"[^>]*>Front desk printer server<\/a>/,
    )
  })

  it('gives each name the shared row link, with its 44px reach on a narrow screen', () => {
    expect(html).toContain(`<a class="${ROW_NAME}" href="/dashboard/incidents/out-1">`)
    expect(html.split(`<a class="${ROW_NAME}"`).length - 1).toBe(2)
  })

  it('carries when it started under the name on a phone, where that column is hidden', () => {
    expect(html).toMatch(/<th scope="col" class="[^"]*max-sm:hidden[^"]*">Started<\/th>/)
    // Nothing else to say about this one, so the whole line is for a phone.
    expect(html).toMatch(
      /<p class="[^"]*\bsm:hidden\b[^"]*"><span class="sm:hidden">Started <time dateTime="2026-12-25T19:02:00Z">Today, 2:02 PM<\/time><\/span><\/p>/,
    )
    // This one has a note at every width. The start rides in front of it.
    expect(html).toMatch(
      /<p class="(?![^"]*sm:hidden)[^"]*"><span class="sm:hidden">Started <time dateTime="2026-12-23T23:16:00Z">Dec 23, 6:16 PM<\/time> · <\/span>It came back and went down again twice\.<\/p>/,
    )
    // How long is in its own column at every width, so it is not repeated.
    expect(html.match(/14 minutes so far/g)).toHaveLength(1)
  })

  it('says when each began and how long it has been so far', () => {
    expect(html).toContain('<time dateTime="2026-12-25T19:02:00Z">Today, 2:02 PM</time>')
    expect(text(html)).toContain('14 minutes so far')
    expect(text(html)).toContain('Dec 23, 6:16 PM')
    expect(text(html)).toContain('1 day 20 hours so far')
  })

  it('says when an outage came back and went down again', () => {
    expect(text(html)).toContain('It came back and went down again twice.')
  })

  it('explains under the table how an outage opens and closes', () => {
    expect(text(html)).toContain(
      'An outage opens by itself when a system fails two checks in a row. It closes by itself when the system is back.',
    )
  })

  it('leaves out what the sketch has and the data does not', () => {
    expect(headers(html)).not.toContain('Who has it')
    expect(headers(html)).not.toContain('Tickets about it')
    expect(html).not.toContain('Take it')
    expect(html).not.toMatch(/type="search"|<input\b|<button\b/)
  })

  it('writes no hyphens and no old names into what a person reads', () => {
    for (const page of [html, render({ tab: 'fixed' })]) {
      const words = text(page)
      expect(words).not.toMatch(/\w-\w/)
      expect(words).not.toMatch(/monitor|incident/i)
    }
  })
})

describe('the Outages screen, fixed list', () => {
  const html = render({ tab: 'fixed' })

  it('lists the outages that ended this week, with when and for how long', () => {
    expect(headers(html)).toEqual([
      'Status',
      'What went down',
      'Started',
      'Ended',
      'Lasted',
    ])
    expect(html.match(/<span aria-hidden="true"[^>]*><\/span>Fixed<\/span>/g)).toHaveLength(3)
    expect(html).not.toContain('>Down</span>')
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/incidents\/out-4"[^>]*>Office WiFi<\/a>/)
    expect(text(html)).toContain('Dec 22, 10:00 AM')
    expect(text(html)).toContain('Dec 22, 11:12 AM')
    expect(text(html)).toContain('1 hour 12 minutes')
    expect(text(html)).not.toContain('so far')
    expect(text(html)).toContain('It came back and went down again once.')
  })

  it('marks its own filter as the one in force', () => {
    const current = /<a[^>]*aria-current="true"[^>]*>/.exec(html)![0]
    expect(current).toContain('href="/dashboard/incidents?tab=fixed"')
  })

  it('carries how long it lasted under the name on a phone, where that column is hidden', () => {
    expect(html).toMatch(/<th scope="col" class="[^"]*max-sm:hidden[^"]*">Lasted<\/th>/)
    expect(html).toMatch(
      /<p class="[^"]*\bsm:hidden\b[^"]*"><span class="sm:hidden">Lasted 4 minutes<\/span><\/p>/,
    )
    expect(html).toMatch(
      /<p class="(?![^"]*sm:hidden)[^"]*"><span class="sm:hidden">Lasted 1 hour 12 minutes · <\/span>It came back and went down again once\.<\/p>/,
    )
    // When it ended keeps its column on a phone, so it is not repeated.
    expect(html.match(/Dec 22, 11:12 AM/g)).toHaveLength(1)
  })

  it('says so when the list was cut off, and only then', () => {
    expect(text(html)).not.toContain('most recent')
    const capped = render({ tab: 'fixed', fixedCapped: true })
    expect(text(capped)).toContain('At least 3 were fixed this week.')
    expect(text(capped)).toContain('Only the 3 most recent are listed here.')
  })
})

describe('with nothing to list', () => {
  it('says in plain words that no outage is open', () => {
    const html = render({ open: [] })
    expect(text(html)).toContain('No outages are open. 3 were fixed this week.')
    expect(html.match(/<td\b/g)).toHaveLength(1)
    expect(html).toMatch(/<td colSpan="4"[^>]*>No outages are open\.<\/td>/)
  })

  it('says that nothing was fixed this week, and still explains the screen', () => {
    const html = render({ open: [], fixed: [], tab: 'fixed' })
    expect(html).toMatch(/<td colSpan="5"[^>]*>No outages were fixed this week\.<\/td>/)
    expect(text(html)).toContain('Open 0 Fixed this week 0')
    expect(text(html)).toContain('An outage opens by itself')
    expect(html.match(/<h1\b/g)).toHaveLength(1)
  })
})

describe('the filter in the address', () => {
  it('reads fixed, and anything else as the open list', () => {
    expect(parseOutagesTab('fixed')).toBe('fixed')
    expect(parseOutagesTab(undefined)).toBe('open')
    expect(parseOutagesTab('open')).toBe('open')
    expect(parseOutagesTab('nonsense')).toBe('open')
    expect(parseOutagesTab(['fixed'])).toBe('open')
  })
})
