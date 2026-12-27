import Link from 'next/link'

import { StatusText, type StatusTone } from '@/components/status-mark'
// Types only, erased at build: this file imports no data layer code, so the
// screens below render in a test with no session and no database.
import type { TicketListFilter, TicketOwnership } from '@/lib/db/tickets'
import type { TicketStatus } from '@/lib/db/types'

import {
  FOOTNOTE,
  LAST_ROW,
  MORE,
  PILL,
  ROW_NAME,
  ScreenHead,
  ScreenPage,
  SegTabs,
  TablePanel,
  TD,
  TD_EMPTY,
  TH,
  type SegTab,
} from '../_shell/table'

/**
 * Shared server rendered pieces for the tickets screens. No client
 * components; every form posts to a server action.
 *
 * The two lists live here as pure screens: TicketsScreen is the IT team's
 * queue and MyRequestsScreen is one person's own requests. The page fetches
 * and decides, and hands each of them rows that are already words.
 *
 * Status colors (Task 3 ruling): amber open, blue in progress, green
 * resolved. Amber and green come from the reserved --status-* tokens and keep
 * their status truth meaning (waiting, handled). In progress wears the accent
 * blue doing double duty, which the ruling accepts because blue carries no
 * up/down semantics. No new colors exist.
 *
 * Canceled inherits the muted neutral the retired closed state used, and that
 * is a deliberate reading rather than a leftover: a withdrawal is not a
 * failure. Red is reserved for something being wrong, and somebody deciding
 * they no longer need help is not something being wrong. Neutral says
 * finished, which is exactly what it is.
 */

export const STATUS_LABEL: Record<TicketStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  canceled: 'Canceled',
}

/** Ticket state onto the shared mark tones. Open is waiting (ring), in
 * progress is the accent (square), resolved is recovered (circle), canceled is
 * neutral (bar). */
const STATUS_TONE: Record<TicketStatus, StatusTone> = {
  open: 'pending',
  in_progress: 'active',
  resolved: 'up',
  canceled: 'paused',
}

export function TicketStatusBadge({ status }: { status: TicketStatus }) {
  return (
    <StatusText
      tone={STATUS_TONE[status]}
      label={STATUS_LABEL[status]}
      size={8}
    />
  )
}

export const ticketFieldClass =
  'w-full rounded-field border border-input bg-field px-4 text-sm text-field-text transition-colors placeholder:text-placeholder focus:border-(--ring) focus:bg-field-focus'

export function FormError({ message }: { message?: string }) {
  if (!message) return null
  return (
    <p
      role="alert"
      className="rounded-field border border-(--status-down) px-4 py-3 text-sm text-status-down"
    >
      {message}
    </p>
  )
}

// ---------------------------------------------------------------------------
// The two lists.

const TABLE = 'w-full border-collapse text-[14px]'
const ROW = `${LAST_ROW} transition-colors duration-150 hover:bg-(--tile-bg)`
/** The one quiet line a row may carry under its name. */
const ROW_NOTE = 'mt-px text-[13px] text-muted-foreground'
const STATUS_CELL = 'text-[13px] font-semibold'

/** "1 ticket", "3 tickets". */
function count(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/**
 * The one quiet line under a ticket's name: what the person wrote, when that
 * says more than the name does.
 *
 * A request sent from the one text box on Get support has its first sentence
 * as its name and the whole message as its description, so the description
 * would repeat the name word for word. The repeat is dropped and only what
 * follows it is shown. Null when nothing is left to add.
 *
 * It is only a repeat when the name ends where the description's own words
 * do: at the end, at a space, or at a mark that closes a sentence. A name
 * and a description typed apart can share their first letters ("VPN" and
 * "VPNClient stopped responding"), and cutting there would change what the
 * person wrote. A name that was cut short carries its own mark, so it may
 * stop anywhere.
 */
export function ticketNote(title: string, description: string | null): string | null {
  const text = (description ?? '').replace(/\s+/g, ' ').trim()
  if (text === '') return null
  const cut = title.endsWith('…')
  const name = title.replace(/…$/, '').replace(/\s+/g, ' ').trim()
  if (name === '' || !text.toLowerCase().startsWith(name.toLowerCase())) {
    return text
  }
  const after = text.slice(name.length)
  // The end, a space, or closing marks with a space or the end after them.
  // A dot inside "16.2" is neither.
  if (!cut && !/^(?:$|\s|[.!?,;:]+(?:\s|$))/.test(after)) return text
  const rest = after.replace(/^[\s.!?,;:]+/, '')
  if (rest === '') return null
  // A name cut short mid sentence continues here, and says so.
  return cut ? `…${rest}` : rest
}

// ----- The IT team's queue -------------------------------------------------

/** The queue's views, in the order of the filter row. "Nobody yet" sits right
 * after All because it is the one an admin opens to find work. */
export const QUEUE_FILTERS: ReadonlyArray<{
  key: string
  label: string
  filter: TicketListFilter
}> = [
  { key: 'all', label: 'All', filter: { kind: 'all' } },
  { key: 'nobody', label: 'Nobody yet', filter: { kind: 'nobody' } },
  ...(['open', 'in_progress', 'resolved', 'canceled'] as const).map(
    (status) => ({
      key: status,
      label: STATUS_LABEL[status],
      filter: { kind: 'status' as const, status },
    }),
  ),
]

export function sameFilter(a: TicketListFilter, b: TicketListFilter): boolean {
  if (a.kind === 'status' && b.kind === 'status') return a.status === b.status
  return a.kind === b.kind
}

/**
 * The sentence under the queue's title: how many tickets are open and in
 * progress, how many of those nobody has, and how many were resolved today.
 * Every number is a count of real rows, and a part with nothing to say is
 * left out instead of written as a zero.
 */
export function queueSentence(input: {
  /** Every ticket, whatever its state. */
  total: number
  open: number
  inProgress: number
  /** Not settled, and nobody has it. */
  nobody: number
  resolvedToday: number
}): string {
  if (input.total === 0) return 'No tickets yet.'
  const { open, inProgress, nobody, resolvedToday } = input
  const be = (n: number) => (n === 1 ? 'is' : 'are')
  const parts: string[] = []
  if (open > 0 && inProgress > 0) {
    parts.push(
      `${count(open, 'ticket')} ${be(open)} open and ${inProgress} ${be(inProgress)} in progress.`,
    )
  } else if (open > 0) {
    parts.push(`${count(open, 'ticket')} ${be(open)} open.`)
  } else if (inProgress > 0) {
    parts.push(`${count(inProgress, 'ticket')} ${be(inProgress)} in progress.`)
  } else {
    parts.push('No tickets are open.')
  }
  if (nobody > 0) parts.push(`${nobody} ${nobody === 1 ? 'has' : 'have'} nobody yet.`)
  if (resolvedToday > 0) {
    parts.push(`${resolvedToday} ${resolvedToday === 1 ? 'was' : 'were'} resolved today.`)
  }
  return parts.join(' ')
}

/** What the queue says when the view in force holds no tickets. */
export function queueEmptyText(filter: TicketListFilter): string {
  if (filter.kind === 'nobody') {
    return 'Nothing is waiting for someone to pick it up.'
  }
  if (filter.kind === 'status') return 'No tickets with this status right now.'
  return 'No tickets yet. When someone asks for help, their request shows up here.'
}

/** One row of the queue, as the words the table shows. */
export type QueueRow = {
  id: string
  title: string
  /** One quiet line under the title, or null. */
  note: string | null
  status: TicketStatus
  /** Who asked. */
  from: string
  /** How it was raised when not by hand, or null: "Raised for an outage". */
  via: string | null
  ownership: TicketOwnership
  /** Resolved or canceled: nobody can pick it up any more. */
  settled: boolean
  /** When it was raised, as a person would say it. */
  since: string
  sinceIso: string
}

/**
 * Who has a ticket: "You", a name, or "Nobody yet" with the way to take it.
 * Plain text, never a colored dot.
 *
 * The button's accessible name carries the ticket title. A queue has one
 * "Take it" per free ticket, and a screen reader user moving by button would
 * otherwise hear the same two words down the page with nothing to tell them
 * apart. The name still begins with the visible label, so speech input users
 * who say what they see are understood.
 *
 * The button is a courtesy: take_ticket in the database decides who may
 * actually take one, so a stale page reaches the same refusal as no button.
 * The hidden fields say which view to come back to, never a path.
 */
function WhoHasIt({
  row,
  filter,
  takeAction,
}: {
  row: QueueRow
  filter: TicketListFilter
  takeAction: (formData: FormData) => Promise<void>
}) {
  const { ownership } = row
  if (ownership.kind === 'mine') {
    return <span className="font-medium">You</span>
  }
  if (ownership.kind === 'theirs') return <>{ownership.ownerName}</>
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
      {/* "Yet" belongs to a ticket somebody still could pick up; on a
          settled one it would promise something that will not happen. */}
      <span className="text-muted-foreground">
        {row.settled ? 'Nobody' : 'Nobody yet'}
      </span>
      {ownership.canTake ? (
        <form action={takeAction}>
          <input type="hidden" name="id" value={row.id} />
          <input type="hidden" name="from" value="list" />
          {filter.kind === 'status' ? (
            <input type="hidden" name="status" value={filter.status} />
          ) : null}
          {filter.kind === 'nobody' ? (
            <input type="hidden" name="who" value="nobody" />
          ) : null}
          <button
            type="submit"
            aria-label={`Take it: ${row.title}`}
            className={`${MORE} cursor-pointer max-lg:-mx-1.5 max-lg:px-1.5 pointer-coarse:-mx-1.5 pointer-coarse:px-1.5 lg:pointer-fine:-my-0.5 lg:pointer-fine:py-0.5`}
          >
            Take it
          </button>
        </form>
      ) : null}
    </div>
  )
}

/**
 * The IT team's queue: a sentence that says where things stand, the views as
 * one row of filters with their counts, and one dense table. The title is the
 * strongest thing in a row, with what the person wrote under it and no more
 * than that in the wide table.
 *
 * On a narrow screen the From and Since columns give their room to the
 * title, and what they said rides in a quiet line of its own under what the
 * person wrote. Status and Who has it are never hidden.
 */
export function TicketsScreen({
  sentence,
  tabs,
  filter,
  rows,
  lostRace,
  newHref,
  takeAction,
}: {
  sentence: string
  tabs: SegTab[]
  /** The view in force, so a take comes back to it. */
  filter: TicketListFilter
  rows: QueueRow[]
  /** Somebody else took the ticket a moment before this person pressed. */
  lostRace: boolean
  newHref: string
  /** What Take it posts to. Passed in, so this file imports no server code. */
  takeAction: (formData: FormData) => Promise<void>
}) {
  return (
    <ScreenPage>
      <ScreenHead title="Tickets" sentence={sentence}>
        <Link href={newHref} className={PILL}>
          New ticket
        </Link>
      </ScreenHead>

      <SegTabs label="Filter tickets" tabs={tabs} />

      {/* The lost race, said plainly and announced on arrival. It only
          explains why the press did not do what was asked, and points at
          nothing: on a view such as Nobody yet the ticket has just left the
          list, so there may be no row and no name to point at. */}
      {lostRace ? (
        <p
          role="status"
          className="glass-panel mt-3 px-[18px] py-3 text-[14px] text-secondary-foreground"
        >
          Someone else just took that one.
        </p>
      ) : null}

      <TablePanel>
        <table aria-label="Tickets" className={TABLE}>
          <thead>
            <tr>
              <th scope="col" className={TH}>
                Status
              </th>
              <th scope="col" className={`${TH} lg:w-[42%]`}>
                What
              </th>
              <th scope="col" className={`${TH} max-lg:hidden`}>
                From
              </th>
              <th scope="col" className={TH}>
                Who has it
              </th>
              <th scope="col" className={`${TH} max-sm:hidden`}>
                Since
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr className={LAST_ROW}>
                <td colSpan={5} className={`${TD_EMPTY} py-6`}>
                  {queueEmptyText(filter)}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className={ROW}>
                  <td className={`${TD} whitespace-nowrap`}>
                    <StatusText
                      tone={STATUS_TONE[row.status]}
                      label={STATUS_LABEL[row.status]}
                      size={10}
                      className={STATUS_CELL}
                    />
                  </td>
                  <td className={`${TD} max-sm:min-w-24`}>
                    <Link href={`/dashboard/tickets/${row.id}`} className={ROW_NAME}>
                      {row.title}
                    </Link>
                    {/* What the person wrote, at every width: it is what
                        tells two tickets with the same name apart. One line
                        in the wide table, two where the title column is
                        narrow, and a word with no spaces in it breaks. */}
                    {row.note ? (
                      <p
                        className={`${ROW_NOTE} line-clamp-2 [overflow-wrap:anywhere] lg:line-clamp-1`}
                      >
                        {row.note}
                      </p>
                    ) : null}
                    {/* The narrow table has no From column, and on a phone
                        no Since column, so both ride here. Hidden where the
                        columns show them. */}
                    <p className={`${ROW_NOTE} lg:hidden`}>
                      From {row.from}
                      <span className="sm:hidden">
                        , <time dateTime={row.sinceIso}>{row.since}</time>
                      </span>
                    </p>
                  </td>
                  <td className={`${TD} text-secondary-foreground max-lg:hidden`}>
                    <span className="whitespace-nowrap">{row.from}</span>
                    {row.via ? <p className={ROW_NOTE}>{row.via}</p> : null}
                  </td>
                  <td className={TD}>
                    <WhoHasIt row={row} filter={filter} takeAction={takeAction} />
                  </td>
                  <td
                    className={`${TD} whitespace-nowrap text-secondary-foreground max-sm:hidden`}
                  >
                    <time dateTime={row.sinceIso}>{row.since}</time>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TablePanel>
    </ScreenPage>
  )
}

// ----- One person's own requests -------------------------------------------

/**
 * The sentence under My requests: which requests the list holds, and how
 * many of them are still open.
 */
export function myRequestsSentence(input: {
  /** Rows on screen. */
  shown: number
  /** Finished requests the recent view leaves out. */
  hidden: number
  /** Of the rows on screen, how many are not finished. */
  open: number
  showAll: boolean
}): string {
  const { shown, hidden, open, showAll } = input
  if (shown === 0) {
    return hidden > 0 && !showAll
      ? 'No recent requests.'
      : 'You have not sent a request yet.'
  }
  const lead = showAll
    ? 'Everything you have asked for.'
    : 'Your recent requests.'
  const still =
    open === 0
      ? 'None are open.'
      : open === 1
        ? '1 is still open.'
        : `${open} are still open.`
  return `${lead} ${still}`
}

/**
 * The line under the list that says what the recent view leaves out. Nothing
 * is deleted and nothing moves: the choice changes what is on screen and not
 * what exists, so the wording says shown, never removed.
 */
export function hiddenNote(hidden: number, days: number): string | null {
  if (hidden <= 0) return null
  return hidden === 1
    ? `1 finished request is not shown here. It finished more than ${days} days ago, or you removed it from your list. Choose All to see it.`
    : `${hidden} finished requests are not shown here. They finished more than ${days} days ago, or you removed them from your list. Choose All to see them.`
}

/** One row of a person's own list. */
export type MyRequestRow = {
  id: string
  title: string
  tone: StatusTone
  /** The state in a word, shown beside the shape. */
  status: string
  /** When it last changed, as a person would say it. */
  updated: string
  updatedIso: string
}

/**
 * One person's own requests. The same plain table as the queue, with the
 * columns their data has: the state, the request, and when it last changed.
 */
export function MyRequestsScreen({
  sentence,
  tabs,
  rows,
  note,
  newHref,
}: {
  sentence: string
  /** Recent and All with their counts, or null when there is nothing at all. */
  tabs: SegTab[] | null
  rows: MyRequestRow[]
  /** What the recent view leaves out, or null. */
  note: string | null
  newHref: string
}) {
  return (
    <ScreenPage>
      <div className="max-w-[980px]">
        <ScreenHead title="My requests" sentence={sentence}>
          <Link href={newHref} className={PILL}>
            New request
          </Link>
        </ScreenHead>

        {tabs ? <SegTabs label="Filter my requests" tabs={tabs} /> : null}

        <TablePanel className={tabs ? 'mt-3' : 'mt-5'}>
          <table aria-label="My requests" className={TABLE}>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Status
                </th>
                <th scope="col" className={TH}>
                  What
                </th>
                <th scope="col" className={`${TH} max-sm:hidden`}>
                  Last update
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr className={LAST_ROW}>
                  <td colSpan={3} className={`${TD_EMPTY} py-6`}>
                    {tabs ? (
                      'Nothing to show here. Choose All to see your older requests.'
                    ) : (
                      <>
                        When you ask for help, your request shows up here so you
                        can follow along and add details.{' '}
                        <Link href={newHref} className={MORE}>
                          Ask for help
                        </Link>
                        .
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.id} className={ROW}>
                    <td className={`${TD} whitespace-nowrap`}>
                      <StatusText
                        tone={row.tone}
                        label={row.status}
                        size={10}
                        className={STATUS_CELL}
                      />
                    </td>
                    <td className={TD}>
                      <Link href={`/dashboard/tickets/${row.id}`} className={ROW_NAME}>
                        {row.title}
                      </Link>
                      {/* A phone has no room for the third column, so its
                          words ride under the name there. */}
                      <p className={`${ROW_NOTE} sm:hidden`}>
                        Last update:{' '}
                        <time dateTime={row.updatedIso}>{row.updated}</time>
                      </p>
                    </td>
                    <td
                      className={`${TD} whitespace-nowrap text-secondary-foreground max-sm:hidden`}
                    >
                      <time dateTime={row.updatedIso}>{row.updated}</time>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TablePanel>
        {note ? <p className={FOOTNOTE}>{note}</p> : null}
      </div>
    </ScreenPage>
  )
}
