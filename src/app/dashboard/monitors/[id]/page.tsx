import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { listMonitorIncidents } from '@/lib/db/incidents'
import {
  getMonitor,
  getUptimePercent30d,
  listRecentChecks,
} from '@/lib/db/monitors'
import { getOrgTimezone } from '@/lib/db/usage'

import { MonitorScreen } from '../screens'

export const metadata = { title: 'Monitor — Talvext' }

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

  return (
    <MonitorScreen
      monitor={monitor}
      checks={checks}
      uptime={uptime}
      incidents={incidents}
      pauseError={pauseError ?? null}
      nowMs={new Date().getTime()}
      timeZone={timeZone}
    />
  )
}
