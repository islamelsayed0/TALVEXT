import type { MonitorCheck } from '@/lib/db/types'
import { zonedWallClock } from '@/lib/db/usage'

import { clockLabel } from '../../_home/lib'

/**
 * Response time over the recent checks, server rendered. No chart library:
 * one thin line on a glass panel, in the one accent color, with quiet
 * gridlines.
 *
 * A failed check is never told apart by color alone. It is drawn as a
 * diamond, the same silhouette "down" has everywhere else in the product,
 * and the caption says so in words. A check that answered is a small round
 * dot in the line's own color.
 *
 * The line joins checks that have a response time and stops at one that has
 * none. A check that got no answer is a gap, not a point on a trend, so the
 * line is never drawn through it.
 *
 * The line is an SVG stretched to the panel's width, so its stroke is told
 * not to scale. The marks and the axis labels are HTML placed over and
 * around it: they keep their size and their shape on a phone, where text and
 * marks scaled with the drawing would shrink past reading.
 *
 * Checks are spaced evenly by order, not by the clock: on a daily schedule
 * the real gaps are enormous and a time axis would squash every point into a
 * corner. The end labels say when the first and the last check ran, on the
 * organization's clock like every other time on the page: the time of day
 * when all the checks are from one day, the dates when they are not.
 *
 * The geometry and the wording are pure functions, so a test can pin them
 * without rendering anything.
 */

/** Past this many points the round dots crowd into a rope, so only the line
 * and the failed checks are drawn. */
const DOTS_UP_TO = 24

const PANEL = 'glass-panel px-[18px] py-4 max-[359px]:px-3'
const AXIS = 'text-[12.5px] tabular-nums text-muted-foreground'

type ChartCheck = Pick<MonitorCheck, 'status' | 'response_time_ms' | 'checked_at'>

/**
 * When the first and the last check ran, for the two ends of the axis and
 * for the sentence that describes the drawing. Checks from one day on the
 * organization's clock are told apart by the time of day, "9:05 AM" and
 * "2:15 PM": two ends both reading "Dec 24" would say nothing. Checks from
 * different days are told apart by the date, with the year when the two are
 * not in the same one.
 */
export function chartSpan(
  firstIso: string,
  lastIso: string,
  timeZone: string,
): { from: string; to: string; words: string } {
  const first = zonedWallClock(Date.parse(firstIso), timeZone)
  const last = zonedWallClock(Date.parse(lastIso), timeZone)
  const sameYear = first.year === last.year
  const date = (iso: string) =>
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      month: 'short',
      day: 'numeric',
      year: sameYear ? undefined : 'numeric',
    }).format(new Date(iso))

  if (sameYear && first.month === last.month && first.day === last.day) {
    const from = clockLabel(firstIso, timeZone)
    const to = clockLabel(lastIso, timeZone)
    return { from, to, words: `${from} to ${to} on ${date(firstIso)}` }
  }
  const from = date(firstIso)
  const to = date(lastIso)
  return { from, to, words: `${from} to ${to}` }
}

/** "1 check", "12 checks". */
function countChecks(n: number): string {
  return `${n} ${n === 1 ? 'check' : 'checks'}`
}

/** The slowest answer, as the scale of the drawing. Never below 1, so an
 * instant answer still has something to be divided by. Only the geometry
 * uses this: the words report the real slowest answer. */
function scaleOf(values: Array<number | null>): number {
  return Math.max(...values.filter((v): v is number => v !== null), 1)
}

/** Where a check sits, in percent of the plot, so CSS can place its mark. */
function plotX(index: number, total: number): number {
  return total < 2 ? 0 : (index * 100) / (total - 1)
}
function plotY(ms: number, scale: number): number {
  return 100 - (ms / scale) * 100
}

/**
 * The line, from the response times oldest first. `lines` holds one set of
 * polyline points for each run of two or more neighbouring checks that have
 * a time. `alone` holds the positions of the checks that have a time and no
 * such neighbour: there is no line to draw through one point, so the chart
 * marks each of those with its dot.
 */
export function chartLines(values: Array<number | null>): {
  lines: string[]
  alone: number[]
} {
  const scale = scaleOf(values)
  const lines: string[] = []
  const alone: number[] = []
  let run: number[] = []
  const close = () => {
    if (run.length === 1) alone.push(run[0])
    if (run.length > 1) {
      lines.push(
        run
          .map((i) => `${plotX(i, values.length)},${plotY(values[i] as number, scale)}`)
          .join(' '),
      )
    }
    run = []
  }
  values.forEach((value, i) => {
    if (value === null) close()
    else run.push(i)
  })
  close()
  return { lines, alone }
}

/**
 * Everything the chart says in words, from the checks oldest first.
 *
 * With fewer than two response times there is no line, and `text` says what
 * there is instead. Otherwise `summary` is the drawing's text alternative and
 * `caption` the line under it.
 *
 * "The latest" is always the latest check, whatever it did. When that check
 * has no response time, the sentence says so and names the last time that
 * was recorded separately, so an old answer is never passed off as the
 * newest one.
 */
export function chartWords(
  series: ChartCheck[],
  /** The organization clock the two ends of the chart are said on. */
  timeZone: string,
):
  | { line: false; text: string }
  | {
      line: true
      summary: string
      caption: string
      slowestMs: number
      /** The labels under the two ends of the axis. */
      from: string
      to: string
    } {
  const times = series
    .map((c) => c.response_time_ms)
    .filter((ms): ms is number => ms !== null)
  const failed = series.filter((c) => c.status !== 'up').length
  const unanswered = series.filter(
    (c) => c.status !== 'up' && c.response_time_ms === null,
  ).length

  // A line needs two points. With fewer, say what there is instead of
  // drawing an empty frame.
  if (times.length < 2) {
    if (series.length === 0) {
      return {
        line: false,
        text: 'No checks yet. The line appears once this system has answered two checks.',
      }
    }
    if (times.length === 1) {
      return {
        line: false,
        text: `One check has answered so far, in ${times[0]} ms. The line appears after the next one.`,
      }
    }
    const nothing = 'so there is no response time to draw yet.'
    if (unanswered < series.length) {
      // Checks that passed with no time on record. Not "no answer".
      return {
        line: false,
        text:
          series.length === 1
            ? `The one check so far has no response time on record, ${nothing}`
            : `None of the last ${series.length} checks has a response time on record, ${nothing}`,
      }
    }
    return {
      line: false,
      text:
        series.length === 1
          ? `The one check so far got no answer, ${nothing}`
          : `None of the last ${series.length} checks got an answer, ${nothing}`,
    }
  }

  const slowestMs = Math.max(...times)
  const lastTimed = times[times.length - 1]
  const last = series[series.length - 1]
  const span = chartSpan(series[0].checked_at, last.checked_at, timeZone)

  const latest = (unit: (ms: number) => string) => {
    if (last.response_time_ms !== null) {
      return last.status === 'up'
        ? `The latest took ${unit(last.response_time_ms)}.`
        : `The latest failed after ${unit(last.response_time_ms)}.`
    }
    const what =
      last.status === 'up'
        ? 'The latest has no time on record.'
        : 'The latest got no answer.'
    return `${what} The last time recorded was ${unit(lastTimed)}.`
  }
  const short = (ms: number) => `${ms} ms`
  const long = (ms: number) => `${ms} ${ms === 1 ? 'millisecond' : 'milliseconds'}`

  const summary = [
    `Response time across the last ${countChecks(series.length)}, ${span.words}.`,
    `Slowest ${long(slowestMs)}.`,
    latest(long),
    failed === 0
      ? 'None failed.'
      : `${countChecks(failed)} failed.${
          unanswered > 0 ? ` ${countChecks(unanswered)} got no answer.` : ''
        }`,
  ].join(' ')

  // The diamonds that sit on the floor, counted. Said only when there are
  // some, and always as the number there really are.
  const why = (many: boolean) =>
    `on the bottom line because ${many ? 'they' : 'it'} got no answer at all.`
  let floor = ''
  if (unanswered > 0) {
    if (unanswered === failed) {
      floor =
        failed === 1
          ? ` It is ${why(false)}`
          : failed === 2
            ? ` Both are ${why(true)}`
            : ` All ${failed} are ${why(true)}`
    } else {
      floor =
        unanswered === 1
          ? ` One of them is ${why(false)}`
          : ` ${unanswered} of them are ${why(true)}`
    }
  }

  const caption = [
    `Response time across the last ${countChecks(series.length)}, oldest on the left.`,
    latest(short),
    failed > 0
      ? `A diamond marks a failed check, ${failed} here.${floor}`
      : 'No check failed.',
  ].join(' ')

  return {
    line: true,
    summary,
    caption,
    slowestMs,
    from: span.from,
    to: span.to,
  }
}

export function ResponseChart({
  checks,
  timeZone,
}: {
  /** Newest first, as the page fetches them. */
  checks: MonitorCheck[]
  /** The organization clock, for the labels at the two ends. */
  timeZone: string
}) {
  // Oldest first for left to right reading.
  const series = [...checks].reverse()
  const words = chartWords(series, timeZone)

  if (!words.line) {
    return (
      <p className={`${PANEL} text-[14px] text-pretty text-secondary-foreground`}>
        {words.text}
      </p>
    )
  }

  const values = series.map((c) => c.response_time_ms)
  const scale = scaleOf(values)
  const { lines, alone } = chartLines(values)
  const showDots = series.length <= DOTS_UP_TO

  return (
    <figure className={PANEL}>
      {/* The axis labels repeat what the picture's own description says, so
          a screen reader is given the sentence and not three loose numbers. */}
      <p aria-hidden className={AXIS}>
        {words.slowestMs} ms
      </p>
      <div className="relative mt-1.5 mb-2 h-[132px]">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          role="img"
          aria-label={words.summary}
        >
          {/* The slowest response, and the floor. */}
          <line
            x1="0"
            y1="0"
            x2="100"
            y2="0"
            stroke="var(--border)"
            strokeDasharray="3 5"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="0"
            y1="100"
            x2="100"
            y2="100"
            stroke="var(--border)"
            vectorEffect="non-scaling-stroke"
          />
          {/* One line for each unbroken run of answers. A check with no
              response time is a gap between two of them. */}
          {lines.map((points) => (
            <polyline
              key={points}
              points={points}
              fill="none"
              stroke="var(--accent-text)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>

        {series.map((check, i) => {
          const up = check.status === 'up'
          const ms = check.response_time_ms
          // An answer with no line through it keeps its dot at any size of
          // chart: without one it would not be drawn at all.
          if (up && (ms === null || !(showDots || alone.includes(i)))) return null
          // A failed check with no response at all (timed out, refused) has
          // no time to plot, so its diamond sits on the floor.
          const top = ms === null ? 100 : plotY(ms, scale)
          return (
            <span
              key={check.id}
              aria-hidden
              style={{ left: `${plotX(i, series.length)}%`, top: `${top}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 forced-colors:bg-[CanvasText] ${
                up
                  ? 'size-[5px] rounded-full bg-(--accent-text)'
                  : 'size-2 rotate-45 rounded-[1px] bg-status-down'
              }`}
            />
          )
        })}
      </div>
      <p aria-hidden className={`${AXIS} flex justify-between gap-3`}>
        <span>{words.from}</span>
        <span>{words.to}</span>
      </p>
      <figcaption className="mt-2.5 text-[13px] text-pretty text-muted-foreground">
        {words.caption}
      </figcaption>
    </figure>
  )
}
