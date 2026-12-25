import Link from 'next/link'

import { StatusText, type StatusTone } from '@/components/status-mark'
import type { FederationTrust } from '@/lib/azure/federation'
import { CLOUD_NAME, sourceLabel, type Cloud } from '@/lib/cloud/words'

import { ComputersNav } from '../computers-nav'
import {
  BODY,
  Doors,
  Fact,
  GlassPage,
  Hero,
  Line,
  LinesPane,
  Notice,
  PANE,
  PILL_GO,
  PILL_QUIET,
  QUIET,
  QUIET_TITLE,
  ROW_LINK,
  STATUS,
} from '../_shell/glass'
import { disconnectAzureAction, saveAzureBudgetAction } from '../costs/actions'
import { disconnectAwsAction, saveAwsBudgetAction } from '../costs/aws/actions'
import { AwsConnectForm } from './aws-connect-form'
import { DailyChart, ServiceRows } from './chart'
import { ConnectForm } from './connect-form'
import {
  budgetAlertSentence,
  budgetState,
  costsHero,
  dayLabel,
  expiryDay,
  expiryNotice,
  localDay,
  pullState,
  subscriptionLabel,
  whenLabel,
  type CostSource,
  type CostSummary,
  type SavingsView,
} from './lib'

/**
 * The cloud costs screens, in the glass look. The headline is the answer:
 * what the month has cost so far. Under it, the days, where the money went,
 * the budget, and the connection.
 *
 * What the page may claim follows what it knows. It shows a number only when
 * the cloud reported one, says since when if it has stopped answering, and
 * never shows a zero for a day it has no row for.
 *
 * One page serves two clouds. An Azure subscription and an AWS account are
 * shown the same way, and `cloud` chooses the words: every sentence that
 * names a cloud names the one the numbers came from.
 */

const BILLING = '/dashboard/settings/billing'
const CONNECT = '/dashboard/costs/connect'
const CONNECT_AWS = '/dashboard/costs/aws/connect'
const NOTIFICATIONS = '/dashboard/settings/notifications'

export type CostsConnection = {
  id: string
  cloud: Cloud
  /** The Azure subscription id, or the AWS account id. */
  sourceId: string
  /** The role Talvext assumes. AWS only; null for Azure. */
  roleArn: string | null
  /** Azure's password expiry. Always null for AWS, which has no password. */
  credentialExpiresAt: string | null
  /** 'secret' (a stored password) or 'federated' (nothing stored). An AWS
   * connection is always 'federated'. */
  authKind: string
  createdAt: string
  lastPullAt: string | null
  lastPullStatus: string | null
  lastSuccessAt: string | null
  monthlyBudget: number | null
}

export type CostsFlash =
  | 'connected'
  | 'budget'
  | 'disconnected'
  | 'aws-connected'
  | 'aws-disconnected'
  | null

/** Azure Advisor's cost suggestions. The sentences are Azure's; the money
 * is right aligned in tabular figures so a column of estimates lines up. */
function SavingsPane({ savings }: { savings: SavingsView }) {
  if (savings.kind !== 'tips') {
    return (
      <section aria-labelledby="costs-savings" className={PANE}>
        <h2 id="costs-savings" className={QUIET_TITLE}>
          Ways to spend less
        </h2>
        <p className={`${BODY} mt-4`}>{savings.sentence}</p>
      </section>
    )
  }
  return (
    <LinesPane id="costs-savings" title="Ways to spend less" note={savings.note}>
      {savings.tips.map((tip) => (
        <Line key={tip.id} stacked name={tip.text} detail={tip.where}>
          <span className="text-[15.5px] text-foreground tabular-nums">
            {tip.saving ?? 'No estimate'}
          </span>
        </Line>
      ))}
    </LinesPane>
  )
}

function Tabs() {
  return (
    <div className="flex justify-center pt-7 [&>nav]:mb-0">
      <ComputersNav />
    </div>
  )
}

function BudgetPane({
  connection,
  subKey,
  summary,
  canReach,
}: {
  connection: CostsConnection
  subKey: string
  summary: CostSummary | null
  /** Whether a budget alert has anywhere to go. */
  canReach: boolean
}) {
  const currency = summary?.currency ?? null
  const cloudName = CLOUD_NAME[connection.cloud]
  // Compared only once the cloud has reported a day of this month. Before that
  // the month's total is not zero, it is unknown, and "0% of your budget"
  // would be a claim about a number nobody has.
  const state = summary?.latestDay
    ? budgetState(summary.monthToDate, connection.monthlyBudget, currency)
    : null
  return (
    <section aria-labelledby="costs-budget" className={PANE}>
      <h2 id="costs-budget" className={QUIET_TITLE}>
        Budget
      </h2>
      <div className="mt-4">
        {state ? (
          <>
            <StatusText tone={state.tone} label={state.label} className={STATUS} />
            <p className={`${BODY} mt-2`}>{state.sentence}</p>
            {/* How far through the budget the month is. The sentence above
                says the same in words, so the picture is hidden from a
                screen reader instead of being read twice. */}
            <span aria-hidden className="mt-4 block h-2.5 rounded-[4px] bg-(--toggle-bg)">
              <span
                className="block h-full rounded-[4px] bg-primary"
                style={{
                  width: `${Math.min(100, Math.max(1, ((summary?.monthToDate ?? 0) / (connection.monthlyBudget ?? 1)) * 100)).toFixed(1)}%`,
                }}
              />
            </span>
          </>
        ) : (
          <p className={BODY}>
            {connection.monthlyBudget === null
              ? 'No budget is set. Set one and this page says where the month stands against it.'
              : `A budget is set. This page compares it once ${cloudName} has reported a cost for the month.`}
          </p>
        )}
        <p className={`${QUIET} mt-3`}>
          {budgetAlertSentence(canReach)}
          {canReach ? null : (
            <>
              {' '}
              <Link href={NOTIFICATIONS} className={`text-foreground ${ROW_LINK}`}>
                Set one in Notifications
              </Link>
              .
            </>
          )}
        </p>
      </div>
      <form
        action={connection.cloud === 'aws' ? saveAwsBudgetAction : saveAzureBudgetAction}
        className="mt-6 flex flex-col gap-2"
      >
        <input type="hidden" name="id" value={connection.id} />
        <input type="hidden" name="sub" value={subKey} />
        <label htmlFor="costs-budget-field" className="text-[14.5px] font-medium text-foreground">
          Monthly budget{currency ? `, in ${currency}` : ''}
        </label>
        <div className="flex flex-wrap gap-2.5">
          <input
            id="costs-budget-field"
            name="budget"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={connection.monthlyBudget ?? ''}
            aria-describedby="costs-budget-hint"
            className="h-11 w-40 min-w-0 flex-1 rounded-[14px] border border-input bg-field px-4 text-[16px] text-field-text tabular-nums transition-colors focus:border-(--ring) focus:bg-field-focus"
          />
          <button type="submit" className={PILL_QUIET}>
            Save budget
          </button>
        </div>
        <p id="costs-budget-hint" className={QUIET}>
          Leave it empty for no budget.
        </p>
      </form>
    </section>
  )
}

function ConnectionPane({
  connection,
  connectedBy,
  canReconnect,
  nowMs,
  timeZone,
}: {
  connection: CostsConnection
  connectedBy: string | null
  canReconnect: boolean
  nowMs: number
  timeZone: string
}) {
  const connectedOn = dayLabel(localDay(Date.parse(connection.createdAt), timeZone))
  const aws = connection.cloud === 'aws'
  const cloudName = CLOUD_NAME[connection.cloud]
  const checked: { tone: StatusTone; label: string } =
    connection.lastPullStatus === 'ok'
      ? { tone: 'up', label: `${cloudName} answered` }
      : connection.lastPullStatus === 'failed'
        ? { tone: 'down', label: `${cloudName} refused` }
        : { tone: 'pending', label: 'Not checked yet' }
  const hasPassword = connection.authKind !== 'federated'
  return (
    <section aria-labelledby="costs-connection" className={PANE}>
      <h2 id="costs-connection" className={QUIET_TITLE}>
        Connection
      </h2>
      <dl className="mt-4">
        <Fact name={aws ? 'Account' : 'Subscription'}>
          <span className="font-mono text-[14px] break-all">{connection.sourceId}</span>
        </Fact>
        {connection.roleArn ? (
          <Fact name="Role">
            <span className="font-mono text-[14px] break-all">{connection.roleArn}</span>
          </Fact>
        ) : null}
        <Fact name="Connected">
          {connectedBy ? `${connectedOn}, by ${connectedBy}` : connectedOn}
        </Fact>
        <Fact name="Last check">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusText tone={checked.tone} label={checked.label} className={STATUS} />
            {connection.lastPullAt ? (
              <span className="text-muted-foreground">
                {whenLabel(connection.lastPullAt, nowMs, timeZone)}
              </span>
            ) : null}
          </span>
        </Fact>
        <Fact name="Signs in">
          {hasPassword ? 'With a password' : 'Without a password. Nothing secret is stored.'}
        </Fact>
        {hasPassword ? (
          <Fact name="The password expires">
            {connection.credentialExpiresAt
              ? `on ${dayLabel(expiryDay(connection.credentialExpiresAt))}, ${expiryDay(connection.credentialExpiresAt).slice(0, 4)}`
              : 'No date was given.'}
          </Fact>
        ) : null}
        {aws ? (
          <Fact name="Newest day">
            Yesterday. Talvext leaves out the day still in progress.
          </Fact>
        ) : null}
      </dl>
      <div className="mt-6 flex flex-wrap gap-2.5">
        {canReconnect && hasPassword ? (
          <Link
            href={`${CONNECT}?${new URLSearchParams({ from: connection.id })}`}
            className={PILL_QUIET}
          >
            Replace the password
          </Link>
        ) : null}
        <Link
          href={`/dashboard/costs/${aws ? 'aws/' : ''}disconnect?${new URLSearchParams({ id: connection.id })}`}
          className={PILL_QUIET}
        >
          Disconnect
        </Link>
      </div>
    </section>
  )
}

export function CostsScreen({
  entitled,
  choices,
  selected,
  connection,
  connectedBy,
  summary,
  unusualDay,
  savings,
  alertsCanReach,
  connected,
  flash,
  error,
  nowMs,
  timeZone,
}: {
  /** Whether the org's plan includes cloud costs. */
  entitled: boolean
  choices: CostSource[]
  selected: CostSource | null
  /** The selected source's connection, or null once disconnected. */
  connection: CostsConnection | null
  connectedBy: string | null
  /** The selected subscription's month, or null when nothing is selected. */
  summary: CostSummary | null
  /** A recent day that cost far more than a typical one, in words. */
  unusualDay: string | null
  /** Azure Advisor's savings suggestions, or null before the first check. */
  savings: SavingsView | null
  /** Whether an alert has anywhere to go (an email or a Discord webhook). */
  alertsCanReach: boolean
  /** Whether the org has anything connected in each cloud, for the links
   * that offer one more. */
  connected: { azure: boolean; aws: boolean }
  flash: CostsFlash
  error: string | null
  nowMs: number
  timeZone: string
}) {
  const currency = summary?.currency ?? null
  // Which cloud the page is about, or null while nothing is selected.
  const cloud = selected?.cloud ?? null
  const cloudName = cloud ? CLOUD_NAME[cloud] : null
  const clouds = new Set(choices.map((c) => c.cloud))
  // Two different things: whether the cloud has ever reported anything for
  // this source inside the window, and whether it has reported a day of the
  // month the page is about. The chart and the breakdown need the second.
  const hasNumbers = summary !== null && currency !== null
  const hasMonth = hasNumbers && summary.latestDay !== null
  const pull = connection ? pullState(connection, nowMs) : null
  const expiry = connection
    ? expiryNotice(connection.credentialExpiresAt, nowMs)
    : null
  const budget = budgetState(
    summary?.monthToDate ?? 0,
    connection?.monthlyBudget ?? null,
    currency,
  )

  const hero = costsHero({
    entitled,
    connected: connection !== null,
    pull,
    summary,
    budgetSentence: budget?.sentence ?? null,
    nowMs,
    timeZone,
    cloud,
  })

  return (
    <GlassPage>
      <Tabs />
      <Hero {...hero} />

      <div className="flex flex-col gap-[18px]">
        {choices.length > 1 ? (
          <nav
            aria-label={
              clouds.size > 1
                ? 'Subscriptions and accounts'
                : clouds.has('aws')
                  ? 'Accounts'
                  : 'Subscriptions'
            }
            className="flex flex-wrap justify-center gap-2"
          >
            {choices.map((c) => {
              const active = c.key === selected?.key
              return (
                <Link
                  key={c.key}
                  href={`/dashboard/costs?${new URLSearchParams({ sub: c.key })}`}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150 ${
                    active
                      ? 'border-(--toggle-border) bg-(--ghost-hover-bg) text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-(--ghost-hover-bg) hover:text-foreground'
                  }`}
                >
                  {/* With both clouds on the page a subscription says which
                      one it belongs to, as an account always does. */}
                  {clouds.size > 1 && c.cloud === 'azure' ? `Azure ${c.label.toLowerCase()}` : c.label}
                </Link>
              )
            })}
          </nav>
        ) : null}

        {error ? (
          <Notice tone="down" label="Not saved" role="alert">
            {error}
          </Notice>
        ) : null}
        {flash === 'connected' ? (
          <Notice tone="up" label="Connected" role="status">
            Azure accepted the sign in.
          </Notice>
        ) : null}
        {flash === 'budget' ? (
          <Notice tone="up" label="Saved" role="status">
            The budget is saved.
          </Notice>
        ) : null}
        {flash === 'disconnected' ? (
          <Notice tone="paused" label="Disconnected" role="status">
            Talvext has stopped reading costs. If it held a password, the
            password is deleted. The numbers so far are kept.
          </Notice>
        ) : null}
        {flash === 'aws-connected' ? (
          <Notice tone="up" label="Connected" role="status">
            AWS accepted the role.
          </Notice>
        ) : null}
        {flash === 'aws-disconnected' ? (
          <Notice tone="paused" label="Disconnected" role="status">
            Talvext has stopped reading costs from that AWS account. Nothing
            secret was stored, so there was nothing to delete. The numbers so
            far are kept.
          </Notice>
        ) : null}

        {entitled && hasNumbers && pull?.kind === 'stale' ? (
          <Notice tone="pending" label="Behind">
            {cloudName ?? 'Azure'} has not answered since{' '}
            {dayLabel(localDay(Date.parse(pull.since), timeZone))}. These
            numbers stop there. Talvext tries again once a day.
          </Notice>
        ) : null}
        {entitled && hasNumbers && pull?.kind === 'failed-first' ? (
          <Notice tone="pending" label="Behind">
            The new connection has not been able to read costs yet. These are
            the numbers from before.
          </Notice>
        ) : null}
        {entitled && hasMonth && unusualDay ? (
          <Notice tone="pending" label="Unusual day">
            {unusualDay}
          </Notice>
        ) : null}
        {entitled && hasNumbers && !connection && selected ? (
          <Notice tone="paused" label="Disconnected">
            {selected.label} is not connected.{' '}
            {summary?.latestDay
              ? `These numbers stop at ${dayLabel(summary.latestDay)}.`
              : 'Nothing new is being read.'}
          </Notice>
        ) : null}
        {entitled && expiry ? (
          <Notice tone={expiry.tone} label={expiry.label}>
            {expiry.sentence}
          </Notice>
        ) : null}

        {!entitled ? (
          <section aria-labelledby="costs-plan" className={`${PANE} text-center`}>
            <h2 id="costs-plan" className={QUIET_TITLE}>
              This comes with the Business plan
            </h2>
            <p className={`${BODY} mx-auto mt-3 max-w-[34rem]`}>
              {connection
                ? `Talvext has stopped reading costs for this ${cloud === 'aws' ? 'account' : 'subscription'}. The connection and the numbers so far are kept, and reading starts again when the plan does. `
                : 'On Business, an admin connects an Azure subscription or an AWS account and this page shows what it costs. '}
              <Link href={BILLING} className={`text-foreground ${ROW_LINK}`}>
                See plans in Billing
              </Link>
              .
            </p>
          </section>
        ) : null}

        {entitled && !connection && !hasNumbers ? (
          <section aria-labelledby="costs-start" className={`${PANE} text-center`}>
            <h2 id="costs-start" className={QUIET_TITLE}>
              It takes a few commands
            </h2>
            <p className={`${BODY} mx-auto mt-3 max-w-[34rem]`}>
              You run them in your own cloud and paste back what they print.
              You need to be an owner of the Azure subscription, or allowed to
              manage IAM in the AWS account. Talvext never gets more than read
              access to costs.
            </p>
            <div className="mt-7 flex flex-wrap justify-center gap-2.5">
              <Link href={CONNECT} className={PILL_GO}>
                Connect Azure
              </Link>
              <Link href={CONNECT_AWS} className={PILL_GO}>
                Connect AWS
              </Link>
            </div>
          </section>
        ) : null}

        {hasMonth && summary ? (
          <>
            <section aria-labelledby="costs-days" className={PANE}>
              <h2 id="costs-days" className={QUIET_TITLE}>
                {summary.month}, day by day
              </h2>
              <DailyChart summary={summary} />
            </section>
            {summary.services.length > 0 ? (
              <LinesPane id="costs-services" title="Where it went">
                <ServiceRows summary={summary} />
              </LinesPane>
            ) : null}
          </>
        ) : null}

        {entitled && connection && savings ? <SavingsPane savings={savings} /> : null}

        {connection && selected ? (
          <div className="grid gap-[18px] md:grid-cols-2">
            {entitled ? (
              <BudgetPane
                connection={connection}
                subKey={selected.key}
                summary={summary}
                canReach={alertsCanReach}
              />
            ) : null}
            <ConnectionPane
              connection={connection}
              connectedBy={connectedBy}
              canReconnect={entitled}
              nowMs={nowMs}
              timeZone={timeZone}
            />
          </div>
        ) : null}
      </div>

      {entitled && (connection || hasNumbers) ? (
        <Doors
          label="More"
          doors={[
            {
              href: CONNECT,
              label: connected.azure ? 'Connect another subscription' : 'Connect Azure',
            },
            {
              href: CONNECT_AWS,
              label: connected.aws ? 'Connect another AWS account' : 'Connect AWS',
            },
          ]}
        />
      ) : null}
    </GlassPage>
  )
}

export function ConnectScreen({
  initial,
  defaultExpiry,
  replacing,
  trust,
}: {
  initial: { subscriptionId: string; tenantId: string; clientId: string; expiresOn: string }
  defaultExpiry: string
  replacing: boolean
  trust: FederationTrust | null
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Tabs />
      <Hero
        title={replacing ? 'Replace the Azure password' : 'Connect Azure'}
        accent="Azure"
        subtitle={
          replacing
            ? 'Make a new password with the same command, then paste it here. The budget and the numbers so far stay as they are.'
            : 'Talvext reads what one Azure subscription costs, once a day. It can read costs and nothing else.'
        }
      />
      <ConnectForm
        initial={initial}
        defaultExpiry={defaultExpiry}
        replacing={replacing}
        trust={trust}
      />
      <Doors label="More" doors={[{ href: '/dashboard/costs', label: 'Back to cloud costs' }]} />
    </GlassPage>
  )
}

export function DisconnectScreen({
  connectionId,
  subscriptionId,
  hasPassword,
}: {
  connectionId: string
  subscriptionId: string
  /** False for a connection made without a password: nothing to delete. */
  hasPassword: boolean
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Tabs />
      <Hero
        title="Disconnect Azure?"
        accent={null}
        subtitle={
          hasPassword
            ? `Talvext deletes the Azure password and stops reading costs for the ${subscriptionLabel(subscriptionId).toLowerCase()}. The numbers so far are kept.`
            : `Talvext stops reading costs for the ${subscriptionLabel(subscriptionId).toLowerCase()}. There is no password to delete. The numbers so far are kept.`
        }
      />
      <section aria-labelledby="disconnect-what" className={PANE}>
        <h2 id="disconnect-what" className={QUIET_TITLE}>
          What this does not do
        </h2>
        <p className={`${BODY} mt-3 max-w-[38rem]`}>
          The sign in you made still exists on the Azure side. To remove it
          there too, delete the app registration named talvext-cost-reader in
          Microsoft Entra ID.
        </p>
        <form action={disconnectAzureAction} className="mt-7 flex flex-wrap gap-2.5">
          <input type="hidden" name="id" value={connectionId} />
          <button type="submit" className={PILL_GO}>
            Disconnect
          </button>
          <Link href="/dashboard/costs" className={PILL_QUIET}>
            Keep it connected
          </Link>
        </form>
      </section>
    </GlassPage>
  )
}

export function AwsConnectScreen({
  trust,
}: {
  /** What the AWS role must trust, or null where this deployment cannot
   * issue the identity token AWS checks. */
  trust: FederationTrust | null
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Tabs />
      <Hero
        title="Connect AWS"
        accent="AWS"
        subtitle="Talvext reads what one AWS account costs, once a day. It can read costs and nothing else, and it stores no password or access key."
      />
      {trust ? (
        <AwsConnectForm trust={trust} />
      ) : (
        <section aria-labelledby="aws-unavailable" className={PANE}>
          <h2 id="aws-unavailable" className={QUIET_TITLE}>
            AWS cannot be connected here
          </h2>
          <StatusText tone="paused" label="Not available" className={`${STATUS} mt-4`} />
          <p className={`${BODY} mt-3 max-w-[38rem]`}>
            Talvext connects to AWS without a password. Each day it proves to
            AWS which Talvext organization is asking, and your account trusts
            that proof. This Talvext is not running where it can make that
            proof, so there is nothing to set up yet.
          </p>
          <p className={`${QUIET} mt-3 max-w-[38rem]`}>
            Nothing is wrong with your AWS account, and nothing was changed.
            There is no password way for AWS to fall back on.
          </p>
        </section>
      )}
      <Doors label="More" doors={[{ href: '/dashboard/costs', label: 'Back to cloud costs' }]} />
    </GlassPage>
  )
}

export function AwsDisconnectScreen({
  connectionId,
  accountId,
}: {
  connectionId: string
  accountId: string
}) {
  return (
    <GlassPage width="max-w-[760px]">
      <Tabs />
      <Hero
        title="Disconnect AWS?"
        accent={null}
        subtitle={`Talvext stops reading costs for the ${sourceLabel('aws', accountId)}. There is no password to delete. The numbers so far are kept.`}
      />
      <section aria-labelledby="aws-disconnect-what" className={PANE}>
        <h2 id="aws-disconnect-what" className={QUIET_TITLE}>
          What this does not do
        </h2>
        <p className={`${BODY} mt-3 max-w-[38rem]`}>
          The role and the identity provider you made still exist on the AWS
          side. To remove them there too, open IAM in the AWS console, delete
          the role named <span className="font-mono text-[14px]">talvext-cost-reader</span>,
          and delete the identity provider for Talvext under Identity
          providers.
        </p>
        <form action={disconnectAwsAction} className="mt-7 flex flex-wrap gap-2.5">
          <input type="hidden" name="id" value={connectionId} />
          <button type="submit" className={PILL_GO}>
            Disconnect
          </button>
          <Link href="/dashboard/costs" className={PILL_QUIET}>
            Keep it connected
          </Link>
        </form>
      </section>
    </GlassPage>
  )
}
