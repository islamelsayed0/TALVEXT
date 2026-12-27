import Link from 'next/link'

import { StatusText } from '@/components/status-mark'

import { ALERT } from '../_shell/glass'
import {
  FOOTNOTE,
  LAST_ROW,
  MORE,
  PILL,
  PILL_PLAIN,
  ROW_NAME,
  ScreenPage,
  SectionHead,
  TablePanel,
  TD,
  TD_EMPTY,
  TH,
} from '../_shell/table'
import { AskBox } from './ask'
import { olderSentence, requestLine, type OwnList, type StaffHeadline } from './lib'

/**
 * Get support, as a person at a front desk sees it: one card, one question,
 * one button. A quiet line over the card says whether IT already knows about
 * a problem, the card sends what they type straight to IT, and the table
 * under it says what became of the requests they already sent.
 *
 * Built from the plain screen kit (../_shell/table). Presentation only: the
 * page fetches and decides, and hands the send action in as a prop so this
 * file imports no server code. Every status pairs a shape, a word and a color
 * through StatusText, so no state is carried by color alone.
 */

export type StaffRequest = {
  id: string
  title: string
  status: string
  created_at: string
  resolved_at: string | null
}

/** Why the assistant door is missing, when that needs saying. */
export type AssistantNote = 'capped' | 'unavailable' | 'admin-no-key' | null

const NOTE_COPY: Record<'capped' | 'unavailable', string> = {
  capped:
    'This month’s included AI answers are used up. The allowance resets next month, and nothing upgrades or gets charged on its own.',
  unavailable:
    'The assistant is unavailable right now. Nothing upgrades or gets charged on its own.',
}

/** The name of a row, with room for a thumb on a narrow screen. The padding
 * and its negative margin give 44px without moving a line. */
const ROW_LINK = `${ROW_NAME} max-lg:-my-3 max-lg:inline-block max-lg:py-3`

const NOTE = 'mt-5 max-w-[62ch] text-[13px] text-pretty text-muted-foreground'

export function StaffHome({
  headline,
  error,
  defaultMessage,
  sendAction,
  lately,
  more,
  own,
  isAdmin,
  doors,
  assistantNote,
  nowMs,
  timeZone,
}: {
  headline: StaffHeadline
  /** A failed send, said back to the person with their words kept. */
  error: string | null
  defaultMessage: string
  /** What the form posts to. Passed in, so this file stays free of server code. */
  sendAction: (formData: FormData) => Promise<void>
  lately: StaffRequest[]
  /** How many more of their requests exist than the ones shown. */
  more: number
  /** What their own list is called, and the link to all of it. */
  own: OwnList
  isAdmin: boolean
  /** The other places to go from here. The full list is not one of them: it
   * is the link beside the table's title. */
  doors: ReadonlyArray<{ href: string; label: string }>
  assistantNote: AssistantNote
  nowMs: number
  timeZone: string
}) {
  const older = olderSentence(more, isAdmin)
  return (
    <ScreenPage>
      <div className="max-w-[760px]">
        {/* What IT already knows, said before the question. The first words
            carry it, so the line reads the same with the weight gone. */}
        <p className="text-[14px] text-pretty text-muted-foreground">
          <strong className="font-semibold text-foreground">
            {headline.title}.
          </strong>{' '}
          {headline.subtitle}
        </p>

        <form action={sendAction} className="glass-panel mt-4 p-[22px] max-md:p-4">
          <h1 className="text-[26px] leading-[1.15] font-bold tracking-[-0.022em] text-balance text-foreground">
            <label htmlFor="ask">What do you need help with?</label>
          </h1>
          <p id="ask-hint" className="mt-1.5 text-[14px] text-muted-foreground">
            Say it in your own words. For example: The printer at the front
            desk will not print.
          </p>
          {error ? (
            <p role="alert" className={`${ALERT} mt-3.5`}>
              {error}
            </p>
          ) : null}
          <AskBox id="ask" describedBy="ask-hint" defaultMessage={defaultMessage} />
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
            <p className="text-[13px] text-muted-foreground">
              Your request goes straight to your IT team.
            </p>
            <button type="submit" className={`${PILL} ml-auto cursor-pointer`}>
              Submit a request
            </button>
          </div>
        </form>

        <section aria-labelledby="recent-title">
          <SectionHead
            id="recent-title"
            title={own.title}
            href={own.all.href}
            more={own.all.label}
          />
          <TablePanel>
            <table
              aria-labelledby="recent-title"
              className="w-full border-collapse text-[14px]"
            >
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
                {lately.length === 0 ? (
                  <tr className={LAST_ROW}>
                    <td colSpan={3} className={`${TD_EMPTY} py-6`}>
                      You have not sent a request yet. When you do, it shows up
                      here.
                    </td>
                  </tr>
                ) : (
                  lately.map((t) => {
                    const line = requestLine(t, nowMs, timeZone)
                    return (
                      <tr
                        key={t.id}
                        className={`${LAST_ROW} transition-colors duration-150 hover:bg-(--tile-bg)`}
                      >
                        <td className={`${TD} whitespace-nowrap`}>
                          <StatusText
                            tone={line.tone}
                            label={line.label}
                            size={10}
                            className="text-[13px] font-semibold"
                          />
                        </td>
                        <td className={TD}>
                          <Link
                            href={`/dashboard/tickets/${t.id}`}
                            className={ROW_LINK}
                          >
                            {t.title}
                          </Link>
                          {/* A phone has no room for the third column, so its
                              words ride under the name there. */}
                          <p className="mt-px text-[13px] text-muted-foreground sm:hidden">
                            {line.detail}
                          </p>
                        </td>
                        <td
                          className={`${TD} text-secondary-foreground max-sm:hidden`}
                        >
                          {line.detail}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </TablePanel>
          {older ? (
            <p className={FOOTNOTE}>
              {older}{' '}
              <Link href={own.all.href} className={MORE}>
                See all of them
              </Link>
              .
            </p>
          ) : null}
        </section>

        {doors.length > 0 ? (
          <nav aria-label="More" className="mt-7 flex flex-wrap gap-2">
            {doors.map((d) => (
              <Link key={d.href} href={d.href} className={PILL_PLAIN}>
                {d.label}
              </Link>
            ))}
          </nav>
        ) : null}

        {assistantNote === 'capped' || assistantNote === 'unavailable' ? (
          <p className={NOTE}>{NOTE_COPY[assistantNote]}</p>
        ) : null}
        {assistantNote === 'admin-no-key' ? (
          <p className={NOTE}>
            Want the AI assistant here too?{' '}
            {/* Underlined always: a link inside a sentence marked out by color
                alone is invisible to a reader who cannot see that color (WCAG
                1.4.1, axe link-in-text-block). */}
            <Link href="/dashboard/settings/api-keys" className={MORE}>
              Add an API key in settings
            </Link>
            .
          </p>
        ) : null}
      </div>
    </ScreenPage>
  )
}
