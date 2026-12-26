import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  pullAzureCosts,
  type AzureDailyRow,
  type AzurePullDeps,
  type AzurePullStamp,
} from '@/app/api/cron/check-monitors/azure-pull'
import { AzureApiError, pullDailyCostEntries } from '@/lib/azure/cost-client'
import { AZURE_MAX_QUERY_PAGES } from '@/lib/azure/costs'

/**
 * One Azure subscription's daily pull, driven with fakes: what it stores,
 * what it stamps, and above all what is left alone when Azure's answer is
 * longer than the client reads.
 *
 * The failure this file exists for: the client used to hand back the pages
 * it had when it hit its page bound with more pages still to come, and the
 * pull stored that as the month. A total built from part of an answer is too
 * low and looks exactly like a real one. Now the client throws, and these
 * tests prove the step above it writes nothing when that happens.
 */

// Obviously fake material only.
const ORG = '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41'
const CONNECTION = {
  id: '7d1e2f3a-4b5c-4d6e-8f70-112233445566',
  org_id: ORG,
  subscription_id: '11111111-aaaa-4111-8111-111111111111',
  tenant_id: '22222222-aaaa-4222-8222-222222222222',
  client_id: '33333333-aaaa-4333-8333-333333333333',
  auth_kind: 'federated',
}
const NOW = Date.parse('2026-12-17T11:00:00Z')
const CTX = { nowMs: NOW, attemptedAt: '2026-12-17T11:00:01.000Z' }

/** What a complete pull left in the table yesterday. */
const STORED_YESTERDAY: AzureDailyRow[] = [
  {
    org_id: ORG,
    subscription_id: CONNECTION.subscription_id,
    day: '2026-12-15',
    total_cost: 412.5,
    currency: 'USD',
    by_service: { 'Virtual Machines': 400, Storage: 12.5 },
  },
]

function fakes(overrides: Partial<AzurePullDeps> = {}) {
  const order: string[] = []
  // A stand in for azure_daily_costs: upsert replaces a day, as the real
  // table does on its (org, subscription, day) key.
  const table = new Map(STORED_YESTERDAY.map((row) => [row.day, row]))
  const stamps: AzurePullStamp[] = []
  const deps: AzurePullDeps = {
    acquireToken: vi.fn(async () => {
      order.push('token')
      return 'FAKE-TOKEN'
    }),
    fetchCosts: vi.fn(async () => {
      order.push('fetch')
      return {
        source: 'query' as const,
        entries: [
          { day: '2026-12-15', cost: 400, currency: 'USD', service: 'Virtual Machines' },
          { day: '2026-12-15', cost: 12.5, currency: 'USD', service: 'Storage' },
          { day: '2026-12-16', cost: 398.25, currency: 'USD', service: 'Virtual Machines' },
        ],
      }
    }),
    upsert: vi.fn(async (rows: AzureDailyRow[]) => {
      order.push('upsert')
      for (const row of rows) table.set(row.day, row)
    }),
    stamp: vi.fn(async (columns: AzurePullStamp) => {
      order.push('stamp')
      stamps.push(columns)
    }),
    ...overrides,
  }
  return { deps, order, table, stamps }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('pullAzureCosts: a complete answer', () => {
  it('asks for a token, reads the whole answer, then stores and stamps, in that order', async () => {
    const { deps, order, table, stamps } = fakes()
    const result = await pullAzureCosts(CONNECTION, CTX, deps)

    expect(result).toEqual({ outcome: 'pulled', accessToken: 'FAKE-TOKEN' })
    expect(order).toEqual(['token', 'fetch', 'upsert', 'stamp'])
    expect(table.get('2026-12-16')).toMatchObject({
      org_id: ORG,
      subscription_id: CONNECTION.subscription_id,
      total_cost: 398.25,
    })
    expect(stamps).toEqual([
      {
        last_pull_at: CTX.attemptedAt,
        last_pull_status: 'ok',
        last_success_at: CTX.attemptedAt,
      },
    ])
  })

  it('asks for the pull window with the token it was given', async () => {
    const { deps } = fakes()
    await pullAzureCosts(CONNECTION, CTX, deps)
    expect(deps.fetchCosts).toHaveBeenCalledWith({
      subscriptionId: CONNECTION.subscription_id,
      accessToken: 'FAKE-TOKEN',
      from: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      to: '2026-12-17',
    })
  })

  it('an answer with no rows is still a good pull, and writes nothing', async () => {
    const { deps, stamps } = fakes({
      fetchCosts: vi.fn(async () => ({ source: 'query' as const, entries: [] })),
    })
    const result = await pullAzureCosts(CONNECTION, CTX, deps)
    expect(result.outcome).toBe('pulled')
    expect(deps.upsert).not.toHaveBeenCalled()
    expect(stamps[0].last_pull_status).toBe('ok')
  })

  it('a connection removed mid run is left alone: no read, no write, no stamp', async () => {
    const { deps } = fakes({ acquireToken: vi.fn(async () => null) })
    const result = await pullAzureCosts(CONNECTION, CTX, deps)
    expect(result).toEqual({ outcome: 'gone' })
    expect(deps.fetchCosts).not.toHaveBeenCalled()
    expect(deps.upsert).not.toHaveBeenCalled()
    expect(deps.stamp).not.toHaveBeenCalled()
  })
})

describe('pullAzureCosts: an answer longer than the client reads', () => {
  const NEXT = 'https://management.azure.com/subscriptions/x/more?page='

  /** Cost Management pages of one row each; every page but the last names a
   * next page. The rows are small on purpose: stored as the month, they
   * would read as a bill far below yesterday's real one. */
  function pages(count: number) {
    return Array.from({ length: count }, (_, i) => ({
      properties: {
        columns: [
          { name: 'Cost', type: 'Number' },
          { name: 'UsageDate', type: 'Number' },
          { name: 'ServiceName', type: 'String' },
          { name: 'Currency', type: 'String' },
        ],
        rows: [[1, 20261215, `Service ${i}`, 'USD']],
        ...(i < count - 1 ? { nextLink: `${NEXT}${i + 2}` } : {}),
      },
    }))
  }

  function servePages(body: unknown[]) {
    const fetchMock = vi.fn(async () => {
      const served = fetchMock.mock.calls.length - 1
      if (served >= body.length) throw new Error('asked for a page past the last one')
      return Response.json(body[served])
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('one page past the bound: the pull fails and nothing from it is written', async () => {
    const fetchMock = servePages(pages(AZURE_MAX_QUERY_PAGES + 1))
    // The REAL client, against the fake network: this is the path the
    // collection run takes.
    const { deps, table, stamps } = fakes({ fetchCosts: pullDailyCostEntries })

    const result = await pullAzureCosts(CONNECTION, CTX, deps)

    expect(result).toEqual({ outcome: 'failed' })
    expect(fetchMock).toHaveBeenCalledTimes(AZURE_MAX_QUERY_PAGES)
    // Nothing written: not the five pages it did read, not a partial day.
    expect(deps.upsert).not.toHaveBeenCalled()
    // What the last complete pull stored is exactly as it was.
    expect([...table.values()]).toEqual(STORED_YESTERDAY)
    // Marked the way every other failed pull is: the attempt is stamped so
    // it is not retried today, and last_success_at is not in the write, so
    // the staleness notice keeps counting from the last complete pull.
    expect(stamps).toEqual([{ last_pull_at: CTX.attemptedAt, last_pull_status: 'failed' }])
    expect(stamps[0]).not.toHaveProperty('last_success_at')
  })

  it('exactly the bound, with no next page on the last: the pull succeeds and stores every row', async () => {
    const fetchMock = servePages(pages(AZURE_MAX_QUERY_PAGES))
    const { deps, table, stamps } = fakes({ fetchCosts: pullDailyCostEntries })

    const result = await pullAzureCosts(CONNECTION, CTX, deps)

    expect(result.outcome).toBe('pulled')
    expect(fetchMock).toHaveBeenCalledTimes(AZURE_MAX_QUERY_PAGES)
    expect(deps.upsert).toHaveBeenCalledTimes(1)
    // Every page reached the stored day: one unit of cost from each.
    expect(table.get('2026-12-15')?.total_cost).toBe(AZURE_MAX_QUERY_PAGES)
    expect(stamps[0].last_pull_status).toBe('ok')
  })
})

describe('pullAzureCosts: every other refusal ends the same way', () => {
  it('a refused sign in stamps failed and reads and writes nothing', async () => {
    const { deps, stamps } = fakes({
      acquireToken: vi.fn(async () => {
        throw new AzureApiError('Azure refused the credential (HTTP 401).', 401)
      }),
    })
    const result = await pullAzureCosts(CONNECTION, CTX, deps)
    expect(result).toEqual({ outcome: 'failed' })
    expect(deps.fetchCosts).not.toHaveBeenCalled()
    expect(deps.upsert).not.toHaveBeenCalled()
    expect(stamps).toEqual([{ last_pull_at: CTX.attemptedAt, last_pull_status: 'failed' }])
  })

  it('a write the database refuses is a failed pull, not a stamped success', async () => {
    const { deps, stamps } = fakes({
      upsert: vi.fn(async () => {
        throw new Error('database said no')
      }),
    })
    const result = await pullAzureCosts(CONNECTION, CTX, deps)
    expect(result).toEqual({ outcome: 'failed' })
    expect(stamps).toEqual([{ last_pull_at: CTX.attemptedAt, last_pull_status: 'failed' }])
  })

  it('never throws, even when the ledger write fails too', async () => {
    const { deps } = fakes({
      fetchCosts: vi.fn(async () => {
        throw new AzureApiError('Azure Cost Management returned HTTP 500.', 500)
      }),
      stamp: vi.fn(async () => {
        throw new Error('ledger unavailable')
      }),
    })
    await expect(pullAzureCosts(CONNECTION, CTX, deps)).resolves.toEqual({ outcome: 'failed' })
  })

  it('a failed ledger write after a stored pull does not undo the pull', async () => {
    const { deps, table } = fakes({
      stamp: vi.fn(async () => {
        throw new Error('ledger unavailable')
      }),
    })
    const result = await pullAzureCosts(CONNECTION, CTX, deps)
    expect(result.outcome).toBe('pulled')
    expect(table.has('2026-12-16')).toBe(true)
  })

  it('logs the name of the error and nothing that identifies the tenant', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
      lines.push(String(line))
    })
    const { deps } = fakes({
      fetchCosts: vi.fn(async () => {
        throw new AzureApiError('Azure denied access to cost data (HTTP 403).', 403)
      }),
    })
    await pullAzureCosts(CONNECTION, CTX, deps)
    const logged = lines.join('\n')
    expect(logged).toContain('azure.pull.failed')
    expect(logged).toContain('AzureApiError')
    for (const secret of [ORG, CONNECTION.subscription_id, CONNECTION.tenant_id, 'FAKE-TOKEN']) {
      expect(logged).not.toContain(secret)
    }
  })
})
