import { clockLabel, dayOrClockLabel, sinceLabel } from '../_home/lib'

/**
 * When something happened to a ticket, in words, on the organization's own
 * clock. One file, so the list and the ticket it opens can never tell the
 * time two ways: the list once said "Today, 9:30 AM" beside a page that said
 * "14:30 UTC" for the same moment.
 *
 * All three are built from the labels the dashboard home's table uses.
 */

/** A cell of a list: "Today, 9:30 AM", or "Dec 22" for any other day. */
export function ticketWhen(iso: string, nowMs: number, timeZone: string): string {
  return sinceLabel({ kind: 'ticket', since: iso }, nowMs, timeZone)
}

/** The day and the time of day apart, and whether the day is today. */
function parts(iso: string, nowMs: number, timeZone: string) {
  const clock = clockLabel(iso, timeZone)
  const day = dayOrClockLabel(iso, nowMs, timeZone)
  return { today: day === clock, day, clock }
}

/**
 * The same moment on the ticket's own page, where a conversation needs the
 * time of day on every line: "Today, 9:30 AM" exactly as the list has it,
 * and "Dec 22, 10:00 AM" for any other day.
 */
export function ticketMoment(iso: string, nowMs: number, timeZone: string): string {
  const { today, day, clock } = parts(iso, nowMs, timeZone)
  return today ? ticketWhen(iso, nowMs, timeZone) : `${day}, ${clock}`
}

/** The form that sits inside a sentence: "today at 9:30 AM", "Dec 22 at
 * 10:00 AM". */
export function ticketMomentInline(
  iso: string,
  nowMs: number,
  timeZone: string,
): string {
  const { today, day, clock } = parts(iso, nowMs, timeZone)
  return today ? `today at ${clock}` : `${day} at ${clock}`
}

/** Whether a moment was today on that clock, for "on Dec 22" against "today". */
export function isToday(iso: string, nowMs: number, timeZone: string): boolean {
  return parts(iso, nowMs, timeZone).today
}
