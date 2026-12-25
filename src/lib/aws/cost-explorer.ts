import 'server-only'

import {
  AWS_MAX_COST_PAGES,
  costAndUsageRequest,
  parseCostAndUsagePage,
  type AwsCostEntry,
} from './costs'
import { AwsApiError } from './errors'
import { amzDate, signRequest } from './sigv4'
import type { AwsTemporaryCredentials } from './sts'

/**
 * The one Cost Explorer call the pull path makes: GetCostAndUsage, signed
 * with the temporary credentials the role just handed out. Cost Explorer has
 * a single endpoint for every account, in us-east-1, whatever regions the
 * account runs in.
 *
 * ONE attempt, no retry. AWS charges the customer for every request to this
 * API, pages included, so a retry would spend their money to ask the same
 * question; a failed pull costs one day of freshness and the screen says so.
 *
 * The credentials live in this call's scope and in the signature. Errors are
 * built from the HTTP status alone and the response body is not read on a
 * refusal. Nothing in this module logs.
 */

const HOST = 'ce.us-east-1.amazonaws.com'
const REGION = 'us-east-1'
const SERVICE = 'ce'
const TARGET = 'AWSInsightsIndexService.GetCostAndUsage'
const REQUEST_TIMEOUT_MS = 15_000

function costErrorMessage(status: number): string {
  // Cost Explorer answers almost every refusal with HTTP 400, so the status
  // cannot say which one it was. The sentence names the likely causes.
  if (status === 400) {
    return (
      'AWS refused the cost request (HTTP 400). The role may be missing ' +
      'ce:GetCostAndUsage, or Cost Explorer is not turned on in that account yet.'
    )
  }
  if (status === 403) return 'AWS rejected the signed request (HTTP 403).'
  if (status === 429) return 'AWS rate limited the cost request (HTTP 429).'
  return `AWS Cost Explorer returned HTTP ${status}.`
}

/**
 * Daily unblended cost by service over [start, endExclusive). Follows the
 * answer's NextPageToken for a large account, bounded at AWS_MAX_COST_PAGES;
 * that is pagination of one answer, not a retry.
 *
 * An answer that is still unfinished at the bound is refused whole. A cost
 * total built from part of the answer would be too low and would look
 * exactly like a real one, so the pull fails and the page says the numbers
 * are stale instead.
 */
export async function pullAwsDailyCostEntries(args: {
  credentials: AwsTemporaryCredentials
  start: string
  endExclusive: string
}): Promise<AwsCostEntry[]> {
  const entries: AwsCostEntry[] = []
  let token: string | null = null
  for (let page = 0; page < AWS_MAX_COST_PAGES; page++) {
    const body = JSON.stringify(costAndUsageRequest(args, token))
    const signed = signRequest({
      method: 'POST',
      host: HOST,
      path: '/',
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': TARGET,
      },
      body,
      region: REGION,
      service: SERVICE,
      credentials: args.credentials,
      amzDate: amzDate(Date.now()),
    })
    const res: Response = await fetch(`https://${HOST}/`, {
      method: 'POST',
      headers: signed.headers,
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) throw new AwsApiError(costErrorMessage(res.status), res.status)
    const parsed = parseCostAndUsagePage(await res.json())
    entries.push(...parsed.entries)
    token = parsed.nextPageToken
    if (token === null) return entries
  }
  throw new AwsApiError(
    `AWS returned more cost data than Talvext reads in one pull (${AWS_MAX_COST_PAGES} pages).`,
    200,
  )
}
