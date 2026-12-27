import type { StatusTone } from '@/components/status-mark'
import { AZURE_STALE_AFTER_MS, azurePullAgeMs } from '@/lib/azure/costs'
import { rankRecommendations, type AzureRecommendation } from '@/lib/azure/advisor'
import { findCostAnomaly } from '@/lib/azure/alerts'
import {
  dayLabel,
  describeAnomaly,
  formatMoney,
  subscriptionLabel,
} from '@/lib/azure/format'
import { parseRoleArn } from '@/lib/aws/federation'
import { CLOUD_NAME, sourceLabel, type Cloud } from '@/lib/cloud/words'

// The emails say the same days and amounts as this screen, so the wording of
// a day, an amount and a subscription lives in one place they both import.
export { dayLabel, formatMoney, subscriptionLabel }

/**
 * The cloud costs screen, as pure logic: which month it is, what the rows
 * add up to, and every sentence the page says. No data access here; the page
 * fetches and this decides. Nothing in this file imports server only code,
 * because the connect form (a client component) uses the parsing below.
 */

export type DailyCostRow = {
  /** 'YYYY-MM-DD', Azure's own usage day. */
  day: string
  total_cost: number
  currency: string
  by_service: Record<string, number>
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** 'YYYY-MM-DD' for an instant, on the office's own calendar. */
export function localDay(ms: number, timeZone: string): string {
  // en-CA formats a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(ms))
}


function monthName(monthKey: string): string {
  return MONTHS[Number(monthKey.slice(5, 7)) - 1]
}

function previousMonthKey(monthKey: string): string {
  const year = Number(monthKey.slice(0, 4))
  const month = Number(monthKey.slice(5, 7))
  return month === 1
    ? `${year - 1}-12`
    : `${year}-${String(month - 1).padStart(2, '0')}`
}

function daysIn(monthKey: string): number {
  const year = Number(monthKey.slice(0, 4))
  const month = Number(monthKey.slice(5, 7))
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** "today at 6:02 AM", "yesterday at 6:02 AM", or "on Dec 14". */
export function whenLabel(iso: string, nowMs: number, timeZone: string): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return 'at an unknown time'
  const day = localDay(at, timeZone)
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(new Date(at))
    // Newer runtimes put a narrow no break space before AM and PM.
    .replace(/\u202f/g, ' ')
  if (day === localDay(nowMs, timeZone)) return `today at ${clock}`
  if (day === localDay(nowMs - 24 * 60 * 60 * 1000, timeZone)) {
    return `yesterday at ${clock}`
  }
  return `on ${dayLabel(day)}`
}


/** A short handle for the address bar, so the whole id never sits in a URL. */
export function subscriptionKey(subscriptionId: string): string {
  return subscriptionId.slice(-12)
}

export type SubscriptionChoice = {
  subscriptionId: string
  key: string
  label: string
  connected: boolean
}

/**
 * Which subscriptions the screen can show, and which one it is showing.
 * Connected ones come first, in the order they were connected, then any that
 * only have history left (a disconnect keeps the numbers). Without a valid
 * choice in the address, the first one is shown.
 */
export function pickSubscription(input: {
  connected: string[]
  withHistory: string[]
  wanted: string
}): { choices: SubscriptionChoice[]; selected: SubscriptionChoice | null } {
  const seen = new Set<string>()
  const choices: SubscriptionChoice[] = []
  const add = (subscriptionId: string, connected: boolean) => {
    if (seen.has(subscriptionId)) return
    seen.add(subscriptionId)
    choices.push({
      subscriptionId,
      key: subscriptionKey(subscriptionId),
      label: subscriptionLabel(subscriptionId),
      connected,
    })
  }
  for (const id of input.connected) add(id, true)
  for (const id of [...input.withHistory].sort()) add(id, false)
  const selected =
    choices.find((c) => c.key === input.wanted) ?? choices[0] ?? null
  return { choices, selected }
}

/**
 * One thing the page can show a month of costs for: an Azure subscription
 * or an AWS account. The screen treats them alike and lets `cloud` choose
 * the words.
 */
export type CostSource = {
  cloud: Cloud
  /** The subscription id, or the AWS account id. */
  id: string
  key: string
  label: string
  connected: boolean
}

/**
 * A short handle for an AWS account in the address bar. Marked as AWS so it
 * can never be mistaken for a subscription's handle, and the last eight
 * digits only, so the whole account id never sits in a URL.
 */
export function awsAccountKey(accountId: string): string {
  return `aws${accountId.slice(-8)}`
}

/**
 * Every source the screen can show, across both clouds, and which one it is
 * showing. Connected ones come first (Azure, then AWS, each in the order
 * they were connected), then any that only have history left. Without a
 * valid choice in the address, the first one is shown.
 */
export function pickSource(input: {
  azure: { connected: string[]; withHistory: string[] }
  aws: { connected: string[]; withHistory: string[] }
  wanted: string
}): { choices: CostSource[]; selected: CostSource | null } {
  const azure: CostSource[] = pickSubscription({ ...input.azure, wanted: '' }).choices.map(
    (c) => ({
      cloud: 'azure',
      id: c.subscriptionId,
      key: c.key,
      label: c.label,
      connected: c.connected,
    }),
  )
  const seen = new Set<string>()
  const aws: CostSource[] = []
  const add = (accountId: string, connected: boolean) => {
    if (seen.has(accountId)) return
    seen.add(accountId)
    aws.push({
      cloud: 'aws',
      id: accountId,
      key: awsAccountKey(accountId),
      label: sourceLabel('aws', accountId),
      connected,
    })
  }
  for (const id of input.aws.connected) add(id, true)
  for (const id of [...input.aws.withHistory].sort()) add(id, false)

  const all = [...azure, ...aws]
  const choices = [...all.filter((c) => c.connected), ...all.filter((c) => !c.connected)]
  const selected = choices.find((c) => c.key === input.wanted) ?? choices[0] ?? null
  return { choices, selected }
}

/** The first day the screen needs: the start of last month. */
export function costsWindowStart(nowMs: number, timeZone: string): string {
  return `${previousMonthKey(localDay(nowMs, timeZone).slice(0, 7))}-01`
}


export const SERVICES_SHOWN = 6
export const OTHER_SERVICES = 'Everything else'
/** The row that carries a net credit, so the list adds up to the headline. */
export const CREDITS = 'Credits and refunds'

export type CostSummary = {
  /** Null when there is nothing to take a currency from. */
  currency: string | null
  /** "December" */
  month: string
  /** "November" */
  lastMonth: string
  monthToDate: number
  /** Last month, up to the same day of the month as this month's latest
   * day. Null when last month has no rows at all. */
  lastMonthSamePoint: number | null
  /** All of last month. Null when last month has no rows at all. */
  lastMonthTotal: number | null
  /** Every day of this month. Null cost means no row: not yet, or missing. */
  days: Array<{ day: string; dayOfMonth: number; cost: number | null }>
  /** The latest day of this month that has a row. */
  latestDay: string | null
  /** This month's biggest services, largest first, then everything else. */
  services: Array<{ name: string; cost: number }>
  /** The single highest day this month, for the chart's one label. */
  peak: { day: string; cost: number } | null
}

/**
 * What one subscription's rows add up to for the month it is now.
 *
 * Rows in a currency other than the latest row's are left out rather than
 * added to it. A subscription bills in one currency, so this only matters
 * if it ever changed; adding two currencies together would be a wrong number
 * with a confident symbol in front of it.
 */
export function summarizeCosts(input: {
  rows: DailyCostRow[]
  nowMs: number
  timeZone: string
}): CostSummary {
  const monthKey = localDay(input.nowMs, input.timeZone).slice(0, 7)
  const lastKey = previousMonthKey(monthKey)
  const sorted = [...input.rows].sort((a, b) => a.day.localeCompare(b.day))
  const currency = sorted.length > 0 ? sorted[sorted.length - 1].currency : null
  const rows = sorted.filter((r) => r.currency === currency)

  const thisMonth = rows.filter((r) => r.day.startsWith(monthKey))
  const lastMonthRows = rows.filter((r) => r.day.startsWith(lastKey))
  const byDay = new Map(thisMonth.map((r) => [r.day, r.total_cost]))

  const days = Array.from({ length: daysIn(monthKey) }, (_, i) => {
    const day = `${monthKey}-${String(i + 1).padStart(2, '0')}`
    return { day, dayOfMonth: i + 1, cost: byDay.get(day) ?? null }
  })

  const latestDay = thisMonth.length > 0 ? thisMonth[thisMonth.length - 1].day : null
  const monthToDate = round2(thisMonth.reduce((sum, r) => sum + r.total_cost, 0))

  let lastMonthSamePoint: number | null = null
  const lastMonthTotal =
    lastMonthRows.length > 0
      ? round2(lastMonthRows.reduce((sum, r) => sum + r.total_cost, 0))
      : null
  if (lastMonthRows.length > 0) {
    // With nothing this month yet, the same point is "before day one": zero.
    const upTo = latestDay ? Number(latestDay.slice(8, 10)) : 0
    lastMonthSamePoint = round2(
      lastMonthRows
        .filter((r) => Number(r.day.slice(8, 10)) <= upTo)
        .reduce((sum, r) => sum + r.total_cost, 0),
    )
  }

  const perService = new Map<string, number>()
  for (const row of thisMonth) {
    for (const [name, cost] of Object.entries(row.by_service)) {
      if (typeof cost !== 'number' || !Number.isFinite(cost)) continue
      perService.set(name, (perService.get(name) ?? 0) + cost)
    }
  }
  const ranked = [...perService.entries()]
    .map(([name, cost]) => ({ name, cost: round2(cost) }))
    .filter((s) => s.cost > 0)
    .sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name))
  const services = ranked.slice(0, SERVICES_SHOWN)
  // The day total covers every service, the stored breakdown only the top
  // few, so the remainder is taken from the total, not from the breakdown.
  // A remainder below zero is a credit or a refund: it is shown as its own
  // row, because hiding it would leave a list that adds up to more than the
  // headline above it.
  const rest = round2(monthToDate - services.reduce((sum, s) => sum + s.cost, 0))
  if (rest >= 0.01) services.push({ name: OTHER_SERVICES, cost: rest })
  else if (rest <= -0.01) services.push({ name: CREDITS, cost: rest })

  let peak: CostSummary['peak'] = null
  for (const row of thisMonth) {
    if (row.total_cost > 0 && (peak === null || row.total_cost > peak.cost)) {
      peak = { day: row.day, cost: row.total_cost }
    }
  }

  return {
    currency,
    month: monthName(monthKey),
    lastMonth: monthName(lastKey),
    monthToDate,
    lastMonthSamePoint,
    lastMonthTotal,
    days,
    latestDay,
    services,
    peak,
  }
}

/** How this month compares with the same point last month, or null. */
export function comparisonSentence(summary: CostSummary): string | null {
  if (summary.currency === null || summary.lastMonthSamePoint === null) return null
  const diff = round2(summary.monthToDate - summary.lastMonthSamePoint)
  if (Math.abs(diff) < 0.01) {
    return `That matches this point in ${summary.lastMonth}.`
  }
  const amount = formatMoney(Math.abs(diff), summary.currency)
  return `That is ${amount} ${diff > 0 ? 'more' : 'less'} than at this point in ${summary.lastMonth}.`
}

/** At this share of the budget the state turns from fine to close. */
export const BUDGET_CLOSE_AT = 0.8

export type BudgetState = { tone: StatusTone; label: string; sentence: string }

/** Where the month stands against the budget, or null with no budget set. */
export function budgetState(
  monthToDate: number,
  budget: number | null,
  currency: string | null,
): BudgetState | null {
  if (budget === null || budget <= 0 || currency === null) return null
  const whole = formatMoney(budget, currency, { whole: Number.isInteger(budget) })
  if (monthToDate > budget) {
    return {
      tone: 'down',
      label: 'Over budget',
      sentence: `You are ${formatMoney(round2(monthToDate - budget), currency)} over your ${whole} budget.`,
    }
  }
  const share = monthToDate / budget
  // Rounded down, so the number can never say 80% beside "Within budget".
  const pct = Math.floor(share * 100)
  return {
    tone: share >= BUDGET_CLOSE_AT ? 'pending' : 'up',
    label: share >= BUDGET_CLOSE_AT ? 'Close to budget' : 'Within budget',
    sentence: `That is ${pct}% of your ${whole} budget.`,
  }
}

/** The headline amount: cents only while the amount is small. */
export function headlineAmount(amount: number, currency: string): string {
  return formatMoney(amount, currency, { whole: amount >= 100 })
}

export type PullState =
  | { kind: 'waiting' }
  | { kind: 'failed-first' }
  | { kind: 'fresh'; at: string }
  | { kind: 'stale'; since: string }

/**
 * How far to trust the numbers. Fresh until two days pass with no successful
 * pull (the rule in lib/azure/costs.ts): the pull is daily and Azure's own
 * data lags, so one quiet day is normal and two is not.
 */
export function pullState(
  connection: {
    lastPullStatus: string | null
    lastSuccessAt: string | null
  },
  nowMs: number,
): PullState {
  if (connection.lastSuccessAt === null) {
    return connection.lastPullStatus === 'failed'
      ? { kind: 'failed-first' }
      : { kind: 'waiting' }
  }
  const age = azurePullAgeMs(connection.lastSuccessAt, nowMs)
  return age !== null && age > AZURE_STALE_AFTER_MS
    ? { kind: 'stale', since: connection.lastSuccessAt }
    : { kind: 'fresh', at: connection.lastSuccessAt }
}

export type CostsHero = {
  title: string
  /** A piece of the title to light, or null. */
  accent: string | null
  subtitle: string
  note: string | null
}

/**
 * The page's headline, by what is known. The order is the rule: a number
 * leads only when Azure has reported a day of this month, and every other
 * state says what is true instead of showing a zero.
 */
export function costsHero(input: {
  entitled: boolean
  connected: boolean
  pull: PullState | null
  summary: CostSummary | null
  /** The budget's sentence, when a budget is set. */
  budgetSentence: string | null
  nowMs: number
  timeZone: string
  /**
   * Which cloud the page is showing. Null when nothing is selected yet, so
   * the invitation names both. Left out, it is Azure, the only cloud there
   * was.
   */
  cloud?: Cloud | null
}): CostsHero {
  const { summary, pull, nowMs, timeZone } = input
  const cloud = input.cloud === undefined ? 'azure' : input.cloud
  const name = CLOUD_NAME[cloud ?? 'azure']
  const updated =
    pull?.kind === 'fresh' ? `Updated ${whenLabel(pull.at, nowMs, timeZone)}.` : null

  if (summary && summary.currency !== null && summary.latestDay !== null) {
    const amount = headlineAmount(summary.monthToDate, summary.currency)
    const said = [comparisonSentence(summary), input.budgetSentence].filter(Boolean)
    return {
      title: `${amount} this month`,
      accent: amount,
      subtitle:
        said.length > 0
          ? said.join(' ')
          : `That is everything ${name} has reported for ${summary.month} so far.`,
      note: updated,
    }
  }

  // Last month is in and this month has no row yet: the first days of a
  // month, before Azure's first report. Not a zero, and not a comparison.
  if (summary && summary.currency !== null) {
    return {
      title: `Nothing for ${summary.month} yet`,
      accent: summary.month,
      subtitle:
        `${name} has not reported a cost for ${summary.month} yet.` +
        (summary.lastMonthTotal !== null
          ? ` ${summary.lastMonth} came to ${formatMoney(summary.lastMonthTotal, summary.currency)}.`
          : ''),
      note: updated,
    }
  }

  if (!input.entitled) {
    return {
      title: 'Cloud costs',
      accent: null,
      subtitle:
        cloud === null
          ? 'See what Azure and AWS cost, day by day, next to everything else your office runs.'
          : cloud === 'aws'
            ? 'See what your AWS account costs, day by day, next to everything else your office runs.'
            : 'See what your Azure subscription costs, day by day, next to everything else your office runs.',
      note: null,
    }
  }
  if (!input.connected && cloud === null) {
    return {
      title: 'See what your cloud costs',
      accent: 'cloud',
      subtitle:
        'Connect Azure or AWS and Talvext reads the costs once a day. It can read costs and nothing else.',
      note: null,
    }
  }
  if (!input.connected && cloud === 'aws') {
    return {
      title: 'See what AWS costs',
      accent: 'AWS',
      subtitle:
        'Connect an account and Talvext reads its costs once a day. It can read costs and nothing else.',
      note: null,
    }
  }
  if (!input.connected) {
    return {
      title: 'See what Azure costs',
      accent: 'Azure',
      subtitle:
        'Connect a subscription and Talvext reads its costs once a day. It can read costs and nothing else.',
      note: null,
    }
  }
  if (pull?.kind === 'failed-first' && cloud === 'aws') {
    return {
      title: 'AWS said no',
      accent: 'no',
      subtitle:
        'The connection is saved, but the first try to read costs was refused. Cost Explorer has to be turned on once in the AWS console, and AWS takes about a day to prepare its numbers after that. Talvext tries again tomorrow. To try sooner, connect the account again.',
      note: null,
    }
  }
  if (pull?.kind === 'failed-first') {
    return {
      title: 'Azure said no',
      accent: 'no',
      subtitle:
        'The connection is saved, but the first try to read costs was refused. Azure can take a few minutes to hand a new sign in its role. Connect the subscription again in a few minutes to try once more. Otherwise Talvext tries again tomorrow.',
      note: null,
    }
  }
  if (pull?.kind === 'stale') {
    return {
      title: `${name} has gone quiet`,
      accent: 'quiet',
      subtitle: `${name} last answered on ${dayLabel(localDay(Date.parse(pull.since), timeZone))} and reported no costs. It has not answered since. Talvext tries again once a day.`,
      note: null,
    }
  }
  if (pull?.kind === 'fresh') {
    return {
      title: 'Nothing spent yet',
      accent: null,
      subtitle: `${name} answered and reported no costs for ${summary?.lastMonth ?? 'last month'} or ${summary?.month ?? 'this month'}.`,
      note: `Checked ${whenLabel(pull.at, nowMs, timeZone)}.`,
    }
  }
  return {
    title: `Waiting on ${name}`,
    accent: name,
    subtitle: `The connection is saved and Talvext is reading its costs now. Reload this page in a minute. If nothing shows, costs are read once a day, so the first numbers arrive within a day. A brand new ${cloud === 'aws' ? 'account' : 'subscription'} can take a day longer to have any.`,
    note: null,
  }
}

/** The secret's expiry is worth saying this many days ahead. */
export const EXPIRY_WARN_DAYS = 14

/**
 * The expiry as the calendar date the admin entered ('YYYY-MM-DD'). It is
 * stored as that date at midnight UTC, so it is read back the same way and
 * not moved into the office's timezone, which would show the day before.
 */
export function expiryDay(expiresAtIso: string): string {
  return expiresAtIso.slice(0, 10)
}

/**
 * A warning about the password's expiry, or null while it is far off. The
 * screens call the service principal's secret "the password" throughout,
 * because that is the name Azure prints it under.
 */
export function expiryNotice(
  expiresAtIso: string | null,
  nowMs: number,
): { tone: StatusTone; label: string; sentence: string } | null {
  if (expiresAtIso === null) return null
  const at = Date.parse(expiresAtIso)
  if (Number.isNaN(at)) return null
  const on = dayLabel(expiryDay(expiresAtIso))
  if (at <= nowMs) {
    return {
      tone: 'down',
      label: 'Password expired',
      sentence: `The Azure password expired on ${on}. Replace it to get numbers again.`,
    }
  }
  if (at - nowMs > EXPIRY_WARN_DAYS * 24 * 60 * 60 * 1000) return null
  return {
    tone: 'pending',
    label: 'Password expires soon',
    sentence: `The Azure password expires on ${on}. Replace it before then.`,
  }
}

/**
 * A clean top for the chart's axis: the smallest round step times a power of
 * ten that clears the highest day, with enough steps that the columns use
 * most of the plot. Each step halves cleanly too, for the middle gridline.
 * Zero spend still gets an axis.
 */
export function axisTop(max: number): number {
  if (!(max > 0)) return 1
  // Money has cents, so an axis never needs to be finer than one. Without
  // this floor a sliver of a cent would round the top down to zero.
  if (max <= 0.01) return 0.01
  const pow = 10 ** Math.floor(Math.log10(max))
  // Two significant figures: exact for every step, with no float tail.
  const clean = (n: number) => Number(n.toPrecision(2))
  for (const step of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (clean(step * pow) >= max) return clean(step * pow)
  }
  return clean(10 * pow)
}

// ---------------------------------------------------------------------
// The connect form
// ---------------------------------------------------------------------

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The two ways a subscription can be connected (migration 029). */
export type ConnectWay = 'secret' | 'federated'

export type ConnectValues =
  | {
      kind: 'secret'
      subscriptionId: string
      tenantId: string
      clientId: string
      clientSecret: string
      expiresAt: string | null
    }
  | { kind: 'federated'; subscriptionId: string; tenantId: string; clientId: string }

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }

/**
 * Checks what the admin pasted before anything leaves the server. The three
 * ids are Azure's own format (the table checks the same shape), and saying
 * which one is wrong saves a round trip to Azure for a pasting slip. The
 * secret is only checked for being there: its format is Azure's business.
 */
export function parseConnectForm(
  raw: {
    subscriptionId: string
    tenantId: string
    clientId: string
    clientSecret: string
    expiresOn: string
    /** Absent means the password way, the only one there was. */
    way?: ConnectWay
  },
  nowMs: number,
): Parsed<ConnectValues> {
  const fail = (error: string): Parsed<ConnectValues> => ({ ok: false, error })
  const id = (v: string) => v.trim().toLowerCase()
  const subscriptionId = id(raw.subscriptionId)
  const tenantId = id(raw.tenantId)
  const clientId = id(raw.clientId)
  const clientSecret = raw.clientSecret.trim()

  const SHAPE = 'It is 36 characters, like 0f8c1a2b-3c4d-5e6f-7a8b-9c0d1e2f3a4b.'
  if (!GUID.test(subscriptionId)) {
    return fail(`That subscription id does not look right. ${SHAPE}`)
  }
  if (!GUID.test(tenantId)) {
    return fail(`That tenant does not look right. ${SHAPE}`)
  }
  if (!GUID.test(clientId)) {
    return fail(`That appId does not look right. ${SHAPE}`)
  }
  // Without a password there is nothing more to check, and whatever else
  // was posted (a password field from a stale page) is not carried on.
  if (raw.way === 'federated') {
    return { ok: true, value: { kind: 'federated', subscriptionId, tenantId, clientId } }
  }
  if (clientSecret === '') return fail('Paste the password from the command’s output.')
  if (clientSecret.length < 8) {
    return fail('That password looks too short. Paste the whole value.')
  }

  const expiresOn = raw.expiresOn.trim()
  let expiresAt: string | null = null
  if (expiresOn !== '') {
    const at = /^\d{4}-\d{2}-\d{2}$/.test(expiresOn)
      ? Date.parse(`${expiresOn}T00:00:00Z`)
      : Number.NaN
    if (Number.isNaN(at)) return fail('Enter the expiry as a date, or leave it empty.')
    if (at <= nowMs) {
      return fail('That expiry date has already passed. Make a new secret and paste that one.')
    }
    expiresAt = new Date(at).toISOString()
  }

  return {
    ok: true,
    value: { kind: 'secret', subscriptionId, tenantId, clientId, clientSecret, expiresAt },
  }
}

/** What a role looks like, for the sentence that says a pasted one is wrong. */
export const ROLE_EXAMPLE = 'arn:aws:iam::123456789012:role/talvext-cost-reader'

/**
 * Checks the one value the AWS form asks for, before anything leaves the
 * server. The account id is read out of the role, never asked for on its
 * own, so the two cannot disagree. There is no secret to check: an AWS
 * connection has none.
 */
export function parseAwsConnectForm(raw: {
  roleArn: string
}): Parsed<{ accountId: string; roleArn: string }> {
  if (raw.roleArn.trim() === '') {
    return { ok: false, error: 'Paste the role the last command printed.' }
  }
  const parsed = parseRoleArn(raw.roleArn)
  if (parsed === null) {
    return {
      ok: false,
      error: `That role does not look right. It looks like ${ROLE_EXAMPLE}.`,
    }
  }
  return { ok: true, value: parsed }
}

/** Whether a value is shaped like a row id, before it is sent to Postgres. */
export function isRowId(value: string): boolean {
  return GUID.test(value)
}

/** Digits, with commas only between groups of three, and at most cents. */
const BUDGET = /^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/

/**
 * A budget from a text field: empty means no budget. Strict on purpose. A
 * comma is only ever a thousands separator here, so "1,5" is refused rather
 * than saved as 15, and anything that is not plain digits (an exponent, a
 * currency sign) is refused rather than interpreted.
 */
export function parseBudget(raw: string): Parsed<number | null> {
  const text = raw.trim()
  if (text === '') return { ok: true, value: null }
  const value = BUDGET.test(text) ? Number(text.replace(/,/g, '')) : Number.NaN
  if (!Number.isFinite(value) || value < 0.01 || value > 1_000_000_000) {
    return {
      ok: false,
      error:
        'Enter the budget as a plain amount above zero, like 600 or 1,250.50. Leave it empty for no budget.',
    }
  }
  return { ok: true, value }
}

/** What goes where the subscription id belongs until the admin has one. */
export const SUBSCRIPTION_PLACEHOLDER = 'YOUR_SUBSCRIPTION_ID'

/**
 * The one command the admin runs. It makes a service principal that can
 * read costs on one subscription and nothing else, with a secret good for
 * one year. Its output holds the appId, password and tenant the form asks
 * for.
 */
export function connectCommand(subscriptionId: string = SUBSCRIPTION_PLACEHOLDER): string {
  return connectCommandParts(subscriptionId).join(' ')
}

/** The command as its pieces, so the screen can wrap it between options
 * and never in the middle of one. Joined with spaces they are the command. */
export function connectCommandParts(
  subscriptionId: string = SUBSCRIPTION_PLACEHOLDER,
): string[] {
  const id = GUID.test(subscriptionId.trim())
    ? subscriptionId.trim().toLowerCase()
    : SUBSCRIPTION_PLACEHOLDER
  return [
    'az ad sp create-for-rbac',
    '--name talvext-cost-reader',
    '--role "Cost Management Reader"',
    `--scopes /subscriptions/${id}`,
    '--years 1',
  ]
}

/** The date a secret made today with that command expires, 'YYYY-MM-DD'. */
export function defaultExpiry(nowMs: number): string {
  const d = new Date(nowMs)
  d.setUTCFullYear(d.getUTCFullYear() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * Whether an alert has anywhere to go: a notification email, a Discord
 * webhook or a Slack webhook in the org's settings. The daily cost
 * collection sends to exactly these.
 */
export function alertsCanReach(
  settings: {
    notification_email: string | null
    discord_webhook: string | null
    slack_webhook: string | null
  } | null,
): boolean {
  if (!settings) return false
  return (
    (settings.notification_email ?? '').trim() !== '' ||
    (settings.discord_webhook ?? '').trim() !== '' ||
    (settings.slack_webhook ?? '').trim() !== ''
  )
}

/** What the budget pane promises about being told, and it promises only
 * what the daily cost collection does. */
export function budgetAlertSentence(canReach: boolean): string {
  return canReach
    ? 'One alert goes out the day a month passes the budget.'
    : 'Nobody is alerted when a month passes the budget, because no alert address is set.'
}

/**
 * A recent day that cost far more than a typical one, in the page's words,
 * or null. The same rule and the same sentence as the alert email, so the
 * page never shows an unusual day the email would not have called one.
 */
export function unusualDaySentence(
  rows: DailyCostRow[],
  nowMs: number,
  cloud: Cloud = 'azure',
): string | null {
  const anomaly = findCostAnomaly({
    rows,
    today: new Date(nowMs).toISOString().slice(0, 10),
    after: null,
  })
  if (!anomaly) return null
  const { lead, why } = describeAnomaly(anomaly, cloud)
  return why ? `${lead} ${why}` : lead
}

/** How many savings tips the page lists before pointing at Azure. */
export const SAVINGS_SHOWN = 5

export type SavingsTip = {
  id: string
  /** What to do, in Azure's own words. */
  text: string
  /** The resource it is about, or the problem when Azure names none. */
  where: string
  /** Azure's estimate, or null when it gave none. */
  saving: string | null
}

export type SavingsView =
  | { kind: 'failed'; sentence: string }
  | { kind: 'none'; sentence: string }
  | { kind: 'tips'; tips: SavingsTip[]; note: string }

/** Azure's estimate for one tip. A year is claimed only when Azure said a
 * year; its other figure carries no period in Azure's documentation, so
 * none is claimed for it here. */
function savingLabel(tip: AzureRecommendation): string | null {
  if (tip.savingsCurrency === null) return null
  if (tip.annualSavingsAmount !== null && tip.annualSavingsAmount > 0) {
    return `${formatMoney(tip.annualSavingsAmount, tip.savingsCurrency, { whole: true })} a year`
  }
  if (tip.savingsAmount !== null && tip.savingsAmount > 0) {
    return `${formatMoney(tip.savingsAmount, tip.savingsCurrency)} estimated`
  }
  return null
}

/**
 * The "Ways to spend less" pane, decided. Null before the first check: there
 * is nothing true to say yet. A failed check says so and shows no list,
 * because a list of unknown age reads as current. The sentences in the list
 * are Azure Advisor's own; only the frame around them is ours.
 */
export function savingsView(input: {
  status: string | null
  checkedAt: string | null
  recommendations: AzureRecommendation[]
  nowMs: number
  timeZone: string
}): SavingsView | null {
  if (input.status === null || input.checkedAt === null) return null
  if (input.status !== 'ok') {
    return {
      kind: 'failed',
      sentence:
        'Azure did not share its savings suggestions on the last check. Talvext asks again with the next daily check.',
    }
  }
  const checked = whenLabel(input.checkedAt, input.nowMs, input.timeZone)
  const ranked = rankRecommendations(input.recommendations)
  if (ranked.length === 0) {
    return {
      kind: 'none',
      sentence: `Azure has no savings to suggest right now. Checked ${checked}.`,
    }
  }
  const more = ranked.length - SAVINGS_SHOWN
  return {
    kind: 'tips',
    tips: ranked.slice(0, SAVINGS_SHOWN).map((tip) => {
      const text = tip.solution || tip.problem
      const where = tip.resourceName
        ? `On ${tip.resourceName}`
        : tip.problem !== text
          ? tip.problem
          : ''
      return { id: tip.id, text, where, saving: savingLabel(tip) }
    }),
    note:
      `These are Azure Advisor's own suggestions, checked ${checked}.` +
      (more > 0 ? ` Azure lists ${more} more.` : ''),
  }
}
