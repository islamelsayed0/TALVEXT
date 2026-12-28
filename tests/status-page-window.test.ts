import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { aggregateUptime, monitorUptimeView } from '@/lib/status/status-view'

/**
 * The public status page's uptime window, at the data layer.
 *
 * Three things went wrong together. The lower bound was "today minus ninety
 * days", which with today counted is ninety one days. The rollups came back
 * in one read, and the API cuts a read at 1,000 rows without saying so, so an
 * organization with fifteen monitors (1,350 rows) lost a quarter of them. And
 * the figure printed above each heatmap was averaged over every row returned
 * while the heatmap drew ninety days.
 *
 * The stand in below answers the way the API does: it applies the filters,
 * sorts as asked, honors a range, and never returns more than its cap. A
 * stand in that hands back every row cannot tell a complete read from a cut
 * one.
 */

const API_MAX_ROWS = 1000

type Rollup = {
  org_id: string
  monitor_id: string
  day: string
  uptime_percent: number
  check_count: number
}

type RollupRead = {
  filters: string[]
  order: string[]
  range: [number, number] | null
  returned: number
}

const db = vi.hoisted(() => ({
  rollups: [] as unknown[],
  reads: [] as unknown[],
  maxRows: 1000,
  failOnRead: 0,
}))

vi.mock('@/lib/db/client', () => ({
  createOrgScopedClient: () => {
    throw new Error('the public page never opens a signed in client')
  },
  createAnonClient: () => ({
    from: (table: string) => {
      if (table === 'organizations') {
        const q: Record<string, unknown> = {}
        q.select = () => q
        q.eq = () => q
        q.maybeSingle = async () => ({
          data: { id: 'org-1', name: 'Acme', status_page_slug: 'acme' },
          error: null,
        })
        return q
      }
      if (table === 'monitors' || table === 'incidents') {
        const q: Record<string, unknown> = {}
        for (const name of ['select', 'eq', 'gte', 'order']) q[name] = () => q
        q.then = (resolve: (v: unknown) => unknown) =>
          resolve({
            data:
              table === 'monitors'
                ? [{ id: 'mon-01', name: 'Monitor 1', last_status: 'up' }]
                : [],
            error: null,
          })
        return q
      }
      if (table !== 'monitor_daily_rollups') throw new Error(`unexpected table ${table}`)

      const read: RollupRead = { filters: [], order: [], range: null, returned: 0 }
      let rows = db.rollups as Rollup[]
      let columns: string[] = []
      const q = {
        select: (list: string) => {
          columns = list.split(',').map((c) => c.trim())
          return q
        },
        eq: (column: keyof Rollup, value: unknown) => {
          read.filters.push(`${column} = ${String(value)}`)
          rows = rows.filter((r) => r[column] === value)
          return q
        },
        gte: (column: keyof Rollup, value: string) => {
          read.filters.push(`${column} >= ${value}`)
          rows = rows.filter((r) => String(r[column]) >= value)
          return q
        },
        lte: (column: keyof Rollup, value: string) => {
          read.filters.push(`${column} <= ${value}`)
          rows = rows.filter((r) => String(r[column]) <= value)
          return q
        },
        order: (column: keyof Rollup, options: { ascending: boolean }) => {
          read.order.push(`${column} ${options.ascending ? 'asc' : 'desc'}`)
          return q
        },
        range: (from: number, to: number) => {
          read.range = [from, to]
          return q
        },
        then: (resolve: (v: unknown) => unknown) => {
          db.reads.push(read)
          if (db.failOnRead === db.reads.length) {
            return resolve({ data: null, error: new Error('the database went away') })
          }
          // No order asked for means no order promised: hand the rows back
          // newest first, which is as allowed as any other.
          const sorted = [...rows].sort((a, b) => {
            for (const key of read.order) {
              const [column, direction] = key.split(' ') as [keyof Rollup, string]
              const cmp = String(a[column]).localeCompare(String(b[column]))
              if (cmp !== 0) return direction === 'asc' ? cmp : -cmp
            }
            return read.order.length === 0 ? b.day.localeCompare(a.day) : 0
          })
          const [from, to] = read.range ?? [0, Number.MAX_SAFE_INTEGER]
          const kept = sorted.slice(from, Math.min(to + 1, from + db.maxRows))
          read.returned = kept.length
          return resolve({
            data: kept.map((row) =>
              Object.fromEntries(columns.map((c) => [c, row[c as keyof Rollup]])),
            ),
            error: null,
          })
        },
      }
      return q
    },
  }),
}))

import {
  HEATMAP_DAYS,
  ROLLUP_PAGE_SIZE,
  getStatusPage,
  rollupWindow,
} from '@/lib/db/status-page'

const DAY_MS = 24 * 60 * 60 * 1000

/** `days` rollups for each of `monitors` monitors, ending on `lastDay`. */
function history(monitors: number, days: number, lastDay: string, orgId = 'org-1'): Rollup[] {
  const end = Date.parse(`${lastDay}T00:00:00Z`)
  const rows: Rollup[] = []
  for (let m = 1; m <= monitors; m++) {
    for (let d = 0; d < days; d++) {
      rows.push({
        org_id: orgId,
        monitor_id: `mon-${String(m).padStart(2, '0')}`,
        day: new Date(end - d * DAY_MS).toISOString().slice(0, 10),
        // Older days are worse, so losing or gaining a day moves the figure.
        uptime_percent: d < 30 ? 100 : 50,
        check_count: 288,
      })
    }
  }
  return rows
}

const reads = () => db.reads as RollupRead[]

beforeEach(() => {
  vi.useFakeTimers()
  db.rollups = []
  db.reads = []
  db.maxRows = API_MAX_ROWS
  db.failOnRead = 0
})

afterEach(() => {
  vi.useRealTimers()
})

describe('rollupWindow', () => {
  it('is ninety calendar days ending today, for a fixed clock', () => {
    const w = rollupWindow(new Date('2026-12-27T15:30:00.000Z'))
    expect(HEATMAP_DAYS).toBe(90)
    expect(w.days).toHaveLength(HEATMAP_DAYS)
    expect(w.lastDay).toBe('2026-12-27')
    expect(w.firstDay).toBe('2026-09-29')
  })

  it('uses the UTC day at both edges of it', () => {
    expect(rollupWindow(new Date('2026-12-27T00:00:00.000Z')).lastDay).toBe('2026-12-27')
    expect(rollupWindow(new Date('2026-12-27T23:59:59.999Z')).lastDay).toBe('2026-12-27')
    expect(rollupWindow(new Date('2026-12-28T00:00:00.000Z')).firstDay).toBe('2026-09-30')
  })
})

describe('getStatusPage reads the whole window and only the window', () => {
  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-27T15:30:00.000Z'))
  })

  it('asks for the window by both of its days, in a total order, a page at a time', async () => {
    db.rollups = history(1, 120, '2026-12-27')

    const page = await getStatusPage('acme')

    expect(page!.window.firstDay).toBe('2026-09-29')
    expect(page!.window.lastDay).toBe('2026-12-27')
    for (const read of reads()) {
      expect(read.filters).toEqual(['org_id = org-1', 'day >= 2026-09-29', 'day <= 2026-12-27'])
      // The primary key, so no two rows tie and a page boundary cannot move.
      expect(read.order).toEqual(['day asc', 'monitor_id asc'])
    }
    expect(reads().map((r) => r.range)).toEqual([
      [0, ROLLUP_PAGE_SIZE - 1],
      [90, 90 + ROLLUP_PAGE_SIZE - 1],
    ])
    // 120 days of history, ninety of them in the window.
    expect(page!.rollups).toHaveLength(90)
    expect(page!.rollups.map((r) => r.day).sort()[0]).toBe('2026-09-29')
  })

  it('returns all 1,350 rows of fifteen monitors, which one read cannot', async () => {
    // Ninety one days each, so day ninety one is there to be wrongly included.
    db.rollups = history(15, 91, '2026-12-27')

    const page = await getStatusPage('acme')

    expect(page!.rollups).toHaveLength(15 * 90)
    expect(new Set(page!.rollups.map((r) => `${r.monitor_id}/${r.day}`)).size).toBe(1350)
    expect(page!.rollups.every((r) => r.day >= '2026-09-29' && r.day <= '2026-12-27')).toBe(true)
    // No read was longer than the API allows, and it took more than one.
    expect(reads().map((r) => r.returned)).toEqual([1000, 350, 0])
    // Every monitor has its full ninety days, the last one included.
    for (let m = 1; m <= 15; m++) {
      const id = `mon-${String(m).padStart(2, '0')}`
      expect(page!.rollups.filter((r) => r.monitor_id === id)).toHaveLength(90)
    }
  })

  it('is not cut short by a project whose row cap is lower than the page size', async () => {
    db.maxRows = 400
    db.rollups = history(15, 90, '2026-12-27')

    const page = await getStatusPage('acme')

    expect(page!.rollups).toHaveLength(1350)
    expect(reads().map((r) => r.returned)).toEqual([400, 400, 400, 150, 0])
  })

  it('leaves another organization out', async () => {
    db.rollups = [...history(2, 90, '2026-12-27'), ...history(3, 90, '2026-12-27', 'org-2')]
    const page = await getStatusPage('acme')
    expect(page!.rollups).toHaveLength(180)
  })

  it('throws when a later page fails, and does not render the part that arrived', async () => {
    db.rollups = history(15, 90, '2026-12-27')
    db.failOnRead = 2
    await expect(getStatusPage('acme')).rejects.toThrow('the database went away')
  })

  it('gives the page a figure that is the mean of exactly what its heatmap draws', async () => {
    db.rollups = history(15, 91, '2026-12-27')

    const page = await getStatusPage('acme')
    const mine = page!.rollups.filter((r) => r.monitor_id === 'mon-15')
    const { uptime, cells } = monitorUptimeView(mine, page!.window)

    // Ninety cells, every one filled, and the figure is their weighted mean:
    // thirty days at 100 and sixty at 50.
    expect(cells).toHaveLength(90)
    expect(cells.every((c) => c.uptime !== null)).toBe(true)
    expect(uptime).toBeCloseTo((30 * 100 + 60 * 50) / 90, 10)
    expect(uptime).toBe(
      aggregateUptime(cells.map((c) => ({ uptime_percent: c.uptime!, check_count: 288 }))),
    )
    // The rows handed to the page are the rows behind the cells: nothing the
    // figure could count that the heatmap does not show.
    expect(mine.map((r) => r.day).sort()).toEqual(cells.map((c) => c.day))
  })
})
