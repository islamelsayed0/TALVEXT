import Link from 'next/link'

import { StatusText, type StatusTone } from '@/components/status-mark'
import type { IncidentListItem } from '@/lib/db/incidents'
import type { MonitorOverviewItem } from '@/lib/db/monitors'
import type { Monitor, MonitorCheck } from '@/lib/db/types'
import { zonedMinuteLabel } from '@/lib/db/usage'
import { certBand, certDaysLeft } from '@/lib/monitoring/cert-alerts'

import { barKind } from '../_overview/lib'
import {
  BODY,
  Doors,
  Fact,
  GlassPage,
  Hero,
  Line,
  LINE_EDGE,
  LinesPane,
  Notice,
  PANE,
  PANE_TITLE,
  PILL_GO,
  PILL_QUIET,
  QUIET,
  QUIET_TITLE,
  ROW_LINK,
  STATUS,
} from '../_shell/glass'
import { ComputersTabs } from '../computers-nav'
import { deleteMonitorAction } from './actions'
import {
  checkedAgo,
  CHECKS_SHOWN,
  checkSentence,
  countMonitors,
  foldAfter,
  groupMonitors,
  hostOf,
  intervalSentence,
  lastCheckNote,
  monitorHeadline,
  monitorsHeadline,
  monitorStatus,
  recentChecksSentence,
  reopenedSentence,
  spanWords,
  STATUS_LABEL,
  uptimeSentence,
  type StatusKind,
} from './lib'
import {
  alertsPaused,
  AlertsPausedBanner,
  AlertsPausedChip,
  CertChip,
  certWhen,
  MonitorForm,
  PauseAlertsControl,
  type MonitorFormDefaults,
} from './ui'
import { ResponseChart } from './[id]/response-chart'

/**
 * The monitors screens, in the glass look. The headline is the answer: is
 * anything down. Under it, what is down first, then everything else, each
 * monitor with its recent checks drawn and said.
 *
 * The pages fetch and these decide the layout; every sentence the headline
 * may say is in lib.ts, where a test pins it.
 */

/** Pending and paused are not the reserved status tones' own words, so the
 * mark maps onto the five fixed shapes: ring for pending, bar for paused. */
const TONE: Record<StatusKind, StatusTone> = {
  up: 'up',
  down: 'down',
  pending: 'pending',
  paused: 'paused',
}

/**
 * The recent checks, drawn. A check that answered is a short tick and one
 * that failed is a full height bar, so a failure stands out by its height
 * as well as its color. The sentence under the strip says the same thing in
 * words, which is why the strip itself is hidden from assistive technology.
 */
function CheckStrip({
  checks,
  paused,
}: {
  checks: ReadonlyArray<{ status: string }>
  paused: boolean
}) {
  return (
    <div aria-hidden className="flex h-7 items-end gap-[2px]">
      {checks.map((c, i) => {
        const kind = paused ? 'paused' : barKind(c.status)
        const bar =
          kind === 'down'
            ? 'h-full bg-status-down'
            : kind === 'pending'
              ? 'h-[70%] bg-status-pending'
              : kind === 'paused'
                ? 'h-[42%] bg-quiet/40'
                : 'h-[42%] bg-status-up opacity-80'
        return (
          <span key={i} className={`max-w-[6px] min-w-0 flex-1 rounded-[1.5px] ${bar}`} />
        )
      })}
    </div>
  )
}

function MonitorRow({
  monitor,
  nowMs,
  timeZone,
}: {
  monitor: MonitorOverviewItem
  nowMs: number
  timeZone: string
}) {
  const status = monitorStatus(monitor)
  const said = recentChecksSentence(monitor.recentChecks)
  const uptime = uptimeSentence(monitor.uptimePercent30d)
  return (
    <li
      className={`${LINE_EDGE} grid grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_13.5rem] items-center gap-x-8 gap-y-3 max-md:grid-cols-1`}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <strong className="text-[17px] font-medium text-foreground">
          <Link href={`/dashboard/monitors/${monitor.id}`} className={ROW_LINK}>
            {monitor.name}
          </Link>
        </strong>
        <span className="font-mono text-[13.5px] wrap-anywhere text-muted-foreground">
          {hostOf(monitor.url)}
        </span>
        <CertChip
          certExpiresAt={monitor.cert_expires_at}
          nowMs={nowMs}
          timeZone={timeZone}
        />
        {alertsPaused(monitor, nowMs) ? <AlertsPausedChip /> : null}
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        {monitor.recentChecks.length > 0 ? (
          <CheckStrip checks={monitor.recentChecks} paused={status === 'paused'} />
        ) : null}
        <span className="text-[14px] text-muted-foreground">
          {said ?? checkedAgo(null, nowMs)}
        </span>
      </div>

      <div className="flex flex-col gap-1 md:items-end md:text-right">
        <span className="flex items-baseline gap-3">
          <StatusText
            tone={TONE[status]}
            size={11}
            label={STATUS_LABEL[status]}
            className={STATUS}
          />
          {status === 'up' && monitor.lastResponseMs !== null ? (
            <span className="text-[14.5px] text-foreground tabular-nums">
              {monitor.lastResponseMs} ms
            </span>
          ) : null}
        </span>
        {uptime ? (
          <span className="text-[14px] text-muted-foreground tabular-nums">{uptime}</span>
        ) : null}
        {monitor.last_checked_at ? (
          <span className="text-[14px] text-muted-foreground">
            {checkedAgo(monitor.last_checked_at, nowMs)}
          </span>
        ) : null}
      </div>
    </li>
  )
}

export function MonitorsScreen({
  monitors,
  nowMs,
  timeZone,
}: {
  monitors: MonitorOverviewItem[]
  nowMs: number
  timeZone: string
}) {
  const { down, rest } = groupMonitors(monitors)
  const headline = monitorsHeadline({
    counts: countMonitors(monitors),
    downNames: down.map((m) => m.name),
  })

  return (
    <GlassPage>
      <ComputersTabs />
      <Hero {...headline} note={lastCheckNote(monitors, nowMs)} />

      <div className="flex flex-col gap-[18px]">
        {monitors.length === 0 ? (
          <section
            aria-labelledby="monitors-first"
            className={`${PANE} mx-auto flex max-w-xl flex-col items-start gap-3.5`}
          >
            <h2 id="monitors-first" className={PANE_TITLE}>
              Start with one address
            </h2>
            <p className="text-pretty text-secondary-foreground">
              Give Talvext the address of something your office depends on. It
              checks it on a schedule and tells you when it stops answering.
            </p>
            <div className="pt-3">
              <Link href="/dashboard/monitors/new" className={PILL_GO}>
                Add your first monitor
              </Link>
            </div>
          </section>
        ) : null}

        {down.length > 0 ? (
          <section aria-labelledby="monitors-down" className={PANE}>
            <h2 id="monitors-down" className={`${PANE_TITLE} mb-6`}>
              Down now
            </h2>
            <ul>
              {down.map((m) => (
                <MonitorRow key={m.id} monitor={m} nowMs={nowMs} timeZone={timeZone} />
              ))}
            </ul>
          </section>
        ) : null}

        {rest.length > 0 ? (
          <LinesPane
            id="monitors-rest"
            title={down.length > 0 ? 'Everything else' : 'What Talvext is watching'}
          >
            {rest.map((m) => (
              <MonitorRow key={m.id} monitor={m} nowMs={nowMs} timeZone={timeZone} />
            ))}
          </LinesPane>
        ) : null}
      </div>

      {monitors.length > 0 ? (
        <Doors
          label="More"
          doors={[
            { href: '/dashboard/monitors/new', label: 'Add a monitor' },
            { href: '/dashboard/incidents', label: 'All incidents' },
          ]}
        />
      ) : null}
    </GlassPage>
  )
}

/** How long an outage ran, said the way Today says it. */
function incidentSentence(incident: IncidentListItem, nowMs: number): string {
  const open = incident.status === 'open' || incident.resolved_at === null
  const span = open
    ? `Down for ${spanWords(Math.max(0, nowMs - Date.parse(incident.opened_at)))} so far.`
    : `Lasted ${spanWords(Date.parse(incident.resolved_at!) - Date.parse(incident.opened_at))}.`
  const again = reopenedSentence(incident.reopenCount)
  return again ? `${span} ${again}` : span
}

export function MonitorScreen({
  monitor,
  checks,
  uptime,
  incidents,
  pauseError,
  nowMs,
  timeZone,
}: {
  monitor: Monitor
  /** Recent raw checks, newest first. */
  checks: MonitorCheck[]
  uptime: number | null
  incidents: IncidentListItem[]
  pauseError: string | null
  nowMs: number
  timeZone: string
}) {
  const status = monitorStatus(monitor)
  const paused = alertsPaused(monitor, nowMs)
  const headline = monitorHeadline({
    name: monitor.name,
    url: monitor.url,
    status,
    lastResponseMs: checks[0]?.response_time_ms ?? null,
  })

  // The certificate fact exists only for https monitors whose expiry has
  // been read: http monitors show nothing, and an unread certificate is
  // silence and not an empty state.
  const certExpiresAt = monitor.url.startsWith('https:')
    ? monitor.cert_expires_at
    : null
  const certDays = certExpiresAt ? certDaysLeft(certExpiresAt, nowMs, timeZone) : null
  const certTone = certExpiresAt ? certBand(certExpiresAt, nowMs, timeZone) : null
  const when = (iso: string) => zonedMinuteLabel(Date.parse(iso), timeZone)
  // A monitor that has never been checked has nothing to chart or list, and
  // the headline already says so; panes that only say "nothing yet" are left out.
  const checked = checks.length > 0
  const hasTimes = checks.some((c) => c.response_time_ms !== null)
  const uptimeSaid = uptimeSentence(uptime)
  const recent = foldAfter(checks, CHECKS_SHOWN)
  const checkRow = (check: MonitorCheck) => {
    const up = check.status === 'up'
    return (
      <Line key={check.id} name={when(check.checked_at)} detail={checkSentence(check)}>
        <StatusText
          tone={up ? 'up' : 'down'}
          size={11}
          label={up ? 'Up' : 'Down'}
          className={STATUS}
        />
      </Line>
    )
  }

  return (
    <GlassPage>
      <ComputersTabs />
      <Hero
        {...headline}
        note={
          monitor.last_checked_at ? `Last checked ${when(monitor.last_checked_at)}.` : null
        }
      />

      <div className="flex flex-col gap-[18px]">
        {pauseError ? (
          <Notice tone="down" label="Not paused" role="alert">
            {pauseError}
          </Notice>
        ) : null}

        {paused && monitor.suppress_until !== null ? (
          <AlertsPausedBanner
            monitorId={monitor.id}
            untilLabel={when(monitor.suppress_until)}
          />
        ) : null}

        <div className="flex gap-[18px] max-md:flex-col">
          <section
            aria-labelledby="monitor-details"
            className={`${PANE} min-w-0 flex-1 ${checked ? '' : 'mx-auto max-w-[760px]'}`}
          >
            <h2 id="monitor-details" className={`${QUIET_TITLE} mb-5`}>
              Details
            </h2>
            <dl>
              <Fact name="Address">
                <span className="font-mono text-[14.5px] wrap-anywhere">{monitor.url}</span>
              </Fact>
              <Fact name="Status">
                <StatusText
                  tone={TONE[status]}
                  size={11}
                  label={STATUS_LABEL[status]}
                  className={STATUS}
                />
              </Fact>
              <Fact name="Checked">{intervalSentence(monitor.interval_seconds)}</Fact>
              <Fact name="Uptime">{uptimeSaid ?? 'No history yet'}</Fact>
              {certExpiresAt !== null && certDays !== null ? (
                <Fact name="Certificate expires">
                  <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    {when(certExpiresAt)}
                    {certTone === null ? (
                      <span className={QUIET}>{certWhen(certDays)}</span>
                    ) : (
                      <StatusText
                        tone={certTone === 'expired' ? 'down' : 'pending'}
                        label={certWhen(certDays)}
                        size={9}
                        className="text-[14px] font-medium"
                      />
                    )}
                  </span>
                </Fact>
              ) : null}
            </dl>
            {!paused ? (
              <div className="mt-6 border-t border-border pt-5">
                <PauseAlertsControl monitorId={monitor.id} />
              </div>
            ) : null}
          </section>

          {checked ? (
            <section
              aria-labelledby="monitor-response"
              className={`${PANE} flex min-w-0 flex-1 flex-col`}
            >
              <h2 id="monitor-response" className={`${QUIET_TITLE} mb-5`}>
                Response time
              </h2>
              {hasTimes ? (
                <ResponseChart checks={checks} timeZone={timeZone} />
              ) : (
                <p className={BODY}>
                  {checks.length === 1
                    ? 'The one check so far got no response, so there is no time to draw.'
                    : `None of the last ${checks.length} checks got a response, so there is no time to draw.`}
                </p>
              )}
            </section>
          ) : null}
        </div>

        {!checked && incidents.length === 0 ? null : incidents.length === 0 ? (
          <section aria-labelledby="monitor-incidents" className={PANE}>
            <h2 id="monitor-incidents" className={`${QUIET_TITLE} mb-3`}>
              Incidents
            </h2>
            <p className={`${BODY} max-w-[38rem]`}>
              No incidents on this monitor. If it ever fails two checks in a
              row, the outage is recorded here.
            </p>
          </section>
        ) : (
          <LinesPane id="monitor-incidents" title="Incidents">
            {incidents.map((incident) => {
              const open = incident.status === 'open'
              return (
                <Line
                  key={incident.id}
                  name={
                    <Link
                      href={`/dashboard/incidents/${incident.id}`}
                      className={ROW_LINK}
                    >
                      {when(incident.opened_at)}
                    </Link>
                  }
                  detail={incidentSentence(incident, nowMs)}
                >
                  <StatusText
                    tone={open ? 'down' : 'up'}
                    size={11}
                    label={open ? 'Open' : 'Resolved'}
                    className={STATUS}
                  />
                </Line>
              )
            })}
          </LinesPane>
        )}

        {checked ? (
          <section aria-labelledby="monitor-checks" className={PANE}>
            <h2 id="monitor-checks" className={`${QUIET_TITLE} mb-5`}>
              Recent checks
            </h2>
            <ul>{recent.shown.map(checkRow)}</ul>
            {recent.folded.length > 0 ? (
              <details className="mt-4 border-t border-border pt-4">
                <summary className="w-fit cursor-pointer rounded-[6px] text-[14.5px] text-muted-foreground hover:text-foreground">
                  See the {recent.folded.length} checks before these
                </summary>
                <ul className="mt-2">{recent.folded.map(checkRow)}</ul>
              </details>
            ) : null}
          </section>
        ) : null}
      </div>

      <Doors
        label="More"
        doors={[
          { href: `/dashboard/monitors/${monitor.id}/edit`, label: 'Edit this monitor' },
          { href: `/dashboard/monitors/${monitor.id}/delete`, label: 'Delete this monitor' },
          { href: '/dashboard/monitors', label: 'All monitors' },
        ]}
      />
    </GlassPage>
  )
}

/** The add and edit screens: one pane, one form. */
export function MonitorFormScreen({
  title,
  subtitle,
  action,
  submitLabel,
  cancelHref,
  defaults,
  showActive = false,
  monitorId,
  error,
}: {
  title: string
  subtitle: string
  action: (formData: FormData) => Promise<void>
  submitLabel: string
  cancelHref: string
  defaults: MonitorFormDefaults
  showActive?: boolean
  monitorId?: string
  error?: string
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <ComputersTabs />
      <Hero title={title} accent={null} subtitle={subtitle} />
      <div className={PANE}>
        <MonitorForm
          action={action}
          submitLabel={submitLabel}
          cancelHref={cancelHref}
          defaults={defaults}
          showActive={showActive}
          monitorId={monitorId}
          error={error}
        />
      </div>
    </GlassPage>
  )
}

/**
 * The plain confirmation for deletion: its own page, fully server side. The
 * delete button uses the primary accent, not red; red is reserved for status
 * meaning (a monitor being down), never for chrome.
 */
export function DeleteMonitorScreen({ monitor }: { monitor: Pick<Monitor, 'id' | 'name'> }) {
  return (
    <GlassPage width="max-w-[760px]">
      <ComputersTabs />
      <Hero
        title="Delete this monitor?"
        accent={null}
        subtitle={`${monitor.name} and its whole check history are removed. There is no undo.`}
      />
      <form
        action={deleteMonitorAction}
        className="flex flex-wrap justify-center gap-2.5"
      >
        <input type="hidden" name="id" value={monitor.id} />
        <button type="submit" className={PILL_GO}>
          Delete monitor
        </button>
        <Link href={`/dashboard/monitors/${monitor.id}`} className={PILL_QUIET}>
          Keep it
        </Link>
      </form>
    </GlassPage>
  )
}
