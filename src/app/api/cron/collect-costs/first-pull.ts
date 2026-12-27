import 'server-only'

import { createAdminClient } from '@/lib/db/admin'
import {
  readAwsConnectionForFirstPull,
  readAzureConnectionForFirstPull,
  stampAwsConnection,
  stampAzureConnection,
  upsertAwsDailyCosts,
  upsertAzureDailyCosts,
  type AwsConnectionForFirstPull,
  type AzureConnectionForFirstPull,
} from '@/lib/db/cost-collection'
import { errorName, logError } from '@/lib/log'

import { AWS_PULL_NETWORK, pullAwsCosts, type AwsPullDeps, type AwsPullStamp } from './aws-pull'
import {
  AZURE_PULL_NETWORK,
  pullAzureCosts,
  type AzurePullDeps,
  type AzurePullStamp,
} from './azure-pull'

/**
 * The pull made the moment a cloud connection is saved.
 *
 * Costs are read once a day by the job in route.ts, so a connection saved
 * just after a run would show nothing for most of a day. The connect action
 * calls this right after the save, the way a new monitor gets its first
 * check (lib/monitoring/first-check.ts): the same pull the job makes, once,
 * for the one connection that was just saved.
 *
 * Which connections: only one that has never had a successful pull
 * (last_success_at is null). That one rule covers three cases. A new
 * connection is pulled. A save that repeats a connection the job already
 * reads is left alone, which matters on AWS, where each cost request is
 * billed to the customer. And when the first try was refused, usually
 * because the cloud had not finished handing the new sign in its role,
 * saving the connection again is the retry, with no wait for tomorrow.
 *
 * The same pull, deliberately: pullAzureCosts and pullAwsCosts bring the
 * whole answer or nothing rule, the stamps and the never throw discipline
 * unforked. The writes go through lib/db/cost-collection.ts on the service
 * role, because the cost tables and the pull ledger hold no write grant for
 * any session. The row is found by the organization the save resolved from
 * the session, together with the subscription or account.
 *
 * Deliberately NOT here:
 *   - spend alerts and the expiry warning: an alert sent because someone
 *     pressed Save is noise, and the job judges them tomorrow anyway;
 *   - savings tips: a second cloud API and more waiting, for something the
 *     job fills in on its next run;
 *   - the job's heartbeat: that row says the scheduled job ran, and one
 *     admin saving a connection must not make it look alive;
 *   - throwing: the connection is already saved. A first pull that fails
 *     costs the wait until the next daily run and nothing else.
 *
 * The stamp it leaves is the job's own last_pull_at, so the job does not
 * pull the same connection a second time that UTC day.
 */

export type FirstPullOutcome = 'pulled' | 'failed' | 'skipped'

/**
 * How long the connect action waits for the first pull before it sends the
 * admin to the page anyway. Long enough that the page usually arrives with
 * numbers on it; short enough that a slow cloud never makes Save feel
 * stuck. Past it the pull carries on behind the response.
 */
export const FIRST_PULL_WAIT_MS = 8_000

/** Resolves when the work settles or the limit passes, whichever is first.
 * Never rejects, and leaves no timer behind. */
export async function waitUpTo(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms)
  })
  try {
    await Promise.race([work.then(() => undefined, () => undefined), limit])
  } finally {
    clearTimeout(timer)
  }
}

export type FirstAzurePullDeps = Pick<AzurePullDeps, 'acquireToken' | 'fetchCosts' | 'upsert'> & {
  read: (scope: {
    orgId: string
    subscriptionId: string
  }) => Promise<AzureConnectionForFirstPull | null>
  stamp: (connectionId: string, columns: AzurePullStamp) => Promise<void>
}

function realAzureDeps(): FirstAzurePullDeps {
  const db = createAdminClient()
  return {
    ...AZURE_PULL_NETWORK,
    read: (scope) => readAzureConnectionForFirstPull(db, scope),
    upsert: (rows) => upsertAzureDailyCosts(db, rows),
    stamp: (connectionId, columns) => stampAzureConnection(db, connectionId, columns),
  }
}

export async function firstAzurePull(
  scope: { orgId: string; subscriptionId: string },
  makeDeps: () => FirstAzurePullDeps = realAzureDeps,
  nowMs: number = Date.now(),
): Promise<FirstPullOutcome> {
  try {
    // Inside the try on purpose: a deployment missing its service role key
    // throws here, and that must not fail the save either.
    const deps = makeDeps()
    const connection = await deps.read(scope)
    if (connection === null || connection.last_success_at !== null) return 'skipped'

    const result = await pullAzureCosts(
      connection,
      { nowMs, attemptedAt: new Date(nowMs).toISOString() },
      {
        acquireToken: deps.acquireToken,
        fetchCosts: deps.fetchCosts,
        upsert: deps.upsert,
        stamp: (columns) => deps.stamp(connection.id, columns),
      },
    )
    if (result.outcome === 'pulled') return 'pulled'
    // Disconnected between the save and the pull: nothing to do.
    return result.outcome === 'gone' ? 'skipped' : 'failed'
  } catch (err) {
    // The name only (the log.ts rule): never a tenant, a subscription or a
    // token.
    logError('costs.first_pull_failed', 'failed', { cloud: 'azure', error: errorName(err) })
    return 'failed'
  }
}

export type FirstAwsPullDeps = Pick<
  AwsPullDeps,
  'mintAssertion' | 'assumeRole' | 'fetchCosts' | 'upsert'
> & {
  read: (scope: { orgId: string; accountId: string }) => Promise<AwsConnectionForFirstPull | null>
  stamp: (connectionId: string, columns: AwsPullStamp) => Promise<void>
}

function realAwsDeps(): FirstAwsPullDeps {
  const db = createAdminClient()
  return {
    ...AWS_PULL_NETWORK,
    read: (scope) => readAwsConnectionForFirstPull(db, scope),
    upsert: (rows) => upsertAwsDailyCosts(db, rows),
    stamp: (connectionId, columns) => stampAwsConnection(db, connectionId, columns),
  }
}

export async function firstAwsPull(
  scope: { orgId: string; accountId: string },
  makeDeps: () => FirstAwsPullDeps = realAwsDeps,
  nowMs: number = Date.now(),
): Promise<FirstPullOutcome> {
  try {
    const deps = makeDeps()
    const connection = await deps.read(scope)
    if (connection === null || connection.last_success_at !== null) return 'skipped'

    const pulled = await pullAwsCosts(
      connection,
      { nowMs, attemptedAt: new Date(nowMs).toISOString() },
      {
        mintAssertion: deps.mintAssertion,
        assumeRole: deps.assumeRole,
        fetchCosts: deps.fetchCosts,
        upsert: deps.upsert,
        stamp: (columns) => deps.stamp(connection.id, columns),
      },
    )
    return pulled ? 'pulled' : 'failed'
  } catch (err) {
    logError('costs.first_pull_failed', 'failed', { cloud: 'aws', error: errorName(err) })
    return 'failed'
  }
}
