/**
 * Pure view logic for the public status page (BRD F9). No database, no React,
 * no environment: everything here is a deterministic transform of already
 * fetched data, so it is unit tested directly and reused by the page and the
 * settings validation. Slug rules mirror the check constraint in migration 011
 * exactly, so the form and the database agree.
 */

/** A monitor's stored status; null before its first check. */
export type PublicStatus = 'up' | 'down' | null

/** One daily uptime rollup, the two columns the heatmap needs. */
export type StatusRollup = { day: string; uptime_percent: number }

/**
 * Slug rules, identical to organizations_status_page_slug_format in migration
 * 011: lowercase letters and digits in segments joined by single hyphens, no
 * leading or trailing hyphen, 3 to 63 characters. Hyphens are allowed here
 * because a slug is a route path, exempt from the prose hyphen rule.
 */
const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/

export function isValidStatusSlug(slug: string): boolean {
  return slug.length >= 3 && slug.length <= 63 && SLUG_PATTERN.test(slug)
}

/**
 * Whether a looked up status page is shown to the public. An unknown slug and
 * a disabled page come back as null. An organization with no monitors comes
 * back as a real row, and is still not public: there is nothing to show. The
 * page, its tab title and its link preview all ask this one question, so none
 * of them can name an organization whose page answers 404.
 */
export function isPublicStatusPage<T extends { monitors: readonly unknown[] }>(
  page: T | null,
): page is T {
  return page !== null && page.monitors.length > 0
}

export type OverallState = {
  operational: boolean
  downCount: number
  total: number
  label: string
}

/**
 * The one line summary at the top of the page, derived from current monitor
 * status. A monitor with a null status (never checked) does not count as down.
 */
export function deriveOverallState(
  monitors: ReadonlyArray<{ last_status: PublicStatus }>,
): OverallState {
  const total = monitors.length
  const downCount = monitors.filter((m) => m.last_status === 'down').length
  const operational = downCount === 0
  const label =
    total === 0
      ? 'No monitors yet'
      : operational
        ? 'All systems operational'
        : `${downCount} ${downCount === 1 ? 'monitor' : 'monitors'} down`
  return { operational, downCount, total, label }
}

/** Uptime percent as a compact label: 100 becomes "100%", 99.5 stays "99.5%". */
export function formatUptime(percent: number): string {
  return `${parseFloat(percent.toFixed(2))}%`
}

/**
 * A monitor's uptime across its rollups, weighted by how many checks each day
 * held so a sparse day does not swing the number. Null when there is no data.
 */
export function aggregateUptime(
  rollups: ReadonlyArray<{ uptime_percent: number; check_count: number }>,
): number | null {
  if (rollups.length === 0) return null
  let weighted = 0
  let checks = 0
  for (const r of rollups) {
    weighted += r.uptime_percent * r.check_count
    checks += r.check_count
  }
  if (checks === 0) return null
  return weighted / checks
}

export type HeatmapTone = 'up' | 'partial' | 'down' | 'none'

/** One day's rollup to a heatmap color bucket. No rollup for a day is 'none'. */
export function heatmapTone(uptimePercent: number | null): HeatmapTone {
  if (uptimePercent === null) return 'none'
  if (uptimePercent >= 99.99) return 'up'
  if (uptimePercent >= 95) return 'partial'
  return 'down'
}

/**
 * The last `count` UTC day strings (YYYY-MM-DD) ending at and including
 * `referenceDay`, oldest first. Deterministic given the reference day.
 */
export function lastDays(referenceDay: string, count: number): string[] {
  const end = new Date(`${referenceDay}T00:00:00Z`)
  const days: string[] = []
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(end)
    d.setUTCDate(d.getUTCDate() - i)
    days.push(d.toISOString().slice(0, 10))
  }
  return days
}

/**
 * The days the public page reports on: `count` UTC days ending at and
 * including the reference day. The page's query is bounded by firstDay and
 * lastDay, its heatmap draws one cell per entry of days, and its headline
 * figure is worked out from the rows behind those same cells, so the three
 * cannot describe different spans.
 */
export type UptimeWindow = { firstDay: string; lastDay: string; days: string[] }

export function uptimeWindow(referenceDay: string, count: number): UptimeWindow {
  const days = lastDays(referenceDay, count)
  return { firstDay: days[0], lastDay: days[days.length - 1], days }
}

export type HeatmapCell = { day: string; uptime: number | null; tone: HeatmapTone }

/**
 * One monitor's card: the heatmap and the uptime figure printed above it,
 * from the same rows.
 *
 * A rollup counts toward the figure only if it fills a cell. The two used to
 * be worked out apart, the figure from every row the query returned and the
 * heatmap from the days it drew, so a row outside the drawn days moved a
 * number whose picture did not show it.
 */
export function monitorUptimeView(
  rollups: ReadonlyArray<StatusRollup & { check_count: number }>,
  window: UptimeWindow,
): { uptime: number | null; cells: HeatmapCell[] } {
  const byDay = new Map(rollups.map((r) => [r.day, r]))
  const shown: (StatusRollup & { check_count: number })[] = []
  const cells = window.days.map((day): HeatmapCell => {
    const rollup = byDay.get(day)
    if (!rollup) return { day, uptime: null, tone: 'none' }
    shown.push(rollup)
    return { day, uptime: rollup.uptime_percent, tone: heatmapTone(rollup.uptime_percent) }
  })
  return { uptime: aggregateUptime(shown), cells }
}

/** Builds the `count` day heatmap for one monitor from its rollups. */
export function buildHeatmap(
  rollups: ReadonlyArray<StatusRollup>,
  referenceDay: string,
  count = 90,
): HeatmapCell[] {
  const byDay = new Map(rollups.map((r) => [r.day, r.uptime_percent]))
  return lastDays(referenceDay, count).map((day) => {
    const uptime = byDay.get(day) ?? null
    return { day, uptime, tone: heatmapTone(uptime) }
  })
}
