import { zonedWallClock } from '@/lib/db/usage'

import { joinNames, ticketSource } from '../_overview/lib'

/**
 * Pure Today logic. Today answers one question for the IT person: does
 * anything need me? Everything here maps rows the page already fetched, so the
 * answer is deterministic and a test can pin it without a database.
 *
 * The standing rule from the Overview carries over unchanged: nothing invents
 * a value. Where the honest answer is "we do not know" (monitoring has not
 * run) or "at least this many" (the list was cut off), the copy says that
 * instead of a confident number.
 */

export type NeedsYouItem =
  | {
      kind: 'incident'
      id: string
      title: string
      /** When the outage began. */
      since: string
      /** Tickets raised for this outage that are not finished. They are part
       * of this row, not rows of their own. */
      linkedTickets: number
      reopenCount: number
    }
  | {
      kind: 'ticket'
      id: string
      title: string
      /** When the request was made. */
      since: string
      source: string
      /** What the person wrote, as they wrote it. */
      description: string
      /** The user id of whoever asked, for the page to turn into a name. */
      submittedBy: string
    }

/**
 * The one list. Outages first, newest first, because a system that is down
 * outranks a request. Then requests nobody has picked up, longest waiting
 * first, because the person who has waited two days is owed the next look.
 *
 * A ticket raised for an outage that is still open says the same thing as the
 * outage, so it folds into that row. Once the outage resolves the ticket
 * stands on its own again: the system is back but somebody still asked for
 * something.
 */
export function buildNeedsYou(input: {
  openIncidents: Array<{
    id: string
    monitorName: string
    opened_at: string
    reopenCount: number
  }>
  tickets: Array<{
    id: string
    title: string
    description: string
    submitted_by: string
    status: string
    created_at: string
    incident_id: string | null
    conversation_id: string | null
  }>
}): NeedsYouItem[] {
  const openIds = new Set(input.openIncidents.map((i) => i.id))
  const linked = new Map<string, number>()
  const standalone: typeof input.tickets = []

  for (const t of input.tickets) {
    const unfinished = t.status === 'open' || t.status === 'in_progress'
    if (unfinished && t.incident_id && openIds.has(t.incident_id)) {
      linked.set(t.incident_id, (linked.get(t.incident_id) ?? 0) + 1)
      continue
    }
    if (t.status === 'open') standalone.push(t)
  }

  const incidents: NeedsYouItem[] = [...input.openIncidents]
    .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))
    .map((i) => ({
      kind: 'incident',
      id: i.id,
      title: i.monitorName,
      since: i.opened_at,
      linkedTickets: linked.get(i.id) ?? 0,
      reopenCount: i.reopenCount,
    }))

  const tickets: NeedsYouItem[] = standalone
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .map((t) => ({
      kind: 'ticket',
      id: t.id,
      title: t.title,
      since: t.created_at,
      source: ticketSource(t),
      description: t.description,
      submittedBy: t.submitted_by,
    }))

  return [...incidents, ...tickets]
}

/**
 * Tickets somebody has already picked up. One that buildNeedsYou folded into
 * an open outage row is left out, because that row has already counted it and
 * the screen must not say the same thing twice.
 */
export function inProgressCount(input: {
  tickets: Array<{ status: string; incident_id: string | null }>
  openIncidentIds: string[]
}): number {
  const openIds = new Set(input.openIncidentIds)
  return input.tickets.filter(
    (t) =>
      t.status === 'in_progress' &&
      !(t.incident_id && openIds.has(t.incident_id)),
  ).length
}

export type HandledItem = {
  id: string
  title: string
  /** How long the system was down before it came back. */
  durationMs: number
  /** When it came back. */
  at: string
}

function dayKey(ms: number, timeZone: string): string {
  const w = zonedWallClock(ms, timeZone)
  return `${w.year}-${w.month}-${w.day}`
}

/**
 * What recovered today with nobody acting. Incidents are opened and resolved
 * only by the monitoring sweep, so every resolved incident is one of these.
 *
 * "Today" is the organization's own day. A recovery at 11:50 PM last night is
 * already today in UTC, and counting it would put yesterday's news under
 * today's heading for everyone west of Greenwich.
 *
 * The data layer returns only its most recent resolved incidents. When that
 * page is full and every row on it is from today, there may be more today that
 * were not fetched, so the count is a floor and `capped` says so.
 */
export function buildHandledToday(input: {
  resolvedIncidents: Array<{
    id: string
    monitorName: string
    opened_at: string
    resolved_at: string | null
  }>
  nowMs: number
  timeZone: string
  fetchLimit: number
}): { items: HandledItem[]; capped: boolean } {
  const today = dayKey(input.nowMs, input.timeZone)
  const items: HandledItem[] = []
  for (const r of input.resolvedIncidents) {
    if (!r.resolved_at) continue
    const resolvedMs = Date.parse(r.resolved_at)
    if (dayKey(resolvedMs, input.timeZone) !== today) continue
    items.push({
      id: r.id,
      title: r.monitorName,
      durationMs: Math.max(0, resolvedMs - Date.parse(r.opened_at)),
      at: r.resolved_at,
    })
  }
  items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const capped =
    input.resolvedIncidents.length >= input.fetchLimit &&
    items.length === input.resolvedIncidents.length
  return { items, capped }
}

/**
 * Monitors whose last check failed while no incident is open for them. An
 * incident opens on the second failure in a row, so this is the gap between
 * the first failure and the confirmation. It does not need the IT person yet,
 * but it is also not calm, and the headline must not say that it is.
 */
export function unconfirmedDown(input: {
  monitors: Array<{ id: string; name: string; status: string }>
  openIncidentMonitorIds: string[]
}): string[] {
  const withIncident = new Set(input.openIncidentMonitorIds)
  return input.monitors
    .filter((m) => m.status === 'down' && !withIncident.has(m.id))
    .map((m) => m.name)
}

/**
 * The line under a monitor that failed one check. It promises a recheck only
 * while monitoring is running: when the sweep has stopped, nothing is being
 * rechecked, and saying so would be the same false comfort the stale headline
 * exists to prevent.
 */
export function watchingDetail(sweepStale: boolean): string {
  return sweepStale
    ? 'Failed the last check before monitoring stopped.'
    : 'Failed the last check. Talvext is checking again.'
}

export type TodayHeadline = {
  tone: 'unknown' | 'calm' | 'watching' | 'needs'
  title: string
  /** The word the headline turns on, always a piece of the title, or null
   * when the headline makes no claim worth lighting up. */
  accent: string | null
  subtitle: string
}

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
]

/** Small counts as words, the way a person would say them; digits from ten. */
function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n)
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

const STALE_SUBTITLE =
  'Monitoring has not run recently, so these numbers are stale. Nothing here reflects the last few minutes.'

/**
 * The headline. The order of the branches is the point.
 *
 * Staleness comes first and suppresses everything, which is the lesson of a
 * real outage: when the sweep stopped, every monitor kept its last status of
 * up, and the old Overview went on saying all systems were operational for
 * hours. A claim computed from data that stopped updating is not a weaker
 * claim, it is a false one.
 *
 * Work in progress never counts as needing you. It is already somebody's.
 *
 * The unknown tone covers both "monitoring has stopped" and "there is nothing
 * to monitor": in neither case can the page vouch for any system.
 */
export function todayHeadline(input: {
  down: number
  waiting: number
  inProgress: number
  handled: number
  handledCapped: boolean
  watching: string[]
  /** How many monitors the organization has at all. */
  monitors: number
  sweepStale: boolean
}): TodayHeadline {
  if (input.sweepStale) {
    return {
      tone: 'unknown',
      title: 'System health is unknown',
      accent: null,
      subtitle: STALE_SUBTITLE,
    }
  }

  // "At least" when the list was cut off: the count is a floor, not a total.
  const handledCount = input.handledCapped
    ? `at least ${input.handled}`
    : countWord(input.handled)
  const ownWord = input.handled === 1 ? 'its' : 'their'

  const needs = input.down + input.waiting
  if (needs > 0) {
    const parts: string[] = []
    if (input.down > 0) {
      parts.push(
        `${countWord(input.down)} ${input.down === 1 ? 'system is' : 'systems are'} down`,
      )
    }
    if (input.waiting > 0) {
      parts.push(
        `${countWord(input.waiting)} ${input.waiting === 1 ? 'request is' : 'requests are'} waiting`,
      )
    }
    const handled =
      input.handled > 0
        ? ` ${capitalize(handledCount)} more came back on ${ownWord} own today.`
        : ''
    const count = capitalize(countWord(needs))
    return {
      tone: 'needs',
      title: `${count} ${needs === 1 ? 'needs' : 'need'} you`,
      accent: count,
      subtitle: `${capitalize(parts.join(' and '))}.${handled}`,
    }
  }

  if (input.watching.length > 0) {
    const many = input.watching.length > 1
    return {
      tone: 'watching',
      title: 'Nothing needs you yet',
      accent: null,
      subtitle: `${joinNames(input.watching)} failed ${many ? 'their' : 'its'} last check. Talvext is checking again.`,
    }
  }

  // With nothing watched, "All calm" would be a claim about systems nobody is
  // checking. Tickets have been ruled out above, so that half is still true.
  if (input.monitors === 0) {
    return {
      tone: 'unknown',
      title: 'Nothing to watch yet',
      accent: null,
      subtitle: 'Nobody is waiting. Add a monitor to get started.',
    }
  }

  return {
    tone: 'calm',
    title: 'All calm',
    accent: 'calm',
    subtitle: `Nothing is down and nobody is waiting.${
      input.handled > 0
        ? ` ${capitalize(handledCount)} came back on ${ownWord} own today.`
        : ''
    }`,
  }
}

/** Time of day on the organization clock: "8:56 AM". Deterministic given the
 * zone, so a server component can render it without hydration drift. */
export function clockLabel(iso: string, timeZone: string): string {
  return (
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    })
      .format(new Date(iso))
      // Some ICU versions put a narrow no break space before AM and PM.
      .replace(/\u202f/g, ' ')
  )
}

/**
 * When something started, as a person would say it: the time of day when it
 * was today, the date when it was not. Both on the organization clock.
 */
export function dayOrClockLabel(
  iso: string,
  nowMs: number,
  timeZone: string,
): string {
  const ms = Date.parse(iso)
  if (dayKey(ms, timeZone) === dayKey(nowMs, timeZone)) {
    return clockLabel(iso, timeZone)
  }
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
  }).format(new Date(ms))
}

/** A span of time in words, one unit, rounded down: "14 minutes", "2 days". */
export function spanWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (minutes < 60) return unit(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return unit(hours, 'hour')
  return unit(Math.floor(hours / 24), 'day')
}

/** The body of an outage card: how long, and what came with it. */
export function incidentSentence(
  item: { since: string; linkedTickets: number; reopenCount: number },
  nowMs: number,
): string {
  const parts = [
    `It has been down for ${spanWords(Math.max(0, nowMs - Date.parse(item.since)))}.`,
  ]
  if (item.linkedTickets > 0) {
    parts.push(
      item.linkedTickets === 1
        ? 'One ticket was raised for it.'
        : `${capitalize(countWord(item.linkedTickets))} tickets were raised for it.`,
    )
  }
  if (item.reopenCount > 0) {
    const times =
      item.reopenCount === 1
        ? 'once'
        : item.reopenCount === 2
          ? 'twice'
          : `${item.reopenCount} times`
    parts.push(`It came back and went down again ${times}.`)
  }
  return parts.join(' ')
}

/**
 * Where a request came from and when: "Dana Reyes asked in chat at 9:30 AM."
 * Without a name it says only what it knows. A ticket raised from an outage
 * is about the outage, so it never leads with a person.
 */
export function ticketOrigin(
  source: string,
  since: string,
  nowMs: number,
  timeZone: string,
  who?: string,
): string {
  const label = dayOrClockLabel(since, nowMs, timeZone)
  const today = label === clockLabel(since, timeZone)
  const when = `${today ? 'at' : 'on'} ${label}`
  if (source === 'From incident') return `Raised from an outage ${when}.`
  const asked = who ? `${who} asked` : 'Asked'
  if (source === 'From chat') return `${asked} in chat ${when}.`
  return `${asked} ${when}.`
}

/** How a recovery went: "Came back after 6 minutes." */
export function handledSentence(durationMs: number): string {
  return durationMs < 60_000
    ? 'Came back within a minute.'
    : `Came back after ${spanWords(durationMs)}.`
}

/**
 * How fresh the picture is, said under the headline: "Checked 2 minutes ago."
 * Null when monitoring is stale or has never run, because then the headline
 * already says health is unknown and a freshness claim would contradict it.
 */
export function checkedLabel(
  freshness: { state: 'never' } | { state: 'fresh' | 'stale'; ageSeconds: number },
): string | null {
  if (freshness.state !== 'fresh') return null
  const minutes = Math.floor(freshness.ageSeconds / 60)
  if (minutes < 1) return 'Checked just now.'
  return `Checked ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago.`
}

/** How many things get a pane of their own before the rest become a list. */
export const FEATURED_LIMIT = 4

/**
 * A pane each works for a handful. Past that a wall of panes hides the page,
 * so the first few keep their pane and the rest become rows, in the same
 * order. One leftover is given a pane instead: a list of one is not a list.
 */
export function splitNeedsYou(items: NeedsYouItem[]): {
  featured: NeedsYouItem[]
  rest: NeedsYouItem[]
} {
  if (items.length <= FEATURED_LIMIT + 1) return { featured: items, rest: [] }
  return {
    featured: items.slice(0, FEATURED_LIMIT),
    rest: items.slice(FEATURED_LIMIT),
  }
}
