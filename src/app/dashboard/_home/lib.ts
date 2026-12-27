import { isLowStock } from '@/lib/db/inventory'
import { zonedWallClock } from '@/lib/db/usage'
import { CLOUD_NAME, sourceLabel, type Cloud } from '@/lib/cloud/words'

import {
  dayLabel,
  formatMoney,
  headlineAmount,
  localDay,
  type PullState,
} from '../_costs/lib'
import { joinNames, ticketSource } from '../_overview/lib'

/**
 * Pure logic for the dashboard home. The page answers, in order: is anything
 * wrong, how much of each thing is there, and what needs a person. Everything
 * here maps rows the page already fetched, so the answer is deterministic and
 * a test can pin it without a database.
 *
 * Two kinds of number live on the page and they are kept apart on purpose.
 * The count strip holds plain counts, the same ones the page behind each cell
 * gives. The list under it is what needs a person, with a ticket raised for
 * an open outage folded into that outage's row, so the same problem is not
 * listed twice.
 *
 * The standing rule carries over unchanged: nothing invents a value. Where
 * the honest answer is "we do not know" (monitoring has not run) or "at least
 * this many" (the list was cut off), the copy says that instead of a
 * confident number.
 */

export type AttentionItem =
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
export function buildAttention(input: {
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
}): AttentionItem[] {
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

  const incidents: AttentionItem[] = [...input.openIncidents]
    .sort((a, b) => Date.parse(b.opened_at) - Date.parse(a.opened_at))
    .map((i) => ({
      kind: 'incident',
      id: i.id,
      title: i.monitorName,
      since: i.opened_at,
      linkedTickets: linked.get(i.id) ?? 0,
      reopenCount: i.reopenCount,
    }))

  const tickets: AttentionItem[] = standalone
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

function dayKey(ms: number, timeZone: string): string {
  const w = zonedWallClock(ms, timeZone)
  return `${w.year}-${w.month}-${w.day}`
}

/**
 * How many outages ended today. Incidents are opened and resolved only by the
 * monitoring sweep, so every resolved incident is a system that came back on
 * its own.
 *
 * "Today" is the organization's own day. A recovery at 11:50 PM last night is
 * already today in UTC, and counting it would put yesterday's news under
 * today's heading for everyone west of Greenwich.
 *
 * The data layer returns only its most recent resolved incidents. When that
 * page is full and every row on it is from today, there may be more today that
 * were not fetched, so the count is a floor and `capped` says so.
 */
export function recoveredToday(input: {
  resolvedIncidents: Array<{ resolved_at: string | null }>
  nowMs: number
  timeZone: string
  fetchLimit: number
}): { count: number; capped: boolean } {
  const today = dayKey(input.nowMs, input.timeZone)
  const count = input.resolvedIncidents.filter(
    (r) =>
      r.resolved_at !== null &&
      dayKey(Date.parse(r.resolved_at), input.timeZone) === today,
  ).length
  const capped =
    input.resolvedIncidents.length >= input.fetchLimit &&
    count === input.resolvedIncidents.length
  return { count, capped }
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

/** The state of a system. The same four the Systems page has. */
export type SystemStatus = 'up' | 'down' | 'pending' | 'paused'

/** How many systems are in each state. */
export type SystemCounts = Record<SystemStatus, number>

export function countSystems(statuses: SystemStatus[]): SystemCounts {
  const counts: SystemCounts = { up: 0, down: 0, pending: 0, paused: 0 }
  for (const status of statuses) counts[status]++
  return counts
}

/**
 * Where the systems stand, in a sentence built from every count. It claims
 * only what the checks support. A system that has never been checked, or one
 * that is paused and so is not being checked, is said as that: neither is
 * evidence that anything is up, so neither is ever folded into an all clear.
 * "All are up" is said only when every system answered its last check.
 *
 * `say` writes a count: digits on the Systems page, words on the dashboard.
 */
export function systemsSentence(
  counts: SystemCounts,
  say: (n: number) => string = String,
): string {
  const { up, down, pending, paused } = counts
  const total = up + down + pending + paused
  if (total === 0) return 'Talvext is not watching any systems yet.'
  if (total === 1) {
    if (down === 1) return 'Your one system is down.'
    if (up === 1) return 'Your one system is up.'
    if (pending === 1) return 'Your one system has not been checked yet.'
    return 'Your one system is paused, so it is not being checked.'
  }
  if (down === total) return `All ${say(total)} systems are down.`
  if (up === total) return `All ${say(total)} systems are up.`
  if (pending === total) {
    return `None of your ${say(total)} systems have been checked yet.`
  }
  if (paused === total) {
    return `All ${say(total)} systems are paused, so none are being checked.`
  }

  const unchecked = (subject: boolean) => {
    const one = pending === 1
    const verb = subject ? (one ? 'system has' : 'systems have') : one ? 'has' : 'have'
    return `${say(pending)} ${verb} not been checked yet`
  }
  const sentences: string[] = []
  if (down > 0) {
    sentences.push(
      `${say(down)} of ${say(total)} ${down === 1 ? 'systems is' : 'systems are'} down`,
    )
    if (pending > 0) sentences.push(unchecked(false))
  } else if (up > 0) {
    const lead = `${say(up)} ${up === 1 ? 'system is' : 'systems are'} up`
    sentences.push(pending > 0 ? `${lead} and ${unchecked(false)}` : lead)
  } else {
    sentences.push(unchecked(true))
  }
  if (paused > 0) {
    sentences.push(`${say(paused)} ${paused === 1 ? 'is' : 'are'} paused`)
  }
  return sentences.map((sentence) => `${capitalize(sentence)}.`).join(' ')
}

const STALE_SENTENCE =
  'Monitoring has not run recently, so these numbers are stale. Nothing here reflects the last few minutes.'

/**
 * The sentence under the greeting: what is wrong, or that nothing is. The
 * order of the branches is the point.
 *
 * Staleness comes first and suppresses everything, which is the lesson of a
 * real outage: when the sweep stopped, every monitor kept its last status of
 * up, and the old Overview went on saying all systems were operational for
 * hours. A claim computed from data that stopped updating is not a weaker
 * claim, it is a false one.
 *
 * `down` and `waiting` are the rows of the list below, not the strip's plain
 * counts, so the sentence and the list always agree. Work in progress never
 * counts: it is already somebody's.
 *
 * With no systems watched, "nothing is down" would be a claim about systems
 * nobody is checking, so the sentence says that instead. The same holds for
 * a system that has never been checked and for one that is paused: "nothing
 * is down" is said only when every system answered its last check, and
 * otherwise the sentence says what state the systems are in.
 */
export function statusSentence(input: {
  down: number
  waiting: number
  recovered: number
  recoveredCapped: boolean
  watching: string[]
  /** Every system the organization watches, counted by its state. */
  systems: SystemCounts
  sweepStale: boolean
}): string {
  if (input.sweepStale) return STALE_SENTENCE

  // "At least" when the list was cut off: the count is a floor, not a total.
  const recoveredCount = input.recoveredCapped
    ? `at least ${input.recovered}`
    : countWord(input.recovered)
  const ownWord = input.recovered === 1 ? 'its' : 'their'

  if (input.down + input.waiting > 0) {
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
    const recovered =
      input.recovered > 0
        ? ` ${capitalize(recoveredCount)} more came back on ${ownWord} own today.`
        : ''
    return `${capitalize(parts.join(' and '))}.${recovered}`
  }

  if (input.watching.length > 0) {
    const many = input.watching.length > 1
    return `${joinNames(input.watching)} failed ${many ? 'their' : 'its'} last check. Talvext is checking again.`
  }

  // Tickets have been ruled out above, so that half is still true.
  const { up, down, pending, paused } = input.systems
  const systems = up + down + pending + paused
  if (systems === 0) {
    return 'Nobody is waiting. No systems are being watched yet.'
  }

  const calm =
    up === systems
      ? 'Nothing is down and nobody is waiting.'
      : `Nobody is waiting. ${systemsSentence(input.systems, countWord)}`
  return `${calm}${
    input.recovered > 0
      ? ` ${capitalize(recoveredCount)} came back on ${ownWord} own today.`
      : ''
  }`
}

export function partOfDay(hour: number): 'morning' | 'afternoon' | 'evening' {
  if (hour < 12) return 'morning'
  if (hour < 18) return 'afternoon'
  return 'evening'
}

/**
 * The page's h1. The part of day is read on the organization's clock, not the
 * server's: at 2 PM in the office the server may already be in its evening.
 * Without a first name it greets nobody in particular.
 */
export function greeting(
  nowMs: number,
  timeZone: string,
  firstName: string | null,
): string {
  const part = partOfDay(zonedWallClock(nowMs, timeZone).hour)
  const name = firstName?.trim()
  return name ? `Good ${part}, ${name}` : `Good ${part}`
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

/**
 * How fresh the picture is, said after the sentence: "Checked 2 minutes ago."
 * Null when monitoring is stale or has never run, because then the sentence
 * already says the numbers are stale and a freshness claim would contradict
 * it.
 */
export function checkedLabel(
  freshness: { state: 'never' } | { state: 'fresh' | 'stale'; ageSeconds: number },
): string | null {
  if (freshness.state !== 'fresh') return null
  const minutes = Math.floor(freshness.ageSeconds / 60)
  if (minutes < 1) return 'Checked just now.'
  return `Checked ${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago.`
}


// ---------------------------------------------------------------------------
// The list: what needs a person.

/** Which rows the list shows. Anything else in the address means all. */
export type AttentionShow = 'all' | 'systems' | 'requests'

/** Reads the `show` search parameter. An unknown value is all, never an
 * error: a link somebody mistyped still opens the page. */
export function parseShow(raw: string | string[] | undefined): AttentionShow {
  return raw === 'systems' || raw === 'requests' ? raw : 'all'
}

export function filterAttention(
  items: AttentionItem[],
  show: AttentionShow,
): AttentionItem[] {
  if (show === 'systems') return items.filter((i) => i.kind === 'incident')
  if (show === 'requests') return items.filter((i) => i.kind === 'ticket')
  return items
}

export type AttentionTab = {
  key: AttentionShow
  label: string
  /** How many rows this tab holds, counted from the whole list, so a count
   * never changes with the tab that happens to be open. */
  count: number
  href: string
  current: boolean
}

/** The tabs over the list. Plain links, so they work with no script. */
export function attentionTabs(
  items: AttentionItem[],
  show: AttentionShow,
): AttentionTab[] {
  const tab = (key: AttentionShow, label: string): AttentionTab => ({
    key,
    label,
    count: filterAttention(items, key).length,
    href: key === 'all' ? '/dashboard' : `/dashboard?show=${key}`,
    current: key === show,
  })
  return [tab('all', 'All'), tab('systems', 'Systems'), tab('requests', 'Requests')]
}

/**
 * What the list says when it has no rows. When monitoring has stopped, an
 * empty list of systems is not good news, it is no news, and the words say
 * so. Requests do not depend on monitoring, so that tab is unaffected.
 */
export function attentionEmpty(show: AttentionShow, sweepStale: boolean): string {
  if (show === 'requests') return 'No requests are waiting.'
  if (sweepStale) {
    return show === 'systems'
      ? 'No outage is on record, but monitoring has not run recently, so this may be out of date.'
      : 'Nothing is listed, but monitoring has not run recently, so this may be out of date.'
  }
  // The systems rows are open outages, so that is all an empty list can
  // speak for. "No systems are down" would vouch for a system that has never
  // been checked, or one that is paused.
  return show === 'systems'
    ? 'No outages are open.'
    : 'Nothing needs your attention right now.'
}

/** Who a request is from when the name cannot be found. The same words the
 * ticket queue uses. */
export const UNKNOWN_REQUESTER = 'A member'

/** An outage is found by the checks Talvext runs, not reported by a person. */
export const FROM_CHECK = 'Automatic check'

/**
 * What came with an outage, beyond the fact that the system is down: tickets
 * raised for it, and whether it came back and fell over again. Null when
 * there is nothing to add.
 */
export function outageNote(item: {
  linkedTickets: number
  reopenCount: number
}): string | null {
  const parts: string[] = []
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
  return parts.length > 0 ? parts.join(' ') : null
}

/**
 * The Since cell. An outage says when it began and how long that has been,
 * because the length of an outage is the thing to know about it. A request
 * says when it was made: today with the time, any other day with the date.
 */
export function sinceLabel(
  item: Pick<AttentionItem, 'kind' | 'since'>,
  nowMs: number,
  timeZone: string,
): string {
  const label = dayOrClockLabel(item.since, nowMs, timeZone)
  if (item.kind === 'incident') {
    return `${label}, ${spanWords(Math.max(0, nowMs - Date.parse(item.since)))}`
  }
  const today = label === clockLabel(item.since, timeZone)
  return today ? `Today, ${label}` : label
}

/** One row of the list, as the words and the link the table shows. */
export type AttentionRow = {
  key: string
  href: string
  tone: 'down' | 'pending'
  /** The state in a word, shown beside the shape. */
  status: 'Down' | 'Waiting'
  title: string
  /** One quiet line under the title, or null. */
  note: string | null
  type: 'System' | 'Request'
  from: string
  since: string
  /** The same instant for a <time> element. */
  sinceIso: string
}

export function attentionRows(
  items: AttentionItem[],
  input: {
    /** Display names by user id, for whoever asked. A missing name is fine. */
    names: ReadonlyMap<string, string>
    nowMs: number
    timeZone: string
  },
): AttentionRow[] {
  return items.map((item) => {
    const since = sinceLabel(item, input.nowMs, input.timeZone)
    if (item.kind === 'incident') {
      return {
        key: `incident-${item.id}`,
        href: `/dashboard/incidents/${item.id}`,
        tone: 'down',
        status: 'Down',
        title: item.title,
        note: outageNote(item),
        type: 'System',
        from: FROM_CHECK,
        since,
        sinceIso: item.since,
      }
    }
    return {
      key: `ticket-${item.id}`,
      href: `/dashboard/tickets/${item.id}`,
      tone: 'pending',
      status: 'Waiting',
      title: item.title,
      note: item.description.trim() || null,
      type: 'Request',
      from: input.names.get(item.submittedBy) ?? UNKNOWN_REQUESTER,
      since,
      sinceIso: item.since,
    }
  })
}

// ---------------------------------------------------------------------------
// Systems: the recent checks strip, and the short table on the dashboard.

/** How many checks the strip has room for. The oldest sits against the left
 * edge, so a history shorter than this leaves its room on the right. */
export const STRIP_SLOTS = 40
/** The width of one mark and the step from one mark to the next, in pixels. */
export const STRIP_MARK = 3
export const STRIP_PITCH = 5
export const STRIP_WIDTH = STRIP_SLOTS * STRIP_PITCH - (STRIP_PITCH - STRIP_MARK)
/** The height of the response time line drawn under the strip. */
export const SPARK_HEIGHT = 12

/**
 * One mark of the strip. Each kind is drawn as its own shape, so the strip
 * reads with the color taken away: up is a tall mark, down a short one,
 * paused a flat line, and a check with any other outcome a hollow mark.
 */
export type CheckMark = 'up' | 'down' | 'unknown' | 'paused'

/**
 * The marks for a system's recent checks, oldest first. A paused system is
 * not being checked, so every mark it has is drawn as paused: what it
 * answered before it was paused says nothing about now.
 */
export function checkMarks(
  checks: Array<{ status: string }>,
  paused: boolean,
): CheckMark[] {
  return checks.slice(-STRIP_SLOTS).map((c) => {
    if (paused) return 'paused'
    if (c.status === 'up') return 'up'
    if (c.status === 'down') return 'down'
    return 'unknown'
  })
}

/**
 * The strip in words, for a reader who cannot see it. Built from the same
 * checks the marks are, so the two can never disagree. "Answered" is a check
 * that came back up; anything else did not.
 */
export function checksWords(
  checks: Array<{ status: string }>,
  paused: boolean,
): string {
  if (paused) return 'Paused, so it is not being checked.'
  const recent = checks.slice(-STRIP_SLOTS)
  const total = recent.length
  if (total === 0) return 'No checks yet.'
  const answered = recent.filter((c) => c.status === 'up').length
  if (total === 1) {
    return answered === 1
      ? 'The one recent check answered.'
      : 'The one recent check failed.'
  }
  if (answered === total) return `All ${total} recent checks answered.`
  const count =
    answered === 0
      ? `None of the ${total} recent checks answered.`
      : `${answered} of ${total} recent checks answered.`
  // Where the failures are matters as much as how many: one at the end means
  // the system is failing now.
  const latestFailed = recent[total - 1].status !== 'up'
  return latestFailed && answered > 0 ? `${count} The latest one failed.` : count
}

/**
 * The response time line under the strip, as an SVG path. Each value sits
 * under its own mark, counted from the left edge as the marks are, so the
 * line and the strip share one clock. A check with
 * no response time (it never connected) breaks the line instead of being
 * drawn through. Null below two timed checks: one point is not a line.
 */
export function latencyPath(values: Array<number | null>): string | null {
  const recent = values.slice(-STRIP_SLOTS)
  const timed = recent.filter((v): v is number => v !== null)
  if (timed.length < 2) return null
  const min = Math.min(...timed)
  const max = Math.max(...timed)
  const x = (i: number) => i * STRIP_PITCH + STRIP_MARK / 2
  // A flat history is a line through the middle, not one along the floor.
  const y = (v: number) =>
    max === min
      ? SPARK_HEIGHT / 2
      : SPARK_HEIGHT - 2 - ((v - min) / (max - min)) * (SPARK_HEIGHT - 4)

  const runs: Array<Array<[number, number]>> = []
  let run: Array<[number, number]> = []
  recent.forEach((v, i) => {
    if (v === null) {
      if (run.length > 0) runs.push(run)
      run = []
      return
    }
    run.push([x(i), y(v)])
  })
  if (run.length > 0) runs.push(run)

  const at = ([px, py]: [number, number]) => `${px.toFixed(1)},${py.toFixed(1)}`
  return runs
    .map((points) => {
      // A timed check alone between two failures is still shown, as a dash.
      if (points.length === 1) {
        const [px, py] = points[0]
        return `M${at([px - 1, py])} L${at([px + 1, py])}`
      }
      return `M${points.map(at).join(' L')}`
    })
    .join(' ')
}

/** Each state in a word, as the Systems page says it. */
export const SYSTEM_WORD: Record<SystemStatus, string> = {
  up: 'Up',
  down: 'Down',
  pending: 'Pending',
  paused: 'Paused',
}

/** Uptime when there is no history to work it out from. */
export const NO_UPTIME = 'Nothing yet'

/** "99.95%", or words when there is nothing to report. */
export function uptimeWords(percent: number | null): string {
  return percent === null ? NO_UPTIME : `${percent.toFixed(2)}%`
}

/** How many systems the dashboard lists before pointing at the full page. */
export const SYSTEMS_SHOWN = 5

/** One system, as the words and the marks its row shows. */
export type SystemRow = {
  id: string
  href: string
  name: string
  status: SystemStatus
  /** The state in a word, shown beside the shape. */
  word: string
  marks: CheckMark[]
  /** The strip in words. */
  checks: string
  /** Response times under the marks, or empty for a paused system. */
  latency: Array<number | null>
  /** Uptime over the last 30 days. */
  uptime: string
}

export type SystemsOverview = {
  rows: SystemRow[]
  /** Systems past the ones shown. */
  more: number
}

// What is wrong comes first. Pending sits above up because a system nobody
// has checked yet is a question, and up is an answer.
const SYSTEM_ORDER: Record<SystemStatus, number> = {
  down: 0,
  pending: 1,
  up: 2,
  paused: 3,
}

/**
 * Systems in the order a person wants them: the ones that are down first.
 * Within a state they keep the order they arrived in, which is by name.
 */
export function sortSystems<T extends { status: SystemStatus }>(systems: T[]): T[] {
  return systems
    .map((system, index) => ({ system, index }))
    .sort(
      (a, b) =>
        SYSTEM_ORDER[a.system.status] - SYSTEM_ORDER[b.system.status] ||
        a.index - b.index,
    )
    .map(({ system }) => system)
}

/**
 * The first few systems for the dashboard, the ones that are down first.
 * Null with no systems: the page offers the way to add one instead of an
 * empty table.
 */
export function systemsOverview(
  systems: Array<{
    id: string
    name: string
    status: SystemStatus
    uptimePercent30d: number | null
    recentChecks: Array<{ status: string; responseMs: number | null }>
  }>,
  shown: number = SYSTEMS_SHOWN,
): SystemsOverview | null {
  if (systems.length === 0) return null
  return {
    rows: sortSystems(systems).slice(0, shown).map((s) => {
      const paused = s.status === 'paused'
      return {
        id: s.id,
        href: `/dashboard/monitors/${s.id}`,
        name: s.name,
        status: s.status,
        word: SYSTEM_WORD[s.status],
        marks: checkMarks(s.recentChecks, paused),
        checks: checksWords(s.recentChecks, paused),
        latency: paused ? [] : s.recentChecks.map((c) => c.responseMs),
        uptime: uptimeWords(s.uptimePercent30d),
      }
    }),
    more: Math.max(0, systems.length - shown),
  }
}

/** The line under the systems table when it does not show everything. */
export function moreSystemsSentence(more: number): string | null {
  if (more <= 0) return null
  return more === 1
    ? 'One more system is not shown here.'
    : `${capitalize(countWord(more))} more systems are not shown here.`
}

// ---------------------------------------------------------------------------
// Running low.

/** How many low items the dashboard lists before pointing at the full page. */
export const LOW_STOCK_SHOWN = 5

export type LowStock = {
  /** The first few low items, in the order the inventory page lists them. */
  rows: Array<{ id: string; name: string; left: number; minimum: number }>
  /** Low items past the ones shown. */
  more: number
  /** Every low item. */
  low: number
  /** Every item, low or not. */
  total: number
}

export function lowStock(
  items: Array<{ id: string; name: string; quantity: number; min_stock: number }>,
  shown: number = LOW_STOCK_SHOWN,
): LowStock {
  const low = items.filter(isLowStock)
  return {
    rows: low.slice(0, shown).map((i) => ({
      id: i.id,
      name: i.name,
      left: i.quantity,
      minimum: i.min_stock,
    })),
    more: Math.max(0, low.length - shown),
    low: low.length,
    total: items.length,
  }
}

/** The line under the low stock table when it does not show everything. */
export function moreLowSentence(more: number): string | null {
  if (more <= 0) return null
  return more === 1
    ? 'One more item is running low.'
    : `${capitalize(countWord(more))} more items are running low.`
}

// ---------------------------------------------------------------------------
// Cloud costs this month.

/** One connected Azure subscription or AWS account, as the page read it. */
export type CloudAccount = {
  cloud: Cloud
  /** The subscription id or the account id. */
  id: string
  /** Null until the cloud has reported anything at all. */
  currency: string | null
  /** Null when the cloud has not reported a day of this month yet. That is
   * not the same as zero, and is never shown as zero. */
  monthToDate: number | null
  budget: number | null
  pull: PullState
}

export type CloudOverview = {
  rows: Array<{
    key: string
    name: string
    soFar: string
    budget: string
    /** Said under the name when the number cannot be trusted as current. */
    note: string | null
  }>
  /** The sum, when there is more than one account and one currency. */
  total: { soFar: string; budget: string } | null
  /** The strip cell: one figure and the words after it. */
  cell: { value: string; note: string }
}

export const NOTHING_YET = 'Nothing yet'
export const NO_BUDGET = 'Not set'

const round2 = (n: number) => Math.round(n * 100) / 100

function budgetMoney(budget: number, currency: string | null): string {
  if (currency === null) return new Intl.NumberFormat('en-US').format(budget)
  return formatMoney(budget, currency, { whole: Number.isInteger(budget) })
}

function accountName(account: CloudAccount, alone: boolean): string {
  if (alone) return CLOUD_NAME[account.cloud]
  return account.cloud === 'aws'
    ? sourceLabel('aws', account.id)
    : `Azure ${sourceLabel('azure', account.id).toLowerCase()}`
}

function pullNote(pull: PullState, timeZone: string): string | null {
  if (pull.kind === 'stale') {
    return `No answer since ${dayLabel(localDay(Date.parse(pull.since), timeZone))}.`
  }
  if (pull.kind === 'failed-first') return 'Could not be read yet.'
  if (pull.kind === 'waiting') return 'Waiting for the first numbers.'
  return null
}

/**
 * What the connected clouds have cost this month, for the strip cell and the
 * small table. Null with nothing connected: the dashboard then shows neither,
 * because an empty cloud table would be an advert, not information.
 *
 * Amounts are added only when they are in one currency. Two currencies are
 * never summed: that would be a wrong number with a confident symbol in front
 * of it, so the total row is left out and the cell counts accounts instead.
 * A budget total is shown only when every account has a budget, because a
 * sum of some of them would be compared against the spend of all of them.
 */
export function cloudOverview(
  accounts: CloudAccount[],
  timeZone: string,
): CloudOverview | null {
  if (accounts.length === 0) return null

  const perCloud = new Map<Cloud, number>()
  for (const a of accounts) perCloud.set(a.cloud, (perCloud.get(a.cloud) ?? 0) + 1)

  const hasBudget = (a: CloudAccount) => a.budget !== null && a.budget > 0
  const rows = accounts.map((a) => ({
    key: `${a.cloud}-${a.id}`,
    name: accountName(a, perCloud.get(a.cloud) === 1),
    soFar:
      a.monthToDate !== null && a.currency !== null
        ? headlineAmount(a.monthToDate, a.currency)
        : NOTHING_YET,
    budget: hasBudget(a) ? budgetMoney(a.budget as number, a.currency) : NO_BUDGET,
    note: pullNote(a.pull, timeZone),
  }))

  const reported = accounts.filter(
    (a) => a.monthToDate !== null && a.currency !== null,
  )
  if (reported.length === 0) {
    return { rows, total: null, cell: { value: NOTHING_YET, note: '' } }
  }

  const currencies = new Set(
    accounts.map((a) => a.currency).filter((c): c is string => c !== null),
  )
  if (currencies.size > 1) {
    return {
      rows,
      total: null,
      cell: {
        value: `${accounts.length} accounts`,
        note: 'in different currencies',
      },
    }
  }

  const currency = reported[0].currency as string
  const spent = round2(reported.reduce((sum, a) => sum + (a.monthToDate ?? 0), 0))
  const soFar = headlineAmount(spent, currency)
  const withBudget = accounts.filter(hasBudget)
  const allBudgeted = withBudget.length === accounts.length
  const budget = allBudgeted
    ? budgetMoney(
        round2(withBudget.reduce((sum, a) => sum + (a.budget ?? 0), 0)),
        currency,
      )
    : null

  return {
    rows,
    total:
      accounts.length > 1
        ? {
            soFar,
            budget:
              budget ?? (withBudget.length === 0 ? NO_BUDGET : 'Not set for all'),
          }
        : null,
    cell: {
      value: soFar,
      note:
        budget !== null
          ? `of ${budget}`
          : withBudget.length === 0
            ? 'no budget set'
            : 'budget set for some',
    },
  }
}

// ---------------------------------------------------------------------------
// The count strip.

export type StripCell = {
  key: 'systems' | 'outages' | 'tickets' | 'inventory' | 'cloud'
  /** The page that gives the same count. */
  href: string
  label: string
  /** The one figure. */
  value: string
  /** The words after it, which give it its scale. */
  note: string
}

/**
 * The strip: one row of plain counts, each a link to the page that gives the
 * same number. Four cells, or five when a cloud account is connected.
 *
 * These are not the rows of the list below. A ticket raised for an open
 * outage is one of the tickets waiting here, as it is on the tickets page,
 * while the list folds it into the outage's row.
 */
export function buildStrip(input: {
  monitors: number
  monitorsDown: number
  openOutages: number
  recovered: { count: number; capped: boolean }
  ticketsWaiting: number
  ticketsInProgress: number
  items: number
  itemsLow: number
  cloud: CloudOverview | null
}): StripCell[] {
  const cells: StripCell[] = [
    {
      key: 'systems',
      href: '/dashboard/monitors',
      label: 'Systems down',
      value: String(input.monitorsDown),
      note: `of ${input.monitors}`,
    },
    {
      key: 'outages',
      href: '/dashboard/incidents',
      label: 'Open outages',
      value: String(input.openOutages),
      // A full page of recoveries all from today is a floor, not a total.
      note: `${input.recovered.capped ? 'at least ' : ''}${input.recovered.count} recovered today`,
    },
    {
      key: 'tickets',
      href: '/dashboard/tickets',
      label: 'Tickets waiting',
      value: String(input.ticketsWaiting),
      note: `${input.ticketsInProgress} in progress`,
    },
    {
      key: 'inventory',
      href: '/dashboard/inventory',
      label: 'Running low',
      value: String(input.itemsLow),
      note: `of ${input.items} ${input.items === 1 ? 'item' : 'items'}`,
    },
  ]
  if (input.cloud) {
    cells.push({
      key: 'cloud',
      href: '/dashboard/costs',
      label: 'Cloud spend this month',
      value: input.cloud.cell.value,
      note: input.cloud.cell.note,
    })
  }
  return cells
}
