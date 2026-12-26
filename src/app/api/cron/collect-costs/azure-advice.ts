import { rankRecommendations, type AzureRecommendation } from '@/lib/azure/advisor'
import { errorName, logError } from '@/lib/log'

/**
 * The savings tips step of the daily Azure pull (migration 028): ask Azure
 * Advisor for its cost recommendations and replace the stored set with the
 * answer. Runs right after a successful cost pull, with the same token.
 *
 * It is extra, and behaves like it. A refusal here never marks the cost
 * pull as failed and never touches the stored set: yesterday's advice is
 * better than none, and the page says when it was last checked. The three
 * side effects are handed in, the azure-alerts.ts construction, so the
 * order is tested without a database or a network.
 *
 * Never throws. Logs a name only: never a resource, an amount or an id.
 */

export type AzureAdviceDeps = {
  fetchRecommendations: () => Promise<AzureRecommendation[]>
  /** Store these as the whole current set, as seen at `seenAt`. */
  replace: (rows: AzureRecommendation[], seenAt: string) => Promise<void>
  stamp: (status: 'ok' | 'failed', at: string) => Promise<void>
}

export async function syncAzureAdvice(
  nowIso: string,
  deps: AzureAdviceDeps,
): Promise<{ ok: boolean; kept: number }> {
  let ok = false
  let kept = 0
  try {
    const rows = rankRecommendations(await deps.fetchRecommendations())
    await deps.replace(rows, nowIso)
    ok = true
    kept = rows.length
  } catch (err) {
    logError('cron.azure.advice_failed', 'failed', { error: errorName(err) })
  }
  try {
    await deps.stamp(ok ? 'ok' : 'failed', nowIso)
  } catch (err) {
    logError('cron.azure.stamp_failed', 'failed', { error: errorName(err) })
  }
  return { ok, kept }
}
