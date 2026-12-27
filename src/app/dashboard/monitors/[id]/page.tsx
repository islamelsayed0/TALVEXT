import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { listMonitorIncidents } from '@/lib/db/incidents'
import {
  getMonitor,
  getUptimePercent30d,
  listRecentChecks,
  SUPPRESS_PRESET_HOURS,
} from '@/lib/db/monitors'
import { getOrgTimezone, zonedMinuteLabel } from '@/lib/db/usage'
import { certBand, certDaysLeft } from '@/lib/monitoring/cert-alerts'
import { pauseMonitorAlertsAction, resumeMonitorAlertsAction } from '../actions'
import { alertsPaused, certWhen, monitorStatus } from '../ui'
import { SystemScreen } from './ui'

export const metadata = { title: 'System — Talvext' }

/**
 * Monitor detail: current status, the 30 day uptime figure, response time
 * over the recent checks, incident history, and the recent raw checks.
 *
 * A monitor id belonging to another org 404s exactly like one that does
 * not exist: RLS returns no row either way, and the UI must not be able
 * to tell the difference.
 */
export default async function MonitorDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ pause_error?: string }>
}) {
  await requireAdmin()

  const { id } = await params
  const { pause_error: pauseError } = await searchParams
  const monitor = await getMonitor(id)
  if (!monitor) notFound()

  const [checks, uptime, incidents, { timezone: timeZone }] = await Promise.all([
    listRecentChecks(monitor.id),
    getUptimePercent30d(monitor.id),
    listMonitorIncidents(monitor.id),
    getOrgTimezone(),
  ])

  // The certificate card exists only for https monitors whose expiry has been
  // read: http monitors show nothing (spec ruling 2), and an unread cert is
  // silence rather than an empty state.
  const nowMs = new Date().getTime()
  const paused = alertsPaused(monitor, nowMs)
  const certExpiresAt = monitor.url.startsWith('https:')
    ? monitor.cert_expires_at
    : null
  const certDays = certExpiresAt
    ? certDaysLeft(certExpiresAt, nowMs, timeZone)
    : null
  const certToneBand = certExpiresAt
    ? certBand(certExpiresAt, nowMs, timeZone)
    : null

  return (
    <SystemScreen
      system={{
        id: monitor.id,
        name: monitor.name,
        url: monitor.url,
        status: monitorStatus(monitor),
        lastCheckedAt: monitor.last_checked_at,
        intervalSeconds: monitor.interval_seconds,
      }}
      uptime={uptime}
      cert={
        certExpiresAt !== null && certDays !== null
          ? {
              expiresAt: certExpiresAt,
              when: certWhen(certDays),
              tone:
                certToneBand === null
                  ? null
                  : certToneBand === 'expired'
                    ? 'down'
                    : 'pending',
            }
          : null
      }
      pausedUntil={
        paused && monitor.suppress_until !== null
          ? zonedMinuteLabel(Date.parse(monitor.suppress_until), timeZone)
          : null
      }
      pauseError={pauseError}
      pauseHours={SUPPRESS_PRESET_HOURS}
      checks={checks}
      outages={incidents}
      actions={{
        pause: pauseMonitorAlertsAction,
        resume: resumeMonitorAlertsAction,
      }}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
