import Link from 'next/link'

import { StatusText } from '@/components/status-mark'

import { joinNames } from '../_overview/lib'
import {
  Doors,
  GlassPage,
  Hero,
  Line,
  LinesPane,
  PANE,
  PANE_TITLE,
  PILL_GO,
  ROW_LINK,
  STATUS,
} from '../_shell/glass'
import {
  clockLabel,
  dayOrClockLabel,
  handledSentence,
  incidentSentence,
  splitNeedsYou,
  ticketOrigin,
  type HandledItem,
  type NeedsYouItem,
  type TodayHeadline,
  watchingDetail,
} from './lib'

/**
 * Today, as the IT person sees it. Glass panes over the cable video, in the
 * language of the landing page: one very large headline that is the answer,
 * then a pane for each thing that needs a person, each with one blue button.
 * Everything below that is quieter on purpose.
 *
 * All server rendered except the video. Every status pairs a shape, a word
 * and a color through StatusText, so no state is carried by color alone.
 */

function NeedsYouPane({
  item,
  names,
  nowMs,
  timeZone,
}: {
  item: NeedsYouItem
  names: ReadonlyMap<string, string>
  nowMs: number
  timeZone: string
}) {
  const headingId = `needs-${item.kind}-${item.id}`
  if (item.kind === 'incident') {
    return (
      <article
        aria-labelledby={headingId}
        className={`${PANE} flex flex-col items-start gap-3.5`}
      >
        <StatusText
          tone="down"
          size={11}
          label={`Down since ${dayOrClockLabel(item.since, nowMs, timeZone)}`}
          className={STATUS}
        />
        <h3 id={headingId} className={PANE_TITLE}>
          {item.title}
        </h3>
        <p className="text-pretty text-secondary-foreground">
          {incidentSentence(item, nowMs)}
        </p>
        <div className="mt-auto pt-3">
          <Link
            href={`/dashboard/incidents/${item.id}`}
            aria-label={`Open incident: ${item.title}`}
            className={PILL_GO}
          >
            Open incident
          </Link>
        </div>
      </article>
    )
  }
  const asked = ticketOrigin(
    item.source,
    item.since,
    nowMs,
    timeZone,
    names.get(item.submittedBy),
  )
  return (
    <article
      aria-labelledby={headingId}
      className={`${PANE} flex flex-col items-start gap-3.5`}
    >
      <StatusText
        tone="pending"
        size={11}
        label={`Waiting since ${dayOrClockLabel(item.since, nowMs, timeZone)}`}
        className={STATUS}
      />
      <h3 id={headingId} className={PANE_TITLE}>
        {item.title}
      </h3>
      {item.description.trim() ? (
        <p className="line-clamp-3 text-pretty text-secondary-foreground">
          {item.description.trim()}
        </p>
      ) : null}
      <p className="text-[14.5px] text-muted-foreground">{asked}</p>
      <div className="mt-auto pt-3">
        <Link
          href={`/dashboard/tickets/${item.id}`}
          aria-label={`Open ticket: ${item.title}`}
          className={PILL_GO}
        >
          Open ticket
        </Link>
      </div>
    </article>
  )
}

/** One of the things that need you, past the first few: a row, not a pane. */
function NeedsYouLine({
  item,
  names,
  nowMs,
  timeZone,
}: {
  item: NeedsYouItem
  names: ReadonlyMap<string, string>
  nowMs: number
  timeZone: string
}) {
  const incident = item.kind === 'incident'
  return (
    <Line
      name={
        <Link
          href={`/dashboard/${incident ? 'incidents' : 'tickets'}/${item.id}`}
          className={ROW_LINK}
        >
          {item.title}
        </Link>
      }
      detail={
        incident
          ? incidentSentence(item, nowMs)
          : ticketOrigin(
              item.source,
              item.since,
              nowMs,
              timeZone,
              names.get(item.submittedBy),
            )
      }
    >
      <StatusText
        tone={incident ? 'down' : 'pending'}
        size={11}
        label={incident ? 'Down' : 'Waiting'}
        className={STATUS}
      />
    </Line>
  )
}

const MORE = [
  { href: '/dashboard/incidents', label: 'All incidents' },
  { href: '/dashboard/tickets', label: 'All tickets' },
  { href: '/dashboard/help', label: 'Staff view' },
]

/**
 * The whole screen, from values the page has already worked out. Kept apart
 * from the page so the page is only data fetching and this is only layout.
 * A section with nothing in it is not rendered: no empty panes.
 */
export function TodayView({
  headline,
  needsYou,
  names,
  checked,
  watching,
  inProgress,
  handled,
  noMonitors,
  stale,
  nowMs,
  timeZone,
}: {
  headline: TodayHeadline
  needsYou: NeedsYouItem[]
  /** Display names by user id, for whoever asked. A missing name is fine. */
  names: ReadonlyMap<string, string>
  /** How fresh the picture is, or null when that cannot be claimed. */
  checked: string | null
  watching: string[]
  inProgress: number
  handled: { items: HandledItem[]; capped: boolean }
  noMonitors: boolean
  /** Monitoring has not run recently. */
  stale: boolean
  nowMs: number
  timeZone: string
}) {
  const inHand = watching.length > 0 || inProgress > 0
  const { featured, rest } = splitNeedsYou(needsYou)
  return (
    <GlassPage>
      <Hero
        title={headline.title}
        accent={headline.accent}
        subtitle={headline.subtitle}
        note={checked}
      />

      <div className="grid gap-5">
        {needsYou.length > 0 ? (
          <section aria-labelledby="needs-you" className="grid gap-5">
            <h2
              id="needs-you"
              className="-mb-1 text-center text-[18px] font-medium text-foreground"
            >
              {needsYou.length === 1 ? 'This needs you' : 'These need you'}
            </h2>
            {/* One pane alone would stretch the full width and read as a
                banner, so it is held to the width it has in a pair. */}
            <div
              className={`grid gap-5 ${
                featured.length === 1
                  ? 'mx-auto max-w-[562px]'
                  : 'grid-cols-[repeat(auto-fit,minmax(min(100%,380px),1fr))]'
              }`}
            >
              {featured.map((item) => (
                <NeedsYouPane
                  key={`${item.kind}-${item.id}`}
                  item={item}
                  names={names}
                  nowMs={nowMs}
                  timeZone={timeZone}
                />
              ))}
            </div>
            {rest.length > 0 ? (
              <LinesPane id="also-waiting" title="Also waiting on you" as="h3">
                {rest.map((item) => (
                  <NeedsYouLine
                    key={`${item.kind}-${item.id}`}
                    item={item}
                    names={names}
                    nowMs={nowMs}
                    timeZone={timeZone}
                  />
                ))}
              </LinesPane>
            ) : null}
          </section>
        ) : null}

        {inHand ? (
          <LinesPane id="in-hand" title="Already in hand">
            {watching.length > 0 ? (
              <Line name={joinNames(watching)} detail={watchingDetail(stale)}>
                <StatusText
                  tone="pending"
                  size={11}
                  label={stale ? 'Unconfirmed' : 'Checking'}
                  className={STATUS}
                />
              </Line>
            ) : null}
            {inProgress > 0 ? (
              <Line
                name={inProgress === 1 ? '1 ticket' : `${inProgress} tickets`}
                detail="Someone has already picked these up."
              >
                <StatusText
                  tone="active"
                  size={11}
                  label="In progress"
                  className={STATUS}
                />
              </Line>
            ) : null}
          </LinesPane>
        ) : null}

        {handled.items.length > 0 ? (
          <LinesPane
            id="handled-today"
            title="Handled today without you"
            note={
              handled.capped
                ? `These are the latest ${handled.items.length}. There may be more today.`
                : undefined
            }
          >
            {handled.items.map((item) => (
              <Line
                key={item.id}
                name={item.title}
                detail={handledSentence(item.durationMs)}
              >
                <StatusText
                  tone="up"
                  size={11}
                  label={`Back at ${clockLabel(item.at, timeZone)}`}
                  className={STATUS}
                />
              </Line>
            ))}
          </LinesPane>
        ) : null}

        {noMonitors ? (
          <section
            aria-labelledby="no-monitors"
            className={`${PANE} mx-auto flex max-w-xl flex-col items-start gap-3.5`}
          >
            <h2 id="no-monitors" className={PANE_TITLE}>
              No monitors yet
            </h2>
            <p className="text-pretty text-secondary-foreground">
              Talvext can only watch what it knows about. Add a monitor and
              this page will tell you when it needs you.
            </p>
            <div className="pt-3">
              <Link href="/dashboard/monitors/new" className={PILL_GO}>
                Add your first monitor
              </Link>
            </div>
          </section>
        ) : null}
      </div>

      {/* The doors to the pages that used to have a menu item of their own. */}
      <Doors label="More" doors={MORE} />
    </GlassPage>
  )
}
