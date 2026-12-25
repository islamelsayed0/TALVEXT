import { describe, expect, it, vi } from 'vitest'

import {
  pullAwsCosts,
  type AwsDailyRow,
  type AwsPullDeps,
  type AwsPullStamp,
} from '@/app/api/cron/check-monitors/aws-pull'
import {
  evaluateAzureAlerts,
  type AzureAlertDeps,
  type AzureAlertStamp,
  type StoredCostRow,
} from '@/app/api/cron/check-monitors/azure-alerts'
import { AwsApiError } from '@/lib/aws/errors'

/**
 * One AWS account's daily pull, driven with fakes: whose token it asks for,
 * what it stores, what it stamps, and what is left behind when AWS says no.
 * Then the alerts that follow it, which are Azure's own alert step handed an
 * AWS account.
 */

// Obviously fake material only.
const CREDENTIALS = {
  accessKeyId: 'ASIAFAKEFAKEFAKEFAKE', // gitleaks:allow
  secretAccessKey: 'FAKEsecretFAKEsecretFAKEsecret/+FAKE1234', // gitleaks:allow
  sessionToken: 'FAKEsessionTOKEN/+FAKEsessionTOKEN==', // gitleaks:allow
}

const ORG = '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41'
const CONNECTION = {
  org_id: ORG,
  account_id: '123456789012',
  role_arn: 'arn:aws:iam::123456789012:role/talvext-cost-reader',
}
const NOW = Date.parse('2026-12-17T11:00:00Z')
const CTX = { nowMs: NOW, attemptedAt: '2026-12-17T11:00:01.000Z' }

function fakes(overrides: Partial<AwsPullDeps> = {}) {
  const order: string[] = []
  const stored: AwsDailyRow[] = []
  const stamps: AwsPullStamp[] = []
  const deps: AwsPullDeps = {
    mintAssertion: vi.fn(async (orgUuid: string) => {
      order.push('mint')
      return `assertion-for-${orgUuid}`
    }),
    assumeRole: vi.fn(async () => {
      order.push('assume')
      return CREDENTIALS
    }),
    fetchCosts: vi.fn(async () => {
      order.push('fetch')
      return [
        { day: '2026-12-15', cost: 39.164, currency: 'USD', service: 'Amazon Simple Storage Service' },
        { day: '2026-12-15', cost: 0.25, currency: 'USD', service: 'AWS Lambda' },
        { day: '2026-12-16', cost: 41, currency: 'USD', service: 'Amazon Simple Storage Service' },
      ]
    }),
    upsert: vi.fn(async (rows: AwsDailyRow[]) => {
      order.push('upsert')
      stored.push(...rows)
    }),
    stamp: vi.fn(async (columns: AwsPullStamp) => {
      order.push('stamp')
      stamps.push(columns)
    }),
    ...overrides,
  }
  return { deps, order, stored, stamps }
}

describe('pullAwsCosts', () => {
  it('mints the token for the organization that owns the row', async () => {
    const { deps } = fakes()
    await pullAwsCosts(CONNECTION, CTX, deps)
    // The audience comes from the connection row's own org. That is the
    // only org this pull may speak for.
    expect(deps.mintAssertion).toHaveBeenCalledTimes(1)
    expect(deps.mintAssertion).toHaveBeenCalledWith(ORG)
    expect(deps.assumeRole).toHaveBeenCalledWith({
      roleArn: CONNECTION.role_arn,
      webIdentityToken: `assertion-for-${ORG}`,
    })
  })

  it('signs in, asks once, stores, then stamps, in that order', async () => {
    const { deps, order } = fakes()
    expect(await pullAwsCosts(CONNECTION, CTX, deps)).toBe(true)
    expect(order).toEqual(['mint', 'assume', 'fetch', 'upsert', 'stamp'])
    // One cost request per pull: AWS charges for each.
    expect(deps.fetchCosts).toHaveBeenCalledTimes(1)
    expect(deps.fetchCosts).toHaveBeenCalledWith({
      credentials: CREDENTIALS,
      start: '2026-11-01',
      endExclusive: '2026-12-17',
    })
  })

  it('stores one row per day, keyed by org and account', async () => {
    const { deps, stored } = fakes()
    await pullAwsCosts(CONNECTION, CTX, deps)
    expect(stored).toEqual([
      {
        org_id: ORG,
        account_id: '123456789012',
        day: '2026-12-15',
        total_cost: 39.41,
        currency: 'USD',
        by_service: { 'Amazon Simple Storage Service': 39.16, 'AWS Lambda': 0.25 },
      },
      {
        org_id: ORG,
        account_id: '123456789012',
        day: '2026-12-16',
        total_cost: 41,
        currency: 'USD',
        by_service: { 'Amazon Simple Storage Service': 41 },
      },
    ])
  })

  it('stamps success with the time of the attempt', async () => {
    const { deps, stamps } = fakes()
    await pullAwsCosts(CONNECTION, CTX, deps)
    expect(stamps).toEqual([
      { last_pull_at: CTX.attemptedAt, last_pull_status: 'ok', last_success_at: CTX.attemptedAt },
    ])
  })

  it('counts an answer with no costs as a success and stores nothing', async () => {
    const { deps, stamps } = fakes({ fetchCosts: vi.fn(async () => []) })
    expect(await pullAwsCosts(CONNECTION, CTX, deps)).toBe(true)
    expect(deps.upsert).not.toHaveBeenCalled()
    expect(stamps[0].last_pull_status).toBe('ok')
  })

  it('stamps a failure and asks for no costs when AWS refuses the role', async () => {
    const { deps, stamps } = fakes({
      assumeRole: vi.fn(async () => {
        throw new AwsApiError('AWS refused the role (HTTP 403).', 403)
      }),
    })
    expect(await pullAwsCosts(CONNECTION, CTX, deps)).toBe(false)
    expect(deps.fetchCosts).not.toHaveBeenCalled()
    expect(deps.upsert).not.toHaveBeenCalled()
    // The attempt is stamped, so the next one is tomorrow, and the last
    // success is left where it was.
    expect(stamps).toEqual([{ last_pull_at: CTX.attemptedAt, last_pull_status: 'failed' }])
  })

  it('stamps a failure when the cost request is refused, and does not retry', async () => {
    const fetchCosts = vi.fn(async () => {
      throw new AwsApiError('AWS refused the cost request (HTTP 400).', 400)
    })
    const { deps, stamps } = fakes({ fetchCosts })
    expect(await pullAwsCosts(CONNECTION, CTX, deps)).toBe(false)
    expect(fetchCosts).toHaveBeenCalledTimes(1)
    expect(stamps).toEqual([{ last_pull_at: CTX.attemptedAt, last_pull_status: 'failed' }])
  })

  it('stamps a failure when the deployment cannot issue a token', async () => {
    const { deps, stamps } = fakes({
      mintAssertion: vi.fn(async () => {
        throw new Error('no token here')
      }),
    })
    expect(await pullAwsCosts(CONNECTION, CTX, deps)).toBe(false)
    expect(deps.assumeRole).not.toHaveBeenCalled()
    expect(stamps[0].last_pull_status).toBe('failed')
  })

  it('never throws, even when the stamp does', async () => {
    const { deps } = fakes({
      fetchCosts: vi.fn(async () => {
        throw new Error('network away')
      }),
      stamp: vi.fn(async () => {
        throw new Error('database away')
      }),
    })
    await expect(pullAwsCosts(CONNECTION, CTX, deps)).resolves.toBe(false)
  })

  it('writes nothing that holds a credential or a token', async () => {
    const { deps, stored, stamps } = fakes()
    await pullAwsCosts(CONNECTION, CTX, deps)
    const written = JSON.stringify({ stored, stamps })
    for (const secret of Object.values(CREDENTIALS)) expect(written).not.toContain(secret)
    expect(written).not.toContain('assertion-for')
  })
})

describe('the alerts after an AWS pull', () => {
  const DAY = 24 * 60 * 60 * 1000
  const AZURE_CTX = {
    nowMs: NOW,
    pulled: true,
    timeZone: 'America/New_York',
    costsUrl: 'https://app.example.com/dashboard/costs',
  }
  const ALERT_CTX = { ...AZURE_CTX, cloud: 'aws' as const }
  // An AWS account as the alert step sees it: no password, so no expiry.
  const account = {
    subscription_id: '123456789012',
    credential_expires_at: null,
    credential_alerted_threshold: null,
    monthly_budget: null as number | null,
    budget_alerted_for_month: null as string | null,
    anomaly_alerted_for_day: null as string | null,
  }

  /** $25 a day from Nov 20 through Dec 16, with a different last day. */
  function rows(lastDayCost = 25): StoredCostRow[] {
    const out: StoredCostRow[] = []
    for (let ms = Date.parse('2026-11-20T00:00:00Z'); ms <= Date.parse('2026-12-16T00:00:00Z'); ms += DAY) {
      out.push({
        day: new Date(ms).toISOString().slice(0, 10),
        total_cost: 25,
        currency: 'USD',
        by_service: { 'Amazon Elastic Compute Cloud': 15, 'Amazon Simple Storage Service': 10 },
      })
    }
    out[out.length - 1] = {
      ...out[out.length - 1],
      total_cost: lastDayCost,
      by_service: {
        'Amazon Elastic Compute Cloud': lastDayCost - 10,
        'Amazon Simple Storage Service': 10,
      },
    }
    return out
  }

  function alertFakes(costRows: StoredCostRow[]) {
    const sent: { subject: string; text: string; title: string; gate: string }[] = []
    const stamps: AzureAlertStamp[] = []
    const deps: AzureAlertDeps = {
      readCostRows: async () => costRows,
      notify: async (message, gate) => {
        sent.push({
          subject: message.email.subject,
          text: message.email.text,
          title: message.embed.title ?? '',
          gate,
        })
        return { attempted: true }
      },
      stamp: async (columns) => {
        stamps.push(columns)
      },
    }
    return { deps, sent, stamps }
  }

  it('sends nothing and writes nothing on an ordinary day', async () => {
    const { deps, sent, stamps } = alertFakes(rows())
    expect(await evaluateAzureAlerts(account, ALERT_CTX, deps)).toBe(0)
    expect(sent).toEqual([])
    // In particular no expiry ledger: an AWS row has no such column.
    expect(stamps).toEqual([])
  })

  it('sends the budget alert in AWS words and stamps the month', async () => {
    const { deps, sent, stamps } = alertFakes(rows())
    const n = await evaluateAzureAlerts({ ...account, monthly_budget: 300 }, ALERT_CTX, deps)
    expect(n).toBe(1)
    expect(sent[0].subject).toBe('[Talvext] AWS spend passed the December budget')
    expect(sent[0].text).toContain('AWS has cost $400.00 so far in December.')
    expect(sent[0].text).toContain('Account: AWS account ending 9012')
    expect(sent[0].text).not.toContain('Azure')
    expect(sent[0].text).not.toContain('Subscription')
    // The whole account id is not in the email.
    expect(sent[0].text).not.toContain('123456789012')
    expect(sent[0].gate).toBe('always')
    expect(stamps).toEqual([{ budget_alerted_for_month: '2026-12-01' }])
  })

  it('does not send the budget alert twice in a month', async () => {
    const { deps, sent } = alertFakes(rows())
    await evaluateAzureAlerts(
      { ...account, monthly_budget: 300, budget_alerted_for_month: '2026-12-01' },
      ALERT_CTX,
      deps,
    )
    expect(sent).toEqual([])
  })

  it('sends an unusual day alert in AWS words and remembers the day', async () => {
    const { deps, sent, stamps } = alertFakes(rows(60))
    expect(await evaluateAzureAlerts(account, ALERT_CTX, deps)).toBe(1)
    expect(sent[0].subject).toBe('[Talvext] An unusual day of AWS spend: Dec 16')
    expect(sent[0].text).toContain('AWS cost $60.00 on Dec 16.')
    expect(sent[0].text).toContain('Most of the rise came from Amazon Elastic Compute Cloud.')
    expect(sent[0].text).toContain('AWS can restate a recent day')
    expect(sent[0].text).not.toContain('Azure')
    expect(stamps).toEqual([{ anomaly_alerted_for_day: '2026-12-16' }])
  })

  it('judges nothing when the pull failed, so yesterday is not judged twice', async () => {
    const { deps, sent, stamps } = alertFakes(rows(60))
    await evaluateAzureAlerts({ ...account, monthly_budget: 300 }, { ...ALERT_CTX, pulled: false }, deps)
    expect(sent).toEqual([])
    expect(stamps).toEqual([])
  })

  it('leaves every Azure message as it was when no cloud is named', async () => {
    const { deps, sent } = alertFakes(rows(60))
    await evaluateAzureAlerts(
      { ...account, subscription_id: '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41', monthly_budget: 300 },
      AZURE_CTX,
      deps,
    )
    expect(sent.map((s) => s.subject)).toEqual([
      '[Talvext] Azure spend passed the December budget',
      '[Talvext] An unusual day of Azure spend: Dec 16',
    ])
    expect(sent[0].text).toContain('Subscription: Subscription ending 7c41')
  })
})
