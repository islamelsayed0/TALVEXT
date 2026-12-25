import { LINE_EDGE } from '../_shell/glass'
import {
  axisTop,
  CREDITS,
  dayLabel,
  formatMoney,
  OTHER_SERVICES,
  type CostSummary,
} from './lib'

/**
 * The two pictures on the cloud costs screen, drawn on the server as plain
 * boxes: no chart library and no script.
 *
 * One series, so one color and no legend; the pane's title says what is
 * plotted. Every number in a picture is also in text (a table under the
 * daily chart, the amount at the end of each service row), so the pictures
 * can be skipped entirely by a keyboard or a screen reader and nothing is
 * lost. The marks carry the color; the words stay in the text colors.
 *
 * Hovering a column shows its day and amount through the browser's own
 * tooltip (the title attribute), not a drawn card. A drawn card that appears
 * on hover has to be dismissible and hoverable (WCAG 1.4.13), which needs
 * script; the browser's own is exempt because the browser controls it.
 */

const PLOT_HEIGHT = 'h-[200px] max-md:h-[168px]'

/** Where a label that hangs off a column sits, so it stays inside the plot. */
function hang(index: number, count: number): string {
  if (index < 3) return 'left-0'
  if (index >= count - 3) return 'right-0'
  return 'left-1/2 -translate-x-1/2'
}

function compact(value: number, currency: string): string {
  return formatMoney(value, currency, { whole: Number.isInteger(value) })
}

export function DailyChart({ summary }: { summary: CostSummary }) {
  const currency = summary.currency ?? 'USD'
  const max = Math.max(0, ...summary.days.map((d) => d.cost ?? 0))
  const top = axisTop(max)
  const count = summary.days.length
  const listed = summary.days.filter((d) => d.cost !== null)

  const said = [
    `Cost for each day of ${summary.month}.`,
    `${formatMoney(summary.monthToDate, currency)} so far.`,
    summary.peak
      ? `The highest day is ${dayLabel(summary.peak.day)}, at ${formatMoney(summary.peak.cost, currency)}.`
      : '',
    'Every day is in the table that follows.',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div>
      <div
        role="img"
        aria-label={said}
        className="mt-9 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3"
      >
        <div className={`relative ${PLOT_HEIGHT} w-max text-right text-[12px] text-muted-foreground tabular-nums`}>
          {/* Sized by the widest label, then each one pinned to its line. */}
          <span className="invisible block">{compact(top, currency)}</span>
          <span className="absolute top-0 right-0 -translate-y-1/2">{compact(top, currency)}</span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">{compact(top / 2, currency)}</span>
          <span className="absolute right-0 bottom-0 translate-y-1/2">{compact(0, currency)}</span>
        </div>

        <div className={`relative ${PLOT_HEIGHT}`}>
          <span className="absolute inset-x-0 top-0 border-t border-divider" />
          <span className="absolute inset-x-0 top-1/2 border-t border-divider" />
          <span className="absolute inset-x-0 bottom-0 border-t border-border" />

          <div className="absolute inset-0 flex items-end gap-[2px]">
            {summary.days.map((d, i) => {
              const isPeak = summary.peak?.day === d.day
              const pct = d.cost === null ? 0 : (d.cost / top) * 100
              return (
                <div
                  key={d.day}
                  title={
                    d.cost === null
                      ? undefined
                      : `${dayLabel(d.day)}: ${formatMoney(d.cost, currency)}`
                  }
                  className="group relative flex h-full min-w-0 flex-1 items-end justify-center"
                >
                  {d.cost === null ? null : (
                    <>
                      <span
                        className={`block w-full max-w-[24px] rounded-t-[4px] ${
                          d.cost > 0
                            ? 'bg-primary group-hover:bg-primary-hover'
                            : 'bg-quiet'
                        }`}
                        style={{ height: `max(${pct.toFixed(2)}%, 2px)` }}
                      />
                      {isPeak ? (
                        <span
                          className={`absolute ${hang(i, count)} text-[12.5px] font-medium whitespace-nowrap text-foreground tabular-nums`}
                          style={{ bottom: `calc(${pct.toFixed(2)}% + 6px)` }}
                        >
                          {formatMoney(d.cost, currency)}
                        </span>
                      ) : null}
                    </>
                  )}
                </div>
              )
            })}
          </div>
        </div>

        <span />
        <div className="mt-2 flex gap-[2px] text-[12px] text-muted-foreground tabular-nums">
          {summary.days.map((d) => (
            <span
              key={d.day}
              className={`flex min-w-0 flex-1 whitespace-nowrap ${
                d.dayOfMonth === 1 ? 'justify-start' : 'justify-center'
              }`}
            >
              {d.dayOfMonth === 1
                ? dayLabel(d.day)
                : d.dayOfMonth % 7 === 1 && d.dayOfMonth <= 29
                  ? d.dayOfMonth
                  : ''}
            </span>
          ))}
        </div>
      </div>

      <details className="mt-6 border-t border-border pt-4">
        <summary className="w-fit cursor-pointer rounded-[6px] text-[14.5px] text-muted-foreground hover:text-foreground">
          See every day as a table
        </summary>
        <table className="mt-4 w-full max-w-[22rem] text-[14.5px]">
          <caption className="sr-only">
            Cost for each day of {summary.month}
          </caption>
          <thead>
            <tr className="text-left text-muted-foreground">
              <th scope="col" className="pb-2 font-medium">
                Day
              </th>
              <th scope="col" className="pb-2 text-right font-medium">
                Cost
              </th>
            </tr>
          </thead>
          <tbody>
            {listed.map((d) => (
              <tr key={d.day} className="border-t border-divider">
                <th scope="row" className="py-1.5 text-left font-normal text-secondary-foreground">
                  {dayLabel(d.day)}
                </th>
                <td className="py-1.5 text-right text-foreground tabular-nums">
                  {formatMoney(d.cost ?? 0, currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  )
}

/** A service name longer than this is cut short in the narrow name column. */
const LONG_SERVICE_NAME = 22

/**
 * This month's services as the rows of a pane: the name, a bar, and the one
 * number. Renders list items only; the pane (LinesPane) owns the list.
 *
 * A net credit is a row with its amount and no bar: a bar is a length, and
 * there is no honest length for money that came back.
 */
export function ServiceRows({ summary }: { summary: CostSummary }) {
  const currency = summary.currency ?? 'USD'
  const largest = Math.max(0, ...summary.services.map((s) => s.cost))
  // Some clouds name their services at length ("Amazon Relational Database
  // Service"). When any name here is that long, the name column is given
  // more room on a wide screen, so the name is read and not cut. Every row
  // takes the same column, so the bars still start on one line.
  const longNames = summary.services.some((s) => s.name.length > LONG_SERVICE_NAME)
  const columns = longNames
    ? 'grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)_auto]'
    : 'grid-cols-[minmax(0,13rem)_minmax(0,1fr)_auto]'
  return (
    <>
      {summary.services.map((s) => (
        <li
          key={s.name}
          className={`${LINE_EDGE} grid ${columns} items-center gap-x-5 gap-y-2 max-sm:grid-cols-[minmax(0,1fr)_auto]`}
        >
          {/* On a phone the bar sits on its own row, so a long name wraps
              instead of being cut. */}
          <span className="truncate text-[17px] font-medium text-foreground max-sm:whitespace-normal">
            {s.name}
          </span>
          <span aria-hidden className="block h-2.5 max-sm:order-last max-sm:col-span-2">
            {s.name === CREDITS || s.cost <= 0 ? null : (
              <span
                className={`block h-full rounded-r-[4px] ${
                  s.name === OTHER_SERVICES ? 'bg-quiet' : 'bg-primary'
                }`}
                style={{
                  width: `max(${largest > 0 ? ((s.cost / largest) * 100).toFixed(2) : 0}%, 2px)`,
                }}
              />
            )}
          </span>
          <span className="text-right text-[15.5px] text-foreground tabular-nums">
            {formatMoney(s.cost, currency)}
          </span>
        </li>
      ))}
    </>
  )
}
