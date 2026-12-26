import { jobFreshness, type SweepFreshness } from '@/lib/monitoring/heartbeat'

/**
 * Is cloud cost collection alive.
 *
 * The Azure and AWS cost pulls run in their own scheduled job, apart from
 * the monitoring sweep (docs/DECISIONS.md 2026-12-26), and stamp their own
 * row in platform_heartbeat. This is the reading of that row. It answers one
 * question, did the job run lately, and says nothing about any one
 * organization's pull: each connection carries its own ledger, and the cloud
 * costs page already tells an admin when their numbers have gone stale.
 *
 * Pure, the monitoring/heartbeat.ts construction: it takes the instant it
 * reasons about, so the decision table is testable with no clock.
 */

/** The cadence the job is scheduled at: once a day (vercel.json). */
export const COST_COLLECTION_INTERVAL_SECONDS = 24 * 60 * 60

/**
 * How stale is stale: fifty hours. One missed day must not raise the flag,
 * for the reason the sweep allows itself three missed runs, and the daily
 * schedule is only precise to the hour, so two consecutive runs can sit up to
 * a day and an hour apart. Two intervals plus two hours of slack clears both.
 * It also sits just past the two days after which the cloud costs page calls
 * a single connection's numbers stale, so the platform reading and the
 * tenant's reading turn at about the same time.
 */
export const COST_COLLECTION_STALE_AFTER_SECONDS = 50 * 60 * 60

/** Freshness of the cost collection job, against its own threshold. */
export function costCollectionFreshness(
  lastRunAtIso: string | null,
  nowMs: number,
): SweepFreshness {
  return jobFreshness(lastRunAtIso, nowMs, COST_COLLECTION_STALE_AFTER_SECONDS)
}
