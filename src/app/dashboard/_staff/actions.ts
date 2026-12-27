'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'

import { OrgNotSyncedError } from '@/lib/db/monitors'
import { createTicket, TicketValidationError } from '@/lib/db/tickets'

import { titleFromMessage } from './title'

const HOME = '/dashboard/help'

/**
 * The staff home's one action: what the person typed becomes a request.
 *
 * One text box, so there is no subject line to fill in: the summary is made
 * from the message (titleFromMessage) and the whole message is kept as the
 * description. Everything else is the same path the full request form takes:
 * the data layer validates, RLS pins the row to the caller's organization,
 * and a success lands on the new request with its confirmation.
 *
 * A failure the person can fix goes back to the home with their words intact.
 */
export async function sendToItAction(formData: FormData): Promise<void> {
  const message = String(formData.get('message') ?? '').trim()

  const back = (error: string): never =>
    redirect(`${HOME}?${new URLSearchParams({ error, message })}`)

  if (message === '') back('Tell us what is wrong first.')

  let ticketId: string | null = null
  let failure: string | null = null
  try {
    ticketId = (
      await createTicket({
        title: titleFromMessage(message),
        description: message,
        incidentId: null,
        conversationId: null,
      })
    ).id
  } catch (err) {
    if (
      err instanceof TicketValidationError ||
      err instanceof OrgNotSyncedError
    ) {
      failure = err.message
    } else {
      throw err
    }
  }
  if (failure !== null || ticketId === null) {
    back(failure ?? 'Something went wrong. Try again.')
  }

  revalidatePath('/dashboard/tickets')
  revalidatePath(HOME)
  redirect(`/dashboard/tickets/${ticketId}?submitted=1`)
}
