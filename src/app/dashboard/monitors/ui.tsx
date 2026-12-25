import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import { SUPPRESS_PRESET_HOURS } from '@/lib/db/monitors'
import { certBand, certDaysLeft } from '@/lib/monitoring/cert-alerts'
import type { Monitor } from '@/lib/db/types'

import {
  ALERT,
  FIELD,
  FIELD_LABEL,
  FormField,
  PILL_GO,
  PILL_QUIET,
  STATUS,
} from '../_shell/glass'
import { pauseMonitorAlertsAction, resumeMonitorAlertsAction } from './actions'

/**
 * Shared server rendered pieces for the monitors screens. No client
 * components here: every form posts to a server action and every state
 * round trips through the URL.
 *
 * Color rule: green, amber, and red appear here and only here as status
 * meaning (the reserved --status-* tokens), always beside a shape and a
 * word. A paused monitor is not a status, so it stays neutral.
 */

export {
  monitorStatus,
  STATUS_LABEL,
  type StatusKind,
} from './lib'

/** "in 12 days", "in 1 day", "today", "expired 3 days ago". */
export function certWhen(daysLeft: number): string {
  if (daysLeft > 1) return `in ${daysLeft} days`
  if (daysLeft === 1) return 'in 1 day'
  if (daysLeft === 0) return 'today'
  const ago = -daysLeft
  return `expired ${ago} ${ago === 1 ? 'day' : 'days'} ago`
}

const CHIP = 'text-[13.5px] font-medium'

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
    return <StatusText tone="down" label="Cert expired" size={8} className={CHIP} />
  }
  const daysLeft = certDaysLeft(certExpiresAt!, nowMs, timeZone)
  const label =
    daysLeft === 0 ? 'Cert expires today' : `Cert expires ${certWhen(daysLeft)}`
  return <StatusText tone="pending" label={label} size={8} className={CHIP} />
}

/** The row chip for an active maintenance window. */
export function AlertsPausedChip() {
  return <StatusText tone="paused" label="Alerts paused" size={8} className={CHIP} />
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
    <form
      action={pauseMonitorAlertsAction}
      className="flex flex-wrap items-end gap-2.5"
    >
      <input type="hidden" name="id" value={monitorId} />
      <div className="flex min-w-0 flex-col gap-2">
        <label htmlFor="pause-hours" className={FIELD_LABEL}>
          Pause alerts for
        </label>
        <div className="w-40">
          <select id="pause-hours" name="hours" defaultValue="1" className={FIELD}>
            {SUPPRESS_PRESET_HOURS.map((hours) => (
              <option key={hours} value={hours}>
                {hours === 1 ? '1 hour' : `${hours} hours`}
              </option>
            ))}
          </select>
        </div>
      </div>
      <button type="submit" className={PILL_QUIET}>
        Pause
      </button>
    </form>
  )
}

/**
 * The loud state while a window is active: the until time in the org zone
 * and a one click resume. Impossible to miss is the ruling; this sits above
 * everything else on the monitor, full width, in the reserved amber with its
 * ring.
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
      className="glass-pane flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-[20px] px-6 py-4"
    >
      <StatusText
        tone="pending"
        label={`Alerts paused until ${untilLabel}`}
        size={11}
        className={STATUS}
      />
      <form action={resumeMonitorAlertsAction}>
        <input type="hidden" name="id" value={monitorId} />
        <button type="submit" className={PILL_QUIET}>
          Resume alerts
        </button>
      </form>
    </div>
  )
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

/* The two buttons of the pages that are not in the glass look yet (tickets,
 * incidents, the library, settings). The monitors and inventory screens use
 * the kit's pills; these stay until those pages are rebuilt. */
export const primaryButton =
  'inline-flex items-center justify-center rounded-button bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary-hover'

export const ghostButton =
  'inline-flex items-center justify-center rounded-button border border-(--ghost-border) px-4 py-2.5 text-sm font-semibold text-ghost-text transition-colors hover:border-(--ghost-border-hover) hover:bg-(--ghost-hover-bg)'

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
    <form action={action} className="flex flex-col gap-6">
      {monitorId ? <input type="hidden" name="id" value={monitorId} /> : null}

      {error ? (
        <p role="alert" className={ALERT}>
          {error}
        </p>
      ) : null}

      <FormField id="monitor-name" label="Name">
        <input
          id="monitor-name"
          name="name"
          type="text"
          required
          maxLength={120}
          defaultValue={defaults.name}
          placeholder="Marketing site"
          className={FIELD}
        />
      </FormField>

      <FormField
        id="monitor-url"
        label="Address"
        hint="It starts with http or https. Talvext asks for it with a plain GET request."
      >
        <input
          id="monitor-url"
          name="url"
          type="url"
          required
          defaultValue={defaults.url}
          placeholder="https://example.com"
          aria-describedby="monitor-url-hint"
          className={`${FIELD} font-mono`}
        />
      </FormField>

      <FormField id="monitor-interval" label="How often to check">
        <select
          id="monitor-interval"
          name="interval"
          defaultValue={String(defaults.intervalSeconds)}
          className={`${FIELD} sm:w-64`}
        >
          {INTERVAL_OPTIONS.map((opt) => (
            <option key={opt.seconds} value={opt.seconds}>
              {opt.label}
            </option>
          ))}
        </select>
      </FormField>

      {showActive ? (
        <div className="flex items-start gap-3">
          <input
            id="monitor-active"
            name="active"
            type="checkbox"
            defaultChecked={defaults.active ?? true}
            aria-describedby="monitor-active-hint"
            className="mt-1 h-[18px] w-[18px] flex-none accent-(--primary)"
          />
          <div className="flex flex-col gap-1">
            <label htmlFor="monitor-active" className={FIELD_LABEL}>
              Active
            </label>
            <p id="monitor-active-hint" className="text-[14px] leading-relaxed text-muted-foreground">
              Untick it to pause checks without losing history.
            </p>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2.5 pt-1">
        <button type="submit" className={PILL_GO}>
          {submitLabel}
        </button>
        <Link href={cancelHref} className={PILL_QUIET}>
          Cancel
        </Link>
      </div>
    </form>
  )
}
