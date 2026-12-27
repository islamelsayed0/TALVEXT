import { notFound } from 'next/navigation'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { getIncident, listIncidentEvents } from '@/lib/db/incidents'
import { listTicketsForIncident } from '@/lib/db/tickets'
import type { TicketStatus } from '@/lib/db/types'
import { getOrgTimezone } from '@/lib/db/usage'
import { incidentTicketPrefill } from '../ui'
import { OutageScreen } from './ui'

export const metadata = { title: 'Outage — Talvext' }

/**
 * Incident detail: the record of one outage. The timeline is the feature.
 * Every event on it was written by the system when it happened; nobody can
 * edit or remove one, so what this page shows is what actually occurred.
 *
 * An incident id belonging to another org 404s exactly like one that does
 * not exist: RLS returns no row either way, and the UI must not be able to
 * tell the difference.
 */
export default async function IncidentDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const incident = await getIncident(id)
  if (!incident) notFound()

  const [events, viewer, linkedTickets, { timezone: timeZone }] =
    await Promise.all([
      listIncidentEvents(incident.id),
      requireAdmin(),
      listTicketsForIncident(incident.id),
      // Every time on the page is said on the organization's clock, as the
      // Outages list says it.
      getOrgTimezone(),
    ])
  const open = incident.status === 'open'
  const reopenCount = events.filter((e) => e.event_type === 'reopened').length

  // The Create ticket button prefills the normal Get help form and carries the
  // incident id so the new ticket links back (Task 4). Admin only, since
  // ticket workflow is an admin concern; RLS still allows a same org link from
  // anyone, so this button is presentation, not the security boundary.
  const prefill = incidentTicketPrefill({
    monitorName: incident.monitorName,
    monitorUrl: incident.monitorUrl,
    openedAt: incident.opened_at,
    status: open ? 'open' : 'resolved',
    reopenCount,
  })
  const createTicketHref = `/dashboard/help/ticket?${new URLSearchParams({
    title: prefill.title,
    description: prefill.description,
    incident_id: incident.id,
  })}`

  return (
    <OutageScreen
      outage={{
        systemId: incident.monitor_id,
        systemName: incident.monitorName,
        systemUrl: incident.monitorUrl,
        open,
        openedAt: incident.opened_at,
        resolvedAt: incident.resolved_at,
      }}
      nowMs={new Date().getTime()}
      timeZone={timeZone}
      events={events.map((event) => ({
        id: event.id,
        type: event.event_type,
        at: event.occurred_at,
        detail: event.detail,
      }))}
      isAdmin={viewer.isAdmin}
      createTicketHref={createTicketHref}
      tickets={linkedTickets.map((ticket) => ({
        id: ticket.id,
        title: ticket.title,
        status: ticket.status as TicketStatus,
      }))}
    />
  )
}
