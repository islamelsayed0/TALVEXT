import { describe, expect, it } from 'vitest'

import {
  filterSentence,
  inventoryHeadline,
  inventoryHref,
  runningLow,
  splitStock,
  stockSentence,
} from '../src/app/dashboard/inventory/lib'
import {
  checkedAgo,
  checkSentence,
  countMonitors,
  fitsHeadline,
  foldAfter,
  groupMonitors,
  intervalSentence,
  lastCheckNote,
  monitorHeadline,
  monitorsHeadline,
  recentChecksSentence,
  reopenedSentence,
  soleAccent,
  uptimeSentence,
} from '../src/app/dashboard/monitors/lib'
import { isLowStock } from '../src/lib/db/inventory'

// The rules behind the Monitors and Inventory screens. Each headline is the
// page's answer, so every sentence it may say is pinned here, and above all
// the ones it must not say: "everything" while something is unchecked.

const up = { active: true, last_status: 'up' }
const down = { active: true, last_status: 'down' }
const pending = { active: true, last_status: null }
const paused = { active: false, last_status: 'up' }

function headline(rows: Array<typeof up | typeof pending>, downNames: string[] = []) {
  return monitorsHeadline({ counts: countMonitors(rows), downNames })
}

describe('countMonitors', () => {
  it('counts each monitor once, and a paused one as paused whatever it last said', () => {
    expect(countMonitors([up, up, down, pending, paused])).toEqual({
      total: 5,
      up: 2,
      down: 1,
      pending: 1,
      paused: 1,
    })
  })
})

describe('monitorsHeadline', () => {
  it('says there is nothing to watch when there are no monitors', () => {
    const h = headline([])
    expect(h.title).toBe('Nothing to watch yet')
    expect(h.accent).toBeNull()
  })

  it('leads with what is down, named, whatever else is true', () => {
    const h = headline([down, up, up, paused], ['Customer portal'])
    expect(h.title).toBe('One is down')
    expect(h.accent).toBe('One')
    expect(h.subtitle).toBe('Customer portal failed its last check. Two others are up.')
  })

  it('names up to three and counts past that', () => {
    expect(headline([down, down, up], ['Portal', 'Mail']).subtitle).toBe(
      'Portal and Mail failed their last check. One other is up.',
    )
    const many = headline([down, down, down, down, up], ['A', 'B', 'C', 'D'])
    expect(many.title).toBe('Four are down')
    expect(many.subtitle).toBe(
      'Four of five monitors failed their last check. One other is up.',
    )
  })

  it('says everything is up only when every monitor answered', () => {
    const h = headline([up, up, up])
    expect(h.title).toBe('Everything is up')
    expect(h.accent).toBe('up')
    expect(h.subtitle).toBe('All three monitors answered their last check.')
    expect(headline([up]).subtitle).toBe('Your monitor answered its last check.')
    expect(headline([up, up]).subtitle).toBe('Both monitors answered their last check.')
  })

  it('never says everything while one is unchecked or paused', () => {
    const waiting = headline([up, up, pending])
    expect(waiting.title).toBe('Everything checked is up')
    expect(waiting.subtitle).toBe(
      'Two answered their last check. One has not been checked yet.',
    )
    const resting = headline([up, paused])
    expect(resting.title).toBe('Everything checked is up')
    expect(resting.subtitle).toBe('One answered its last check. One is paused.')
  })

  it('says it is waiting when nothing has been checked', () => {
    const h = headline([pending, pending, paused])
    expect(h.title).toBe('Waiting on the first check')
    expect(h.subtitle).toBe(
      'Two monitors have not been checked yet. Checks start on the next sweep. One is paused.',
    )
  })

  it('says everything is paused when it is', () => {
    expect(headline([paused, paused]).title).toBe('Everything is paused')
  })

  it('lights only a word that is in the title', () => {
    for (const rows of [[], [up], [down], [pending], [paused], [up, pending]]) {
      const h = headline(rows, ['A'])
      if (h.accent !== null) expect(h.title).toContain(h.accent)
    }
  })
})

describe('groupMonitors', () => {
  it('puts what is down first and keeps the order inside each group', () => {
    const a = { ...up, id: 'a' }
    const b = { ...down, id: 'b' }
    const c = { ...paused, id: 'c' }
    const d = { ...down, id: 'd' }
    const grouped = groupMonitors([a, b, c, d])
    expect(grouped.down.map((m) => m.id)).toEqual(['b', 'd'])
    expect(grouped.rest.map((m) => m.id)).toEqual(['a', 'c'])
  })
})

describe('how fresh the picture is', () => {
  const now = Date.parse('2026-12-25T15:00:00Z')

  it('reads the newest check on the page', () => {
    expect(
      lastCheckNote(
        [
          { last_checked_at: '2026-12-25T14:00:00Z' },
          { last_checked_at: '2026-12-25T14:56:00Z' },
          { last_checked_at: null },
        ],
        now,
      ),
    ).toBe('Last check 4 minutes ago.')
  })

  it('says nothing when nothing has been checked', () => {
    expect(lastCheckNote([{ last_checked_at: null }], now)).toBeNull()
    expect(lastCheckNote([], now)).toBeNull()
  })

  it('words one monitor the same way', () => {
    expect(checkedAgo('2026-12-25T12:00:00Z', now)).toBe('Checked 3 hours ago.')
    expect(checkedAgo('2026-12-25T14:59:40Z', now)).toBe('Checked under a minute ago.')
    expect(checkedAgo(null, now)).toBe('Not checked yet.')
  })
})

describe('recentChecksSentence', () => {
  const checks = (n: number, failed: number) =>
    Array.from({ length: n }, (_, i) => ({ status: i < failed ? 'down' : 'up' }))

  it('says a failure in words, so the strip is never the only place it shows', () => {
    expect(recentChecksSentence(checks(40, 0))).toBe('All 40 recent checks answered.')
    expect(recentChecksSentence(checks(40, 2))).toBe('2 of the last 40 checks failed.')
    expect(recentChecksSentence(checks(1, 1))).toBe('The one check so far failed.')
    expect(recentChecksSentence(checks(1, 0))).toBe('The one check so far answered.')
    expect(recentChecksSentence([])).toBeNull()
  })
})

describe('monitor figures in words', () => {
  it('words uptime, and says nothing before there is history', () => {
    expect(uptimeSentence(99.981)).toBe('99.98% up over 30 days')
    expect(uptimeSentence(100)).toBe('100.00% up over 30 days')
    expect(uptimeSentence(null)).toBeNull()
  })

  it('words the cadence', () => {
    expect(intervalSentence(300)).toBe('Every 5 minutes')
    expect(intervalSentence(60)).toBe('Every minute')
    expect(intervalSentence(3600)).toBe('Every hour')
    expect(intervalSentence(7200)).toBe('Every 2 hours')
  })

  it('words one check', () => {
    expect(
      checkSentence({ status: 'up', response_time_ms: 182, error_message: null }),
    ).toBe('Answered in 182 ms.')
    expect(
      checkSentence({ status: 'down', response_time_ms: null, error_message: null }),
    ).toBe('No response.')
    expect(
      checkSentence({ status: 'down', response_time_ms: 912, error_message: 'HTTP 503' }),
    ).toBe('HTTP 503')
    expect(
      checkSentence({ status: 'down', response_time_ms: 912, error_message: ' ' }),
    ).toBe('Answered with an error in 912 ms.')
  })

  it('words a reopened outage', () => {
    expect(reopenedSentence(0)).toBe('')
    expect(reopenedSentence(1)).toBe('Came back and went down again once.')
    expect(reopenedSentence(3)).toBe('Came back and went down again 3 times.')
  })
})

describe('monitorHeadline', () => {
  const base = { url: 'https://portal.example.com/health', lastResponseMs: 182 }

  it('leads with the name when it fits', () => {
    const h = monitorHeadline({ ...base, name: 'Customer portal', status: 'up' })
    expect(h.title).toBe('Customer portal is up')
    expect(h.accent).toBe('up')
    expect(h.subtitle).toBe('portal.example.com answered its last check in 182 ms.')
  })

  it('says down, and never claims a response time for it', () => {
    const h = monitorHeadline({ ...base, name: 'Customer portal', status: 'down' })
    expect(h.title).toBe('Customer portal is down')
    expect(h.accent).toBe('down')
    expect(h.subtitle).toBe('portal.example.com failed its last check.')
  })

  it('falls back to "This monitor" when the name is too long to set large', () => {
    const name = 'https://internal-billing-gateway.example.com'
    const h = monitorHeadline({ ...base, name, status: 'paused' })
    expect(h.title).toBe('This monitor is paused')
    expect(h.subtitle.startsWith(`${name}. `)).toBe(true)
  })

  it('does not light a word that the name also holds', () => {
    // The hero lights the first match: in "Signup is up" that is inside the name.
    const h = monitorHeadline({ ...base, name: 'Signup', status: 'up' })
    expect(h.title).toBe('Signup is up')
    expect(h.accent).toBeNull()
  })

  it('says a new monitor has not been checked', () => {
    const h = monitorHeadline({ ...base, name: 'Mail', status: 'pending', lastResponseMs: null })
    expect(h.title).toBe('Mail has not been checked yet')
  })
})

describe('fitsHeadline and soleAccent', () => {
  it('keeps long names and long unbroken words out of the headline', () => {
    expect(fitsHeadline('Customer portal')).toBe(true)
    expect(fitsHeadline('  ')).toBe(false)
    expect(fitsHeadline('The customer facing billing portal, EU')).toBe(false)
    expect(fitsHeadline('api.internal.example.com')).toBe(false)
  })

  it('lights a word only when it appears once', () => {
    expect(soleAccent('Mail is up', 'up')).toBe('up')
    expect(soleAccent('Backup is up', 'up')).toBeNull()
    expect(soleAccent('Mail is paused', 'up')).toBeNull()
  })
})

describe('foldAfter', () => {
  it('shows the first few and folds the rest', () => {
    const { shown, folded } = foldAfter([1, 2, 3, 4, 5, 6], 3)
    expect(shown).toEqual([1, 2, 3])
    expect(folded).toEqual([4, 5, 6])
  })

  it('does not fold a single leftover', () => {
    expect(foldAfter([1, 2, 3, 4], 3)).toEqual({ shown: [1, 2, 3, 4], folded: [] })
    expect(foldAfter([], 3)).toEqual({ shown: [], folded: [] })
  })
})

describe('inventory', () => {
  const item = (name: string, quantity: number, min_stock: number) => ({
    name,
    quantity,
    min_stock,
  })

  it('uses the same low stock rule as the data layer', () => {
    for (const [quantity, min_stock] of [
      [0, 0],
      [2, 2],
      [1, 2],
      [3, 2],
      [0, 5],
    ]) {
      expect(runningLow({ quantity, min_stock })).toBe(isLowStock({ quantity, min_stock }))
    }
  })

  it('says nothing is tracked when nothing is', () => {
    expect(inventoryHeadline([]).title).toBe('Nothing tracked yet')
  })

  it('leads with what is running low, named', () => {
    const h = inventoryHeadline([item('Toner', 1, 2), item('Laptops', 6, 2)])
    expect(h.title).toBe('One is running low')
    expect(h.accent).toBe('One')
    expect(h.subtitle).toBe('Toner is at or under its minimum stock.')
  })

  it('names up to three and counts past that', () => {
    expect(
      inventoryHeadline([item('Toner', 1, 2), item('Cables', 0, 4), item('Mice', 9, 1)])
        .subtitle,
    ).toBe('Toner and Cables are at or under their minimum stock.')
    const many = inventoryHeadline([
      item('A', 0, 1),
      item('B', 0, 1),
      item('C', 0, 1),
      item('D', 0, 1),
      item('E', 5, 1),
    ])
    expect(many.title).toBe('Four are running low')
    expect(many.subtitle).toBe(
      'Four of five items are at or under their minimum stock.',
    )
  })

  it('says everything is in stock only when it is', () => {
    const h = inventoryHeadline([item('Toner', 3, 2), item('Mice', 9, 1)])
    expect(h.title).toBe('Everything is in stock')
    expect(h.accent).toBe('in stock')
    expect(h.subtitle).toBe('Both items are above their minimum stock.')
    expect(inventoryHeadline([item('Toner', 3, 2)]).subtitle).toBe(
      'Your one item is above its minimum stock.',
    )
  })

  it('splits low from stocked and keeps the order', () => {
    const rows = [item('A', 0, 1), item('B', 5, 1), item('C', 1, 1)]
    const { low, stocked } = splitStock(rows)
    expect(low.map((i) => i.name)).toEqual(['A', 'C'])
    expect(stocked.map((i) => i.name)).toEqual(['B'])
  })

  it('words the stock', () => {
    expect(stockSentence({ quantity: 5, min_stock: 2 })).toBe('5 on hand, minimum 2.')
  })

  it('builds a filter address with only what is set', () => {
    expect(inventoryHref({})).toBe('/dashboard/inventory')
    expect(inventoryHref({ lowOnly: true })).toBe('/dashboard/inventory?low=1')
    expect(inventoryHref({ q: 'hp 26a', lowOnly: true })).toBe(
      '/dashboard/inventory?low=1&q=hp+26a',
    )
  })

  it('says what a filter is doing, and nothing when there is none', () => {
    expect(filterSentence({ q: '', lowOnly: false, shown: 6, total: 6 })).toBeNull()
    expect(filterSentence({ q: '', lowOnly: true, shown: 2, total: 6 })).toBe(
      'Showing 2 items running low, out of 6 tracked.',
    )
    expect(filterSentence({ q: 'toner', lowOnly: false, shown: 1, total: 6 })).toBe(
      'Showing the one item that matches “toner”, out of 6 tracked.',
    )
    expect(filterSentence({ q: 'zzz', lowOnly: false, shown: 0, total: 6 })).toBe(
      'No items that match “zzz”.',
    )
    expect(filterSentence({ q: '', lowOnly: true, shown: 0, total: 6 })).toBe(
      'No items running low.',
    )
  })
})
