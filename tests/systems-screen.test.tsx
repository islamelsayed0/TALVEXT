import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { SYSTEM_WORD, systemsOverview } from '@/app/dashboard/_home/lib'
import { DashboardHome } from '@/app/dashboard/_home/ui'
import {
  STATUS_LABEL,
  SystemsScreen,
  checkedWords,
  intervalWords,
  monitorStatus,
  parseSystemsTab,
  systemsSentence,
  type SystemsScreenItem,
} from '@/app/dashboard/monitors/ui'

/**
 * The Systems screen, and the short version of it on the dashboard. Both are
 * rendered here from fixtures, with no database and nobody signed in, and
 * checked for what a person would notice: the counts, the words for each
 * state, the recent checks strip and what it says to someone who cannot see
 * it, and that nothing is drawn with nothing behind it.
 */

const NOW = Date.parse('2026-12-25T19:16:00Z')
const ZONE = 'America/New_York'

const checks = (...statuses: string[]) =>
  statuses.map((status, i) => ({
    status,
    responseMs: status === 'up' ? 100 + i * 10 : null,
  }))

const system = (over: Partial<SystemsScreenItem> = {}): SystemsScreenItem => ({
  id: 'sys-1',
  name: 'Client portal',
  url: 'https://portal.northwind.example/login',
  active: true,
  last_status: 'up',
  last_checked_at: '2026-12-25T19:13:00Z',
  interval_seconds: 300,
  cert_expires_at: null,
  suppress_until: null,
  lastResponseMs: 182,
  uptimePercent30d: 99.95,
  recentChecks: checks('up', 'up', 'up'),
  ...over,
})

// By name, the order the data layer returns them in.
const nine: SystemsScreenItem[] = [
  system({ id: 'backup', name: 'Backup drive', active: false }),
  system({ id: 'cases', name: 'Case system' }),
  system({ id: 'files', name: 'Client files' }),
  system({
    id: 'portal',
    last_status: 'down',
    lastResponseMs: null,
    uptimePercent30d: 99,
    recentChecks: [...checks(...Array.from({ length: 38 }, () => 'up')), ...checks('down', 'down')],
  }),
  system({ id: 'email', name: 'Email' }),
  system({ id: 'printer', name: 'Front desk printer server', last_status: 'down' }),
  system({ id: 'wifi', name: 'Office WiFi' }),
  system({ id: 'phones', name: 'Phone system' }),
  system({ id: 'web', name: 'Website', interval_seconds: 3600 }),
]

const render = (systems: SystemsScreenItem[], tab = parseSystemsTab(undefined)) =>
  renderToStaticMarkup(
    <SystemsScreen systems={systems} tab={tab} nowMs={NOW} timeZone={ZONE} />,
  )

/** The text of a rendered page, tags removed, as a reader meets it. */
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the sentence under the title', () => {
  it('counts the systems that are down out of all of them', () => {
    expect(systemsSentence(9, 2)).toBe('2 of 9 systems are down.')
    expect(systemsSentence(9, 1)).toBe('1 of 9 systems is down.')
    expect(systemsSentence(9, 0)).toBe('None of your 9 systems are down.')
    expect(systemsSentence(9, 9)).toBe('All 9 systems are down.')
  })

  it('has its own words for one system and for none', () => {
    expect(systemsSentence(1, 0)).toBe('Your one system is not down.')
    expect(systemsSentence(1, 1)).toBe('Your one system is down.')
    expect(systemsSentence(0, 0)).toBe('Talvext is not watching any systems yet.')
  })
})

describe('the Systems screen', () => {
  const html = render(nine)

  it('has one h1, the main landmark and the sentence from the real counts', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Systems<\/h1>/)
    expect(html).toContain('id="main-content"')
    expect(text(html)).toContain('2 of 9 systems are down.')
  })

  it('counts every state in the filters, from the whole list', () => {
    const nav = /<nav aria-label="Filter systems"[\s\S]*?<\/nav>/.exec(html)![0]
    expect(text(nav).trim()).toBe('All 9 Down 2 Up 6 Paused 1')
    expect(nav).toContain('href="/dashboard/monitors?tab=down"')
    expect(nav).toMatch(/href="\/dashboard\/monitors"[^>]*aria-current="true"|aria-current="true"[^>]*href="\/dashboard\/monitors"/)
    // Nothing is waiting for a first check, so that filter is not offered.
    expect(nav).not.toContain('Pending')
  })

  it('is a real table with a header for every column', () => {
    expect(html.match(/<table\b/g)).toHaveLength(1)
    expect(html).not.toMatch(/<th\b(?![^>]*scope="col")/)
    const headers = [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1])
    expect(headers).toEqual([
      'Status',
      'Name',
      'Recent checks',
      'Response time',
      'Up, last 30 days',
      'Checked',
    ])
  })

  it('says every state in a word beside its shape', () => {
    for (const word of ['Up', 'Down', 'Paused']) {
      expect(html, word).toMatch(
        new RegExp(`<span aria-hidden="true"[^>]*></span>${word}</span>`),
      )
    }
  })

  it('keeps the link to each system, its address and how fresh it is', () => {
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/monitors\/portal"[^>]*>Client portal<\/a>/,
    )
    expect(text(html)).toContain('portal.northwind.example · checked 3 minutes ago')
    expect(text(html)).toContain('182 ms')
    expect(text(html)).toContain('99.95%')
    expect(text(html)).toContain('Every 5 min')
  })

  it('lists the systems that are down first, then the rest by name, paused last', () => {
    const names = [...html.matchAll(/href="\/dashboard\/monitors\/[^"/]+">([^<]+)<\/a>/g)]
      .map((m) => m[1])
      .filter((name) => name !== 'Add a system')
    expect(names).toEqual([
      'Client portal',
      'Front desk printer server',
      'Case system',
      'Client files',
      'Email',
      'Office WiFi',
      'Phone system',
      'Website',
      'Backup drive',
    ])
  })

  it('says how often each system is checked', () => {
    expect(intervalWords(300)).toBe('Every 5 min')
    expect(intervalWords(3600)).toBe('Every hour')
    expect(intervalWords(7200)).toBe('Every 2 hours')
    expect(text(html)).toContain('Every hour')
  })

  it('keeps one way to add a system, through the existing route', () => {
    expect(html.match(/href="\/dashboard\/monitors\/new"/g)).toHaveLength(1)
    expect(text(html)).toContain('Add a system')
  })

  it('narrows the list to the chosen filter', () => {
    const down = render(nine, parseSystemsTab('down'))
    expect(down.match(/<tr\b/g)).toHaveLength(3)
    expect(down).toContain('Front desk printer server')
    expect(down).not.toContain('Backup drive')
    // The counts and the sentence do not change with the filter.
    expect(text(down)).toContain('All 9 Down 2 Up 6 Paused 1')
    expect(text(down)).toContain('2 of 9 systems are down.')
  })

  it('reads an unknown filter as all', () => {
    expect(parseSystemsTab('nonsense')).toBe('all')
    expect(parseSystemsTab(['down', 'up'])).toBe('all')
    expect(parseSystemsTab('paused')).toBe('paused')
  })

  it('says in words that a filter holds nothing', () => {
    const none = render([system()], parseSystemsTab('paused'))
    expect(text(none)).toContain('No systems are paused.')
  })

  it('offers the filter for a first check only while a system is waiting for one', () => {
    const fresh = render([
      system(),
      system({ id: 'new', last_status: null, last_checked_at: null, recentChecks: [] }),
    ])
    expect(text(fresh)).toContain('Pending 1')
    expect(text(fresh)).toContain('not checked yet')
    expect(text(fresh)).toContain('No checks yet.')
  })

  it('leaves out what the sketch has and the data does not', () => {
    expect(html).not.toMatch(/type="search"|<input\b|<button\b/)
    expect(html).not.toContain('has it')
    expect(html).not.toContain('Take it')
  })

  it('writes no hyphens and no old names into what a person reads', () => {
    const words = text(html)
    expect(words).not.toMatch(/\w-\w/)
    expect(words).not.toMatch(/monitor|incident/i)
  })
})

describe('the recent checks strip on a row', () => {
  const html = render(nine)
  const portal = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Client portal[\s\S]*?<\/tr>/.exec(html)![0]

  it('draws one mark per check and hides the drawing from a screen reader', () => {
    const strip = /<svg[^>]*height="16"[^>]*>[\s\S]*?<\/svg>/.exec(portal)![0]
    expect(strip).toContain('aria-hidden="true"')
    expect(strip.match(/<rect\b/g)).toHaveLength(40)
  })

  it('tells a failed check from a good one by shape, not by color alone', () => {
    const strip = /<svg[^>]*height="16"[^>]*>[\s\S]*?<\/svg>/.exec(portal)![0]
    const up = /<rect[^>]*fill-status-up[^>]*>/.exec(strip)![0]
    const down = /<rect[^>]*fill-status-down[^>]*>/.exec(strip)![0]
    const height = (rect: string) => Number(/ height="([\d.]+)"/.exec(rect)![1])
    expect(height(up)).toBeGreaterThan(height(down) * 2)
    expect(strip.match(/fill-status-down/g)).toHaveLength(2)
  })

  it('says the same thing in words built from the real checks', () => {
    expect(portal).toContain(
      '<span class="sr-only">38 of 40 recent checks answered. The latest one failed.</span>',
    )
  })

  it('places the strip twice, in its column and under the name on a phone, and shows one', () => {
    // The same drawing for two layouts. Each copy sits in a box that is
    // not displayed at the other width, so a reader meets it once.
    expect(portal.match(/<svg[^>]*height="16"/g)).toHaveLength(2)
    expect(portal).toMatch(/<div class="mt-2 sm:hidden"><span class="sr-only">/)
    expect(portal).toMatch(/<td class="[^"]*max-sm:hidden[^"]*"><span class="sr-only">/)
    expect(html).toMatch(/<th scope="col" class="[^"]*max-sm:hidden[^"]*">Recent checks<\/th>/)
  })

  it('draws the response time line under the marks, also hidden', () => {
    const line = /<svg[^>]*height="12"[^>]*>[\s\S]*?<\/svg>/.exec(portal)![0]
    expect(line).toContain('aria-hidden="true"')
    expect(line).toMatch(/<path d="M/)
  })

  it('draws a paused system as flat lines, with no response time line', () => {
    const backup = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Backup drive[\s\S]*?<\/tr>/.exec(html)![0]
    expect(backup).toContain('Paused, so it is not being checked.')
    // Two copies of the strip, one per layout, and no line under either.
    expect(backup.match(/<svg\b/g)).toHaveLength(2)
    expect(backup).not.toMatch(/<svg[^>]*height="12"/)
    expect(backup).toMatch(/<rect[^>]*height="2"[^>]*fill-quiet/)
    expect(backup).not.toContain('fill-status-up')
  })

  it('explains the strip once, under the table', () => {
    expect(text(html)).toContain('Each mark is one check, oldest on the left.')
  })
})

describe('the notes a row keeps', () => {
  it('warns about a certificate that is running out, in words', () => {
    const html = render([
      system({ cert_expires_at: '2026-12-30T12:00:00Z' }),
    ])
    expect(text(html)).toMatch(/Cert expires in \d+ days/)
  })

  it('says when alerts are paused, and stops saying it when the pause is over', () => {
    const paused = render([system({ suppress_until: '2026-12-25T21:00:00Z' })])
    expect(text(paused)).toContain('Alerts paused')
    const over = render([system({ suppress_until: '2026-12-25T18:00:00Z' })])
    expect(text(over)).not.toContain('Alerts paused')
  })

  it('says how long ago a system was checked, in whole words', () => {
    expect(checkedWords('2026-12-25T19:15:40Z', NOW)).toBe('checked just now')
    expect(checkedWords('2026-12-25T19:15:00Z', NOW)).toBe('checked 1 minute ago')
    expect(checkedWords('2026-12-25T17:10:00Z', NOW)).toBe('checked 2 hours ago')
    expect(checkedWords(null, NOW)).toBe('not checked yet')
  })
})

describe('with no systems', () => {
  const html = render([])

  it('says what a system is and offers the one action that adds one', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(text(html)).toContain('No systems yet')
    expect(text(html)).toContain(
      'A system is a web address that Talvext checks on a schedule.',
    )
    expect(html.match(/href="\/dashboard\/monitors\/new"/g)).toHaveLength(1)
    expect(text(html)).toContain('Add your first system')
  })

  it('draws no empty table and no filters', () => {
    expect(html).not.toContain('<table')
    expect(html).not.toContain('<nav')
  })
})

describe('the systems on the dashboard', () => {
  const home = (systems: SystemsScreenItem[]) =>
    renderToStaticMarkup(
      <DashboardHome
        greeting="Good afternoon, Dana"
        sentence="Two systems are down."
        checked={null}
        strip={[]}
        tabs={[]}
        rows={[]}
        emptyText="Nothing needs your attention right now."
        addSystem={systems.length === 0}
        systems={systemsOverview(
          systems.map((s) => ({ ...s, status: monitorStatus(s) })),
        )}
        stock={{ rows: [], more: 0, low: 0, total: 0 }}
        cloud={null}
      />,
    )
  const html = home(nine)
  const section = /<section aria-labelledby="systems-title">[\s\S]*?<\/section>/.exec(html)![0]

  it('sits between what needs attention and what is running low', () => {
    const order = ['attention-title', 'systems-title', 'low-title'].map((id) =>
      html.indexOf(`<h2 id="${id}"`),
    )
    expect(order.every((at) => at > -1)).toBe(true)
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(html.match(/<h1\b/g)).toHaveLength(1)
  })

  it('links to the full list beside its title', () => {
    expect(section).toMatch(/<h2 id="systems-title"[^>]*>Systems<\/h2>/)
    expect(section).toMatch(/<a[^>]*href="\/dashboard\/monitors"[^>]*>All systems<\/a>/)
  })

  it('shows the systems that are down first, a handful, and says how many it left out', () => {
    const names = [...section.matchAll(/href="\/dashboard\/monitors\/[^"]+">([^<]+)<\/a>/g)].map(
      (m) => m[1],
    )
    expect(names).toEqual([
      'Client portal',
      'Front desk printer server',
      'Case system',
      'Client files',
      'Email',
    ])
    expect(text(section)).toContain('Four more systems are not shown here.')
  })

  it('carries the same strip: marks that differ in shape, hidden, with their words', () => {
    expect(section).toContain(
      '<span class="sr-only">38 of 40 recent checks answered. The latest one failed.</span>',
    )
    expect(section).not.toMatch(/<svg(?![^>]*aria-hidden="true")/)
    expect(section).toMatch(/<rect[^>]*height="12"[^>]*fill-status-up/)
    expect(section).toMatch(/<rect[^>]*height="5"[^>]*fill-status-down/)
    expect(section).toMatch(/<path d="M/)
  })

  it('draws no systems table for an organization that watches none', () => {
    const empty = home([])
    expect(empty).not.toContain('systems-title')
    expect(text(empty)).toContain('Add your first system')
  })
})

describe('one vocabulary', () => {
  it('uses the same word for each state on the dashboard and on the Systems page', () => {
    expect(SYSTEM_WORD).toEqual(STATUS_LABEL)
  })
})
