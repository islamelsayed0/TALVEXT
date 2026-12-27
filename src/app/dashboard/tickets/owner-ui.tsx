import type { TicketListFilter, TicketOwnership } from '@/lib/db/tickets'

import { ghostButton, primaryButton } from '../monitors/ui'
import { handBackTicketAction, takeTicketAction } from './actions'

/**
 * Who has a ticket, drawn two ways: a cell in the admin queue and a panel on
 * the ticket itself. Server rendered like the rest of the tickets screens;
 * both buttons are plain forms posting to a server action.
 *
 * These live apart from ./ui because that file is imported by half the
 * settings screens for its field class, and none of those should carry the
 * ticket actions along with it.
 *
 * Everything here renders from a TicketOwnership (describeOwnership in the
 * data layer). The buttons it draws are a courtesy: take_ticket and
 * hand_back_ticket in the database decide who may actually do either, so a
 * stale page or a forged form reaches the same refusal as no button at all.
 *
 * Ownership is words, never a colored dot. "Nobody yet" is quieter than a
 * name, and that difference is decoration on top of text that already says
 * it, which is what the no state by color alone rule asks for.
 */

/** 44px, the touch target floor. The shared button classes come to 40px, so
 * these two carry their own minimum rather than changing every button in the
 * product from inside one feature. */
const TOUCH = 'min-h-11'

/** The word for nobody. "Yet" belongs to a ticket somebody still could pick
 * up; on a settled one it would promise something that will not happen. */
function nobodyLabel(settled: boolean): string {
  return settled ? 'Nobody' : 'Nobody yet'
}

/** The hidden fields that tell the action which screen to come back to. */
function ReturnFields({ filter }: { filter?: TicketListFilter }) {
  if (filter === undefined) {
    return <input type="hidden" name="from" value="detail" />
  }
  return (
    <>
      <input type="hidden" name="from" value="list" />
      {filter.kind === 'status' ? (
        <input type="hidden" name="status" value={filter.status} />
      ) : null}
      {filter.kind === 'nobody' ? (
        <input type="hidden" name="who" value="nobody" />
      ) : null}
    </>
  )
}

/**
 * The "Who has it" cell in the admin queue: a name, "You", or "Nobody yet"
 * with a Take it button.
 *
 * The button's accessible name carries the ticket title. A queue has one
 * "Take it" per free ticket, and a screen reader user moving by button would
 * otherwise hear the same two words down the page with nothing to tell them
 * apart. The name still begins with the visible label, so speech input users
 * who say what they see are understood.
 */
export function OwnerCell({
  ticketId,
  ticketTitle,
  ownership,
  settled,
  filter,
}: {
  ticketId: string
  ticketTitle: string
  ownership: TicketOwnership
  settled: boolean
  filter: TicketListFilter
}) {
  if (ownership.kind === 'mine') {
    return (
      <span className="block truncate text-[13px] font-medium text-foreground">
        You
      </span>
    )
  }
  if (ownership.kind === 'theirs') {
    return (
      <span className="block truncate text-[13px] text-muted-foreground">
        {ownership.ownerName}
      </span>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <span className="text-[13px] text-quiet">
        {nobodyLabel(settled)}
      </span>
      {ownership.canTake ? (
        <form action={takeTicketAction}>
          <input type="hidden" name="id" value={ticketId} />
          <ReturnFields filter={filter} />
          <button
            type="submit"
            aria-label={`Take it: ${ticketTitle}`}
            className={`${ghostButton} ${TOUCH} px-3 py-2`}
          >
            Take it
          </button>
        </form>
      ) : null}
    </div>
  )
}

/** The one sentence that says who has a ticket, in the reader's own terms. */
export function ownershipSentence(
  ownership: TicketOwnership,
  settled: boolean,
): string {
  if (ownership.kind === 'mine') return 'You have this.'
  if (ownership.kind === 'theirs') return `${ownership.ownerName} has this.`
  return settled ? 'Nobody picked this up.' : 'Nobody has picked this up yet.'
}

/**
 * The "Who has it" panel on the ticket page.
 *
 * For the person who asked it is one plain line and nothing to press: they
 * are told who is on it, or that nobody is yet, and that is all they need.
 * An admin gets the same line plus the one action that fits the state.
 *
 * `since` is already formatted by the page, which owns how times are shown.
 */
export function OwnerPanel({
  ticketId,
  ownership,
  settled,
  since,
  lostRace = false,
}: {
  ticketId: string
  ownership: TicketOwnership
  settled: boolean
  since?: string
  lostRace?: boolean
}) {
  return (
    <section className="flex max-w-2xl flex-col gap-3 rounded-button border border-border bg-card px-5 py-4">
      <h2 className="text-xs text-quiet">Who has it</h2>
      {/* The lost race, said plainly. role="status" so it is announced on
          arrival without stealing focus; it is news, not an error. */}
      {lostRace && ownership.kind !== 'mine' ? (
        <p role="status" className="text-sm text-card-foreground">
          Someone else just took this one.
        </p>
      ) : null}
      <p className="text-sm text-card-foreground">
        {ownershipSentence(ownership, settled)}
        {since && ownership.kind !== 'nobody' ? (
          <span className="text-quiet"> Since {since}.</span>
        ) : null}
      </p>
      {ownership.canTake ? (
        <form action={takeTicketAction}>
          <input type="hidden" name="id" value={ticketId} />
          <ReturnFields />
          <button type="submit" className={`${primaryButton} ${TOUCH}`}>
            Take ticket
          </button>
        </form>
      ) : null}
      {ownership.canHandBack ? (
        <form action={handBackTicketAction}>
          <input type="hidden" name="id" value={ticketId} />
          <ReturnFields />
          <button type="submit" className={`${ghostButton} ${TOUCH}`}>
            Hand it back
          </button>
        </form>
      ) : null}
    </section>
  )
}
