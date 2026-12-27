import type { TicketOwnership } from '@/lib/db/tickets'

/**
 * Who has a ticket, as one sentence.
 *
 * The two places that show ownership draw it themselves: the "Who has it"
 * cell of the queue (TicketsScreen in ./ui) and the fact of the same name on
 * the ticket page (TicketScreen in ./[id]/ui). What they share is this
 * sentence, which the ticket page passes to its screen.
 *
 * It reads from a TicketOwnership (describeOwnership in the data layer).
 * Ownership is words, never a colored dot.
 */

/** The one sentence that says who has a ticket, in the reader's own terms.
 * "Yet" belongs to a ticket somebody still could pick up; on a settled one
 * it would promise something that will not happen. */
export function ownershipSentence(
  ownership: TicketOwnership,
  settled: boolean,
): string {
  if (ownership.kind === 'mine') return 'You have this.'
  if (ownership.kind === 'theirs') return `${ownership.ownerName} has this.`
  return settled ? 'Nobody picked this up.' : 'Nobody has picked this up yet.'
}
