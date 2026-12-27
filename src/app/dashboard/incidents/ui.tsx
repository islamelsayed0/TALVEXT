import Link from 'next/link'

import { StatusText } from '@/components/status-mark'
import type { IncidentEventType, IncidentStatus } from '@/lib/db/types'

import { clockLabel, dayOrClockLabel, outageNote } from '../_home/lib'
import {
  FOOTNOTE,
  LAST_ROW,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SegTabs,
  TablePanel,
  TD,
  TD_EMPTY,
  TH,
} from '../_shell/table'
import { formatUtc } from '../monitors/ui'

/**
 * Shared server rendered pieces for the incidents screens. Same rules as
 * the monitors UI: no client components, and green/red appear only as
 * status meaning through the reserved --status-* tokens. An open incident
 * is a down state (red); a resolved one is recovered (green).
 */

export function IncidentBadge({ status }: { status: 'open' | 'resolved' }) {
  const open = status === 'open'
  return (
    <StatusText
      tone={open ? 'down' : 'up'}
      label={open ? 'Open' : 'Resolved'}
      size={8}
    />
  )
}

/** "4m", "1h 12m", "2d 4h". Floors to the two largest useful units. */
export function formatDuration(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ${minutes % 60}m`
  const days = Math.floor(hours / 24)
  return `${days}d ${hours % 24}h`
}

/** Elapsed time since an open incident began, as of this server render. */
export function elapsedSince(openedAt: string): string {
  return formatDuration(Date.now() - Date.parse(openedAt))
}

/** Resolved incidents whose resolution falls within the last `days` days, for
 * the "resolved this week" section. Pure so the count and the list agree and a
 * test can exercise the window. */
export function resolvedWithin<T extends { resolved_at: string | null }>(
  resolved: T[],
  nowMs: number,
  days = 7,
): T[] {
  const cutoff = nowMs - days * 24 * 60 * 60 * 1000
  return resolved.filter(
    (r) => r.resolved_at !== null && Date.parse(r.resolved_at) >= cutoff,
  )
}

/** Duration cell for a list row: elapsed so far for open, total for resolved. */
export function incidentDuration(incident: {
  status: string
  opened_at: string
  resolved_at: string | null
}): string {
  if (incident.status === 'open' || incident.resolved_at === null) {
    return `${elapsedSince(incident.opened_at)}, ongoing`
  }
  return formatDuration(
    Date.parse(incident.resolved_at) - Date.parse(incident.opened_at),
  )
}

/**
 * How each system event reads on the timeline. Calm, plain language per the
 * design brief; the ruling names the reopen event "down again".
 */
export const EVENT_COPY: Record<
  IncidentEventType,
  { label: string; tone: 'down' | 'up' }
> = {
  opened: { label: 'Incident opened', tone: 'down' },
  reopened: { label: 'Down again', tone: 'down' },
  recovered: { label: 'Monitor recovered', tone: 'up' },
  resolved: { label: 'Incident resolved', tone: 'up' },
}

/**
 * The prefill for a ticket created from an incident (Task 4). Calm, plain
 * language summarizing the outage; the admin edits both fields before
 * sending, so this is a starting point, not a fixed record. No hyphens, per
 * the copy rule. The real link lives in tickets.incident_id, not in this
 * prose; the note here only tells the reader where the ticket came from.
 */
export function incidentTicketPrefill(incident: {
  monitorName: string
  monitorUrl: string
  openedAt: string
  status: IncidentStatus
  reopenCount: number
}): { title: string; description: string } {
  const lines = [
    'Talvext saw this system go down and this ticket was created from that outage.',
    '',
    `System: ${incident.monitorName}`,
  ]
  if (incident.monitorUrl) lines.push(`URL: ${incident.monitorUrl}`)
  lines.push(
    `Opened: ${formatUtc(incident.openedAt)}`,
    `Current status: ${incident.status === 'open' ? 'Open' : 'Resolved'}`,
  )
  if (incident.reopenCount > 0) {
    lines.push(
      `Reopened: ${incident.reopenCount} ${incident.reopenCount === 1 ? 'time' : 'times'}`,
    )
  }
  lines.push('', 'You can edit anything above before sending.')
  return {
    title: `Outage: ${incident.monitorName}`,
    description: lines.join('\n'),
  }
}

// ---------------------------------------------------------------------------
// The Outages screen: what is down now, and what came back this week.

/** Which outages the list shows. Anything else in the address means open. */
export type OutagesTab = 'open' | 'fixed'

/** Reads the `tab` search parameter. An unknown value is the open list,
 * never an error: a link somebody mistyped still opens the page. */
export function parseOutagesTab(raw: string | string[] | undefined): OutagesTab {
  return raw === 'fixed' ? 'fixed' : 'open'
}

/**
 * The sentence under the title, from the two counts on the page. `capped`
 * says the fixed list was cut off at its limit, so its count is a floor and
 * the sentence says "at least" instead of stating a total it cannot know.
 */
export function outagesSentence(input: {
  open: number
  fixed: number
  capped: boolean
}): string {
  const open =
    input.open === 0
      ? 'No outages are open.'
      : input.open === 1
        ? '1 outage is open.'
        : `${input.open} outages are open.`
  const fixed =
    input.fixed === 0
      ? 'None were fixed this week.'
      : input.capped
        ? `At least ${input.fixed} were fixed this week.`
        : input.fixed === 1
          ? '1 was fixed this week.'
          : `${input.fixed} were fixed this week.`
  return `${open} ${fixed}`
}

/** How long an outage ran, in words, to its two largest units: "14 minutes",
 * "1 hour 12 minutes", "1 day 20 hours". */
export function lastedWords(ms: number): string {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
  if (minutes < 60) return unit(minutes, 'minute')
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const rest = minutes % 60
    return rest === 0 ? unit(hours, 'hour') : `${unit(hours, 'hour')} ${unit(rest, 'minute')}`
  }
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return rest === 0 ? unit(days, 'day') : `${unit(days, 'day')} ${unit(rest, 'hour')}`
}

/** When something happened, on the organization clock: "Today, 2:02 PM" or
 * "Dec 23, 6:16 PM". */
export function whenLabel(iso: string, nowMs: number, timeZone: string): string {
  const time = clockLabel(iso, timeZone)
  const day = dayOrClockLabel(iso, nowMs, timeZone)
  return day === time ? `Today, ${time}` : `${day}, ${time}`
}

/** One outage as the list needs it. */
export type OutagesScreenItem = {
  id: string
  monitorName: string
  opened_at: string
  resolved_at: string | null
  /** How many times it came back and went down again. */
  reopenCount: number
}

/**
 * The whole Outages screen, from rows the page has already fetched. Two
 * lists behind one filter: the outages still open, and the ones that ended
 * in the last week.
 *
 * Presentation only. Outages are opened and closed by the checks Talvext
 * runs, so there is nothing here to press: each row leads to its record.
 */
export function OutagesScreen({
  open,
  fixed,
  fixedCapped,
  tab,
  nowMs,
  timeZone,
}: {
  /** Every open outage, newest first. */
  open: OutagesScreenItem[]
  /** The outages that ended in the last week, newest first. */
  fixed: OutagesScreenItem[]
  /** True when the fixed list was cut off at its limit. */
  fixedCapped: boolean
  tab: OutagesTab
  nowMs: number
  timeZone: string
}) {
  const showFixed = tab === 'fixed'
  const rows = showFixed ? fixed : open
  // On a phone the open list keeps how long, and the fixed list keeps when
  // it ended: the one thing to know about each.
  const startedHide = showFixed ? 'max-lg:hidden' : 'max-sm:hidden'
  const lastedHide = showFixed ? 'max-sm:hidden' : ''

  return (
    <ScreenPage>
      <ScreenHead
        title="Outages"
        sentence={outagesSentence({
          open: open.length,
          fixed: fixed.length,
          capped: fixedCapped,
        })}
      />

      <SegTabs
        label="Filter outages"
        tabs={[
          {
            key: 'open',
            label: 'Open',
            count: open.length,
            href: '/dashboard/incidents',
            current: !showFixed,
          },
          {
            key: 'fixed',
            label: 'Fixed this week',
            count: fixed.length,
            href: '/dashboard/incidents?tab=fixed',
            current: showFixed,
          },
        ]}
      />

      <TablePanel>
        <table
          aria-label={showFixed ? 'Outages fixed this week' : 'Open outages'}
          className="w-full border-collapse text-[14px]"
        >
          <thead>
            <tr>
              <th scope="col" className={TH}>
                Status
              </th>
              <th scope="col" className={`${TH} w-[40%]`}>
                What went down
              </th>
              <th scope="col" className={`${TH} ${startedHide}`}>
                Started
              </th>
              {showFixed ? (
                <th scope="col" className={TH}>
                  Ended
                </th>
              ) : null}
              <th scope="col" className={`${TH} ${lastedHide}`}>
                Lasted
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr className={LAST_ROW}>
                <td colSpan={showFixed ? 5 : 4} className={`${TD_EMPTY} py-6`}>
                  {showFixed
                    ? 'No outages were fixed this week.'
                    : 'No outages are open.'}
                </td>
              </tr>
            ) : (
              rows.map((row) => {
                const startMs = Date.parse(row.opened_at)
                const ended = showFixed ? row.resolved_at : null
                const note = outageNote({
                  linkedTickets: 0,
                  reopenCount: row.reopenCount,
                })
                return (
                  <tr
                    key={row.id}
                    className={`${LAST_ROW} transition-colors duration-150 hover:bg-(--tile-bg)`}
                  >
                    <td className={`${TD} whitespace-nowrap`}>
                      <StatusText
                        tone={ended ? 'up' : 'down'}
                        label={ended ? 'Fixed' : 'Down'}
                        size={10}
                        className="text-[13px] font-semibold"
                      />
                    </td>
                    <td className={TD}>
                      <Link
                        href={`/dashboard/incidents/${row.id}`}
                        className={ROW_NAME}
                      >
                        {row.monitorName}
                      </Link>
                      {note ? (
                        <p className="mt-px text-[13px] text-muted-foreground">
                          {note}
                        </p>
                      ) : null}
                    </td>
                    <td
                      className={`${TD} text-secondary-foreground sm:whitespace-nowrap ${startedHide}`}
                    >
                      <time dateTime={row.opened_at}>
                        {whenLabel(row.opened_at, nowMs, timeZone)}
                      </time>
                    </td>
                    {showFixed ? (
                      <td className={`${TD} text-secondary-foreground sm:whitespace-nowrap`}>
                        {ended ? (
                          <time dateTime={ended}>
                            {whenLabel(ended, nowMs, timeZone)}
                          </time>
                        ) : null}
                      </td>
                    ) : null}
                    <td
                      className={`${TD} text-secondary-foreground sm:whitespace-nowrap ${lastedHide}`}
                    >
                      {ended
                        ? lastedWords(Date.parse(ended) - startMs)
                        : `${lastedWords(Math.max(0, nowMs - startMs))} so far`}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </TablePanel>

      {showFixed && fixedCapped ? (
        <p className={FOOTNOTE}>
          Only the {fixed.length} most recent are listed here.
        </p>
      ) : null}
      <p className={FOOTNOTE}>
        An outage opens by itself when a system fails two checks in a row. It
        closes by itself when the system is back.
      </p>
    </ScreenPage>
  )
}
