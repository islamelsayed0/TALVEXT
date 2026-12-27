import type { MonitorCheck } from '@/lib/db/types'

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
 * The line is an SVG stretched to the panel's width, so its stroke is told
 * not to scale. The marks and the axis labels are HTML placed over and
 * around it: they keep their size and their shape on a phone, where text and
 * marks scaled with the drawing would shrink past reading.
 *
 * Checks are spaced evenly by order, not by the clock: on a daily schedule
 * the real gaps are enormous and a time axis would squash every point into a
 * corner. The end labels carry the actual dates.
 */

/** Past this many points the round dots crowd into a rope, so only the line
 * and the failed checks are drawn. */
const DOTS_UP_TO = 24

const PANEL = 'glass-panel px-[18px] py-4 max-[359px]:px-3'
const AXIS = 'text-[12.5px] tabular-nums text-muted-foreground'

function day(iso: string): string {
  const d = new Date(iso)
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  return `${month} ${d.getUTCDate()}`
}

/** "1 check", "12 checks". */
function countChecks(n: number): string {
  return `${n} ${n === 1 ? 'check' : 'checks'}`
}

export function ResponseChart({ checks }: { checks: MonitorCheck[] }) {
  // Oldest first for left to right reading.
  const series = [...checks].reverse()
  const measured = series.filter((c) => c.response_time_ms !== null)
  const failed = series.filter((c) => c.status !== 'up').length
  const unanswered = series.filter(
    (c) => c.status !== 'up' && c.response_time_ms === null,
  ).length

  // A line needs two points. With fewer, say what there is instead of
  // drawing an empty frame.
  if (measured.length < 2) {
    return (
      <p className={`${PANEL} text-[14px] text-pretty text-secondary-foreground`}>
        {series.length === 0
          ? 'No checks yet. The line appears once this system has answered two checks.'
          : measured.length === 0
            ? `None of the last ${countChecks(series.length)} got an answer, so there is no response time to draw yet.`
            : `One check has answered so far, in ${measured[0].response_time_ms} ms. The line appears after the next one.`}
      </p>
    )
  }

  const maxMs = Math.max(...measured.map((c) => c.response_time_ms!), 1)
  const latestMs = measured[measured.length - 1].response_time_ms!
  // Both in percent of the plot, so the marks can be placed by CSS.
  const x = (index: number) => (index * 100) / (series.length - 1)
  const y = (ms: number) => 100 - (ms / maxMs) * 100

  const linePoints = series
    .map((c, i) =>
      c.response_time_ms !== null ? `${x(i)},${y(c.response_time_ms)}` : null,
    )
    .filter(Boolean)
    .join(' ')

  const first = series[0]
  const last = series[series.length - 1]
  const showDots = series.length <= DOTS_UP_TO

  const summary = [
    `Response time across the last ${countChecks(series.length)}, ${day(first.checked_at)} to ${day(last.checked_at)}.`,
    `Slowest ${maxMs} milliseconds, latest ${latestMs} milliseconds.`,
    failed > 0 ? `${countChecks(failed)} failed.` : 'None failed.',
  ].join(' ')

  return (
    <figure className={PANEL}>
      {/* The axis labels repeat what the picture's own description says, so
          a screen reader is given the sentence and not three loose numbers. */}
      <p aria-hidden className={AXIS}>
        {maxMs} ms
      </p>
      <div className="relative mt-1.5 mb-2 h-[132px]">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 size-full overflow-visible"
          role="img"
          aria-label={summary}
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
          <polyline
            points={linePoints}
            fill="none"
            stroke="var(--accent-text)"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {series.map((check, i) => {
          const up = check.status === 'up'
          if (up && (!showDots || check.response_time_ms === null)) return null
          // A failed check with no response at all (timed out, refused) has
          // no time to plot, so its diamond sits on the floor.
          const top = check.response_time_ms === null ? 100 : y(check.response_time_ms)
          return (
            <span
              key={check.id}
              aria-hidden
              style={{ left: `${x(i)}%`, top: `${top}%` }}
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
        <span>{day(first.checked_at)}</span>
        <span>{day(last.checked_at)}</span>
      </p>
      <figcaption className="mt-2.5 text-[13px] text-pretty text-muted-foreground">
        Response time across the last {countChecks(series.length)}, oldest on
        the left. The latest took {latestMs} ms.{' '}
        {failed > 0
          ? `A diamond marks a failed check, ${failed} here.${
              unanswered > 0 ? ' One on the bottom line got no answer at all.' : ''
            }`
          : 'No check failed.'}
      </figcaption>
    </figure>
  )
}
