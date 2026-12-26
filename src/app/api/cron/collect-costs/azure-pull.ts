import { acquireConnectionToken, type TokenConnection } from '@/lib/azure/connection-token'
import { pullDailyCostEntries, type DailyCostPull } from '@/lib/azure/cost-client'
import { azurePullRange, rollupDailyCosts, type AzureDailyRollup } from '@/lib/azure/costs'
import { errorName, logError } from '@/lib/log'

/**
 * One Azure subscription's daily pull (BRD F23), as a step with its reads
 * and writes handed in, the aws-pull.ts construction, so its order can be
 * tested without a network or a database.
 *
 * The order is the whole design:
 *   1. A token, by whichever way this connection signs in.
 *   2. The WHOLE cost answer for the window. The client returns every row or
 *      throws; it never returns the first part of a longer answer.
 *   3. Only then the write, and only then the ledger stamp.
 *
 * Nothing is written before step 2 has finished. A refused credential, a
 * timeout and an answer too long to read all end the same way: the rows
 * stored by the last complete pull stay exactly as they were, the ledger
 * says 'failed', and last_success_at does not move, which is what the
 * staleness notice on the cloud costs page is measured from.
 *
 * One attempt, no retry, and it never throws. A refusal is that org's
 * staleness notice, never the run's failure. It is logged by the error's
 * NAME alone (the log.ts rule): never a tenant, a subscription or a token.
 */

export type AzurePullConnection = TokenConnection & { subscription_id: string }

export type AzurePullStamp = {
  last_pull_at: string
  last_pull_status: 'ok' | 'failed'
  last_success_at?: string
}

export type AzureDailyRow = AzureDailyRollup & { org_id: string; subscription_id: string }

export type AzurePullDeps = {
  /** Null means the connection vanished between the list and this call. */
  acquireToken: (connection: AzurePullConnection) => Promise<string | null>
  fetchCosts: (args: {
    subscriptionId: string
    accessToken: string
    from: string
    to: string
  }) => Promise<DailyCostPull>
  upsert: (rows: AzureDailyRow[]) => Promise<void>
  stamp: (columns: AzurePullStamp) => Promise<void>
}

/** The real network calls. The caller adds the two database writes. */
export const AZURE_PULL_NETWORK: Pick<AzurePullDeps, 'acquireToken' | 'fetchCosts'> = {
  acquireToken: acquireConnectionToken,
  fetchCosts: pullDailyCostEntries,
}

export type AzurePullResult =
  /** Stored and stamped. The token is handed back for the savings tips step
   * that follows, and lives no longer than the caller's own scope. */
  | { outcome: 'pulled'; accessToken: string }
  | { outcome: 'failed' }
  /** Disconnected mid run: nothing to pull and nothing to stamp. */
  | { outcome: 'gone' }

export async function pullAzureCosts(
  connection: AzurePullConnection,
  ctx: { nowMs: number; attemptedAt: string },
  deps: AzurePullDeps,
): Promise<AzurePullResult> {
  // A ledger write that fails is logged and goes no further. It must not
  // turn a stored pull into a failed one, and it must not throw out of the
  // failure path either.
  const stamp = async (columns: AzurePullStamp) => {
    try {
      await deps.stamp(columns)
    } catch (err) {
      logError('cron.azure.stamp_failed', 'failed', { error: errorName(err) })
    }
  }

  try {
    const accessToken = await deps.acquireToken(connection)
    if (accessToken === null) return { outcome: 'gone' }

    const { entries } = await deps.fetchCosts({
      subscriptionId: connection.subscription_id,
      accessToken,
      ...azurePullRange(ctx.nowMs),
    })
    const rows = rollupDailyCosts(entries).map((rollup) => ({
      org_id: connection.org_id,
      subscription_id: connection.subscription_id,
      ...rollup,
    }))
    // Zero rows is a legitimate answer (a brand new subscription with no
    // spend yet); the pull still succeeded and stamps as ok.
    if (rows.length > 0) await deps.upsert(rows)
    await stamp({
      last_pull_at: ctx.attemptedAt,
      last_pull_status: 'ok',
      last_success_at: ctx.attemptedAt,
    })
    return { outcome: 'pulled', accessToken }
  } catch (err) {
    logError('azure.pull.failed', 'failed', { error: errorName(err) })
    await stamp({ last_pull_at: ctx.attemptedAt, last_pull_status: 'failed' })
    return { outcome: 'failed' }
  }
}
