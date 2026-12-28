import { describe, expect, it } from 'vitest'

import {
  aggregateUptime,
  buildHeatmap,
  deriveOverallState,
  formatUptime,
  heatmapTone,
  isPublicStatusPage,
  isValidStatusSlug,
  lastDays,
  monitorUptimeView,
  uptimeWindow,
} from '../src/lib/status/status-view'

describe('isValidStatusSlug (mirrors the migration 011 check constraint)', () => {
  it('accepts lowercase segments joined by single hyphens', () => {
    expect(isValidStatusSlug('acme')).toBe(true)
    expect(isValidStatusSlug('acme-status')).toBe(true)
    expect(isValidStatusSlug('a1b2-c3')).toBe(true)
  })
  it('rejects uppercase', () => {
    expect(isValidStatusSlug('Acme')).toBe(false)
  })
  it('rejects leading and trailing hyphens', () => {
    expect(isValidStatusSlug('-acme')).toBe(false)
    expect(isValidStatusSlug('acme-')).toBe(false)
  })
  it('rejects double hyphens', () => {
    expect(isValidStatusSlug('acme--status')).toBe(false)
  })
  it('rejects too short and too long', () => {
    expect(isValidStatusSlug('ab')).toBe(false)
    expect(isValidStatusSlug('a'.repeat(64))).toBe(false)
    expect(isValidStatusSlug('a'.repeat(63))).toBe(true)
  })
  it('rejects unicode and spaces', () => {
    expect(isValidStatusSlug('café')).toBe(false)
    expect(isValidStatusSlug('my status')).toBe(false)
  })
})

describe('deriveOverallState', () => {
  it('is operational when nothing is down', () => {
    const s = deriveOverallState([{ last_status: 'up' }, { last_status: null }])
    expect(s.operational).toBe(true)
    expect(s.label).toBe('All systems operational')
  })
  it('counts down monitors, singular and plural', () => {
    expect(deriveOverallState([{ last_status: 'down' }, { last_status: 'up' }]).label).toBe(
      '1 monitor down',
    )
    expect(
      deriveOverallState([{ last_status: 'down' }, { last_status: 'down' }]).label,
    ).toBe('2 monitors down')
  })
  it('handles an empty org', () => {
    const s = deriveOverallState([])
    expect(s.total).toBe(0)
    expect(s.label).toBe('No monitors yet')
  })
  it('does not count a never-checked monitor as down', () => {
    expect(deriveOverallState([{ last_status: null }]).operational).toBe(true)
  })
})

describe('formatUptime', () => {
  it('shows a clean integer and trims trailing zeros', () => {
    expect(formatUptime(100)).toBe('100%')
    expect(formatUptime(99.5)).toBe('99.5%')
    expect(formatUptime(99.98)).toBe('99.98%')
    expect(formatUptime(99.5)).not.toBe('99.50%')
  })
})

describe('aggregateUptime', () => {
  it('weights each day by its check count', () => {
    // 100% over 100 checks, 0% over 100 checks → 50%.
    expect(
      aggregateUptime([
        { uptime_percent: 100, check_count: 100 },
        { uptime_percent: 0, check_count: 100 },
      ]),
    ).toBe(50)
  })
  it('is null with no rollups', () => {
    expect(aggregateUptime([])).toBeNull()
  })
})

describe('heatmapTone', () => {
  it('buckets uptime and treats no data as none', () => {
    expect(heatmapTone(null)).toBe('none')
    expect(heatmapTone(100)).toBe('up')
    expect(heatmapTone(99.999)).toBe('up')
    expect(heatmapTone(97)).toBe('partial')
    expect(heatmapTone(80)).toBe('down')
  })
})

describe('lastDays and buildHeatmap', () => {
  it('returns count consecutive UTC days ending at the reference', () => {
    const days = lastDays('2026-07-28', 3)
    expect(days).toEqual(['2026-07-26', '2026-07-27', '2026-07-28'])
  })
  it('maps rollups onto days and leaves gaps as none', () => {
    const cells = buildHeatmap(
      [{ day: '2026-07-27', uptime_percent: 99.5 }],
      '2026-07-28',
      3,
    )
    // 99.5% is partial, not up: the up bucket is 99.99% and above.
    expect(cells.map((c) => c.tone)).toEqual(['none', 'partial', 'none'])
    expect(cells[1].uptime).toBe(99.5)
  })
})

describe('uptimeWindow', () => {
  it('is exactly count days, ending at and counting the reference day', () => {
    const w = uptimeWindow('2026-12-27', 90)
    expect(w.days).toHaveLength(90)
    expect(w.firstDay).toBe('2026-09-29')
    expect(w.lastDay).toBe('2026-12-27')
    expect(w.days[0]).toBe(w.firstDay)
    expect(w.days.at(-1)).toBe(w.lastDay)
    // Ninety days back from the reference day is day ninety one, and is out.
    expect(w.days).not.toContain('2026-09-28')
  })

  it('crosses a year end and a leap day without losing or adding a day', () => {
    expect(uptimeWindow('2027-01-01', 3).days).toEqual(['2026-12-30', '2026-12-31', '2027-01-01'])
    const leap = uptimeWindow('2028-03-01', 90)
    expect(leap.days).toHaveLength(90)
    expect(leap.days).toContain('2028-02-29')
    expect(new Set(leap.days).size).toBe(90)
  })
})

describe('monitorUptimeView (the figure and the heatmap are one set of rows)', () => {
  const window = uptimeWindow('2026-12-27', 90)
  const row = (day: string, uptime_percent: number, check_count: number) => ({
    day,
    uptime_percent,
    check_count,
  })

  it('works the figure out from exactly the rows that fill a cell', () => {
    const rollups = [
      row('2026-12-27', 100, 288),
      row('2026-12-26', 50, 288),
      row('2026-11-01', 90, 100),
      // Day ninety one. The old lower bound let this row in, and the figure
      // counted it while the heatmap had no cell for it.
      row('2026-09-28', 0, 288),
      // Nor a day that has not happened.
      row('2026-12-28', 0, 288),
    ]

    const { uptime, cells } = monitorUptimeView(rollups, window)

    expect(cells).toHaveLength(90)
    expect(cells.map((c) => c.day)).toEqual(window.days)
    const filled = cells.filter((c) => c.uptime !== null)
    expect(filled.map((c) => c.day)).toEqual(['2026-11-01', '2026-12-26', '2026-12-27'])

    // The headline is the weighted mean of the filled cells and nothing else.
    const fromCells = aggregateUptime(
      filled.map((c) => ({
        uptime_percent: c.uptime!,
        check_count: rollups.find((r) => r.day === c.day)!.check_count,
      })),
    )
    expect(uptime).toBe(fromCells)
    expect(uptime).toBeCloseTo((100 * 288 + 50 * 288 + 90 * 100) / (288 + 288 + 100), 10)
    // With the two rows outside the window counted it would have been far lower.
    expect(uptime).not.toBeCloseTo(aggregateUptime(rollups)!, 5)
  })

  it('has no figure when no cell is filled, even if rows exist outside the window', () => {
    const { uptime, cells } = monitorUptimeView([row('2026-09-28', 100, 288)], window)
    expect(uptime).toBeNull()
    expect(cells.every((c) => c.tone === 'none')).toBe(true)
  })

  it('gives each cell the same tone buildHeatmap gives it', () => {
    const rollups = [row('2026-12-27', 100, 10), row('2026-12-20', 97, 10), row('2026-12-01', 10, 10)]
    expect(monitorUptimeView(rollups, window).cells).toEqual(
      buildHeatmap(rollups, '2026-12-27', 90),
    )
  })
})

describe('isPublicStatusPage (one question for the page, its title and its preview)', () => {
  it('is false for an unknown slug or a disabled page, which both come back as nothing', () => {
    expect(isPublicStatusPage(null)).toBe(false)
  })

  // The row exists, so a check for "is there a page" says yes, and the name
  // would reach the tab title of a page that then answers 404.
  it('is false for an organization with no monitors', () => {
    expect(isPublicStatusPage({ org: { name: 'Northwind Legal' }, monitors: [] })).toBe(false)
  })

  it('is true once there is something to show', () => {
    expect(isPublicStatusPage({ org: { name: 'Northwind Legal' }, monitors: [{ id: 'm1' }] })).toBe(true)
  })
})
