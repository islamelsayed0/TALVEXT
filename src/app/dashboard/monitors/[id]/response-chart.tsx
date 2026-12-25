import type { MonitorCheck } from '@/lib/db/types'
import { zonedMinuteLabel } from '@/lib/db/usage'

/**
 * Response time over recent checks, server rendered with no chart library
 * and no script: one line, and a mark per check.
 *
 * A check that answered is a circle; a check that failed is a diamond, on
 * the line when it still answered with a time and on the baseline when it
 * got no response at all. The shape carries the failure, so the picture
 * reads the same with the color gone. Hovering a mark gives its time and
 * result through the browser's own tooltip, and every check is also a row in
 * the list under the chart, which is the picture's table.
 *
 * The line is an SVG stretched to whatever box the pane gives it, and the
 * marks and numbers are HTML placed over it by percentage. That way the plot
 * fills its pane on a desktop and a phone alike while the marks and the text
 * keep their size; text and marks drawn inside a scaled SVG would shrink or
 * swell with it.
 *
 * Checks are spaced evenly by order, not by wall clock: on the daily Hobby
 * cron the real gaps are enormous and a time proportional x axis would
 * squash every point into a corner. The end labels carry the actual times.
 */

/** The plot keeps its marks off its own edges, in percent of the box. */
const EDGE_X = 1.5
const TOP = 6
const FLOOR = 94

function endLabels(firstIso: string, lastIso: string, timeZone: string): [string, string] {
  const day = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric' })
  const first = new Date(firstIso)
  const last = new Date(lastIso)
  if (day.format(first) !== day.format(last)) return [day.format(first), day.format(last)]
  // Every check on one day: the date twice would say nothing, so say the
  // times, on the 24 hour clock the rest of the page uses.
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  })
  return [`${day.format(first)}, ${clock.format(first)}`, clock.format(last)]
}

export function ResponseChart({
  checks,
  timeZone,
}: {
  checks: MonitorCheck[]
  timeZone: string
}) {
  // Oldest first for left to right reading.
  const series = [...checks].reverse()
  const measured = series.filter((c) => c.response_time_ms !== null)
  if (measured.length === 0) return null

  const maxMs = Math.max(...measured.map((c) => c.response_time_ms!), 1)
  const failed = series.filter((c) => c.status !== 'up').length
  const x = (index: number) =>
    series.length === 1
      ? 50
      : EDGE_X + (index * (100 - 2 * EDGE_X)) / (series.length - 1)
  const y = (ms: number) => FLOOR - (ms / maxMs) * (FLOOR - TOP)

  const linePoints = series
    .map((c, i) =>
      c.response_time_ms !== null ? `${x(i)},${y(c.response_time_ms)}` : null,
    )
    .filter(Boolean)
    .join(' ')

  const count = `${series.length} ${series.length === 1 ? 'check' : 'checks'}`
  const [from, to] = endLabels(
    series[0].checked_at,
    series[series.length - 1].checked_at,
    timeZone,
  )

  return (
    <figure className="flex min-h-0 flex-1 flex-col">
      <p className="mb-2 text-right text-[12.5px] text-muted-foreground tabular-nums">
        Slowest {maxMs} ms
      </p>
      <div
        role="img"
        aria-label={`Response time across the last ${count}. The slowest took ${maxMs} milliseconds.${
          failed > 0 ? ` ${failed} failed.` : ''
        }`}
        className="relative min-h-[150px] flex-1"
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 h-full w-full overflow-visible"
          aria-hidden
        >
          {/* The baseline, and a hairline at the slowest response. */}
          <line
            x1="0"
            y1={FLOOR}
            x2="100"
            y2={FLOOR}
            stroke="var(--border)"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1="0"
            y1={TOP}
            x2="100"
            y2={TOP}
            stroke="var(--border)"
            strokeDasharray="3 5"
            vectorEffect="non-scaling-stroke"
          />
          {measured.length > 1 ? (
            <polyline
              points={linePoints}
              fill="none"
              stroke="var(--accent-text)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>

        {series.map((check, i) => {
          const when = zonedMinuteLabel(Date.parse(check.checked_at), timeZone)
          const answered = check.status === 'up' && check.response_time_ms !== null
          const top = check.response_time_ms !== null ? y(check.response_time_ms) : FLOOR
          return (
            <span
              key={check.id}
              title={
                answered
                  ? `${when}: answered in ${check.response_time_ms} ms`
                  : check.response_time_ms !== null
                    ? `${when}: failed after ${check.response_time_ms} ms`
                    : `${when}: no response`
              }
              style={{ left: `${x(i)}%`, top: `${top}%` }}
              className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                answered
                  ? 'size-[7px] rounded-full bg-status-up'
                  : 'size-[9px] rotate-45 rounded-[1px] bg-status-down'
              }`}
            />
          )
        })}
      </div>
      <div className="mt-2 flex justify-between text-[12.5px] text-muted-foreground tabular-nums">
        <span>{from}</span>
        {series.length > 1 ? <span>{to}</span> : null}
      </div>
      <figcaption className="mt-3 text-[14px] leading-relaxed text-muted-foreground">
        The last {count}, oldest on the left.
        {failed > 0 ? ' A diamond is a check that failed.' : ''}
      </figcaption>
    </figure>
  )
}
