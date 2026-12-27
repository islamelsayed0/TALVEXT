import { readFileSync } from 'node:fs'

import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The connect path for Azure cost monitoring handles a customer's cloud
 * credential, so its order of operations is pinned here: Azure is asked
 * first, a refused credential never reaches the database, what is stored is
 * ciphertext, and nothing on the way back out can carry the secret.
 *
 * The database is a recording stand in. What the real database allows and
 * refuses (the grants, RLS, the audit triggers) is proven against a real
 * Postgres in tests/isolation/azure-isolation.test.ts.
 */

// Obviously fake material only.
process.env.API_KEY_ENCRYPTION_SECRET = 'a1b2c3d4'.repeat(8) // gitleaks:allow
const SECRET = 'FAKE-AZURE-SECRET-connect-test-123456' // gitleaks:allow

const SUB = '11111111-aaaa-4111-8111-111111111111'
const TENANT = '22222222-aaaa-4222-8222-222222222222'
const CLIENT = '33333333-aaaa-4333-8333-333333333333'

type Call = {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete'
  payload?: Record<string, unknown>
  columns?: string
  returning?: string
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  existing: null as Record<string, unknown> | null,
  updatedRows: 1,
  /** How many cost rows the database holds, for the paging test. */
  costRows: 0,
  ranges: [] as Array<[number, number]>,
  orders: [] as string[],
}))

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(async () => ({ userId: 'user_admin', orgId: 'org_test' })),
}))

vi.mock('@/lib/azure/cost-client', async (original) => ({
  ...(await original<typeof import('@/lib/azure/cost-client')>()),
  acquireAzureToken: vi.fn(async () => 'token'),
  acquireAzureTokenWithAssertion: vi.fn(async () => 'token'),
}))

// The platform's identity token. The stand in records which organization it
// was asked for: that argument is the whole confused deputy defense.
vi.mock('@/lib/azure/workload-identity', async (original) => ({
  ...(await original<typeof import('@/lib/azure/workload-identity')>()),
  mintFederationAssertion: vi.fn(async (orgUuid: string) => `assertion-for-${orgUuid}`),
}))

vi.mock('@/lib/db/client', () => ({
  createOrgScopedClient: async () => ({
    orgId: 'org_test',
    client: {
      from(table: string) {
        const call: Call = { table, op: 'select' }
        db.calls.push(call)
        const one = () => {
          if (table === 'organizations') return { data: { id: 'org-uuid' }, error: null }
          if (call.op === 'insert') return { data: { id: 'new-row' }, error: null }
          return { data: db.existing, error: null }
        }
        let window: [number, number] | null = null
        const many = () => {
          if (table === 'azure_daily_costs' && window) {
            // The real API never returns more than 1000 rows per request.
            const from = window[0]
            const to = Math.min(window[1], from + 999, db.costRows - 1)
            const data = []
            for (let i = from; i <= to; i++) {
              data.push({
                subscription_id: '11111111-aaaa-4111-8111-111111111111',
                day: '2026-12-01',
                total_cost: '1.5',
                currency: 'USD',
                by_service: { Storage: '1.5', Broken: 'x' },
              })
            }
            return { data, error: null }
          }
          return {
            data: Array.from({ length: db.updatedRows }, () => ({ id: 'row' })),
            error: null,
          }
        }
        const b = {
          select(columns?: string) {
            if (call.op === 'select') call.columns = columns ?? '*'
            else call.returning = columns ?? '*'
            return b
          },
          insert(payload: Record<string, unknown>) {
            call.op = 'insert'
            call.payload = payload
            return b
          },
          update(payload: Record<string, unknown>) {
            call.op = 'update'
            call.payload = payload
            return b
          },
          delete() {
            call.op = 'delete'
            return b
          },
          eq: () => b,
          gte: () => b,
          order(column: string) {
            if (table === 'azure_daily_costs') db.orders.push(column)
            return b
          },
          range(from: number, to: number) {
            window = [from, to]
            db.ranges.push([from, to])
            return b
          },
          maybeSingle: async () => one(),
          single: async () => one(),
          then: (resolve: (v: unknown) => unknown) => Promise.resolve(many()).then(resolve),
        }
        return b
      },
    },
  }),
}))

import {
  AzureApiError,
  acquireAzureToken,
  acquireAzureTokenWithAssertion,
} from '@/lib/azure/cost-client'
import {
  mintFederationAssertion,
  WorkloadIdentityUnavailableError,
} from '@/lib/azure/workload-identity'
import { decryptApiKey } from '@/lib/chat/encryption'
import {
  AzureConnectError,
  connectAzure,
  listAzureDailyCosts,
  setAzureBudget,
} from '@/lib/db/azure'

const input = {
  kind: 'secret' as const,
  subscriptionId: SUB,
  tenantId: TENANT,
  clientId: CLIENT,
  clientSecret: SECRET,
  expiresAt: '2027-12-17T00:00:00.000Z',
}
const writes = () =>
  db.calls.filter((c) => c.table === 'azure_connections' && c.op !== 'select')

beforeEach(() => {
  db.calls.length = 0
  db.existing = null
  db.updatedRows = 1
  db.costRows = 0
  db.ranges.length = 0
  db.orders.length = 0
  vi.mocked(acquireAzureToken).mockReset().mockResolvedValue('token')
  vi.mocked(acquireAzureTokenWithAssertion).mockReset().mockResolvedValue('token')
  vi.mocked(mintFederationAssertion)
    .mockReset()
    .mockImplementation(async (orgUuid: string) => `assertion-for-${orgUuid}`)
})

describe('connectAzure', () => {
  it('hands back the organization it saved under, read from the session', async () => {
    // The first pull is started for this organization and no other. It is
    // the session's own org row, never a value from the form.
    await expect(connectAzure(input)).resolves.toEqual({ orgId: 'org-uuid' })
  })

  it('asks Azure before it touches the database', async () => {
    vi.mocked(acquireAzureToken).mockImplementation(async () => {
      expect(db.calls).toHaveLength(0)
      return 'token'
    })
    await connectAzure(input)
    expect(acquireAzureToken).toHaveBeenCalledTimes(1)
    expect(acquireAzureToken).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      clientSecret: SECRET,
    })
  })

  it('never stores a credential Azure refused', async () => {
    vi.mocked(acquireAzureToken).mockRejectedValue(
      new AzureApiError('Azure refused the credential (HTTP 401).', 401),
    )
    await expect(connectAzure(input)).rejects.toThrow(AzureConnectError)
    // In the form's own words: the three values by the names Azure prints.
    await expect(connectAzure(input)).rejects.toThrow(
      'Azure refused these values. Check the appId, the tenant and the password',
    )
    expect(db.calls).toHaveLength(0)
  })

  it('builds a refusal from the status alone', async () => {
    for (const status of [400, 401, 429, 500, 503]) {
      vi.mocked(acquireAzureToken).mockRejectedValue(
        new AzureApiError(`reply quoting ${SECRET} and ${TENANT}`, status),
      )
      const err = (await connectAzure(input).catch((e: unknown) => e)) as Error
      expect(err).toBeInstanceOf(AzureConnectError)
      expect(err.message).not.toContain(SECRET)
      expect(err.message).not.toContain(TENANT)
      expect(err.message).toContain('Nothing was saved')
    }
    expect(db.calls).toHaveLength(0)
  })

  it('says Azure did not answer on a network failure, and stores nothing', async () => {
    vi.mocked(acquireAzureToken).mockRejectedValue(
      new TypeError(`fetch failed for secret ${SECRET}`),
    )
    const err = await connectAzure(input).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AzureConnectError)
    expect((err as Error).message).toBe(
      'Azure did not answer. Nothing was saved. Try again in a minute.',
    )
    expect((err as Error).message).not.toContain(SECRET)
    expect(db.calls).toHaveLength(0)
  })

  it('stores ciphertext, not the secret, for a new connection', async () => {
    await connectAzure(input)
    const [insert] = writes()
    expect(writes()).toHaveLength(1)
    expect(insert.op).toBe('insert')
    expect(insert.payload).toMatchObject({
      org_id: 'org-uuid',
      subscription_id: SUB,
      tenant_id: TENANT,
      client_id: CLIENT,
      credential_expires_at: input.expiresAt,
      created_by: 'user_admin',
    })
    const stored = String(insert.payload?.encrypted_secret)
    expect(stored).not.toContain(SECRET)
    expect(decryptApiKey(stored)).toBe(SECRET)
    expect(JSON.stringify(insert.payload)).not.toContain(SECRET)
    // The row comes back by id alone; a bare select would ask for the
    // ciphertext, which this session cannot read.
    expect(insert.returning).toBe('id')
  })

  it('replaces the secret in place for the same service principal', async () => {
    db.existing = {
      id: 'row-1',
      tenant_id: TENANT,
      client_id: CLIENT,
      auth_kind: 'secret',
      monthly_budget: 600,
    }
    await connectAzure(input)
    expect(writes()).toHaveLength(1)
    const [update] = writes()
    expect(update.op).toBe('update')
    expect(Object.keys(update.payload ?? {}).sort()).toEqual([
      'credential_expires_at',
      'encrypted_secret',
    ])
    expect(decryptApiKey(String(update.payload?.encrypted_secret))).toBe(SECRET)
  })

  it('replaces the row for a different service principal and keeps the budget', async () => {
    db.existing = {
      id: 'row-1',
      tenant_id: TENANT,
      client_id: '99999999-aaaa-4999-8999-999999999999',
      monthly_budget: 600,
    }
    await connectAzure(input)
    expect(writes().map((c) => c.op)).toEqual(['delete', 'insert', 'update'])
    expect(writes()[2].payload).toEqual({ monthly_budget: 600 })
  })
})

describe('connectAzure without a password', () => {
  const federated = {
    kind: 'federated' as const,
    subscriptionId: SUB,
    tenantId: TENANT,
    clientId: CLIENT,
  }

  it('signs in as the session organization, whatever ids were pasted', async () => {
    await connectAzure(federated)
    // The audience is minted for the org the SESSION belongs to. The form
    // supplies the tenant and the appId and nothing that picks the audience.
    expect(mintFederationAssertion).toHaveBeenCalledTimes(1)
    expect(mintFederationAssertion).toHaveBeenCalledWith('org-uuid')
    expect(acquireAzureTokenWithAssertion).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      assertion: 'assertion-for-org-uuid',
    })
    expect(acquireAzureToken).not.toHaveBeenCalled()
  })

  it('stores no secret and no expiry', async () => {
    await connectAzure(federated)
    const [insert] = writes()
    expect(writes()).toHaveLength(1)
    expect(insert.op).toBe('insert')
    expect(insert.payload).toMatchObject({
      auth_kind: 'federated',
      encrypted_secret: null,
      credential_expires_at: null,
      tenant_id: TENANT,
      client_id: CLIENT,
      created_by: 'user_admin',
    })
  })

  it('writes nothing when Azure refuses, and says time may be the cause', async () => {
    vi.mocked(acquireAzureTokenWithAssertion).mockRejectedValue(
      new AzureApiError(`AADSTS70021 quoting ${TENANT}`, 401),
    )
    const err = (await connectAzure(federated).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AzureConnectError)
    expect(err.message).toContain('give Azure a few minutes')
    expect(err.message).toContain('Nothing was saved')
    expect(err.message).not.toContain(TENANT)
    expect(err.message).not.toContain('assertion-for')
    expect(writes()).toHaveLength(0)
  })

  it('says so when this deployment cannot issue a token, and writes nothing', async () => {
    vi.mocked(mintFederationAssertion).mockRejectedValue(new WorkloadIdentityUnavailableError())
    const err = (await connectAzure(federated).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AzureConnectError)
    expect(err.message).toContain('Use the password way')
    expect(acquireAzureTokenWithAssertion).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  })

  it('writes nothing when the same connection is connected again', async () => {
    db.existing = {
      id: 'row-1',
      tenant_id: TENANT,
      client_id: CLIENT,
      auth_kind: 'federated',
      monthly_budget: 600,
    }
    await connectAzure(federated)
    expect(acquireAzureTokenWithAssertion).toHaveBeenCalledTimes(1)
    expect(writes()).toHaveLength(0)
  })

  it('replaces a password connection, so the old secret is deleted, and keeps the budget', async () => {
    db.existing = {
      id: 'row-1',
      tenant_id: TENANT,
      client_id: CLIENT,
      auth_kind: 'secret',
      monthly_budget: 600,
    }
    await connectAzure(federated)
    expect(writes().map((c) => c.op)).toEqual(['delete', 'insert', 'update'])
    expect(writes()[1].payload).toMatchObject({ auth_kind: 'federated', encrypted_secret: null })
    expect(writes()[2].payload).toEqual({ monthly_budget: 600 })
  })
})

describe('setAzureBudget', () => {
  it('writes the budget and nothing else', async () => {
    await setAzureBudget('row-1', 600)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].payload).toEqual({ monthly_budget: 600 })
  })

  it('says so when the row is not there to update', async () => {
    db.updatedRows = 0
    await expect(setAzureBudget('gone', 600)).rejects.toThrow(AzureConnectError)
  })
})

describe('listAzureDailyCosts', () => {
  it('reads past the 1000 row cap instead of returning a short month', async () => {
    db.costRows = 2400
    const rows = await listAzureDailyCosts('2026-11-01')
    expect(rows).toHaveLength(2400)
    expect(db.ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
  })

  it('asks once when everything fits, and once more when a page is exactly full', async () => {
    db.costRows = 62
    expect(await listAzureDailyCosts('2026-11-01')).toHaveLength(62)
    expect(db.ranges).toHaveLength(1)
    db.ranges.length = 0
    db.costRows = 1000
    expect(await listAzureDailyCosts('2026-11-01')).toHaveLength(1000)
    expect(db.ranges).toHaveLength(2)
  })

  it('orders by two columns, so no row can fall between pages', async () => {
    db.costRows = 1
    await listAzureDailyCosts('2026-11-01')
    expect(db.orders).toEqual(['day', 'subscription_id'])
  })

  it('turns stored numbers into numbers and drops what is not one', async () => {
    db.costRows = 1
    const [row] = await listAzureDailyCosts('2026-11-01')
    expect(row.total_cost).toBe(1.5)
    expect(row.by_service).toEqual({ Storage: 1.5 })
  })

  it('throws rather than return part of a month', async () => {
    db.costRows = 1_000_000
    await expect(listAzureDailyCosts('2026-11-01')).rejects.toThrow('page bound')
  })
})

describe('the secret has no way back out', () => {
  const read = (path: string) => readFileSync(path, 'utf8')

  it('is never selected by the data layer', () => {
    const source = read('src/lib/db/azure.ts')
    const selects = [...source.matchAll(/\.select\(([^)]*)\)/g)].map((m) => m[1])
    expect(selects.length).toBeGreaterThan(0)
    for (const columns of selects) {
      // No bare select(): that asks for every column.
      expect(columns.trim()).not.toBe('')
      expect(columns).not.toContain('encrypted_secret')
      expect(columns).not.toContain('*')
    }
    expect(source).not.toMatch(/CONNECTION_COLUMNS\s*=[^\n]*\n?[^\n]*encrypted_secret/)
    expect(source).not.toMatch(/console\.|logError|logInfo/)
  })

  it('is not in what the action sends back to the form', () => {
    const source = read('src/app/dashboard/costs/actions.ts')
    const state = source.slice(
      source.indexOf('export type ConnectFormState'),
      source.indexOf('async function cloudCostsOnPlan'),
    )
    expect(state).toContain('subscriptionId')
    expect(state).not.toMatch(/[sS]ecret\??:/)
    const values = source.slice(
      source.indexOf('const values = {'),
      source.indexOf('if (!(await cloudCostsOnPlan())) return'),
    )
    expect(values).not.toMatch(/[sS]ecret/)
    // Nothing about the connection goes in the address after a connect.
    expect(source).not.toMatch(/URLSearchParams\(\{[^}]*(subscription|tenant|client|secret)/i)
  })

  it('is checked for the plan before anything is parsed or sent', () => {
    const source = read('src/app/dashboard/costs/actions.ts')
    const connect = source.slice(
      source.indexOf('export async function connectAzureAction'),
      source.indexOf('export async function saveAzureBudgetAction'),
    )
    const admin = connect.indexOf('viewer.isAdmin')
    const plan = connect.indexOf('cloudCostsOnPlan()')
    const parse = connect.indexOf('parseConnectForm(')
    const write = connect.indexOf('connectAzure(')
    expect(admin).toBeGreaterThan(-1)
    expect(admin).toBeLessThan(plan)
    expect(plan).toBeLessThan(parse)
    expect(parse).toBeLessThan(write)
  })

  it('has a password field that is never filled in for the admin', () => {
    const source = read('src/app/dashboard/_costs/connect-form.tsx')
    const at = source.indexOf('name="client_secret"')
    expect(at).toBeGreaterThan(-1)
    const field = source.slice(at, source.indexOf('/>', at))
    expect(field).toContain('type="password"')
    expect(field).not.toMatch(/defaultValue|value=/)
  })

  it('turns away an id that is not a row id before it reaches the database', () => {
    const source = read('src/app/dashboard/costs/actions.ts')
    for (const name of ['saveAzureBudgetAction', 'disconnectAzureAction']) {
      const body = source.slice(source.indexOf(`export async function ${name}`))
      const guard = body.indexOf('isRowId(id)')
      const write = body.search(/setAzureBudget\(|disconnectAzure\(/)
      expect(guard, name).toBeGreaterThan(-1)
      expect(guard, name).toBeLessThan(write)
    }
  })

  it('keeps an expiry the admin cleared, after a refusal', () => {
    const source = read('src/app/dashboard/_costs/connect-form.tsx')
    // The default goes in once, as the starting state. Falling back to it on
    // every render would refill a date the admin deliberately removed.
    expect(source).not.toMatch(/state\.values\.expiresOn\s*\|\|/)
  })

  it('lets a lapsed plan still disconnect', () => {
    const source = read('src/app/dashboard/costs/actions.ts')
    const disconnect = source.slice(source.indexOf('export async function disconnectAzureAction'))
    expect(disconnect).toContain('viewer.isAdmin')
    expect(disconnect).not.toContain('cloudCostsOnPlan')
  })
})
