import Link from 'next/link'

import type { TicketOwnership } from '@/lib/db/tickets'
import type { TicketStatus } from '@/lib/db/types'

import { ALERT, FIELD_AREA, FIELD_HINT, FIELD_LABEL } from '../../_shell/glass'
import {
  CRUMB,
  H2,
  MORE,
  PILL,
  PILL_PLAIN,
  ScreenHead,
  ScreenPage,
} from '../../_shell/table'
import { IncidentBadge } from '../../incidents/ui'
import { STATUS_LABEL, TicketStatusBadge } from '../ui'
import { isToday, ticketMoment, ticketMomentInline } from '../when'

/**
 * One ticket, as the IT team and the person who sent it both see it: the
 * conversation on one pane, the reply box under it, and the facts beside it.
 *
 * Presentation only. The page fetches and decides who the reader is; this
 * file draws what that reader may do. Every button here is a courtesy: the
 * database refuses a write the reader is not allowed, whatever a stale or
 * forged page posts. The server actions arrive as props, so this file can be
 * rendered with no session and no database behind it.
 *
 * Every time is written on the organization's clock, through the same
 * labels as the list this page is opened from (../when).
 */

type FormAction = (formData: FormData) => Promise<void>

/** One line of the conversation: something a person wrote, or something that
 * happened to the ticket. */
export type ThreadEntry =
  | {
      kind: 'message'
      key: string
      who: string
      at: string
      body: string
      /** A note only the IT team can read. */
      internal: boolean
    }
  | { kind: 'event'; key: string; who: string; at: string; text: string }

/** The moment the page is read and the organization's zone: what every time
 * on it is written against. */
type Clock = { nowMs: number; timeZone: string }

export type TicketScreenProps = {
  /** When the page is read. */
  nowMs: number
  /** The organization's timezone. */
  timeZone: string
  ticket: {
    id: string
    title: string
    status: TicketStatus
    sentBy: string
    createdAt: string
    /** When somebody took it, or null. */
    takenAt: string | null
  }
  /** The reader. An admin gets the team's controls even on a ticket they
   * sent themselves, so a screen never carries two sets of actions. */
  viewer: { isAdmin: boolean; isRequester: boolean }
  /** Resolved or canceled. */
  settled: boolean
  ownership: TicketOwnership
  /** Who has it, as one sentence in the reader's own terms. */
  whoHasIt: string
  /** Every status the team can set, in the order the menu offers them. */
  statuses: readonly TicketStatus[]
  /** The request first, then every reply and event, oldest first. */
  thread: ThreadEntry[]
  /** The outage this ticket was opened from, if any. */
  outage: { id: string; systemName: string; openedAt: string; open: boolean } | null
  /** The chat this ticket was sent from, if any. */
  chat: { id: string; title: string } | null
  /** True right after the request was sent. */
  justSent: boolean
  /** True when somebody else took the ticket a moment earlier. */
  lostRace: boolean
  /** What went wrong with the last thing pressed, if anything. */
  error?: string
  /** What the reader had typed when a form was refused, so nothing is lost. */
  drafts: { body: string; message: string; note: string; explanation: string }
  actions: {
    addComment: FormAction
    adminClose: FormAction
    updateStatus: FormAction
    memberSetStatus: FormAction
    memberHide: FormAction
    take: FormAction
    handBack: FormAction
  }
}

const HAIRLINE = 'border-white/8'

/** A small action inside the facts. Same glass as the kit's plain pill, a
 * size down, and still 44px tall under a thumb. */
const PILL_SMALL =
  'glass inline-flex cursor-pointer items-center justify-center rounded-full px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-secondary-foreground transition-colors duration-150 hover:text-foreground max-lg:min-h-11 pointer-coarse:min-h-11'

/** A menu of choices on glass. The arrow is the browser's own, so it still
 * reads as a menu. 16px on a phone, so focusing it does not zoom the page. */
const SELECT =
  'h-9 max-w-full rounded-full border border-input bg-field px-3.5 text-[16px] text-field-text transition-colors focus:border-(--ring) max-lg:h-11 pointer-coarse:h-11 lg:text-[13.5px]'

const AREA = `${FIELD_AREA} block resize-y`

/** A moment standing on its own: "Today, 9:30 AM", "Dec 22, 10:00 AM". */
function When({ at, clock }: { at: string; clock: Clock }) {
  return (
    <time dateTime={at} className="text-[12.5px] whitespace-nowrap text-muted-foreground">
      {ticketMoment(at, clock.nowMs, clock.timeZone)}
    </time>
  )
}

/** A moment inside a sentence: "today at 9:30 AM", "Dec 22 at 10:00 AM". */
function Moment({ at, clock }: { at: string; clock: Clock }) {
  return (
    <time dateTime={at}>{ticketMomentInline(at, clock.nowMs, clock.timeZone)}</time>
  )
}

/** The first letters of a name, for the round mark beside what they wrote.
 * Decoration: the name is written out right next to it. */
function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = words[0]?.[0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1][0] ?? '') : ''
  return `${first}${last}`.toUpperCase()
}

function Thread({ entries, clock }: { entries: ThreadEntry[]; clock: Clock }) {
  return (
    <ol className="px-[18px] pt-1 pb-1.5 max-[359px]:px-3">
      {entries.map((entry, index) => {
        if (entry.kind === 'event') {
          // A hairline either side of the words, so an event reads as a
          // break in the conversation and not as somebody speaking.
          return (
            <li
              key={entry.key}
              className="flex items-center gap-3 py-2.5 text-[13px] text-secondary-foreground before:h-px before:min-w-3 before:flex-1 before:bg-white/8 after:h-px after:min-w-3 after:flex-1 after:bg-white/8"
            >
              <span className="min-w-0 text-center text-pretty">
                {entry.text}{' '}
                <span className="text-muted-foreground">
                  {entry.who}, <When at={entry.at} clock={clock} />
                </span>
              </span>
            </li>
          )
        }
        // The line above a message, except at the top and right after an
        // event, which has drawn its own.
        const ruled = index > 0 && entries[index - 1].kind !== 'event'
        return (
          <li
            key={entry.key}
            className={`flex gap-3 py-3.5 ${ruled ? `border-t ${HAIRLINE}` : ''}`}
          >
            <span
              aria-hidden
              className="mt-px grid size-7 flex-none place-items-center rounded-full border border-white/20 bg-white/[0.07] text-[11.5px] font-semibold text-secondary-foreground"
            >
              {initials(entry.who)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <b className="text-[14px] font-semibold text-foreground">{entry.who}</b>
                {/* The word is the mark. Only the IT team is ever sent one of
                    these: the database withholds internal notes from the
                    person who asked, so this is unreachable for them rather
                    than merely not drawn. */}
                {entry.internal ? (
                  <span className={`rounded-full border ${HAIRLINE} px-2 py-px text-[12px] text-secondary-foreground`}>
                    Internal
                  </span>
                ) : null}
                <When at={entry.at} clock={clock} />
              </p>
              {entry.internal ? (
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  Only your IT team can read this note.
                </p>
              ) : null}
              <p className="mt-1 max-w-[64ch] text-[14.5px] leading-relaxed break-words whitespace-pre-wrap text-secondary-foreground">
                {entry.body}
              </p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** One named fact. Goes inside the <dl>. */
function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="mt-4 first:mt-0">
      <dt className="text-[12.5px] text-muted-foreground">{name}</dt>
      <dd className="mt-[3px] text-[14px] text-foreground">{children}</dd>
    </div>
  )
}

/**
 * What the person who asked can do about their own request. One obvious
 * action per state, in their words.
 *
 * These mirror the database's rules for a requester; they are not the
 * authority on them. Anything not offered here is refused there, so a stale
 * page cannot become a wrong write.
 */
function RequesterActions({
  ticketId,
  status,
  explanation,
  memberSetStatus,
  memberHide,
}: {
  ticketId: string
  status: TicketStatus
  explanation: string
  memberSetStatus: FormAction
  memberHide: FormAction
}) {
  const box = 'glass-panel mt-3 px-[18px] py-4 max-[359px]:px-3'
  const says = 'text-[14px] text-pretty text-secondary-foreground'
  const hide = (
    <form action={memberHide}>
      <input type="hidden" name="id" value={ticketId} />
      <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
        Remove from my list
      </button>
    </form>
  )

  if (status === 'open' || status === 'in_progress') {
    return (
      <div className={box}>
        <p className={says}>Is this sorted, or do you not need it any more?</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <form action={memberSetStatus}>
            <input type="hidden" name="id" value={ticketId} />
            <input type="hidden" name="status" value="resolved" />
            <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
              This is resolved
            </button>
          </form>
          <Link href={`/dashboard/tickets/${ticketId}/cancel`} className={PILL_PLAIN}>
            Cancel this request
          </Link>
        </div>
      </div>
    )
  }

  if (status === 'resolved') {
    return (
      <div className={box}>
        <p className={says}>
          This is marked as sorted. If it is not, say what is still wrong and it
          goes back to your IT team.
        </p>
        {/* The reopen form and the remove form are siblings, never nested: a
            form inside a form is invalid and the inner one is dropped. */}
        <form action={memberSetStatus} className="mt-3 flex flex-col gap-2">
          <input type="hidden" name="id" value={ticketId} />
          <input type="hidden" name="status" value="open" />
          <label htmlFor="explanation" className={FIELD_LABEL}>
            What is still happening?
          </label>
          <textarea
            id="explanation"
            name="explanation"
            required
            rows={3}
            maxLength={10000}
            defaultValue={explanation}
            className={AREA}
          />
          <div className="mt-1">
            <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
              Reopen this request
            </button>
          </div>
        </form>
        <div className={`mt-4 border-t ${HAIRLINE} pt-4`}>{hide}</div>
      </div>
    )
  }

  // Canceled. Final for the person who asked: a problem coming back is a new
  // request, not this one waking up. The only thing left to do is tidy.
  return (
    <div className={box}>
      <p className={says}>
        You withdrew this request. If you need it again, start a new one.
      </p>
      <div className="mt-3">{hide}</div>
    </div>
  )
}

/**
 * Closing a ticket, for the IT team: a message the person who asked will
 * read, a note only the team will, and one button that resolves it. Both
 * boxes are optional.
 *
 * A `details` element and not a client component: the whole screen is server
 * rendered, and one disclosure is no reason to ship script.
 */
function CloseTicket({
  ticketId,
  sentBy,
  message,
  note,
  adminClose,
}: {
  ticketId: string
  sentBy: string
  message: string
  note: string
  adminClose: FormAction
}) {
  return (
    <details className="glass-panel mt-3" open={Boolean(message || note)}>
      <summary className="flex cursor-pointer items-center px-[18px] py-3 text-[14px] font-semibold text-foreground -outline-offset-3 max-lg:min-h-11 pointer-coarse:min-h-11 max-[359px]:px-3">
        Close ticket
      </summary>
      <form
        action={adminClose}
        className={`flex flex-col gap-4 border-t ${HAIRLINE} px-[18px] pt-4 pb-[18px] max-[359px]:px-3`}
      >
        <input type="hidden" name="id" value={ticketId} />
        <div className="flex flex-col gap-2">
          <label htmlFor="close-message" className={FIELD_LABEL}>
            Message to {sentBy}
          </label>
          <textarea
            id="close-message"
            name="message"
            rows={3}
            maxLength={10000}
            defaultValue={message}
            placeholder="What you did, in plain language."
            aria-describedby="close-message-hint"
            className={AREA}
          />
          <p id="close-message-hint" className={FIELD_HINT}>
            Optional. They will see this on the ticket.
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="close-note" className={FIELD_LABEL}>
            Note for your IT team
          </label>
          <textarea
            id="close-note"
            name="note"
            rows={3}
            maxLength={10000}
            defaultValue={note}
            placeholder="Anything the team should know next time."
            aria-describedby="close-note-hint"
            className={AREA}
          />
          <p id="close-note-hint" className={FIELD_HINT}>
            Optional. The person who asked never sees this.
          </p>
        </div>
        <div>
          <button type="submit" className={`${PILL_PLAIN} cursor-pointer`}>
            Resolve ticket
          </button>
        </div>
      </form>
    </details>
  )
}

export function TicketScreen({
  nowMs,
  timeZone,
  ticket,
  viewer,
  settled,
  ownership,
  whoHasIt,
  statuses,
  thread,
  outage,
  chat,
  justSent,
  lostRace,
  error,
  drafts,
  actions,
}: TicketScreenProps) {
  const clock: Clock = { nowMs, timeZone }
  return (
    <ScreenPage>
      {/* The reading width sits inside the page's own column, so the ticket
          starts on the same left edge as the list it was opened from. */}
      <div className="max-w-[920px]">
        <p className={CRUMB}>
          <Link href="/dashboard/tickets" className={MORE}>
            {viewer.isAdmin ? 'Tickets' : 'My requests'}
          </Link>{' '}
          <span aria-hidden>/</span>{' '}
          {viewer.isAdmin ? `Ticket from ${ticket.sentBy}` : 'Your request'}
        </p>

        <ScreenHead
          title={ticket.title}
          sentence={
            <span className="inline-flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <TicketStatusBadge status={ticket.status} />
              <span>
                Sent by {ticket.sentBy}{' '}
                {isToday(ticket.createdAt, nowMs, timeZone) ? null : 'on '}
                <Moment at={ticket.createdAt} clock={clock} />.
              </span>
            </span>
          }
        />

        {justSent ? (
          <p
            role="status"
            className="glass-panel mt-5 px-[18px] py-3 text-[14px] text-pretty text-secondary-foreground max-[359px]:px-3"
          >
            Your request is in. The team has it from here, and anything that
            happens shows up below.
          </p>
        ) : null}

        {/* One place for whatever the last press was refused for, above the
            forms, since any of them can have sent the reader back here. */}
        {error ? (
          <p role="alert" className={`${ALERT} mt-5`}>
            {error}
          </p>
        ) : null}

        <div className="mt-5 grid items-start gap-x-7 gap-y-5 xl:grid-cols-[minmax(0,1fr)_272px]">
          <div className="min-w-0">
            <section aria-labelledby="thread-title" className="glass-panel">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-[18px] pt-3.5 pb-1 max-[359px]:px-3">
                <h2 id="thread-title" className={H2}>
                  Conversation
                </h2>
                <p className="text-[12.5px] text-muted-foreground">Oldest first.</p>
              </div>

              <Thread entries={thread} clock={clock} />

              {/* Every state takes a reply. A settled ticket somebody wants to
                  add one more thing to is not a problem worth refusing. */}
              <form
                action={actions.addComment}
                className={`border-t ${HAIRLINE} px-[18px] pt-4 pb-[18px] max-[359px]:px-3`}
              >
                <input type="hidden" name="id" value={ticket.id} />
                <label htmlFor="reply" className={`${FIELD_LABEL} mb-2 block`}>
                  {viewer.isAdmin ? 'Write a reply' : 'Reply to your IT team'}
                </label>
                <textarea
                  id="reply"
                  name="body"
                  required
                  rows={3}
                  maxLength={10000}
                  defaultValue={drafts.body}
                  placeholder="Anything new, or anything we should know?"
                  className={AREA}
                />
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                  {viewer.isAdmin ? (
                    <label className="flex min-h-11 items-center gap-2.5 text-[13.5px] text-secondary-foreground">
                      <input
                        type="checkbox"
                        name="is_internal"
                        className="size-4 flex-none accent-(--primary)"
                      />
                      Internal note, not shown to the person who asked
                    </label>
                  ) : null}
                  <button type="submit" className={`${PILL} ml-auto cursor-pointer`}>
                    Send reply
                  </button>
                </div>
              </form>
            </section>

            {viewer.isAdmin && !settled ? (
              <CloseTicket
                ticketId={ticket.id}
                sentBy={ticket.sentBy}
                message={drafts.message}
                note={drafts.note}
                adminClose={actions.adminClose}
              />
            ) : null}

            {viewer.isRequester ? (
              <RequesterActions
                ticketId={ticket.id}
                status={ticket.status}
                explanation={drafts.explanation}
                memberSetStatus={actions.memberSetStatus}
                memberHide={actions.memberHide}
              />
            ) : null}
          </div>

          <section
            aria-labelledby="about-title"
            className="glass-panel px-5 py-[18px] max-[359px]:px-3"
          >
            <h2 id="about-title" className={H2}>
              {viewer.isAdmin ? 'About this ticket' : 'About your request'}
            </h2>
            <dl className="mt-3">
              <Fact name="Status">
                <TicketStatusBadge status={ticket.status} />
                {/* The team can set any status, in either direction. Nothing is
                    final, so this is offered in every state. */}
                {viewer.isAdmin ? (
                  <>
                    <form
                      action={actions.updateStatus}
                      className="mt-2 flex flex-wrap items-center gap-2"
                    >
                      <input type="hidden" name="id" value={ticket.id} />
                      <label htmlFor="ticket-status" className="sr-only">
                        Change the status
                      </label>
                      <select
                        id="ticket-status"
                        name="status"
                        defaultValue={ticket.status}
                        className={SELECT}
                      >
                        {statuses.map((s) => (
                          <option key={s} value={s}>
                            {STATUS_LABEL[s]}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className={PILL_SMALL}>
                        Update status
                      </button>
                    </form>
                    <p className="mt-2 text-[13px] text-pretty text-muted-foreground">
                      Nothing here is permanent. Any of these can be changed again.
                    </p>
                  </>
                ) : null}
              </Fact>

              <Fact name="Who has it">
                {/* Losing the race is news, not an error: said on arrival
                    without taking the focus. */}
                {lostRace && ownership.kind !== 'mine' ? (
                  <p role="status" className="mb-1">
                    Someone else just took this one.
                  </p>
                ) : null}
                <p>
                  {whoHasIt}
                  {ticket.takenAt && ownership.kind !== 'nobody' ? (
                    <span className="text-muted-foreground">
                      {' '}
                      Since <Moment at={ticket.takenAt} clock={clock} />.
                    </span>
                  ) : null}
                </p>
                {ownership.canTake ? (
                  <form action={actions.take} className="mt-2">
                    <input type="hidden" name="id" value={ticket.id} />
                    <input type="hidden" name="from" value="detail" />
                    <button type="submit" className={PILL_SMALL}>
                      Take ticket
                    </button>
                  </form>
                ) : null}
                {ownership.canHandBack ? (
                  <form action={actions.handBack} className="mt-2">
                    <input type="hidden" name="id" value={ticket.id} />
                    <input type="hidden" name="from" value="detail" />
                    <button type="submit" className={PILL_SMALL}>
                      Hand it back
                    </button>
                  </form>
                ) : null}
              </Fact>

              <Fact name="Sent by">{ticket.sentBy}</Fact>

              <Fact name="Opened">
                <time dateTime={ticket.createdAt}>
                  {ticketMoment(ticket.createdAt, nowMs, timeZone)}
                </time>
              </Fact>

              {outage ? (
                <Fact name="From an outage">
                  <Link href={`/dashboard/incidents/${outage.id}`} className={MORE}>
                    {outage.systemName}
                  </Link>
                  <span className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <IncidentBadge status={outage.open ? 'open' : 'resolved'} />
                    <span className="text-[13px] text-muted-foreground">
                      Began <Moment at={outage.openedAt} clock={clock} />
                    </span>
                  </span>
                </Fact>
              ) : null}

              {chat ? (
                <Fact name="From a chat">
                  <Link href={`/dashboard/chat/${chat.id}`} className={MORE}>
                    {chat.title}
                  </Link>
                  <span className="mt-1 block text-[13px] text-muted-foreground">
                    Open it to read the full conversation.
                  </span>
                </Fact>
              ) : null}
            </dl>
          </section>
        </div>
      </div>
    </ScreenPage>
  )
}
