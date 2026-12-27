import { notFound } from 'next/navigation'

import { UNKNOWN_MEMBER, resolveUserNames } from '@/lib/auth/user-names'
import { getConversation } from '@/lib/db/chat'
import { getIncident } from '@/lib/db/incidents'
import {
  describeOwnership,
  getTicket,
  getTicketViewer,
  interleaveTrail,
  listTicketComments,
  isTerminalTicketStatus,
  listTicketEvents,
  ownerNameFrom,
  TICKET_STATUSES,
} from '@/lib/db/tickets'
import type { TicketStatus } from '@/lib/db/types'
import { getOrgTimezone } from '@/lib/db/usage'
import {
  addTicketCommentAction,
  adminCloseTicketAction,
  handBackTicketAction,
  memberHideTicketAction,
  memberSetTicketStatusAction,
  takeTicketAction,
  updateTicketStatusAction,
} from '../actions'
import { ownershipSentence } from '../owner-ui'
import { TicketScreen, type ThreadEntry } from './ui'

export const metadata = { title: 'Ticket — Talvext' }

/**
 * Ticket detail: the request, then everything that happened to it, in
 * order. Comments are user content and system events are the trail; they
 * are stored apart and rendered interleaved (Task 3 ruling 5). A ticket id
 * this session cannot see 404s exactly like one that does not exist: RLS
 * returns no row either way, whether the reason is another org or another
 * member's ticket.
 *
 * The status control renders for admins only, but that is presentation:
 * RLS is what makes a non admin status change match zero rows.
 *
 * Who has it (migration 031) is shown to everyone who can see the ticket. An
 * admin also gets Take ticket or Hand it back; the person who asked gets the
 * sentence and nothing to press. That too is presentation: take_ticket and
 * hand_back_ticket are what refuse anyone else.
 */
export default async function TicketDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id } = await params
  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  const ticket = await getTicket(id)
  if (!ticket) notFound()

  const nowMs = new Date().getTime()
  // The zone is for the times on the page: the organization's own clock, as
  // on the list this ticket is opened from.
  const [viewer, comments, events, { timezone: timeZone }] = await Promise.all([
    getTicketViewer(),
    listTicketComments(ticket.id),
    listTicketEvents(ticket.id),
    getOrgTimezone(),
  ])
  // One lookup for every person on the page, the owner included.
  const names = await resolveUserNames([
    ticket.submitted_by,
    ticket.owned_by,
    ...comments.map((c) => c.author),
    ...events.map((e) => e.actor),
  ])
  const nameOf = (userId: string | null) =>
    userId === null ? 'Talvext' : (names.get(userId) ?? UNKNOWN_MEMBER)

  // The incident this ticket was created from, if any (Task 4). Status is read
  // live from the incidents table on every render, so the facts show the
  // incident's current state; the two lifecycles stay independent and neither
  // one drives the other.
  const incident = ticket.incident_id
    ? await getIncident(ticket.incident_id)
    : null

  // The chat conversation this ticket was escalated from, if any (Task 5). The
  // facts link through to the full transcript, which the AI summary in the
  // ticket body condenses; admins can read conversations, the submitter reads
  // their own. Null when the conversation was since removed.
  const conversation = ticket.conversation_id
    ? await getConversation(ticket.conversation_id)
    : null

  const trail = interleaveTrail(comments, events)
  const status = ticket.status as TicketStatus
  // The requester's own view of their own ticket. Admins get the admin
  // controls instead, even on a ticket they submitted, so every screen keeps
  // one obvious set of actions rather than two overlapping ones.
  const isRequester = !viewer.isAdmin && ticket.submitted_by === viewer.userId
  const settled = isTerminalTicketStatus(status)
  const ownership = describeOwnership(
    ticket,
    viewer,
    ownerNameFrom(ticket, names),
  )

  // The request itself opens the conversation, then everything that happened
  // to it, in order.
  const thread: ThreadEntry[] = [
    {
      kind: 'message',
      key: 'request',
      who: nameOf(ticket.submitted_by),
      at: ticket.created_at,
      body: ticket.description,
      internal: false,
    },
    ...trail.map((item): ThreadEntry =>
      item.kind === 'comment'
        ? {
            kind: 'message',
            key: `comment-${item.comment.id}`,
            who: nameOf(item.comment.author),
            at: item.comment.created_at,
            body: item.comment.body,
            // Only an admin is ever sent one of these: the select policy
            // withholds internal rows from every member session.
            internal: item.comment.is_internal,
          }
        : {
            kind: 'event',
            key: `event-${item.event.id}`,
            who: nameOf(item.event.actor),
            at: item.event.occurred_at,
            // The stored detail of these two carries a raw id for the record.
            // The link in the facts is the human one, so the conversation
            // reads plainly here.
            text:
              item.event.event_type === 'created_from_incident'
                ? 'Created from an outage'
                : item.event.event_type === 'created_from_chat'
                  ? 'Created from a chat'
                  : (item.event.detail ?? item.event.event_type),
          },
    ),
  ]

  return (
    <TicketScreen
      nowMs={nowMs}
      timeZone={timeZone}
      ticket={{
        id: ticket.id,
        title: ticket.title,
        status,
        sentBy: nameOf(ticket.submitted_by),
        createdAt: ticket.created_at,
        takenAt: ticket.taken_at,
      }}
      viewer={{ isAdmin: viewer.isAdmin, isRequester }}
      settled={settled}
      ownership={ownership}
      whoHasIt={ownershipSentence(ownership, settled)}
      statuses={TICKET_STATUSES}
      thread={thread}
      outage={
        incident
          ? {
              id: incident.id,
              systemName: incident.monitorName,
              openedAt: incident.opened_at,
              open: incident.status === 'open',
            }
          : null
      }
      chat={conversation ? { id: conversation.id, title: conversation.title } : null}
      justSent={Boolean(asString(sp.submitted))}
      lostRace={asString(sp.notice) === 'already_taken'}
      error={asString(sp.error) || undefined}
      drafts={{
        body: asString(sp.body),
        message: asString(sp.message),
        note: asString(sp.note),
        explanation: asString(sp.explanation),
      }}
      actions={{
        addComment: addTicketCommentAction,
        adminClose: adminCloseTicketAction,
        updateStatus: updateTicketStatusAction,
        memberSetStatus: memberSetTicketStatusAction,
        memberHide: memberHideTicketAction,
        take: takeTicketAction,
        handBack: handBackTicketAction,
      }}
    />
  )
}
