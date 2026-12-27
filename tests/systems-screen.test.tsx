import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import {
  STRIP_HEIGHT,
  STRIP_MARK,
  STRIP_PITCH,
  STRIP_SLOTS,
  STRIP_WIDTH,
  SYSTEM_WORD,
  systemsOverview,
  systemsSentence,
  type SystemCounts,
} from '@/app/dashboard/_home/lib'
import { DashboardHome } from '@/app/dashboard/_home/ui'
import { ROW_NAME, TD } from '@/app/dashboard/_shell/table'
import {
  STATUS_LABEL,
  SystemsScreen,
  carriedFacts,
  checkedWords,
  intervalWords,
  monitorStatus,
  parseSystemsTab,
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

/** Every recent checks strip drawn in a piece of a page. */
const stripsIn = (html: string) =>
  html.match(new RegExp(`<svg[^>]*height="${STRIP_HEIGHT}"[^>]*>[\\s\\S]*?</svg>`, 'g')) ?? []

/** The first of them. */
const stripIn = (html: string) => {
  const [first] = stripsIn(html)
  if (first === undefined) throw new Error('No recent checks strip is drawn here.')
  return first
}

/** The classes of the box the first strip sits in. */
const boxOf = (html: string) =>
  new RegExp(`<span class="([^"]*)"><svg[^>]*height="${STRIP_HEIGHT}"`).exec(html)![1]

/** To a thousandth of a pixel, so sums of decimals compare as the numbers they are. */
const px = (n: number) => Math.round(n * 1000) / 1000

/**
 * The marks of one strip, in the order they are drawn, each with the room it
 * takes up on screen. A hollow mark is an outline, and an outline is drawn
 * half inside and half outside its rectangle, so its room is the rectangle
 * and half the line on every side.
 */
const marksOf = (strip: string) =>
  [...strip.matchAll(/<rect\b[^>]*>/g)].map(([rect]) => {
    const num = (name: string) => Number(new RegExp(` ${name}="([\\d.]+)"`).exec(rect)![1])
    const className = / class="([^"]*)"/.exec(rect)![1]
    const names = className.split(' ')
    const drawnLine = names.some((name) => name.startsWith('stroke-'))
    const line = drawnLine ? Number(/\[stroke-width:([\d.]+)\]/.exec(className)?.[1] ?? 1) : 0
    return {
      /** A place for a check that has not happened yet. */
      empty: rect.includes('data-empty'),
      /** Not filled in: only its outline is drawn. */
      hollow: names.includes('fill-none'),
      /** The thickness of the outline, or 0 for a mark with none. */
      line,
      /** The rectangle itself, without its outline. */
      x: num('x'),
      width: num('width'),
      className,
      rect,
      left: px(num('x') - line / 2),
      right: px(num('x') + num('width') + line / 2),
      top: px(num('y') - line / 2),
      bottom: px(num('y') + num('height') + line / 2),
    }
  })

/**
 * A mark as it lands on screen, in pixels, when its drawing fills a box
 * `boxWidth` wide. The drawing is squeezed sideways to fit. An outline keeps
 * its thickness whatever the squeeze (non scaling stroke), so the squeeze
 * moves the rectangle and leaves the line alone, and half the line still
 * lies outside the rectangle on each side.
 */
const onScreen = (m: ReturnType<typeof marksOf>[number], boxWidth: number) => {
  const squeeze = boxWidth / STRIP_WIDTH
  return {
    left: px(m.x * squeeze - m.line / 2),
    right: px((m.x + m.width) * squeeze + m.line / 2),
    /** The open middle of a hollow mark: its rectangle less one line. */
    gap: px(m.width * squeeze - m.line),
  }
}

/** The two widths the strip's box takes: wide first, then the narrow phone. */
const boxWidthsOf = (html: string) =>
  [...boxOf(html).matchAll(/\bw-\[(\d+)px\]/g)].map((m) => Number(m[1]))

/** Counts for the sentence. Anything not named is none. */
const counts = (over: Partial<SystemCounts> = {}): SystemCounts => ({
  up: 0,
  down: 0,
  pending: 0,
  paused: 0,
  ...over,
})

describe('the sentence under the title', () => {
  it('counts the systems that are down out of all of them', () => {
    expect(systemsSentence(counts({ up: 7, down: 2 }))).toBe('2 of 9 systems are down.')
    expect(systemsSentence(counts({ up: 8, down: 1 }))).toBe('1 of 9 systems is down.')
    expect(systemsSentence(counts({ down: 9 }))).toBe('All 9 systems are down.')
    expect(systemsSentence(counts({ down: 1 }))).toBe('Your one system is down.')
  })

  it('says every system is up only when every one answered its last check', () => {
    expect(systemsSentence(counts({ up: 9 }))).toBe('All 9 systems are up.')
    expect(systemsSentence(counts({ up: 1 }))).toBe('Your one system is up.')
  })

  it('does not vouch for a system that has never been checked', () => {
    expect(systemsSentence(counts({ pending: 1 }))).toBe(
      'Your one system has not been checked yet.',
    )
    expect(systemsSentence(counts({ pending: 3 }))).toBe(
      'None of your 3 systems have been checked yet.',
    )
    expect(systemsSentence(counts({ up: 8, pending: 1 }))).toBe(
      '8 systems are up and 1 has not been checked yet.',
    )
    expect(systemsSentence(counts({ up: 1, pending: 2 }))).toBe(
      '1 system is up and 2 have not been checked yet.',
    )
  })

  it('does not vouch for a system that is paused', () => {
    expect(systemsSentence(counts({ paused: 1 }))).toBe(
      'Your one system is paused, so it is not being checked.',
    )
    expect(systemsSentence(counts({ paused: 3 }))).toBe(
      'All 3 systems are paused, so none are being checked.',
    )
    expect(systemsSentence(counts({ up: 7, paused: 2 }))).toBe(
      '7 systems are up. 2 are paused.',
    )
    expect(systemsSentence(counts({ up: 7, paused: 1 }))).toBe(
      '7 systems are up. 1 is paused.',
    )
  })

  it('says each state there is when they are mixed', () => {
    expect(systemsSentence(counts({ up: 6, pending: 1, paused: 2 }))).toBe(
      '6 systems are up and 1 has not been checked yet. 2 are paused.',
    )
    expect(systemsSentence(counts({ pending: 1, paused: 2 }))).toBe(
      '1 system has not been checked yet. 2 are paused.',
    )
    expect(systemsSentence(counts({ pending: 2, paused: 1 }))).toBe(
      '2 systems have not been checked yet. 1 is paused.',
    )
    expect(systemsSentence(counts({ up: 5, down: 2, pending: 1, paused: 1 }))).toBe(
      '2 of 9 systems are down. 1 has not been checked yet. 1 is paused.',
    )
    expect(systemsSentence(counts({ down: 1, paused: 1 }))).toBe(
      '1 of 2 systems is down. 1 is paused.',
    )
  })

  it('has its own words for none', () => {
    expect(systemsSentence(counts())).toBe('Talvext is not watching any systems yet.')
  })

  it('never gives the all clear while any system is unchecked or paused', () => {
    // Every mix of none, one and many of each state. The only sentences that
    // may say all is well are the ones where every system is up.
    const some = [0, 1, 4]
    for (const up of some) {
      for (const down of some) {
        for (const pending of some) {
          for (const paused of some) {
            const sentence = systemsSentence({ up, down, pending, paused })
            const where = JSON.stringify({ up, down, pending, paused })
            expect(sentence, where).not.toMatch(/not down|None of your \d+ systems are down/)
            expect(sentence, where).not.toMatch(/\w-\w/)
            if (pending + paused + down > 0) {
              expect(sentence, where).not.toMatch(/^All \d+ systems are up|^Your one system is up/)
            }
            if (pending > 0) expect(sentence, where).toMatch(/checked yet/)
            if (paused > 0) expect(sentence, where).toMatch(/paused/)
            if (down > 0) expect(sentence, where).toMatch(/down/)
          }
        }
      }
    }
  })
})

describe('the Systems screen', () => {
  const html = render(nine)

  it('has one h1, the main landmark and the sentence from the real counts', () => {
    expect(html.match(/<h1\b/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Systems<\/h1>/)
    expect(html).toContain('id="main-content"')
    expect(text(html)).toContain('2 of 9 systems are down. 1 is paused.')
  })

  it('gives no all clear for a first system that has not been checked yet', () => {
    const fresh = text(
      render([system({ last_status: null, last_checked_at: null, recentChecks: [] })]),
    )
    expect(fresh).toContain('Your one system has not been checked yet.')
    expect(fresh).not.toContain('not down')
    expect(fresh).not.toMatch(/system is up|systems are up/)
  })

  it('gives no all clear for a paused system, whatever its last check said', () => {
    for (const last_status of ['up', 'down'] as const) {
      const paused = text(render([system({ active: false, last_status })]))
      expect(paused).toContain('Your one system is paused, so it is not being checked.')
      expect(paused).not.toContain('not down')
    }
    expect(text(render([system(), system({ id: 'b', active: false })]))).toContain(
      '1 system is up. 1 is paused.',
    )
  })

  it('counts every state in the filters, from the whole list', () => {
    const nav = /<nav aria-label="Filter systems"[\s\S]*?<\/nav>/.exec(html)![0]
    expect(text(nav).trim()).toBe('All 9 Down 2 Up 6 Paused 1')
    expect(nav).toContain('href="/dashboard/monitors?tab=down"')
    expect(nav).toMatch(/href="\/dashboard\/monitors"[^>]*aria-current="true"|aria-current="true"[^>]*href="\/dashboard\/monitors"/)
    // Nothing is waiting for a first check, so that filter is not offered.
    expect(nav).not.toContain('Pending')
  })

  it('puts the filters in the order the table lists the systems', () => {
    // Down, then waiting for a first check, then up, then paused: the order
    // of the rows. A filter row in another order reads as a different list.
    const all = render([
      system({ id: 'a' }),
      system({ id: 'b', last_status: 'down' }),
      system({ id: 'c', last_status: null, last_checked_at: null, recentChecks: [] }),
      system({ id: 'd', active: false }),
    ])
    const nav = /<nav aria-label="Filter systems"[\s\S]*?<\/nav>/.exec(all)![0]
    expect(text(nav).trim()).toBe('All 4 Down 1 Pending 1 Up 1 Paused 1')
    const statuses = [...all.matchAll(/<span aria-hidden="true"[^>]*><\/span>(\w+)<\/span>/g)].map(
      (m) => m[1],
    )
    expect(statuses).toEqual(['Down', 'Pending', 'Up', 'Paused'])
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

  it('gives each name the shared row link, with its 44px reach on a narrow screen', () => {
    expect(html).toContain(`<a class="${ROW_NAME}" href="/dashboard/monitors/portal">`)
    expect(html.split(`<a class="${ROW_NAME}"`).length - 1).toBe(9)
    expect(ROW_NAME).toContain('max-lg:py-3')
    // A tablet held sideways is wide and still touched: the same room there.
    expect(ROW_NAME).toContain('pointer-coarse:py-3')
    expect(ROW_NAME).toContain('pointer-coarse:-my-3')
  })

  it('makes a row as tall as its link reaches on a touch screen, so two rows never share a spot', () => {
    // The link reaches 12px above and below its line and takes that room
    // back with a negative margin, so by itself it would lie 3px over the
    // row below. On a touch screen the cell is padded by the same 12px, and
    // the row is then at least as tall as the reach.
    expect(ROW_NAME).toContain('pointer-coarse:py-3')
    expect(TD.split(' ')).toContain('pointer-coarse:py-3')
    expect(html).toMatch(/<td class="[^"]*\bpointer-coarse:py-3\b[^"]*">/)
  })

  it('gives every 44px rule for a narrow screen its twin for a wide touch screen', () => {
    // A tablet held sideways is wider than the narrow breakpoint and is
    // still touched. A control that is 44px tall only below that breakpoint
    // is too small there, so each such rule needs the same height under
    // pointer-coarse, in the same class string. This reads every screen and
    // the kit, so a new control cannot ship with half the pair.
    const root = path.resolve(__dirname, '..', 'src', 'app', 'dashboard')
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const full = path.join(dir, name)
        if (statSync(full).isDirectory()) walk(full)
        else if (/\.tsx?$/.test(name)) files.push(full)
      }
    }
    walk(root)
    expect(files.length).toBeGreaterThan(20)

    const missing: string[] = []
    let pairs = 0
    for (const file of files) {
      for (const [index, line] of readFileSync(file, 'utf8').split('\n').entries()) {
        for (const height of ['min-h-11', 'h-11']) {
          // A word boundary would let max-lg:h-11 match inside max-lg:min-h-11.
          if (!new RegExp(`(^|[\\s"'\`])max-lg:${height}(?![\\w-])`).test(line)) continue
          pairs++
          if (!new RegExp(`(^|[\\s"'\`])pointer-coarse:${height}(?![\\w-])`).test(line)) {
            missing.push(`${path.relative(root, file)}:${index + 1} has max-lg:${height} with no pointer-coarse:${height}`)
          }
        }
      }
    }
    // The scan found the rules it is meant to hold, so it is not passing
    // because a rename left it reading nothing.
    expect(pairs).toBeGreaterThan(10)
    expect(missing).toEqual([])
  })

  it('carries the figures of a hidden column under the name, where that column is hidden', () => {
    // Response time and uptime have no column below 1024px, and how often it
    // is checked has none below 1280px. One quiet line holds them there.
    const web = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Website[\s\S]*?<\/tr>/.exec(html)![0]
    expect(web).toMatch(
      /<p class="[^"]*\bxl:hidden\b[^"]*">Checked every hour<span class="lg:hidden"> · answered in 182 ms · up 99\.95% of the last 30 days<\/span><\/p>/,
    )
    // The columns themselves are the ones hidden at those widths.
    expect(html).toMatch(/<th scope="col" class="[^"]*max-lg:hidden[^"]*">Response time<\/th>/)
    expect(html).toMatch(/<th scope="col" class="[^"]*max-lg:hidden[^"]*">Up, last 30 days<\/th>/)
    expect(html).toMatch(/<th scope="col" class="[^"]*max-xl:hidden[^"]*">Checked<\/th>/)
  })

  it('carries only what was measured: no response time for a system that did not answer', () => {
    const up = { status: 'up', lastResponseMs: 182, uptimePercent30d: 99.95 } as const
    expect(carriedFacts(up)).toEqual(['answered in 182 ms', 'up 99.95% of the last 30 days'])
    expect(carriedFacts({ ...up, lastResponseMs: 0 })).toEqual([
      'answered in 0 ms',
      'up 99.95% of the last 30 days',
    ])
    // Down, paused and never checked: the status says so, and the last time
    // on record is not how fast it is answering now.
    for (const status of ['down', 'paused', 'pending'] as const) {
      expect(carriedFacts({ ...up, status }), status).toEqual([
        'up 99.95% of the last 30 days',
      ])
    }
    expect(carriedFacts({ ...up, lastResponseMs: null })).toEqual([
      'up 99.95% of the last 30 days',
    ])
    expect(carriedFacts({ status: 'pending', lastResponseMs: null, uptimePercent30d: null })).toEqual(
      [],
    )

    const portal = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Client portal[\s\S]*?<\/tr>/.exec(html)![0]
    expect(portal).toMatch(
      /<p class="[^"]*\bxl:hidden\b[^"]*">Checked every 5 min<span class="lg:hidden"> · up 99\.00% of the last 30 days<\/span><\/p>/,
    )
    const fresh = render([
      system({
        last_status: null,
        last_checked_at: null,
        lastResponseMs: null,
        uptimePercent30d: null,
        recentChecks: [],
      }),
    ])
    expect(fresh).toMatch(/<p class="[^"]*\bxl:hidden\b[^"]*">Checked every 5 min<\/p>/)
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
    const strip = stripIn(portal)
    expect(strip).toContain('aria-hidden="true"')
    expect(strip.match(/<rect\b/g)).toHaveLength(40)
  })

  it('tells a failed check from a good one by shape, not by color alone', () => {
    const marks = marksOf(stripIn(portal))
    const up = marks.filter((m) => m.className.includes('status-up'))
    const down = marks.filter((m) => m.className.includes('status-down'))
    expect(up).toHaveLength(38)
    expect(down).toHaveLength(2)
    // Solid against hollow. A check that answered is filled in and has no
    // outline; one that failed is an outline with nothing inside it.
    for (const m of up) {
      expect(m.hollow).toBe(false)
      expect(m.line).toBe(0)
    }
    for (const m of down) {
      expect(m.hollow).toBe(true)
      expect(m.line).toBeGreaterThan(0)
      // Never the failed color as a fill: that would be a solid mark again.
      expect(m.className).not.toContain('fill-status-down')
    }
    // Take the names of the two colors away and the two are still drawn
    // differently, so the difference is not the color.
    const colorless = (className: string) => className.replace(/status-(up|down)/g, 'status')
    expect(colorless(down[0].className)).not.toBe(colorless(up[0].className))
  })

  it('keeps the middle of a hollow mark open, in both widths of the box', () => {
    // A hollow mark only reads as hollow while there is a gap between the
    // two sides of its outline. The outline keeps its thickness when the
    // drawing is squeezed, so the gap is what narrows: it is the squeezed
    // width of the rectangle less one thickness of the line. Half a pixel is
    // the floor: under that a screen cannot show the gap and the mark reads
    // as solid, which is the one thing a failed check must never do.
    const widths = boxWidthsOf(portal)
    expect(widths).toEqual([198, 168])
    const down = marksOf(stripIn(portal)).filter((m) => m.hollow)
    expect(down).toHaveLength(2)
    for (const m of down) {
      expect(m.rect).toContain('vector-effect="non-scaling-stroke"')
      for (const width of widths) {
        expect(onScreen(m, width).gap, `${width}px`).toBeGreaterThanOrEqual(0.5)
      }
    }
  })

  it('gives a failed mark and an answered mark one silhouette: the same top and the same height', () => {
    const marks = marksOf(stripIn(portal))
    const up = marks.find((m) => m.className.includes('status-up'))!
    const down = marks.find((m) => m.className.includes('status-down'))!
    // Both stand from the top of the strip to its floor, so the strip has
    // one even edge whatever happened. The hollow one is set in from the
    // sides of its place by a hair, a quarter of a pixel at most in all,
    // which is what keeps its outline inside the drawing when it is squeezed.
    expect([up.top, up.bottom]).toEqual([0, STRIP_HEIGHT])
    expect([down.top, down.bottom]).toEqual([up.top, up.bottom])
    const narrower = px(up.right - up.left - (down.right - down.left))
    expect(narrower).toBeGreaterThanOrEqual(0)
    expect(narrower).toBeLessThanOrEqual(0.25)
    // What tells them apart is the fill: one has it and the other does not.
    expect(up.hollow).toBe(false)
    expect(down.hollow).toBe(true)
  })

  it('never cuts a mark off: on the narrowest phone the drawing is squeezed into its box', () => {
    // The box is narrower below 360px. The drawing fills whatever box it is
    // given, so all 40 marks get thinner there and none is clipped away,
    // and the words that count 40 checks describe the 40 marks on screen.
    const boxed = new RegExp(
      `<span class="([^"]*)"><svg([^>]*height="${STRIP_HEIGHT}"[^>]*)>`,
    ).exec(portal)!
    expect(boxed).not.toBeNull()
    expect(boxed[1]).toContain('w-[198px]')
    expect(boxed[1]).toContain('max-[359px]:w-[168px]')
    expect(boxed[1]).not.toContain('overflow-hidden')
    expect(boxed[2]).toContain('preserveAspectRatio="none"')
    expect(boxed[2]).toMatch(/class="[^"]*\bw-full\b/)
    // The whole drawing is what gets squeezed: its frame is its own size.
    expect(boxed[2]).toContain(`viewBox="0 0 ${STRIP_WIDTH} ${STRIP_HEIGHT}"`)
    // And every mark lies inside that frame, outline included. The last two
    // checks here failed, so the mark against the right edge is a hollow one.
    const marks = marksOf(stripIn(portal))
    expect(marks).toHaveLength(40)
    expect(marks.at(-1)!.hollow).toBe(true)
    for (const m of marks) {
      expect(m.left).toBeGreaterThanOrEqual(0)
      expect(m.right).toBeLessThanOrEqual(STRIP_WIDTH)
      expect(m.top).toBeGreaterThanOrEqual(0)
      expect(m.bottom).toBeLessThanOrEqual(STRIP_HEIGHT)
    }
    expect(portal).toContain('38 of 40 recent checks answered.')
  })

  it('keeps a hollow mark at either edge inside the box, measured in pixels on screen', () => {
    // The sums above are in the drawing's own units, and a squeezed drawing
    // does not squeeze its outline. So the edges are measured again the way
    // a screen draws them, at both widths of the box, with a hollow mark in
    // the first place and in the last, where there is no neighbour to hide
    // a line that runs over.
    const edges = render([
      system({ recentChecks: checks('down', ...Array.from({ length: 38 }, () => 'up' as const), 'down') }),
    ])
    const marks = marksOf(stripIn(edges))
    expect(marks).toHaveLength(STRIP_SLOTS)
    expect(marks[0].hollow).toBe(true)
    expect(marks.at(-1)!.hollow).toBe(true)
    const widths = boxWidthsOf(edges)
    expect(widths).toEqual([198, 168])
    for (const width of widths) {
      for (const m of marks) {
        const seen = onScreen(m, width)
        expect(seen.left, `${width}px, left`).toBeGreaterThanOrEqual(0)
        expect(seen.right, `${width}px, right`).toBeLessThanOrEqual(width)
      }
    }
    // Top and bottom are never squeezed, so the unit sums hold there.
    for (const m of marks) {
      expect(m.top).toBeGreaterThanOrEqual(0)
      expect(m.bottom).toBeLessThanOrEqual(STRIP_HEIGHT)
    }
  })

  it('starts a short history at the left edge of its column, not hugging the right', () => {
    const short = render([system({ recentChecks: checks('up', 'down', 'up') })])
    const marks = marksOf(stripIn(short))
    // The three checks that happened are drawn first and stand in the first
    // three places, the oldest against the left edge.
    const real = marks.filter((m) => !m.empty)
    expect(marks.slice(0, 3)).toEqual(real)
    // Each stands in its own place, the same places a full strip uses. A
    // solid mark fills its place; a hollow one is set in by a hair.
    for (const [i, m] of real.entries()) {
      expect(m.left).toBeGreaterThanOrEqual(i * STRIP_PITCH)
      expect(m.right).toBeLessThanOrEqual(px(i * STRIP_PITCH + STRIP_MARK))
      const spare = px(STRIP_MARK - (m.right - m.left))
      if (m.hollow) expect(spare).toBeLessThanOrEqual(0.25)
      else expect(spare).toBe(0)
    }
    expect(real.map((m) => m.hollow)).toEqual([false, true, false])
    // The box does not push its drawing to the right either.
    const box = boxOf(short)
    expect(box).not.toMatch(/justify-end|text-right|ml-auto/)
  })

  it('keeps a short history the full width, with a faint place for each check that has not happened yet', () => {
    const short = render([system({ recentChecks: checks('up', 'down', 'up') })])
    const marks = marksOf(stripIn(short))
    // Forty places in all: the real marks first, and the rest are faint.
    expect(marks).toHaveLength(STRIP_SLOTS)
    expect(stripIn(short).match(/<rect\b/g)).toHaveLength(40)
    expect(marks.map((m) => m.empty)).toEqual([
      false,
      false,
      false,
      ...Array.from({ length: 37 }, () => true),
    ])
    // The faint places carry on from the last real mark, one to a place, up
    // to the right edge, so every strip in the column is the same length.
    const faint = marks.slice(3)
    expect(faint.map((m) => m.left)).toEqual(
      Array.from({ length: 37 }, (_, i) => (3 + i) * STRIP_PITCH),
    )
    expect(faint.at(-1)!.right).toBe(STRIP_WIDTH)
    // A faint place is not a check. It wears no status color, and the words
    // count only the checks that happened.
    for (const m of faint) expect(m.className).not.toMatch(/status-|fill-quiet/)
    expect(short).toContain('<span class="sr-only">2 of 3 recent checks answered.</span>')

    // A full history has no place left over, so it draws no faint one.
    const full = marksOf(stripIn(portal))
    expect(full).toHaveLength(STRIP_SLOTS)
    expect(full.some((m) => m.empty)).toBe(false)
    expect(portal).not.toContain('data-empty')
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

  it('draws a paused system as flat lines on the floor of the strip', () => {
    const backup = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Backup drive[\s\S]*?<\/tr>/.exec(html)![0]
    expect(backup).toContain('Paused, so it is not being checked.')
    // Two copies of the strip, one per layout, and nothing else drawn.
    expect(backup.match(/<svg\b/g)).toHaveLength(2)
    expect(stripsIn(backup)).toHaveLength(2)
    for (const strip of stripsIn(backup)) {
      const real = marksOf(strip).filter((m) => !m.empty)
      expect(real).toHaveLength(3)
      for (const m of real) {
        // A solid line lying on the floor, a fraction of the strip's height.
        expect(m.className).toContain('fill-quiet')
        expect(m.hollow).toBe(false)
        expect(m.bottom).toBe(STRIP_HEIGHT)
        expect(m.bottom - m.top).toBeLessThanOrEqual(STRIP_HEIGHT / 4)
      }
    }
    expect(backup).not.toMatch(/status-up|status-down/)
  })

  it('explains the strip once, under the table', () => {
    const words = text(html)
    expect(words.split('Each mark is one check, oldest on the left.')).toHaveLength(2)
    // It names the shapes, not the colors.
    expect(words).toContain(
      'A solid mark is a check that answered and a hollow mark is one that failed.',
    )
    expect(words).toContain('Faint marks are checks that have not happened yet.')
  })
})

describe('the notes a row keeps', () => {
  it('warns about a certificate that is running out, in words', () => {
    const html = render([
      system({ cert_expires_at: '2026-12-30T12:00:00Z' }),
    ])
    expect(text(html)).toMatch(/Certificate expires in \d+ days/)
  })

  it('writes certificate out in full, whatever state it is in', () => {
    const soon = text(render([system({ cert_expires_at: '2026-12-30T12:00:00Z' })]))
    const today = text(render([system({ cert_expires_at: '2026-12-25T23:00:00Z' })]))
    const gone = text(render([system({ cert_expires_at: '2026-12-20T12:00:00Z' })]))
    expect(today).toContain('Certificate expires today')
    expect(gone).toContain('Certificate expired')
    for (const words of [soon, today, gone]) expect(words).not.toMatch(/\bCert\b/)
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
    // The strip of the system that is down is the very drawing the Systems
    // page gives it.
    const onSystems = /<tr[^>]*>(?:(?!<\/tr>)[\s\S])*Client portal[\s\S]*?<\/tr>/.exec(render(nine))![0]
    expect(stripsIn(section)).toContain(stripIn(onSystems))
    // Solid for a check that answered and hollow for one that failed, both
    // standing in the same height.
    const marks = stripsIn(section).flatMap(marksOf)
    const up = marks.find((m) => m.className.includes('status-up'))!
    const down = marks.find((m) => m.className.includes('status-down'))!
    expect(up.hollow).toBe(false)
    expect(down.hollow).toBe(true)
    expect([down.top, down.bottom]).toEqual([up.top, up.bottom])
  })

  it('gives each system name the shared row link, with its 44px reach on a narrow screen', () => {
    expect(section).toContain(`<a class="${ROW_NAME}" href="/dashboard/monitors/portal">`)
    expect(section.split(`<a class="${ROW_NAME}"`).length - 1).toBe(5)
  })

  it('gives what needs attention the same row link', () => {
    const withRow = renderToStaticMarkup(
      <DashboardHome
        greeting="Good afternoon"
        sentence="One system is down."
        checked={null}
        strip={[]}
        tabs={[]}
        rows={[
          {
            key: 'incident-1',
            href: '/dashboard/incidents/1',
            tone: 'down',
            status: 'Down',
            title: 'Client portal',
            note: null,
            type: 'System',
            from: 'Automatic check',
            since: '2:02 PM, 14 minutes',
            sinceIso: '2026-12-25T19:02:00Z',
          },
        ]}
        emptyText=""
        addSystem={false}
        systems={null}
        stock={{ rows: [], more: 0, low: 0, total: 0 }}
        cloud={null}
      />,
    )
    expect(withRow).toContain(`<a class="${ROW_NAME}" href="/dashboard/incidents/1">Client portal</a>`)
  })

  it('wraps a long name in the title instead of pushing the page sideways', () => {
    // The greeting carries a first name nobody chose the length of.
    expect(html).toMatch(/<h1 class="[^"]*\[overflow-wrap:anywhere\][^"]*">Good afternoon, Dana<\/h1>/)
  })

  it('draws every strip at one height, whether its checks answered or failed', () => {
    // The strip is the only thing drawn for a row's checks, and every mark
    // stands in the same height, so a system whose checks all failed gets
    // the same drawing, as tall and as long, as one whose checks all
    // answered.
    const mixed = home([
      system({ id: 'ok', name: 'Answers' }),
      system({ id: 'bad', name: 'Fails', last_status: 'down', recentChecks: checks('down', 'down') }),
      system({ id: 'new', name: 'New', last_status: null, last_checked_at: null, recentChecks: [] }),
    ])
    const rows = [...mixed.matchAll(/<tr[^>]*>(?:(?!<\/tr>)[\s\S])*href="\/dashboard\/monitors\/(\w+)"[\s\S]*?<\/tr>/g)]
    expect(rows.map((m) => m[1])).toEqual(['bad', 'new', 'ok'])
    const row = (id: string) => rows.find((m) => m[1] === id)![0]
    for (const id of ['ok', 'bad']) {
      // Two copies of the strip, one per layout.
      const drawn = stripsIn(row(id))
      expect(drawn, id).toHaveLength(2)
      for (const strip of drawn) {
        expect(strip, id).toContain(`viewBox="0 0 ${STRIP_WIDTH} ${STRIP_HEIGHT}"`)
        const marks = marksOf(strip)
        expect(marks, id).toHaveLength(STRIP_SLOTS)
        expect(Math.min(...marks.map((m) => m.top)), id).toBe(0)
        expect(Math.max(...marks.map((m) => m.bottom)), id).toBe(STRIP_HEIGHT)
      }
    }
    // A system that has never been checked has nothing to draw. It says so
    // in words, once per layout, in place of the drawing.
    expect(stripsIn(row('new'))).toHaveLength(0)
    expect(row('new').match(/No checks yet\./g)).toHaveLength(2)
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
