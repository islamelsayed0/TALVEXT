import Link from 'next/link'

import { StatusText } from '@/components/status-mark'

import {
  Doors,
  GlassPage,
  Hero,
  Line,
  LinesPane,
  PANE,
  PANE_TITLE,
  ROW_LINK,
  STATUS,
} from '../_shell/glass'
import { sendToItAction } from './actions'
import { AskBox } from './ask'
import { requestLine, type StaffHeadline } from './lib'

/**
 * The staff home, as a person at a front desk sees it: one screen, one
 * obvious action. A headline that says whether IT already knows about a
 * problem, one text box that sends straight to IT, then what became of the
 * requests they already sent. Everything else is a quiet door at the foot.
 *
 * Built from the glass kit (../_shell/glass). Every status pairs a shape, a word
 * and a color through StatusText, so no state is carried by color alone.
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

export function StaffHome({
  headline,
  error,
  defaultMessage,
  lately,
  more,
  doors,
  assistantNote,
  nowMs,
  timeZone,
}: {
  headline: StaffHeadline
  /** A failed send, said back to the person with their words kept. */
  error: string | null
  defaultMessage: string
  lately: StaffRequest[]
  /** How many more of their requests exist than the ones shown. */
  more: number
  doors: ReadonlyArray<{ href: string; label: string }>
  assistantNote: AssistantNote
  nowMs: number
  timeZone: string
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Hero
        title={headline.title}
        accent={headline.accent}
        subtitle={headline.subtitle}
      />

      <div className="grid gap-5">
        <section aria-labelledby="ask-title" className={PANE}>
          <form
            action={sendToItAction}
            className="flex flex-col items-start gap-4"
          >
            <h2 id="ask-title" className={PANE_TITLE}>
              What is wrong?
            </h2>
            {error ? (
              <p
                role="alert"
                className="w-full rounded-[14px] border border-(--status-down) px-4 py-3 text-[14.5px] text-status-down"
              >
                {error}
              </p>
            ) : null}
            <AskBox labelledBy="ask-title" defaultMessage={defaultMessage} />
          </form>
        </section>

        {lately.length > 0 ? (
          <LinesPane
            id="lately"
            title="Lately"
            note={
              more > 0 ? (
                <>
                  {more === 1
                    ? 'You have one older request. '
                    : `You have ${more} older requests. `}
                  <Link
                    href="/dashboard/tickets"
                    className={`text-foreground ${ROW_LINK}`}
                  >
                    See all of them
                  </Link>
                  .
                </>
              ) : undefined
            }
          >
            {lately.map((t) => {
              const line = requestLine(t, nowMs, timeZone)
              return (
                <Line
                  key={t.id}
                  stacked
                  name={
                    <Link href={`/dashboard/tickets/${t.id}`} className={ROW_LINK}>
                      {t.title}
                    </Link>
                  }
                  detail={line.detail}
                >
                  <StatusText
                    tone={line.tone}
                    size={11}
                    label={line.label}
                    className={STATUS}
                  />
                </Line>
              )
            })}
          </LinesPane>
        ) : null}
      </div>

      <Doors label="More" doors={doors} />

      {assistantNote === 'capped' || assistantNote === 'unavailable' ? (
        <p className="mx-auto mt-5 max-w-[34rem] text-center text-[14.5px] text-pretty text-muted-foreground">
          {NOTE_COPY[assistantNote]}
        </p>
      ) : null}
      {assistantNote === 'admin-no-key' ? (
        <p className="mx-auto mt-5 max-w-[34rem] text-center text-[14.5px] text-muted-foreground">
          Want the AI assistant here too?{' '}
          {/* Underlined always: a link inside a sentence marked out by color
              alone is invisible to a reader who cannot see that color (WCAG
              1.4.1, axe link-in-text-block). */}
          <Link
            href="/dashboard/settings/api-keys"
            className={`text-foreground ${ROW_LINK}`}
          >
            Add an API key in settings
          </Link>
          .
        </p>
      ) : null}
    </GlassPage>
  )
}
