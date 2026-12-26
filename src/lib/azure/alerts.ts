/**
 * The three things the daily pull can tell an admin about, as pure
 * decisions: the password is about to expire, the month passed its budget,
 * and a day cost far more than a typical one. The cert-alerts construction:
 * the cost collection run feeds in what it read and what the ledger remembers, and gets
 * back at most one thing to send plus the new ledger value. No I/O here.
 *
 * Each alert is sent once. The ledgers that remember "already sent" are
 * columns no user session can write (migrations 026 and 027), so an org
 * cannot replay an alert by clearing its own stamp.
 */

const DAY_MS = 24 * 60 * 60 * 1000

// ---------------------------------------------------------------------------
// The password's expiry. Same bands as a TLS certificate (migration 020):
// fourteen days out, three days out, and gone.

export type CredentialThreshold = '14d' | '3d' | 'expired'

const SEVERITY: Record<CredentialThreshold, number> = { '14d': 1, '3d': 2, expired: 3 }

/** Whole days until the expiry, rounded up. Zero or less once it has passed.
 * Measured on the instant, the way the cloud costs screen measures it, so
 * the email and the page never disagree about which side of a warning it is. */
export function credentialDaysLeft(expiresAtIso: string, nowMs: number): number {
  return Math.ceil((Date.parse(expiresAtIso) - nowMs) / DAY_MS)
}

/** The warning band an expiry is in right now, or null when it is far off. */
export function credentialBand(
  expiresAtIso: string | null,
  nowMs: number,
): CredentialThreshold | null {
  if (expiresAtIso === null) return null
  const at = Date.parse(expiresAtIso)
  if (Number.isNaN(at)) return null
  if (at <= nowMs) return 'expired'
  const days = credentialDaysLeft(expiresAtIso, nowMs)
  if (days <= 3) return '3d'
  if (days <= 14) return '14d'
  return null
}

/**
 * At most one warning per band, and a deeper band warns again. An expiry
 * that is far off clears the ledger, which is how a replaced password gets
 * its own warnings next year. (The database also clears it the moment the
 * expiry changes; this is the same rule from the other side.)
 */
export function decideCredentialAlert(input: {
  expiresAt: string | null
  alertedThreshold: CredentialThreshold | null
  nowMs: number
}): { notify: CredentialThreshold | null; newAlertedThreshold: CredentialThreshold | null } {
  const band = credentialBand(input.expiresAt, input.nowMs)
  if (band === null) return { notify: null, newAlertedThreshold: null }
  const alerted = input.alertedThreshold
  const crossed = alerted === null || SEVERITY[band] > SEVERITY[alerted]
  return {
    notify: crossed ? band : null,
    newAlertedThreshold: crossed ? band : alerted,
  }
}

// ---------------------------------------------------------------------------
// The budget. One alert per month per subscription (the migration 026
// ruling), sent the first day the month to date reaches the budget.

/** 'YYYY-MM-01' for the month a local day falls in: the ledger's value. */
export function budgetMonthKey(localDay: string): string {
  return `${localDay.slice(0, 7)}-01`
}

/**
 * `monthToDate` is null when Azure has not reported a day of this month yet:
 * an unknown total is not a total of zero, and nothing is compared.
 */
export function decideBudgetAlert(input: {
  monthToDate: number | null
  budget: number | null
  alertedForMonth: string | null
  monthKey: string
}): { notify: boolean; newAlertedForMonth: string | null } {
  const over =
    input.budget !== null &&
    input.monthToDate !== null &&
    input.monthToDate >= input.budget
  if (!over || input.alertedForMonth === input.monthKey) {
    return { notify: false, newAlertedForMonth: input.alertedForMonth }
  }
  return { notify: true, newAlertedForMonth: input.monthKey }
}

// ---------------------------------------------------------------------------
// An unusual day.

export type CostDay = {
  /** 'YYYY-MM-DD', Azure's own usage day. */
  day: string
  total_cost: number
  currency: string
  by_service: Record<string, number>
}

export type CostAnomaly = {
  day: string
  cost: number
  /** The median day over the baseline: what a typical day cost. */
  typical: number
  currency: string
  /** The one service behind most of the rise, when there is one. */
  driver: string | null
}

/** A day is compared with the two weeks before it. */
export const ANOMALY_BASELINE_DAYS = 14
/** With less than a week of history there is no "typical" to compare with. */
export const ANOMALY_MIN_HISTORY = 7
/** Unusual means at least half as much again as a typical day... */
export const ANOMALY_RATIO = 1.5
/** ...and at least this much more in money, so cents never raise an alarm. */
export const ANOMALY_MIN_RISE = 5
/** How many finished days back are still judged. Azure restates recent days
 * as usage settles, so a day can become unusual a day or two after it ends. */
export const ANOMALY_LOOKBACK_DAYS = 3

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function shiftDay(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10)
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/**
 * The most recent finished day that cost far more than a typical one, or
 * null. Three tests, all of which must hold, each for a reason:
 *
 *   - at least ANOMALY_RATIO times the median of the two weeks before it;
 *   - at least ANOMALY_MIN_RISE more than that median in money, so a tiny
 *     subscription going from 40 cents to two dollars is not news;
 *   - beyond the subscription's own normal swing (the median plus three
 *     scaled median absolute deviations), so a subscription that always
 *     alternates between quiet and busy days is not flagged every other day.
 *
 * The median, not the mean, so one earlier spike does not raise the bar for
 * the next one. `today` is never judged: it is still filling in. `after` is
 * the ledger, the last day already alerted for; only later days count.
 */
export function findCostAnomaly(input: {
  rows: CostDay[]
  /** The current UTC day, 'YYYY-MM-DD'. */
  today: string
  after: string | null
}): CostAnomaly | null {
  const sorted = [...input.rows].sort((a, b) => (a.day < b.day ? -1 : 1))
  const latest = sorted[sorted.length - 1]
  if (!latest) return null
  const rows = sorted.filter((r) => r.currency === latest.currency)
  const earliest = shiftDay(input.today, -ANOMALY_LOOKBACK_DAYS)

  const candidates = rows
    .filter(
      (r) =>
        r.day < input.today &&
        r.day >= earliest &&
        (input.after === null || r.day > input.after),
    )
    .reverse()

  for (const candidate of candidates) {
    const from = shiftDay(candidate.day, -ANOMALY_BASELINE_DAYS)
    const baseline = rows.filter((r) => r.day >= from && r.day < candidate.day)
    if (baseline.length < ANOMALY_MIN_HISTORY) continue

    const typical = median(baseline.map((r) => r.total_cost))
    if (typical < 0) continue
    const spread = median(baseline.map((r) => Math.abs(r.total_cost - typical)))
    const rise = candidate.total_cost - typical
    if (candidate.total_cost < typical * ANOMALY_RATIO) continue
    if (rise < ANOMALY_MIN_RISE) continue
    // 1.4826 scales a median absolute deviation to a standard deviation.
    if (candidate.total_cost <= typical + 3 * 1.4826 * spread) continue

    // The one service behind most of the rise, if there is one.
    let driver: string | null = null
    let driverRise = 0
    for (const [name, cost] of Object.entries(candidate.by_service)) {
      const usual = median(baseline.map((r) => r.by_service[name] ?? 0))
      const serviceRise = cost - usual
      if (serviceRise > driverRise) {
        driver = name
        driverRise = serviceRise
      }
    }
    if (driverRise < rise / 2) driver = null

    return {
      day: candidate.day,
      cost: round2(candidate.total_cost),
      typical: round2(typical),
      currency: candidate.currency,
      driver,
    }
  }
  return null
}
