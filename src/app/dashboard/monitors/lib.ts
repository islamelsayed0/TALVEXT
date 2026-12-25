import type { Monitor } from '@/lib/db/types'

import { joinNames } from '../_overview/lib'

/**
 * Pure rules for the monitors screens: what the headline may say, how the
 * list is grouped, and how a number is put into words. No server or client
 * imports, so a test can pin every sentence without a database.
 *
 * The standing rule from Today applies here too: nothing is claimed that the
 * rows do not show. "Up" means a monitor answered its last check, and the
 * page says when that last check was instead of saying "just now".
 */

export type StatusKind = 'up' | 'down' | 'pending' | 'paused'

export function monitorStatus(
  monitor: Pick<Monitor, 'active' | 'last_status'>,
): StatusKind {
  if (!monitor.active) return 'paused'
  if (monitor.last_status === 'up' || monitor.last_status === 'down') {
    return monitor.last_status
  }
  return 'pending'
}

export const STATUS_LABEL: Record<StatusKind, string> = {
  up: 'Up',
  down: 'Down',
  pending: 'Pending',
  paused: 'Paused',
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
export function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n)
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** A span of time in words, one unit, rounded down: "14 minutes", "2 days".
 * The same wording Today uses, kept here so this module stays free of the
 * data layer that Today's module reaches. */
export function spanWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (minutes < 60) return unit(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return unit(hours, 'hour')
  return unit(Math.floor(hours / 24), 'day')
}

/** The host of an address, or the text as typed when it is not an address. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export type MonitorCounts = {
  total: number
  up: number
  down: number
  pending: number
  paused: number
}

export function countMonitors(
  monitors: ReadonlyArray<Pick<Monitor, 'active' | 'last_status'>>,
): MonitorCounts {
  const counts: MonitorCounts = { total: monitors.length, up: 0, down: 0, pending: 0, paused: 0 }
  for (const m of monitors) counts[monitorStatus(m)] += 1
  return counts
}

export type Headline = {
  title: string
  /** A piece of the title to light, or null. */
  accent: string | null
  subtitle: string
}

/** How many names a sentence lists before it counts instead. */
const NAMES_SHOWN = 3

/** "One is paused." and its plurals, or nothing. */
function pausedSentence(paused: number): string {
  if (paused === 0) return ''
  return ` ${capitalize(countWord(paused))} ${paused === 1 ? 'is' : 'are'} paused.`
}

/**
 * The monitors headline. The order of the branches is the rule: something
 * down leads, whatever else is true. After that the page says "everything"
 * only when every monitor really answered, and says less when some have not
 * been checked or are paused.
 */
export function monitorsHeadline(input: {
  counts: MonitorCounts
  /** The names of the monitors that are down, in list order. */
  downNames: readonly string[]
}): Headline {
  const { total, up, down, pending, paused } = input.counts

  if (total === 0) {
    return {
      title: 'Nothing to watch yet',
      accent: null,
      subtitle:
        'A monitor checks a web address on a schedule and records whether it answered and how fast.',
    }
  }

  if (down > 0) {
    const count = capitalize(countWord(down))
    const failed =
      down === 1
        ? `${input.downNames[0] ?? 'One monitor'} failed its last check.`
        : down <= NAMES_SHOWN && input.downNames.length === down
          ? `${joinNames([...input.downNames])} failed their last check.`
          : `${count} of ${countWord(total)} monitors failed their last check.`
    const others =
      up > 0
        ? ` ${up === 1 ? 'One other is' : `${capitalize(countWord(up))} others are`} up.`
        : ''
    return {
      title: `${count} ${down === 1 ? 'is' : 'are'} down`,
      accent: count,
      subtitle: `${failed}${others}`,
    }
  }

  if (paused === total) {
    return {
      title: 'Everything is paused',
      accent: null,
      subtitle:
        'No monitor is being checked. Edit a monitor to start its checks again.',
    }
  }

  if (up === 0) {
    return {
      title: 'Waiting on the first check',
      accent: null,
      subtitle: `${
        pending === 1
          ? 'One monitor has not been checked yet.'
          : `${capitalize(countWord(pending))} monitors have not been checked yet.`
      } Checks start on the next sweep.${pausedSentence(paused)}`,
    }
  }

  if (up === total) {
    return {
      title: 'Everything is up',
      accent: 'up',
      subtitle:
        total === 1
          ? 'Your monitor answered its last check.'
          : total === 2
            ? 'Both monitors answered their last check.'
            : `All ${countWord(total)} monitors answered their last check.`,
    }
  }

  const waiting =
    pending === 0
      ? ''
      : ` ${capitalize(countWord(pending))} ${pending === 1 ? 'has' : 'have'} not been checked yet.`
  return {
    title: 'Everything checked is up',
    accent: 'up',
    subtitle: `${capitalize(countWord(up))} answered ${up === 1 ? 'its' : 'their'} last check.${waiting}${pausedSentence(paused)}`,
  }
}

/**
 * When the newest check on the page ran: "Last check 4 minutes ago." The
 * headline is built from last results, so the page says how old they are.
 * Null when nothing has been checked.
 */
export function lastCheckNote(
  monitors: ReadonlyArray<Pick<Monitor, 'last_checked_at'>>,
  nowMs: number,
): string | null {
  let newest = Number.NEGATIVE_INFINITY
  for (const m of monitors) {
    if (m.last_checked_at === null) continue
    const at = Date.parse(m.last_checked_at)
    if (Number.isFinite(at) && at > newest) newest = at
  }
  if (!Number.isFinite(newest)) return null
  return `Last check ${spanWords(Math.max(0, nowMs - newest))} ago.`
}

/** When one monitor was last checked, for its row: "Checked 4 minutes ago." */
export function checkedAgo(lastCheckedAt: string | null, nowMs: number): string {
  if (lastCheckedAt === null) return 'Not checked yet.'
  const age = Math.max(0, nowMs - Date.parse(lastCheckedAt))
  return `Checked ${spanWords(age)} ago.`
}

/** Down first, in the order given; everything else after, in the order given. */
export function groupMonitors<T extends Pick<Monitor, 'active' | 'last_status'>>(
  monitors: readonly T[],
): { down: T[]; rest: T[] } {
  const down: T[] = []
  const rest: T[] = []
  for (const m of monitors) (monitorStatus(m) === 'down' ? down : rest).push(m)
  return { down, rest }
}

/**
 * The recent checks strip, said in words, so the strip is never the only
 * place a failure shows: "All 40 recent checks answered." Null with no
 * checks, where the row already says the monitor has not been checked.
 */
export function recentChecksSentence(
  checks: ReadonlyArray<{ status: string }>,
): string | null {
  if (checks.length === 0) return null
  const failed = checks.filter((c) => c.status === 'down').length
  if (checks.length === 1) {
    return failed === 1 ? 'The one check so far failed.' : 'The one check so far answered.'
  }
  if (failed === 0) return `All ${checks.length} recent checks answered.`
  return `${failed} of the last ${checks.length} checks failed.`
}

/** "99.98% over 30 days", or null before there is any history. */
export function uptimeSentence(percent: number | null): string | null {
  return percent === null ? null : `${percent.toFixed(2)}% up over 30 days`
}

/** The cadence as a whole sentence part: "Every 5 minutes", "Every hour". */
export function intervalSentence(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600
    return hours === 1 ? 'Every hour' : `Every ${hours} hours`
  }
  const minutes = Math.max(1, Math.round(seconds / 60))
  return minutes === 1 ? 'Every minute' : `Every ${minutes} minutes`
}

/** A headline is set very large. A name goes in it only when it is short and
 * has no word too long to wrap on a phone. */
const HEADLINE_NAME_MAX = 30
const HEADLINE_WORD_MAX = 14

export function fitsHeadline(name: string): boolean {
  const text = name.trim()
  if (text === '' || text.length > HEADLINE_NAME_MAX) return false
  return text.split(/\s+/).every((word) => word.length <= HEADLINE_WORD_MAX)
}

/** Light a word only when it is the one place it appears in the title. The
 * hero lights the first match, and a name like "Signup" holds an "up". */
export function soleAccent(title: string, accent: string): string | null {
  const at = title.indexOf(accent)
  return at >= 0 && at === title.lastIndexOf(accent) ? accent : null
}

/**
 * One monitor's headline. The name leads when it fits; when it does not, the
 * headline says "This monitor" and the sentence under it carries the name.
 */
export function monitorHeadline(input: {
  name: string
  url: string
  status: StatusKind
  /** The latest check's response time, when it answered with one. */
  lastResponseMs: number | null
}): Headline {
  const fits = fitsHeadline(input.name)
  const subject = fits ? input.name.trim() : 'This monitor'
  const lead = fits ? '' : `${input.name.trim()}. `
  const host = hostOf(input.url)

  if (input.status === 'down') {
    const title = `${subject} is down`
    return {
      title,
      accent: soleAccent(title, 'down'),
      subtitle: `${lead}${host} failed its last check.`,
    }
  }
  if (input.status === 'up') {
    const title = `${subject} is up`
    return {
      title,
      accent: soleAccent(title, 'up'),
      subtitle:
        input.lastResponseMs === null
          ? `${lead}${host} answered its last check.`
          : `${lead}${host} answered its last check in ${input.lastResponseMs} ms.`,
    }
  }
  if (input.status === 'paused') {
    return {
      title: `${subject} is paused`,
      accent: null,
      subtitle: `${lead}Checks are off. Edit this monitor to start them again.`,
    }
  }
  return {
    title: `${subject} has not been checked yet`,
    accent: null,
    subtitle: `${lead}Checks start on the next sweep.`,
  }
}

/** One recent check, said as a sentence for the list under the chart. */
export function checkSentence(check: {
  status: string
  response_time_ms: number | null
  error_message: string | null
}): string {
  if (check.status === 'up') {
    return check.response_time_ms === null
      ? 'Answered.'
      : `Answered in ${check.response_time_ms} ms.`
  }
  const reason = check.error_message?.trim()
  if (reason) return reason
  return check.response_time_ms === null
    ? 'No response.'
    : `Answered with an error in ${check.response_time_ms} ms.`
}

/** "Reopened once", "Reopened 3 times", or nothing. */
export function reopenedSentence(count: number): string {
  if (count <= 0) return ''
  return count === 1 ? 'Came back and went down again once.' : `Came back and went down again ${count} times.`
}

/** How many recent checks the page lists before it folds the rest away. */
export const CHECKS_SHOWN = 8

/**
 * The first few of a list, and the rest for a fold. One leftover is shown
 * instead: a fold that hides a single row costs a click and saves nothing.
 */
export function foldAfter<T>(items: readonly T[], limit: number): { shown: T[]; folded: T[] } {
  if (items.length <= limit + 1) return { shown: [...items], folded: [] }
  return { shown: items.slice(0, limit), folded: items.slice(limit) }
}
