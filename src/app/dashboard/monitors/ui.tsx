import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import { SUPPRESS_PRESET_HOURS } from '@/lib/db/monitors'
import { certBand, certDaysLeft } from '@/lib/monitoring/cert-alerts'
import type { Monitor } from '@/lib/db/types'

import {
  checkMarks,
  checksWords,
  sortSystems,
  spanWords,
  uptimeWords,
} from '../_home/lib'
import { MiniSpark, UptimeStrip } from '../_overview/ui'
import {
  FOOTNOTE,
  H2,
  LAST_ROW,
  PILL,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SegTabs,
  TablePanel,
  TD,
  TD_EMPTY,
  TD_NUM,
  TH,
  TH_NUM,
  type SegTab,
} from '../_shell/table'
import { pauseMonitorAlertsAction, resumeMonitorAlertsAction } from './actions'

/**
 * Shared server rendered pieces for the monitors screens. No client
 * components here: every form posts to a server action and every state
 * round trips through the URL.
 *
 * Color rule: green, amber, and red appear here and only here as status
 * meaning (the reserved --status-* tokens). A paused monitor is not a
 * status, so it stays neutral.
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

export const STATUS_TEXT: Record<StatusKind, string> = {
  up: 'text-status-up',
  down: 'text-status-down',
  pending: 'text-status-pending',
  paused: 'text-quiet',
}

export function StatusBadge({ status }: { status: StatusKind }) {
  // The label was always here, so this was never color alone. What it lacked
  // was a second visual channel: four states drawn as the same circle meant
  // the mark itself said nothing. StatusText gives each one its own shape.
  return <StatusText tone={status} label={STATUS_LABEL[status]} size={8} />
}

/** "in 12 days", "in 1 day", "today", "expired 3 days ago". */
export function certWhen(daysLeft: number): string {
  if (daysLeft > 1) return `in ${daysLeft} days`
  if (daysLeft === 1) return 'in 1 day'
  if (daysLeft === 0) return 'today'
  const ago = -daysLeft
  return `expired ${ago} ${ago === 1 ? 'day' : 'days'} ago`
}

/**
 * The certificate warning chip for a monitor row. Renders nothing when the
 * certificate is healthy or unread: absence of warning IS the healthy state,
 * so a chip only ever means attention. Existing tones, no new silhouette: the
 * amber hollow ring already means "pending attention" and the red diamond
 * already means "down"; the label carries the certificate meaning, which is
 * what keeps this inside the no color alone rule.
 */
export function CertChip({
  certExpiresAt,
  nowMs,
  timeZone,
}: {
  certExpiresAt: string | null
  nowMs: number
  timeZone: string
}) {
  const band = certBand(certExpiresAt, nowMs, timeZone)
  if (band === null) return null
  if (band === 'expired') {
    return (
      <StatusText tone="down" label="Cert expired" size={7} className="text-xs font-medium" />
    )
  }
  const daysLeft = certDaysLeft(certExpiresAt!, nowMs, timeZone)
  const label =
    daysLeft === 0 ? 'Cert expires today' : `Cert expires ${certWhen(daysLeft)}`
  return <StatusText tone="pending" label={label} size={7} className="text-xs font-medium" />
}

/** True when a maintenance window is active on this monitor right now. */
export function alertsPaused(
  monitor: Pick<Monitor, 'suppress_until'>,
  nowMs: number,
): boolean {
  return (
    monitor.suppress_until !== null &&
    Date.parse(monitor.suppress_until) > nowMs
  )
}

/**
 * The pause alerts control (migration 021): duration presets rendering to a
 * concrete until time server side. Admin only by placement: every monitors
 * screen sits behind requireAdmin, and the database gate trigger is the
 * boundary the UI placement merely reflects.
 */
export function PauseAlertsControl({ monitorId }: { monitorId: string }) {
  return (
    <form action={pauseMonitorAlertsAction} className="flex items-center gap-2">
      <input type="hidden" name="id" value={monitorId} />
      <label htmlFor="pause-hours" className="text-xs text-quiet">
        Pause alerts for
      </label>
      <select
        id="pause-hours"
        name="hours"
        defaultValue="1"
        className="appearance-none rounded-button border border-(--ghost-border) bg-transparent px-3 py-2.5 text-sm font-semibold text-ghost-text"
      >
        {SUPPRESS_PRESET_HOURS.map((hours) => (
          <option key={hours} value={hours}>
            {hours === 1 ? '1 hour' : `${hours} hours`}
          </option>
        ))}
      </select>
      <button type="submit" className={ghostButton}>
        Pause
      </button>
    </form>
  )
}

/**
 * The loud state while a window is active: an amber banner with the until
 * time in the org zone and a one click resume. Impossible to miss is the
 * ruling; this sits above the stat cards, full width, in the reserved amber.
 */
export function AlertsPausedBanner({
  monitorId,
  untilLabel,
}: {
  monitorId: string
  untilLabel: string
}) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-status-pending/40 bg-wash-pending px-5 py-4"
    >
      <StatusText
        tone="pending"
        label={`Alerts paused until ${untilLabel}`}
        size={9}
        className="text-sm font-semibold"
      />
      <form action={resumeMonitorAlertsAction}>
        <input type="hidden" name="id" value={monitorId} />
        <button type="submit" className={ghostButton}>
          Resume alerts
        </button>
      </form>
    </div>
  )
}

export function formatMs(ms: number | null): string {
  return ms === null ? '—' : `${ms} ms`
}

export function formatUptime(percent: number | null): string {
  return percent === null ? '—' : `${percent.toFixed(2)}%`
}

/** The check cadence in words: "every 5 min", "every 1 hour". */
export function formatInterval(seconds: number): string {
  if (seconds % 3600 === 0) {
    const hours = seconds / 3600
    return `every ${hours} ${hours === 1 ? 'hour' : 'hours'}`
  }
  return `every ${Math.round(seconds / 60)} min`
}

/** Server rendered timestamps stay in UTC so output never depends on the
 * server's locale or timezone (and can never mismatch a future hydration). */
export function formatUtc(iso: string): string {
  const d = new Date(iso)
  const month = d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${month} ${d.getUTCDate()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`
}

export const primaryButton =
  'inline-flex items-center justify-center rounded-button bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover'

export const ghostButton =
  'inline-flex items-center justify-center rounded-button border border-(--ghost-border) px-4 py-2.5 text-sm font-semibold text-ghost-text transition-colors hover:border-(--ghost-border-hover) hover:bg-(--ghost-hover-bg)'

const fieldClass =
  'h-12 w-full rounded-field border border-input bg-field px-4 text-sm text-field-text transition-colors placeholder:text-placeholder focus:border-(--ring) focus:bg-field-focus'

const INTERVAL_OPTIONS = [
  { seconds: 300, label: 'Every 5 minutes' },
  { seconds: 600, label: 'Every 10 minutes' },
  { seconds: 900, label: 'Every 15 minutes' },
  { seconds: 1800, label: 'Every 30 minutes' },
  { seconds: 3600, label: 'Every hour' },
]

export type MonitorFormDefaults = {
  name: string
  url: string
  intervalSeconds: number
  active?: boolean
}

/**
 * The add and edit form. `error` and the defaults come from query params on
 * a failed submit, so the user's input survives the round trip.
 */
export function MonitorForm({
  action,
  submitLabel,
  cancelHref,
  defaults,
  showActive = false,
  monitorId,
  error,
}: {
  action: (formData: FormData) => Promise<void>
  submitLabel: string
  cancelHref: string
  defaults: MonitorFormDefaults
  showActive?: boolean
  monitorId?: string
  error?: string
}) {
  return (
    <form action={action} className="flex w-full max-w-md flex-col gap-5">
      {monitorId ? <input type="hidden" name="id" value={monitorId} /> : null}

      {error ? (
        <p role="alert" className="rounded-field border border-(--status-down) px-4 py-3 text-sm text-status-down">
          {error}
        </p>
      ) : null}

      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Name</span>
        <input
          name="name"
          type="text"
          required
          maxLength={120}
          defaultValue={defaults.name}
          placeholder="Marketing site"
          className={fieldClass}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">URL</span>
        <input
          name="url"
          type="url"
          required
          defaultValue={defaults.url}
          placeholder="https://example.com"
          className={fieldClass}
        />
        <span className="text-xs text-quiet">
          http or https. We check it with a simple GET request.
        </span>
      </label>

      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-muted-foreground">Check interval</span>
        <select
          name="interval"
          defaultValue={String(defaults.intervalSeconds)}
          className={`${fieldClass} appearance-none`}
        >
          {INTERVAL_OPTIONS.map((opt) => (
            <option key={opt.seconds} value={opt.seconds}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      {showActive ? (
        <label className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <input
            name="active"
            type="checkbox"
            defaultChecked={defaults.active ?? true}
            className="h-4 w-4 accent-(--primary)"
          />
          Active. Uncheck to pause checks without losing history.
        </label>
      ) : null}

      <div className="mt-1 flex items-center gap-3">
        <button type="submit" className={primaryButton}>
          {submitLabel}
        </button>
        <Link href={cancelHref} className={ghostButton}>
          Cancel
        </Link>
      </div>
    </form>
  )
}

// ---------------------------------------------------------------------------
// The Systems screen: the list of everything Talvext watches.

/** Which systems the list shows. Anything else in the address means all. */
export type SystemsTab = 'all' | StatusKind

/** Reads the `tab` search parameter. An unknown value is all, never an
 * error: a link somebody mistyped still opens the page. */
export function parseSystemsTab(raw: string | string[] | undefined): SystemsTab {
  return raw === 'down' || raw === 'up' || raw === 'paused' || raw === 'pending'
    ? raw
    : 'all'
}

/**
 * The sentence under the title: how many systems are down, out of how many.
 * It counts the last known state of each system and claims nothing more.
 */
export function systemsSentence(total: number, down: number): string {
  if (total === 0) return 'Talvext is not watching any systems yet.'
  if (total === 1) {
    return down === 1 ? 'Your one system is down.' : 'Your one system is not down.'
  }
  if (down === 0) return `None of your ${total} systems are down.`
  if (down === total) return `All ${total} systems are down.`
  return `${down} of ${total} ${down === 1 ? 'systems is' : 'systems are'} down.`
}

/** The part of an address a person recognizes: "portal.example.com". */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** "checked 3 minutes ago", for the quiet line under a system's name. */
export function checkedWords(lastCheckedAt: string | null, nowMs: number): string {
  if (lastCheckedAt === null) return 'not checked yet'
  const ms = Math.max(0, nowMs - Date.parse(lastCheckedAt))
  return ms < 60_000 ? 'checked just now' : `checked ${spanWords(ms)} ago`
}

/** How often a system is checked, as the Checked cell says it: "Every 5
 * min", "Every hour", "Every 2 hours". */
export function intervalWords(seconds: number): string {
  if (seconds === 3600) return 'Every hour'
  const words = formatInterval(seconds)
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// What the Response time cell says when the last check has no time to show.
const NO_RESPONSE: Record<StatusKind, string> = {
  up: 'Nothing yet',
  down: 'Failed',
  pending: 'Not checked yet',
  paused: 'Not checked',
}

// What the table says when the chosen filter holds nothing.
const NONE_IN_TAB: Record<SystemsTab, string> = {
  all: 'Talvext is not watching any systems yet.',
  down: 'No systems are down.',
  up: 'No systems are up.',
  pending: 'No systems are waiting for a first check.',
  paused: 'No systems are paused.',
}

/** One system as the list needs it: a monitor with its recent checks. */
export type SystemsScreenItem = Pick<
  Monitor,
  | 'id'
  | 'name'
  | 'url'
  | 'active'
  | 'last_status'
  | 'last_checked_at'
  | 'interval_seconds'
  | 'cert_expires_at'
  | 'suppress_until'
> & {
  lastResponseMs: number | null
  uptimePercent30d: number | null
  recentChecks: Array<{ status: string; responseMs: number | null }>
}

/**
 * The whole Systems screen, from rows the page has already fetched. One
 * table: the state of each system in a word, its name, its recent checks as
 * a strip with the response time line under it, and three figures.
 *
 * Presentation only. Every count comes from the rows it is given, so the
 * sentence, the filters and the table can never disagree.
 */
export function SystemsScreen({
  systems,
  tab,
  nowMs,
  timeZone,
}: {
  /** Every system of the organization, by name. */
  systems: SystemsScreenItem[]
  tab: SystemsTab
  nowMs: number
  /** The organization clock, for when a certificate runs out. */
  timeZone: string
}) {
  // What is down leads the list, as it does on the dashboard.
  const rows = sortSystems(
    systems.map((system) => ({ system, status: monitorStatus(system) })),
  )
  const count = (status: StatusKind) =>
    rows.filter((row) => row.status === status).length
  const shown = tab === 'all' ? rows : rows.filter((row) => row.status === tab)

  const choice = (key: SystemsTab, label: string, n: number): SegTab => ({
    key,
    label,
    count: n,
    href: key === 'all' ? '/dashboard/monitors' : `/dashboard/monitors?tab=${key}`,
    current: key === tab,
  })
  const tabs = [
    choice('all', 'All', rows.length),
    choice('down', 'Down', count('down')),
    choice('up', 'Up', count('up')),
    choice('paused', 'Paused', count('paused')),
  ]
  // Pending lasts only until a new system's first check, so its filter is
  // offered only while there is something behind it.
  if (count('pending') > 0 || tab === 'pending') {
    tabs.push(choice('pending', STATUS_LABEL.pending, count('pending')))
  }

  return (
    <ScreenPage>
      <ScreenHead
        title="Systems"
        sentence={systemsSentence(rows.length, count('down'))}
      >
        {rows.length > 0 ? (
          <Link href="/dashboard/monitors/new" className={PILL}>
            Add a system
          </Link>
        ) : null}
      </ScreenHead>

      {rows.length === 0 ? (
        <section
          aria-labelledby="no-systems-title"
          className="glass-panel mt-5 max-w-xl px-[18px] py-5"
        >
          <h2 id="no-systems-title" className={H2}>
            No systems yet
          </h2>
          <p className="mt-2 text-[14px] leading-relaxed text-pretty text-secondary-foreground">
            A system is a web address that Talvext checks on a schedule. Each
            check records whether the address answered and how fast. Add your
            first one and Talvext starts watching it for you.
          </p>
          <Link href="/dashboard/monitors/new" className={`${PILL} mt-4`}>
            Add your first system
          </Link>
        </section>
      ) : (
        <>
          <SegTabs label="Filter systems" tabs={tabs} />
          <TablePanel>
            <table aria-label="Systems" className="w-full border-collapse text-[14px]">
              <thead>
                <tr>
                  <th scope="col" className={TH}>
                    Status
                  </th>
                  <th scope="col" className={TH}>
                    Name
                  </th>
                  <th scope="col" className={`${TH} max-sm:hidden`}>
                    Recent checks
                  </th>
                  <th scope="col" className={`${TH_NUM} max-lg:hidden`}>
                    Response time
                  </th>
                  <th scope="col" className={`${TH_NUM} max-lg:hidden`}>
                    Up, last 30 days
                  </th>
                  <th scope="col" className={`${TH} max-xl:hidden`}>
                    Checked
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr className={LAST_ROW}>
                    <td colSpan={6} className={`${TD_EMPTY} py-6`}>
                      {NONE_IN_TAB[tab]}
                    </td>
                  </tr>
                ) : (
                  shown.map(({ system, status }) => {
                    const paused = status === 'paused'
                    // Drawn once and placed twice: in its own column, and on
                    // a phone under the name, where it has room for itself.
                    // Only one of the two is ever displayed.
                    const checks = (
                      <>
                        <UptimeStrip
                          marks={checkMarks(system.recentChecks, paused)}
                          label={checksWords(system.recentChecks, paused)}
                        />
                        {paused ? null : (
                          <MiniSpark
                            values={system.recentChecks.map((c) => c.responseMs)}
                          />
                        )}
                      </>
                    )
                    return (
                      <tr
                        key={system.id}
                        className={`${LAST_ROW} transition-colors duration-150 hover:bg-(--tile-bg)`}
                      >
                        <td className={`${TD} whitespace-nowrap`}>
                          <StatusText
                            tone={status}
                            label={STATUS_LABEL[status]}
                            size={10}
                            className="text-[13px] font-semibold"
                          />
                        </td>
                        <td className={TD}>
                          <Link
                            href={`/dashboard/monitors/${system.id}`}
                            className={ROW_NAME}
                          >
                            {system.name}
                          </Link>
                          <p className="mt-px text-[13px] [overflow-wrap:anywhere] text-muted-foreground">
                            {hostOf(system.url)} ·{' '}
                            {checkedWords(system.last_checked_at, nowMs)}
                          </p>
                          <SystemNotes
                            system={system}
                            nowMs={nowMs}
                            timeZone={timeZone}
                          />
                          <div className="mt-2 sm:hidden">{checks}</div>
                        </td>
                        <td className={`${TD} max-sm:hidden`}>{checks}</td>
                        <td className={`${TD_NUM} text-secondary-foreground max-lg:hidden`}>
                          {status === 'up' && system.lastResponseMs !== null
                            ? `${system.lastResponseMs} ms`
                            : NO_RESPONSE[status]}
                        </td>
                        <td className={`${TD_NUM} text-secondary-foreground max-lg:hidden`}>
                          {uptimeWords(system.uptimePercent30d)}
                        </td>
                        <td
                          className={`${TD} whitespace-nowrap text-secondary-foreground max-xl:hidden`}
                        >
                          {intervalWords(system.interval_seconds)}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </TablePanel>
          <p className={FOOTNOTE}>
            Each mark is one check, oldest on the left. A tall mark is a check
            that answered and a short mark is one that failed. The line under
            the marks is how long each answer took.
          </p>
        </>
      )}
    </ScreenPage>
  )
}

/** The warnings a row carries under its name: a certificate about to run
 * out, and alerts switched off for now. Nothing at all when neither holds. */
function SystemNotes({
  system,
  nowMs,
  timeZone,
}: {
  system: Pick<Monitor, 'cert_expires_at' | 'suppress_until'>
  nowMs: number
  timeZone: string
}) {
  const cert = certBand(system.cert_expires_at, nowMs, timeZone) !== null
  const quiet = alertsPaused(system, nowMs)
  if (!cert && !quiet) return null
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
      <CertChip
        certExpiresAt={system.cert_expires_at}
        nowMs={nowMs}
        timeZone={timeZone}
      />
      {quiet ? (
        <StatusText
          tone="paused"
          label="Alerts paused"
          size={7}
          className="text-xs font-medium"
        />
      ) : null}
    </p>
  )
}
