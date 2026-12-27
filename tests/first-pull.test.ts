import { readFileSync } from 'node:fs'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AwsDailyRow, AwsPullStamp } from '@/app/api/cron/collect-costs/aws-pull'
import type { AzureDailyRow, AzurePullStamp } from '@/app/api/cron/collect-costs/azure-pull'
import {
  FIRST_PULL_WAIT_MS,
  firstAwsPull,
  firstAzurePull,
  waitUpTo,
  type FirstAwsPullDeps,
  type FirstAzurePullDeps,
} from '@/app/api/cron/collect-costs/first-pull'

/**
 * The pull made the moment a cloud connection is saved. Costs are read once
 * a day, so without it a new connection shows nothing until the next daily
 * run. Driven with fakes here: which connections it pulls, what it writes,
 * and that it can never fail the save it follows.
 *
 * What the real database lets the service role read and write is proven in
 * tests/isolation/cost-collection-isolation.test.ts.
 */

// Obviously fake material only.
const ORG = '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41'
const NOW = Date.parse('2026-12-17T11:00:00Z')
const AT = '2026-12-17T11:00:00.000Z'

const AZURE_ROW = {
  id: '7d1e2f3a-4b5c-4d6e-8f70-112233445566',
  org_id: ORG,
  subscription_id: '11111111-aaaa-4111-8111-111111111111',
  tenant_id: '22222222-aaaa-4222-8222-222222222222',
  client_id: '33333333-aaaa-4333-8333-333333333333',
  auth_kind: 'federated',
  last_success_at: null as string | null,
}
const AZURE_SCOPE = { orgId: ORG, subscriptionId: AZURE_ROW.subscription_id }

const AWS_ROW = {
  id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
  org_id: ORG,
  account_id: '123456789012',
  role_arn: 'arn:aws:iam::123456789012:role/talvext-cost-reader',
  last_success_at: null as string | null,
}
const AWS_SCOPE = { orgId: ORG, accountId: AWS_ROW.account_id }

function azureFakes(overrides: Partial<FirstAzurePullDeps> = {}) {
  const stored: AzureDailyRow[] = []
  const stamps: Array<{ id: string; columns: AzurePullStamp }> = []
  const deps: FirstAzurePullDeps = {
    read: vi.fn(async () => ({ ...AZURE_ROW })),
    acquireToken: vi.fn(async () => 'FAKE-TOKEN'),
    fetchCosts: vi.fn(async () => ({
      source: 'query' as const,
      entries: [
        { day: '2026-12-15', cost: 400, currency: 'USD', service: 'Virtual Machines' },
        { day: '2026-12-16', cost: 398.25, currency: 'USD', service: 'Virtual Machines' },
      ],
    })),
    upsert: vi.fn(async (rows: AzureDailyRow[]) => {
      stored.push(...rows)
    }),
    stamp: vi.fn(async (id: string, columns: AzurePullStamp) => {
      stamps.push({ id, columns })
    }),
    ...overrides,
  }
  return { deps, stored, stamps }
}

function awsFakes(overrides: Partial<FirstAwsPullDeps> = {}) {
  const stored: AwsDailyRow[] = []
  const stamps: Array<{ id: string; columns: AwsPullStamp }> = []
  const deps: FirstAwsPullDeps = {
    read: vi.fn(async () => ({ ...AWS_ROW })),
    mintAssertion: vi.fn(async (orgUuid: string) => `assertion-for-${orgUuid}`),
    assumeRole: vi.fn(async () => ({
      accessKeyId: 'FAKE-KEY-ID',
      secretAccessKey: 'FAKE-SECRET-KEY',
      sessionToken: 'FAKE-SESSION',
    })),
    fetchCosts: vi.fn(async () => [
      { day: '2026-12-16', cost: 41.5, currency: 'USD', service: 'Amazon EC2' },
    ]),
    upsert: vi.fn(async (rows: AwsDailyRow[]) => {
      stored.push(...rows)
    }),
    stamp: vi.fn(async (id: string, columns: AwsPullStamp) => {
      stamps.push({ id, columns })
    }),
    ...overrides,
  }
  return { deps, stored, stamps }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('firstAzurePull', () => {
  it('pulls a connection that has never had a successful pull, and stores and stamps it', async () => {
    const { deps, stored, stamps } = azureFakes()
    const outcome = await firstAzurePull(AZURE_SCOPE, () => deps, NOW)

    expect(outcome).toBe('pulled')
    expect(deps.read).toHaveBeenCalledWith(AZURE_SCOPE)
    expect(stored.map((row) => row.day)).toEqual(['2026-12-15', '2026-12-16'])
    // The rows carry the organization and subscription of the stored
    // connection, never anything from a form.
    for (const row of stored) {
      expect(row.org_id).toBe(ORG)
      expect(row.subscription_id).toBe(AZURE_ROW.subscription_id)
    }
    expect(stamps).toEqual([
      {
        id: AZURE_ROW.id,
        columns: { last_pull_at: AT, last_pull_status: 'ok', last_success_at: AT },
      },
    ])
  })

  it('leaves a connection that already has numbers to the daily job', async () => {
    const { deps, stored, stamps } = azureFakes({
      read: vi.fn(async () => ({ ...AZURE_ROW, last_success_at: '2026-12-16T06:00:04.000Z' })),
    })
    expect(await firstAzurePull(AZURE_SCOPE, () => deps, NOW)).toBe('skipped')
    expect(deps.acquireToken).not.toHaveBeenCalled()
    expect(deps.fetchCosts).not.toHaveBeenCalled()
    expect(stored).toEqual([])
    expect(stamps).toEqual([])
  })

  it('tries again on a save when the earlier first pull was refused', async () => {
    // last_pull_status is failed and last_success_at is still null: Azure
    // had not handed the new sign in its role yet. Saving again is the retry.
    const { deps } = azureFakes()
    expect(await firstAzurePull(AZURE_SCOPE, () => deps, NOW)).toBe('pulled')
    expect(deps.fetchCosts).toHaveBeenCalledTimes(1)
  })

  it('does nothing when the organization has no such connection', async () => {
    const { deps, stamps } = azureFakes({ read: vi.fn(async () => null) })
    expect(await firstAzurePull(AZURE_SCOPE, () => deps, NOW)).toBe('skipped')
    expect(deps.acquireToken).not.toHaveBeenCalled()
    expect(stamps).toEqual([])
  })

  it('stamps a refused pull as failed, stores nothing, and does not throw', async () => {
    const { deps, stored, stamps } = azureFakes({
      fetchCosts: vi.fn(async () => {
        throw new Error('403 from Azure')
      }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await firstAzurePull(AZURE_SCOPE, () => deps, NOW)).toBe('failed')
    expect(stored).toEqual([])
    expect(stamps).toEqual([
      { id: AZURE_ROW.id, columns: { last_pull_at: AT, last_pull_status: 'failed' } },
    ])
  })

  it('does not throw when the connection cannot be read', async () => {
    const { deps } = azureFakes({
      read: vi.fn(async () => {
        throw new Error('database is away')
      }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await firstAzurePull(AZURE_SCOPE, () => deps, NOW)).toBe('failed')
    expect(deps.acquireToken).not.toHaveBeenCalled()
  })

  it('does not throw when the platform is missing its own configuration', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const outcome = await firstAzurePull(
      AZURE_SCOPE,
      () => {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set')
      },
      NOW,
    )
    expect(outcome).toBe('failed')
  })
})

describe('firstAwsPull', () => {
  it('pulls an account that has never had a successful pull', async () => {
    const { deps, stored, stamps } = awsFakes()
    expect(await firstAwsPull(AWS_SCOPE, () => deps, NOW)).toBe('pulled')

    expect(deps.read).toHaveBeenCalledWith(AWS_SCOPE)
    // The identity token is minted for the organization that owns the row.
    expect(deps.mintAssertion).toHaveBeenCalledWith(ORG)
    expect(deps.assumeRole).toHaveBeenCalledWith({
      roleArn: AWS_ROW.role_arn,
      webIdentityToken: `assertion-for-${ORG}`,
    })
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ org_id: ORG, account_id: AWS_ROW.account_id })
    expect(stamps).toEqual([
      {
        id: AWS_ROW.id,
        columns: { last_pull_at: AT, last_pull_status: 'ok', last_success_at: AT },
      },
    ])
  })

  it('makes no cost request for an account that already has numbers', async () => {
    // AWS bills the customer for each cost request, so a save never spends
    // one on an account the daily job already reads.
    const { deps, stamps } = awsFakes({
      read: vi.fn(async () => ({ ...AWS_ROW, last_success_at: '2026-12-16T06:00:04.000Z' })),
    })
    expect(await firstAwsPull(AWS_SCOPE, () => deps, NOW)).toBe('skipped')
    expect(deps.assumeRole).not.toHaveBeenCalled()
    expect(deps.fetchCosts).not.toHaveBeenCalled()
    expect(stamps).toEqual([])
  })

  it('does nothing when the organization has no such account', async () => {
    const { deps } = awsFakes({ read: vi.fn(async () => null) })
    expect(await firstAwsPull(AWS_SCOPE, () => deps, NOW)).toBe('skipped')
    expect(deps.mintAssertion).not.toHaveBeenCalled()
  })

  it('stamps a refused pull as failed and does not throw', async () => {
    const { deps, stored, stamps } = awsFakes({
      fetchCosts: vi.fn(async () => {
        throw new Error('Cost Explorer is not turned on')
      }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await firstAwsPull(AWS_SCOPE, () => deps, NOW)).toBe('failed')
    expect(stored).toEqual([])
    expect(stamps).toEqual([
      { id: AWS_ROW.id, columns: { last_pull_at: AT, last_pull_status: 'failed' } },
    ])
  })

  it('does not throw when the account cannot be read', async () => {
    const { deps } = awsFakes({
      read: vi.fn(async () => {
        throw new Error('database is away')
      }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await firstAwsPull(AWS_SCOPE, () => deps, NOW)).toBe('failed')
  })
})

describe('waitUpTo', () => {
  it('returns as soon as the work settles', async () => {
    vi.useFakeTimers()
    let done = false
    const wait = waitUpTo(Promise.resolve('pulled'), FIRST_PULL_WAIT_MS).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(done).toBe(true)
    await wait
    // The limit's timer is cleared, so nothing is left running behind it.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('gives up at the limit when the work is slow, and leaves the work running', async () => {
    vi.useFakeTimers()
    let finishWork: (value: string) => void = () => {}
    const work = new Promise<string>((resolve) => {
      finishWork = resolve
    })
    let done = false
    void waitUpTo(work, FIRST_PULL_WAIT_MS).then(() => {
      done = true
    })
    await vi.advanceTimersByTimeAsync(FIRST_PULL_WAIT_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(done).toBe(true)
    finishWork('pulled')
    await expect(work).resolves.toBe('pulled')
  })

  it('never rejects, whatever the work does', async () => {
    await expect(waitUpTo(Promise.reject(new Error('boom')), 50)).resolves.toBeUndefined()
  })

  it('waits a few seconds and no more: a save must not hang on a slow cloud', () => {
    expect(FIRST_PULL_WAIT_MS).toBeGreaterThanOrEqual(3_000)
    expect(FIRST_PULL_WAIT_MS).toBeLessThanOrEqual(10_000)
  })
})

describe('the first pull stays a cost pull and nothing more', () => {
  const source = readFileSync('src/app/api/cron/collect-costs/first-pull.ts', 'utf8')

  it('sends no alerts, reads no savings tips, and does not stamp the job heartbeat', () => {
    // Those stay with the daily job. An alert fired by pressing Save, or a
    // heartbeat moved by one admin, would both say something untrue.
    expect(source).not.toMatch(/azure-alerts|azure-advice|notifyCostAlert/)
    expect(source).not.toMatch(/stampCostCollectionHeartbeat|collection-heartbeat/)
  })

  it('is server only', () => {
    expect(source).toMatch(/^import 'server-only'/)
  })
})

describe('where the first pull is called from', () => {
  const read = (path: string) => readFileSync(path, 'utf8')

  it('follows a saved Azure connection, with the organization the save resolved', () => {
    const source = read('src/app/dashboard/costs/actions.ts')
    const connect = source.slice(
      source.indexOf('export async function connectAzureAction'),
      source.indexOf('export async function saveAzureBudgetAction'),
    )
    const save = connect.indexOf('await connectAzure(')
    const pull = connect.indexOf('firstAzurePull(')
    const redirect = connect.indexOf('redirect(`${PAGE}?')
    expect(save).toBeGreaterThan(-1)
    expect(save).toBeLessThan(pull)
    expect(pull).toBeLessThan(redirect)
    // The org comes back from the save, which read it from the session. The
    // subscription is the parsed one that was just stored.
    expect(connect).toMatch(
      /firstAzurePull\(\{\s*orgId: saved\.orgId,\s*subscriptionId: parsed\.value\.subscriptionId,?\s*\}\)/,
    )
    // Kept alive past the response, and waited for only briefly.
    expect(connect).toContain('after(firstPull)')
    expect(connect).toContain('await waitUpTo(firstPull, FIRST_PULL_WAIT_MS)')
  })

  it('follows a saved AWS connection the same way', () => {
    const source = read('src/app/dashboard/costs/aws/actions.ts')
    const connect = source.slice(
      source.indexOf('export async function connectAwsAction'),
      source.indexOf('export async function saveAwsBudgetAction'),
    )
    const save = connect.indexOf('await connectAws(')
    const pull = connect.indexOf('firstAwsPull(')
    expect(save).toBeGreaterThan(-1)
    expect(save).toBeLessThan(pull)
    expect(connect).toMatch(
      /firstAwsPull\(\{\s*orgId: saved\.orgId,\s*accountId: parsed\.value\.accountId,?\s*\}\)/,
    )
    expect(connect).toContain('after(firstPull)')
    expect(connect).toContain('await waitUpTo(firstPull, FIRST_PULL_WAIT_MS)')
  })

  it('is never reached by a refused save', () => {
    // A refusal returns form state from inside the catch, above the pull.
    for (const [path, marker] of [
      ['src/app/dashboard/costs/actions.ts', 'firstAzurePull('],
      ['src/app/dashboard/costs/aws/actions.ts', 'firstAwsPull('],
    ] as const) {
      const source = read(path)
      const refusal = source.indexOf('return { error: err.message, values }')
      expect(refusal).toBeGreaterThan(-1)
      expect(refusal).toBeLessThan(source.indexOf(marker))
    }
  })
})
