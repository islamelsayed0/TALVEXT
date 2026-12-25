import type { AzureCostEntry } from '@/lib/azure/costs'

/**
 * Pure logic for AWS cost monitoring: the window a pull covers, the request
 * Cost Explorer is sent, and the reading of its answer into the same named
 * entries the Azure pull produces. From there on the two clouds share one
 * road: rollupDailyCosts shapes the rows, and the screen and the alerts read
 * them without knowing which cloud they came from. No I/O here.
 *
 * Vocabulary, for anyone new to AWS: Cost Explorer is AWS's billing query
 * API. Asked for "unblended cost, daily, grouped by service" it answers with
 * one bucket per day, each holding one group per service (Amazon Simple
 * Storage Service, AWS Lambda, ...) with the amount as a string and the
 * account's currency as the unit. Unblended is the cost as it was charged on
 * the day, which is what a bill adds up.
 */

/** One day of one service, the shape both clouds are read into. */
export type AwsCostEntry = AzureCostEntry

/**
 * How many pages of one answer the pull will follow. AWS charges for every
 * page it serves, so the bound is also the most a single pull can cost the
 * customer. A sixty day window by service is far inside one page for an
 * ordinary account.
 */
export const AWS_MAX_COST_PAGES = 5

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The window each pull covers: the first day of the PREVIOUS UTC month up to
 * but not including today. Cost Explorer's end date is exclusive, so the
 * newest day asked for is yesterday.
 *
 * Today is left out on purpose. AWS marks a day still in progress as an
 * estimate and fills it in over the following day, and whether Cost Explorer
 * accepts an end date in the future could not be confirmed without calling
 * it. An end date of today is never in the future, so the request is always
 * one AWS accepts. The price is that an AWS month to date runs through
 * yesterday where an Azure one includes the part of today Azure has seen.
 */
export function awsPullRange(nowMs: number): { start: string; endExclusive: string } {
  const now = new Date(nowMs)
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
  return {
    start: start.toISOString().slice(0, 10),
    endExclusive: now.toISOString().slice(0, 10),
  }
}

/** The GetCostAndUsage request body for one page of the window. */
export function costAndUsageRequest(
  range: { start: string; endExclusive: string },
  nextPageToken: string | null,
): Record<string, unknown> {
  return {
    TimePeriod: { Start: range.start, End: range.endExclusive },
    Granularity: 'DAILY',
    Metrics: ['UnblendedCost'],
    GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    ...(nextPageToken === null ? {} : { NextPageToken: nextPageToken }),
  }
}

/**
 * Reads one GetCostAndUsage page into named entries, and the token for the
 * next page when there is one.
 *
 * A malformed bucket or group is skipped rather than thrown on, the Azure
 * parser's rule: one odd row must not cost the whole day's pull. The amount
 * arrives as a string and is read as a number; anything that is not a finite
 * number is dropped, never treated as zero.
 */
export function parseCostAndUsagePage(payload: unknown): {
  entries: AwsCostEntry[]
  nextPageToken: string | null
} {
  if (typeof payload !== 'object' || payload === null) {
    return { entries: [], nextPageToken: null }
  }
  const { ResultsByTime, NextPageToken } = payload as {
    ResultsByTime?: unknown
    NextPageToken?: unknown
  }
  const nextPageToken =
    typeof NextPageToken === 'string' && NextPageToken !== '' ? NextPageToken : null
  if (!Array.isArray(ResultsByTime)) return { entries: [], nextPageToken }

  const entries: AwsCostEntry[] = []
  for (const bucket of ResultsByTime) {
    if (typeof bucket !== 'object' || bucket === null) continue
    const { TimePeriod, Groups } = bucket as { TimePeriod?: unknown; Groups?: unknown }
    const start =
      typeof TimePeriod === 'object' && TimePeriod !== null
        ? (TimePeriod as { Start?: unknown }).Start
        : null
    if (typeof start !== 'string' || !DAY.test(start) || !Array.isArray(Groups)) continue

    for (const group of Groups) {
      if (typeof group !== 'object' || group === null) continue
      const { Keys, Metrics } = group as { Keys?: unknown; Metrics?: unknown }
      const metric =
        typeof Metrics === 'object' && Metrics !== null
          ? (Metrics as { UnblendedCost?: unknown }).UnblendedCost
          : null
      if (typeof metric !== 'object' || metric === null) continue
      const { Amount, Unit } = metric as { Amount?: unknown; Unit?: unknown }
      const cost =
        typeof Amount === 'string' && Amount.trim() !== ''
          ? Number(Amount)
          : typeof Amount === 'number'
            ? Amount
            : Number.NaN
      if (!Number.isFinite(cost)) continue
      if (typeof Unit !== 'string' || Unit.trim() === '') continue
      const key = Array.isArray(Keys) ? Keys[0] : null
      entries.push({
        day: start,
        cost,
        currency: Unit,
        // A group with no service name still counts toward the day.
        service: typeof key === 'string' && key.trim() !== '' ? key : 'Other',
      })
    }
  }
  return { entries, nextPageToken }
}
