/**
 * Pure helpers the dashboard pages share, kept apart from the server
 * components so a test can exercise them without a database. They were written
 * for the first Overview; the dashboard home has its own logic in
 * ../_home/lib.ts, and what is left here is what the other pages import.
 * Nothing here invents a value: every function maps data the calling page
 * already fetched.
 */

/** Join names the way the sentence reads: "A", "A and B", "A, B and C". */
export function joinNames(names: string[]): string {
  if (names.length === 0) return ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

export function ticketSource(t: {
  incident_id: string | null
  conversation_id: string | null
}): string {
  if (t.incident_id) return 'From incident'
  if (t.conversation_id) return 'From chat'
  return 'Manual'
}

export type TicketCounts = {
  open: number
  inProgress: number
  resolvedToday: number
  /** Withdrawn by the person who asked. Replaces the retired closed count
   * (migration 019); a canceled ticket is finished, not failed. */
  canceled: number
}

function startOfUtcDay(nowMs: number): number {
  const d = new Date(nowMs)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

export function summarizeTickets(
  tickets: Array<{ status: string; resolved_at: string | null }>,
  nowMs: number,
): TicketCounts {
  const dayStart = startOfUtcDay(nowMs)
  const counts: TicketCounts = {
    open: 0,
    inProgress: 0,
    resolvedToday: 0,
    canceled: 0,
  }
  for (const t of tickets) {
    if (t.status === 'open') counts.open++
    else if (t.status === 'in_progress') counts.inProgress++
    else if (t.status === 'canceled') counts.canceled++
    if (
      t.status === 'resolved' &&
      t.resolved_at &&
      Date.parse(t.resolved_at) >= dayStart
    ) {
      counts.resolvedToday++
    }
  }
  return counts
}

/** A check outcome mapped to a bar kind for the uptime strip. */
export function barKind(status: string): 'up' | 'down' | 'pending' {
  if (status === 'up') return 'up'
  if (status === 'down') return 'down'
  return 'pending'
}

/** Compact relative age: 8s, 14m, 2h, 6d. */
export function shortAge(iso: string, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.floor(h / 24)}d`
}

/** SVG path pair for the sparkline, or null when there is too little history
 * to draw a line (the caller then shows an honest empty state). */
export function sparklineGeometry(
  points: number[],
  w = 200,
  h = 40,
): { line: string; area: string } | null {
  if (points.length < 2) return null
  const max = Math.max(...points)
  const min = Math.min(...points)
  const range = max - min || 1
  const coords = points.map((p, i) => [
    (i / (points.length - 1)) * w,
    h - 3 - ((p - min) / range) * (h - 8),
  ])
  const line =
    'M' + coords.map((c) => `${c[0].toFixed(1)},${c[1].toFixed(1)}`).join(' L')
  return { line, area: `${line} L${w},${h} L0,${h} Z` }
}
