import { auth, currentUser } from '@clerk/nextjs/server'

import { getActiveOrgViewer } from '@/lib/auth/org-viewer'
import { chatEntryMode } from '@/lib/billing/managed-ai'
import { orgHasKey } from '@/lib/db/api-keys'
import { listArticles } from '@/lib/db/articles'
import { readSweepHeartbeat } from '@/lib/db/heartbeat'
import { countOpenIncidents } from '@/lib/db/incidents'
import { listTicketsForRequester } from '@/lib/db/tickets'
import { getOrgTimezone } from '@/lib/db/usage'

import { sendToItAction } from '../_staff/actions'
import { buildLately, ownList, staffHeadline } from '../_staff/lib'
import { type AssistantNote, StaffHome } from '../_staff/ui'
import { publishedOnly } from './articles/lib'

export const metadata = { title: 'Home — Talvext' }

/**
 * Get support: one screen, one obvious action. Members land here, and an
 * admin reaches it from Get support in the menu, as the staff view.
 *
 * What is on it: a line that says whether IT already knows about a problem,
 * one text box that sends straight to IT, and what became of the person's
 * own requests. Nothing here has a value without a source: Talvext does not
 * watch this person's computer yet, so the page never says it is working; it
 * says at most that nothing is known to be down.
 *
 * Behavior carried over from the Help home (Task 5 addendum, F13 PR 3):
 *   - The assistant door appears only when asking is open (a provider key, or
 *     managed answers with allowance left). Without it every path is the
 *     request box, never a dead end.
 *   - When the month's included answers are spent, or the assistant is
 *     unavailable, the page says so in plain words.
 *   - An admin with no key sees a quiet pointer to settings.
 *   - The outage line stays jargon free and links nowhere: members cannot
 *     open incident detail.
 */
export default async function StaffHomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const nowMs = new Date().getTime()
  const [
    sp,
    user,
    hasKey,
    viewer,
    openIncidents,
    articles,
    { orgId },
    sweep,
    { tickets },
    { timezone: timeZone },
  ] = await Promise.all([
    searchParams,
    currentUser(),
    orgHasKey(),
    getActiveOrgViewer(),
    countOpenIncidents(),
    listArticles(),
    auth(),
    readSweepHeartbeat(nowMs),
    // Everything of theirs, not only the tidy default view: the home shows
    // the latest few whatever their state, so a request marked done this
    // morning is still there to be seen.
    listTicketsForRequester(true, nowMs),
    getOrgTimezone(),
  ])
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  // byok and managed open the ask door; capped and unavailable degrade to
  // the request box with plain copy; none keeps the no key experience.
  const entry = orgId ? await chatEntryMode(orgId, hasKey) : 'none'
  const askOpen = entry === 'byok' || entry === 'managed'
  // What this session can actually read (RLS already decided); the door only
  // appears when there is something behind it.
  const readable = publishedOnly(articles).length

  const { items, more } = buildLately({ tickets, userId: viewer.userId })

  // The person's full list is the link beside the table's title, named as
  // their own menu names it, so it is not repeated among the doors.
  const doors = [
    ...(readable > 0
      ? [{ href: '/dashboard/help/articles', label: 'Documents' }]
      : []),
    ...(askOpen
      ? [{ href: '/dashboard/chat/new', label: 'Ask the assistant' }]
      : []),
  ]

  const assistantNote: AssistantNote =
    entry === 'capped' || entry === 'unavailable'
      ? entry
      : entry === 'none' && viewer.isAdmin
        ? 'admin-no-key'
        : null

  return (
    <StaffHome
      headline={staffHeadline({
        firstName: user?.firstName ?? null,
        openIncidents,
        monitoringFresh: sweep.state === 'fresh',
      })}
      error={asString(sp.error) || null}
      defaultMessage={asString(sp.message)}
      sendAction={sendToItAction}
      lately={items}
      more={more}
      own={ownList(viewer.isAdmin)}
      isAdmin={viewer.isAdmin}
      doors={doors}
      assistantNote={assistantNote}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
