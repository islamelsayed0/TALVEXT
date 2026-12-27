import type { StatusTone } from '@/components/status-mark'

import { clockLabel, dayOrClockLabel } from '../_home/lib'
import { navFor } from '../nav-items'

export { titleFromMessage } from './title'

/**
 * The staff home, as pure logic: what the headline may claim, how one text
 * box becomes a request, and what a person is told about requests they sent.
 * No data access here; the page fetches and this decides.
 */

export type StaffHeadline = {
  title: string
  /** The words the headline turns on, always a piece of the title, or null. */
  accent: string | null
  subtitle: string
}

const ASK = 'If something is not working for you, tell your IT team below.'

/**
 * The top of the staff home.
 *
 * Talvext watches an office's systems, not this person's own computer, so it
 * never says everything works. The most it claims is that nothing is known
 * to be down, and only while monitoring is fresh. An open incident is a fact
 * whatever the monitoring state, so it leads.
 */
export function staffHeadline(input: {
  firstName: string | null
  openIncidents: number
  monitoringFresh: boolean
}): StaffHeadline {
  if (input.openIncidents > 0) {
    return {
      title: 'IT is on it',
      accent: 'on it',
      subtitle:
        'Your IT team already knows something is down and is working on it. If your problem is something else, tell them below.',
    }
  }
  const name = input.firstName?.trim() || null
  return {
    title: name ? `Hi, ${name}` : 'Hi there',
    accent: name,
    subtitle: input.monitoringFresh
      ? `Nothing is known to be down right now. ${ASK}`
      : ASK,
  }
}

export type RequestLine = { tone: StatusTone; label: string; detail: string }

/** What a person is told about one request they sent. */
export function requestLine(
  ticket: { status: string; created_at: string; resolved_at: string | null },
  nowMs: number,
  timeZone: string,
): RequestLine {
  const when = (iso: string) => {
    const label = dayOrClockLabel(iso, nowMs, timeZone)
    return `${label === clockLabel(iso, timeZone) ? 'at' : 'on'} ${label}`
  }
  switch (ticket.status) {
    case 'open':
      return {
        tone: 'pending',
        label: 'Waiting',
        detail: `Sent ${when(ticket.created_at)}. Waiting on your IT team.`,
      }
    case 'in_progress':
      return {
        tone: 'active',
        label: 'In progress',
        detail: 'Your IT team is working on it.',
      }
    case 'resolved':
      return {
        tone: 'up',
        label: 'Done',
        detail: ticket.resolved_at
          ? `Marked done ${when(ticket.resolved_at)}.`
          : 'Marked done.',
      }
    case 'canceled':
      return {
        tone: 'paused',
        label: 'Canceled',
        detail: 'This request was canceled.',
      }
    default:
      return { tone: 'paused', label: 'Unknown', detail: 'Open it for details.' }
  }
}

/** How many of a person's requests the home shows before linking to the rest. */
export const LATELY_LIMIT = 4

/**
 * The person's own latest requests, most recently touched first. Filtered by
 * who sent them because an admin who opens the staff view can read every
 * ticket in the office, and this screen is about their own.
 */
export function buildLately<
  T extends { submitted_by: string; updated_at: string },
>(input: { tickets: T[]; userId: string }): { items: T[]; more: number } {
  const mine = input.tickets
    .filter((t) => t.submitted_by === input.userId)
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
  return {
    items: mine.slice(0, LATELY_LIMIT),
    more: Math.max(0, mine.length - LATELY_LIMIT),
  }
}

const OWN_LIST_HREF = '/dashboard/tickets'

/** The words for a person's own requests, and the link to all of them. */
export type OwnList = {
  /** The title over the latest few. */
  title: string
  /** The link to the full list, named as this person's menu names it. */
  all: { href: string; label: string }
  /** Where every one of their requests is listed, the old ones included. */
  everything: string
}

/**
 * What a person's own requests are called on this screen. The full list is
 * one page with two names: the menu calls it My requests for staff and
 * Tickets for an admin, so the link here reads the name off the menu and can
 * never disagree with it. The title follows the same noun.
 *
 * `everything` is where "See all of them" leads. This screen counts every
 * request the person ever sent, and a member's list opens on its recent view,
 * which leaves out the ones that finished more than a week ago or that they
 * removed: the very ones the count is about. So for a member it asks for the
 * whole list. An admin's list is the queue, which has no recent view and
 * holds every ticket whatever its age.
 */
export function ownList(isAdmin: boolean): OwnList {
  const label =
    navFor(isAdmin).find((item) => item.href === OWN_LIST_HREF)?.label ??
    'Tickets'
  return {
    title: isAdmin ? 'Your recent tickets' : 'Your recent requests',
    all: { href: OWN_LIST_HREF, label },
    everything: isAdmin ? OWN_LIST_HREF : `${OWN_LIST_HREF}?show=all`,
  }
}

/** The line under the latest few, when there are more than the ones shown. */
export function olderSentence(more: number, isAdmin: boolean): string | null {
  if (more <= 0) return null
  const noun = isAdmin ? 'ticket' : 'request'
  return more === 1
    ? `You have one older ${noun}.`
    : `You have ${more} older ${noun}s.`
}
