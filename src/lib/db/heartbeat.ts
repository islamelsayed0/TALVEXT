import 'server-only'

import { costCollectionFreshness } from '@/lib/cloud/collection-heartbeat'
import { sweepFreshness, type SweepFreshness } from '@/lib/monitoring/heartbeat'

import { createAnonClient, createOrgScopedClient } from './client'

/**
 * Reads of the job heartbeats (migrations 018 and 032, CLAUDE.md rule 7).
 *
 * The table is platform state, not org data: one row per scheduled job (the
 * monitoring sweep, the daily cost collection), no org_id, readable by any
 * signed in session under a deliberate `using (true)` policy. It is still
 * read through the org scoped client rather than the service role, because
 * nothing here needs to bypass RLS and a dashboard read has no business
 * holding a client that could.
 *
 * Every read names the row it wants. The table used to hold one row and a
 * read with no filter would now return two, so the filter is what keeps the
 * monitoring answer from ever being read off the cost row or the reverse.
 *
 * Writes are not here and never will be. Each job stamps its own row with
 * the service role (the sweep in its route, cost collection through
 * cost-collection.ts), and no user session holds an update grant on either.
 */

/**
 * Freshness of the last sweep, as the dashboard should present it. Returns
 * `never` when the read fails as well as when the row has no timestamp: a
 * heartbeat we cannot read is not evidence that monitoring is running, and the
 * whole point of this table is refusing to imply health we cannot demonstrate.
 */
export async function readSweepHeartbeat(nowMs: number = Date.now()): Promise<SweepFreshness> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('platform_heartbeat')
    .select('last_run_at')
    .eq('id', 'sweep')
    .maybeSingle()
  if (error || !data) return { state: 'never' }
  return sweepFreshness(data.last_run_at, nowMs)
}

/**
 * Freshness of the daily cloud cost collection, the same reading for the
 * other row. Returns `never` when the read fails as well as when the job has
 * not stamped yet, for the reason readSweepHeartbeat does: a heartbeat that
 * cannot be read is not evidence the job is running.
 *
 * It reports on the job, not on any connection. Whether one organization's
 * numbers are current is that connection's own ledger, which the cloud costs
 * page already reads.
 */
export async function readCostCollectionHeartbeat(
  nowMs: number = Date.now(),
): Promise<SweepFreshness> {
  const { client } = await createOrgScopedClient()
  const { data, error } = await client
    .from('platform_heartbeat')
    .select('last_run_at')
    .eq('id', 'costs')
    .maybeSingle()
  if (error || !data) return { state: 'never' }
  return costCollectionFreshness(data.last_run_at, nowMs)
}

/**
 * The sweep's freshness, read with no session, for the public endpoint the
 * external watcher polls. That watcher has to work when nobody is signed in
 * and, more to the point, when the deployment is in trouble, so it cannot
 * depend on Clerk.
 *
 * Uses the anon client rather than the service role deliberately: an
 * unauthenticated public route must never hold a client that bypasses RLS.
 * anon is granted only id, last_run_at, and last_success_at on this table
 * (migration 018), so the operational counts are unreachable from here by
 * grant, not merely by this function choosing not to select them. anon can
 * see the sweep row and no other (migration 032): there is no public reader
 * for cost collection, so there is no public row for it.
 */
export async function readPublicSweepFreshness(
  nowMs: number = Date.now(),
): Promise<SweepFreshness> {
  const { data, error } = await createAnonClient()
    .from('platform_heartbeat')
    .select('last_run_at')
    .eq('id', 'sweep')
    .maybeSingle()
  if (error || !data) return { state: 'never' }
  return sweepFreshness(data.last_run_at, nowMs)
}
