import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { MonitorCheck } from '@/lib/db/types'

import { ALERT } from '../../_shell/glass'
import {
  CRUMB,
  LAST_ROW,
  MORE,
  PILL_PLAIN,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SectionHead,
  TablePanel,
  TD,
  TD_EMPTY,
  TD_NUM,
  TH,
  TH_NUM,
} from '../../_shell/table'
import { IncidentBadge, outageLength, whenLabel } from '../../incidents/ui'
import { formatMs, formatUptime, StatusBadge, type StatusKind } from '../ui'
import { ResponseChart } from './response-chart'

/**
 * One system: whether it is up, the facts about it, how fast it has been
 * answering, and its outages and recent checks.
 *
 * Presentation only. The page fetches and decides; the two alert actions
 * arrive as props, so this file renders with no session and no database
 * behind it.
 *
 * Every time is said on the organization's clock, in the words the Systems
 * and Outages lists use, so a moment reads the same on the list and here.
 */

type FormAction = (formData: FormData) => Promise<void>

export type SystemOutageRow = {
  id: string
  status: string
  opened_at: string
  resolved_at: string | null
  /** How many times it went down again before it was resolved. */
  reopenCount: number
}

export type SystemScreenProps = {
  system: {
    id: string
    name: string
    url: string
    status: StatusKind
    lastCheckedAt: string | null
    intervalSeconds: number
  }
  /** Percent of the last 30 days it was up, or null before there is data. */
  uptime: number | null
  /** The certificate's end date, for an https address whose date has been
   * read. `tone` is set only when it needs attention. */
  cert: { expiresAt: string; when: string; tone: 'down' | 'pending' | null } | null
  /** Set while alerts are paused: the time they come back, already worded. */
  pausedUntil: string | null
  /** Why the last attempt to pause was refused, if it was. */
  pauseError?: string
  /** The lengths of pause on offer, in hours. */
  pauseHours: readonly number[]
  /** Newest first. */
  checks: MonitorCheck[]
  /** Newest first. */
  outages: SystemOutageRow[]
  actions: { pause: FormAction; resume: FormAction }
  /** Now, for "today" and for how long an open outage has run. */
  nowMs: number
  /** The organization clock every time here is said on. */
  timeZone: string
}

/** A menu of choices on glass. The arrow is the browser's own, so it still
 * reads as a menu. 16px on a phone, so focusing it does not zoom the page. */
const SELECT =
  'h-10 max-w-full rounded-full border border-input bg-field px-3.5 text-[16px] text-field-text transition-colors focus:border-(--ring) max-lg:h-11 pointer-coarse:h-11 lg:text-[14px]'

const TABLE = 'w-full border-collapse text-[14px]'
const QUIET_CELL = 'text-secondary-foreground'

/** One named fact in the strip. Goes inside the <dl>. The line above and to
 * the left of each cell, under a frame that clips one pixel, leaves only the
 * lines between cells showing however they wrap. */
function Fact({
  name,
  className = '',
  children,
}: {
  name: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div className={`min-w-0 border-t border-l border-white/8 px-4 py-3 ${className}`}>
      <dt className="text-[12.5px] text-muted-foreground">{name}</dt>
      <dd className="mt-0.5 text-[15px] font-semibold text-foreground">{children}</dd>
    </div>
  )
}

/** "1 time", "3 times". */
function timesWords(n: number): string {
  return `${n} ${n === 1 ? 'time' : 'times'}`
}

function intervalWords(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  return minutes >= 60 ? 'Every hour' : `Every ${minutes} minutes`
}

export function SystemScreen({
  system,
  uptime,
  cert,
  pausedUntil,
  pauseError,
  pauseHours,
  checks,
  outages,
  actions,
  nowMs,
  timeZone,
}: SystemScreenProps) {
  const latest = checks[0]
  const when = (iso: string, inSentence = false) => {
    const label = whenLabel(iso, nowMs, timeZone)
    // "Today" and "Yesterday" open a label with a capital; inside a sentence
    // they are ordinary words.
    return (
      <time dateTime={iso}>
        {inSentence ? label.replace(/^(Today|Yesterday)/, (word) => word.toLowerCase()) : label}
      </time>
    )
  }
  return (
    <ScreenPage>
      <p className={CRUMB}>
        <Link href="/dashboard/monitors" className={MORE}>
          Systems
        </Link>{' '}
        <span aria-hidden>/</span> {system.name}
      </p>

      <ScreenHead
        title={system.name}
        sentence={
          <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <StatusBadge status={system.status} />
            <span>
              {system.lastCheckedAt ? (
                <>Last checked {when(system.lastCheckedAt, true)}.</>
              ) : (
                'Not checked yet.'
              )}
            </span>
          </span>
        }
      >
        <Link href={`/dashboard/monitors/${system.id}/edit`} className={PILL_PLAIN}>
          Edit
        </Link>
        <Link href={`/dashboard/monitors/${system.id}/delete`} className={PILL_PLAIN}>
          Delete
        </Link>
      </ScreenHead>

      {pauseError ? (
        <p role="alert" className={`${ALERT} mt-5`}>
          {pauseError}
        </p>
      ) : null}

      {pausedUntil !== null ? (
        // Hard to miss on purpose: while this shows, an outage here tells
        // nobody. Amber is attention, not an outage, and the words say which.
        <div
          role="status"
          className="mt-5 flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 rounded-2xl border border-status-pending/40 bg-wash-pending px-[18px] py-3 max-[359px]:px-3"
        >
          <StatusText
            tone="pending"
            label={`Alerts paused until ${pausedUntil}`}
            size={10}
            className="text-[14px] font-semibold"
          />
          <form action={actions.resume}>
            <input type="hidden" name="id" value={system.id} />
            <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
              Resume alerts
            </button>
          </form>
        </div>
      ) : (
        <form action={actions.pause} className="mt-4 flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={system.id} />
          <label htmlFor="pause-hours" className="text-[13.5px] text-secondary-foreground">
            Pause alerts for
          </label>
          <select id="pause-hours" name="hours" defaultValue="1" className={SELECT}>
            {pauseHours.map((hours) => (
              <option key={hours} value={hours}>
                {hours === 1 ? '1 hour' : `${hours} hours`}
              </option>
            ))}
          </select>
          <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
            Pause
          </button>
        </form>
      )}

      <section aria-labelledby="facts-title" className="glass-panel mt-5">
        <h2 id="facts-title" className="sr-only">
          About this system
        </h2>
        <dl className="-mt-px -ml-px grid grid-cols-2 lg:grid-cols-4">
          <Fact name="Address" className={cert ? 'col-span-2' : 'col-span-full'}>
            <span className="font-normal break-all text-secondary-foreground">
              {system.url}
            </span>
          </Fact>
          {cert ? (
            <Fact name="Certificate expires" className="col-span-2">
              {when(cert.expiresAt)}
              <span className="mt-0.5 block font-normal">
                {cert.tone === null ? (
                  <span className="text-[13px] text-muted-foreground">{cert.when}</span>
                ) : (
                  <StatusText
                    tone={cert.tone}
                    label={cert.when}
                    size={8}
                    className="text-[13px] font-medium"
                  />
                )}
              </span>
            </Fact>
          ) : null}
          <Fact name="Up, last 30 days">
            <span className="tabular-nums">{formatUptime(uptime)}</span>
          </Fact>
          <Fact name="Response time, last check">
            <span className="tabular-nums">
              {formatMs(latest ? latest.response_time_ms : null)}
            </span>
          </Fact>
          <Fact name="Checked">{intervalWords(system.intervalSeconds)}</Fact>
          <Fact name="Last checked">
            {system.lastCheckedAt ? when(system.lastCheckedAt) : 'Not yet'}
          </Fact>
        </dl>
      </section>

      <section aria-labelledby="response-title">
        <SectionHead id="response-title" title="Response time" />
        <div className="mt-3">
          <ResponseChart checks={checks} timeZone={timeZone} />
        </div>
      </section>

      <section aria-labelledby="outages-title">
        <SectionHead
          id="outages-title"
          title="Outages"
          href="/dashboard/incidents"
          more="All outages"
        />
        <TablePanel>
          <table aria-labelledby="outages-title" className={TABLE}>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Began
                </th>
                <th scope="col" className={TH}>
                  Status
                </th>
                {/* Not "Lasted": an outage still going is listed here too. */}
                <th scope="col" className={TH}>
                  How long
                </th>
                <th scope="col" className={`${TH} max-sm:hidden`}>
                  Down again
                </th>
              </tr>
            </thead>
            <tbody>
              {outages.length === 0 ? (
                <tr className={LAST_ROW}>
                  <td colSpan={4} className={`${TD_EMPTY} py-5`}>
                    No outages on this system. If it ever fails two checks in a
                    row, the outage is recorded here.
                  </td>
                </tr>
              ) : (
                outages.map((outage) => (
                  <tr key={outage.id} className={LAST_ROW}>
                    <td className={`${TD} sm:whitespace-nowrap`}>
                      <Link href={`/dashboard/incidents/${outage.id}`} className={ROW_NAME}>
                        {when(outage.opened_at)}
                      </Link>
                      {/* A phone has no Down again column, so an outage
                          that came back and fell over says so here. */}
                      {outage.reopenCount > 0 ? (
                        <p className="mt-px text-[13px] text-muted-foreground sm:hidden">
                          {`Down again ${timesWords(outage.reopenCount)}`}
                        </p>
                      ) : null}
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>
                      <IncidentBadge status={outage.status === 'open' ? 'open' : 'resolved'} />
                    </td>
                    <td className={`${TD} ${QUIET_CELL}`}>
                      {outageLength(
                        {
                          opened_at: outage.opened_at,
                          // An outage marked open is still going, whatever
                          // end time an earlier recovery left on it.
                          resolved_at: outage.status === 'open' ? null : outage.resolved_at,
                        },
                        nowMs,
                      )}
                    </td>
                    <td className={`${TD} ${QUIET_CELL} max-sm:hidden`}>
                      {outage.reopenCount > 0 ? timesWords(outage.reopenCount) : 'No'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TablePanel>
      </section>

      <section aria-labelledby="checks-title">
        <SectionHead id="checks-title" title="Recent checks" />
        <TablePanel>
          <table aria-labelledby="checks-title" className={TABLE}>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Checked
                </th>
                <th scope="col" className={TH}>
                  Result
                </th>
                <th scope="col" className={TH_NUM}>
                  Response time
                </th>
                <th scope="col" className={`${TH} max-lg:hidden`}>
                  What went wrong
                </th>
              </tr>
            </thead>
            <tbody>
              {checks.length === 0 ? (
                <tr className={LAST_ROW}>
                  <td colSpan={4} className={`${TD_EMPTY} py-5`}>
                    No checks recorded yet. The next round of checks includes
                    this system.
                  </td>
                </tr>
              ) : (
                checks.map((check) => (
                  <tr key={check.id} className={LAST_ROW}>
                    <td className={`${TD} ${QUIET_CELL} min-[360px]:max-sm:min-w-[7.5rem] sm:whitespace-nowrap`}>
                      {when(check.checked_at)}
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>
                      <StatusBadge status={check.status === 'up' ? 'up' : 'down'} />
                      {/* On a narrow screen the reason has no column of its
                          own, so it sits under the result it explains. */}
                      {check.error_message ? (
                        <p className="mt-px max-w-[30ch] text-[13px] whitespace-normal text-muted-foreground lg:hidden">
                          {check.error_message}
                        </p>
                      ) : null}
                    </td>
                    <td className={`${TD_NUM} ${QUIET_CELL}`}>
                      {formatMs(check.response_time_ms)}
                    </td>
                    <td className={`${TD} text-[13px] text-muted-foreground max-lg:hidden`}>
                      {check.error_message ?? ''}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TablePanel>
      </section>
    </ScreenPage>
  )
}
