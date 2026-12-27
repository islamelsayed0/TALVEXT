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

/**
 * The calendar day an instant falls on in a zone, as "2026-12-26". The keys
 * sort the way the days do, so two of them can be compared as text.
 */
function dayKeys(timeZone: string): (ms: number) => string {
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  return (ms) => {
    const parts = format.formatToParts(new Date(ms))
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${get('year')}-${get('month')}-${get('day')}`
  }
}

/**
 * Tickets counted by state, with how many were resolved today.
 *
 * "Today" is the day in `timeZone`. A page that writes its dates on the
 * organization's clock passes that zone, so the count and the rows agree: at
 * 8 PM in New York a ticket resolved at 6:30 PM was resolved today, though
 * UTC is already on tomorrow. Left out, the day is the UTC day, which is
 * what the callers that pass no zone have always had.
 */
export function summarizeTickets(
  tickets: Array<{ status: string; resolved_at: string | null }>,
  nowMs: number,
  timeZone = 'UTC',
): TicketCounts {
  const dayOf = dayKeys(timeZone)
  const today = dayOf(nowMs)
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
    if (t.status === 'resolved' && t.resolved_at) {
      const at = Date.parse(t.resolved_at)
      // An unreadable date is no day at all, so it is not today.
      if (Number.isFinite(at) && dayOf(at) >= today) counts.resolvedToday++
    }
  }
  return counts
}
