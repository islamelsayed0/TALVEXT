import { pullAwsDailyCostEntries } from '@/lib/aws/cost-explorer'
import { awsPullRange, type AwsCostEntry } from '@/lib/aws/costs'
import { assumeRoleWithWebIdentity, type AwsTemporaryCredentials } from '@/lib/aws/sts'
import { rollupDailyCosts, type AzureDailyRollup } from '@/lib/azure/costs'
import { mintFederationAssertion } from '@/lib/azure/workload-identity'
import { errorName, logError } from '@/lib/log'

/**
 * One AWS account's daily pull (migration 030), as a step the collection
 * run calls with the reads and writes handed in, so its order can be tested
 * without a network or a database.
 *
 * The order is the whole design:
 *   1. An identity token is minted for the organization that OWNS THE ROW.
 *      Never for an id from anywhere else: the audience in that token is
 *      what the customer's role trusts, and the row's org is the only org
 *      this pull is allowed to speak for.
 *   2. AWS trades the token for credentials that last fifteen minutes.
 *   3. Those credentials sign one cost request.
 *   4. The answer is rolled up and stored, and the ledger is stamped.
 *
 * The credentials exist only inside this function call. They are never
 * stored, never logged, and never part of an error: a failure is logged by
 * the error's NAME alone (the log.ts rule), and what is stamped on the row
 * is the word 'failed'.
 *
 * One attempt, no retry, and it never throws. A refusal is that org's
 * staleness notice, never the run's failure.
 */

export type AwsPullConnection = {
  org_id: string
  account_id: string
  role_arn: string
}

export type AwsPullStamp = {
  last_pull_at: string
  last_pull_status: 'ok' | 'failed'
  last_success_at?: string
}

export type AwsDailyRow = AzureDailyRollup & { org_id: string; account_id: string }

export type AwsPullDeps = {
  mintAssertion: (orgUuid: string) => Promise<string>
  assumeRole: (args: {
    roleArn: string
    webIdentityToken: string
  }) => Promise<AwsTemporaryCredentials>
  fetchCosts: (args: {
    credentials: AwsTemporaryCredentials
    start: string
    endExclusive: string
  }) => Promise<AwsCostEntry[]>
  upsert: (rows: AwsDailyRow[]) => Promise<void>
  stamp: (columns: AwsPullStamp) => Promise<void>
}

/** The real network calls. The caller adds the two database writes. */
export const AWS_PULL_NETWORK: Pick<AwsPullDeps, 'mintAssertion' | 'assumeRole' | 'fetchCosts'> = {
  mintAssertion: mintFederationAssertion,
  assumeRole: assumeRoleWithWebIdentity,
  fetchCosts: pullAwsDailyCostEntries,
}

/** Returns whether the pull succeeded. */
export async function pullAwsCosts(
  connection: AwsPullConnection,
  ctx: { nowMs: number; attemptedAt: string },
  deps: AwsPullDeps,
): Promise<boolean> {
  try {
    const credentials = await deps.assumeRole({
      roleArn: connection.role_arn,
      webIdentityToken: await deps.mintAssertion(connection.org_id),
    })
    const entries = await deps.fetchCosts({ credentials, ...awsPullRange(ctx.nowMs) })
    const rows = rollupDailyCosts(entries).map((rollup) => ({
      org_id: connection.org_id,
      account_id: connection.account_id,
      ...rollup,
    }))
    // Zero rows is a legitimate answer (an account with no spend yet); the
    // pull still succeeded and stamps as ok.
    if (rows.length > 0) await deps.upsert(rows)
    await deps.stamp({
      last_pull_at: ctx.attemptedAt,
      last_pull_status: 'ok',
      last_success_at: ctx.attemptedAt,
    })
    return true
  } catch (err) {
    logError('aws.pull.failed', 'failed', { error: errorName(err) })
    try {
      await deps.stamp({ last_pull_at: ctx.attemptedAt, last_pull_status: 'failed' })
    } catch (stampErr) {
      logError('cron.aws.stamp_failed', 'failed', { error: errorName(stampErr) })
    }
    return false
  }
}
