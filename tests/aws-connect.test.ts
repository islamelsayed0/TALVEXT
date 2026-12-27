import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The connect path for AWS. There is no secret to protect on the way in, so
 * what is pinned here is the order and the audience: the token AWS is shown
 * is minted for the organization the SESSION belongs to, AWS is asked before
 * the database is written, a refused role is never stored, and the temporary
 * credentials AWS hands back go nowhere.
 *
 * The database is a recording stand in. What the real database allows and
 * refuses is proven against a real Postgres in
 * tests/isolation/aws-isolation.test.ts.
 */

// Obviously fake material only.
const FAKE_CREDENTIALS = {
  accessKeyId: 'ASIAFAKEFAKEFAKEFAKE', // gitleaks:allow
  secretAccessKey: 'FAKEsecretFAKEsecretFAKEsecret/+FAKE1234', // gitleaks:allow
  sessionToken: 'FAKEsessionTOKEN/+FAKEsessionTOKEN==', // gitleaks:allow
}

const ACCOUNT = '123456789012'
const ROLE = `arn:aws:iam::${ACCOUNT}:role/talvext-cost-reader`

type Call = {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete'
  payload?: Record<string, unknown>
  columns?: string
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  existing: null as Record<string, unknown> | null,
  updatedRows: 1,
  costRows: 0,
  ranges: [] as Array<[number, number]>,
}))

vi.mock('@clerk/nextjs/server', () => ({
  auth: vi.fn(async () => ({ userId: 'user_admin', orgId: 'org_test' })),
}))

vi.mock('@/lib/aws/sts', async (original) => ({
  ...(await original<typeof import('@/lib/aws/sts')>()),
  assumeRoleWithWebIdentity: vi.fn(),
}))

// The platform's identity token. The stand in records which organization it
// was asked for: that argument is the whole confused deputy defense.
vi.mock('@/lib/azure/workload-identity', async (original) => ({
  ...(await original<typeof import('@/lib/azure/workload-identity')>()),
  mintFederationAssertion: vi.fn(),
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
          if (table === 'aws_daily_costs' && window) {
            // The real API never returns more than 1000 rows per request.
            const from = window[0]
            const to = Math.min(window[1], from + 999, db.costRows - 1)
            const data = []
            for (let i = from; i <= to; i++) {
              data.push({
                account_id: '123456789012',
                day: '2026-12-01',
                total_cost: '1.5',
                currency: 'USD',
                by_service: { 'AWS Lambda': '1.5', Broken: 'x' },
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
          order: () => b,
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

import { AwsApiError } from '@/lib/aws/errors'
import { assumeRoleWithWebIdentity } from '@/lib/aws/sts'
import {
  mintFederationAssertion,
  WorkloadIdentityUnavailableError,
} from '@/lib/azure/workload-identity'
import { AwsConnectError, connectAws, listAwsDailyCosts, setAwsBudget } from '@/lib/db/aws'

const input = { accountId: ACCOUNT, roleArn: ROLE }
const writes = () => db.calls.filter((c) => c.table === 'aws_connections' && c.op !== 'select')

beforeEach(() => {
  db.calls.length = 0
  db.existing = null
  db.updatedRows = 1
  db.costRows = 0
  db.ranges.length = 0
  vi.mocked(assumeRoleWithWebIdentity).mockReset().mockResolvedValue(FAKE_CREDENTIALS)
  vi.mocked(mintFederationAssertion)
    .mockReset()
    .mockImplementation(async (orgUuid: string) => `assertion-for-${orgUuid}`)
})

describe('connectAws', () => {
  it('hands back the organization it saved under, read from the session', async () => {
    // The first pull is started for this organization and no other.
    await expect(connectAws(input)).resolves.toEqual({ orgId: 'org-uuid' })
  })

  it('asks AWS as the session organization, whatever role was pasted', async () => {
    await connectAws({
      accountId: '999999999999',
      roleArn: 'arn:aws:iam::999999999999:role/someone-elses-role',
    })
    // The audience is minted for the org the SESSION belongs to. The form
    // supplies the role and nothing that picks the audience, so a role from
    // another company is shown a token that company's account does not trust.
    expect(mintFederationAssertion).toHaveBeenCalledTimes(1)
    expect(mintFederationAssertion).toHaveBeenCalledWith('org-uuid')
    expect(assumeRoleWithWebIdentity).toHaveBeenCalledWith({
      roleArn: 'arn:aws:iam::999999999999:role/someone-elses-role',
      webIdentityToken: 'assertion-for-org-uuid',
    })
  })

  it('asks AWS before it writes anything', async () => {
    vi.mocked(assumeRoleWithWebIdentity).mockImplementation(async () => {
      expect(writes()).toHaveLength(0)
      return FAKE_CREDENTIALS
    })
    await connectAws(input)
    expect(assumeRoleWithWebIdentity).toHaveBeenCalledTimes(1)
    expect(writes()).toHaveLength(1)
  })

  it('stores the role and the account, and nothing AWS handed back', async () => {
    await connectAws(input)
    const [insert] = writes()
    expect(insert.op).toBe('insert')
    expect(insert.payload).toEqual({
      org_id: 'org-uuid',
      account_id: ACCOUNT,
      role_arn: ROLE,
      created_by: 'user_admin',
    })
    const everything = JSON.stringify(db.calls)
    for (const secret of Object.values(FAKE_CREDENTIALS)) expect(everything).not.toContain(secret)
    expect(everything).not.toContain('assertion-for')
  })

  it('writes nothing when AWS refuses the role', async () => {
    vi.mocked(assumeRoleWithWebIdentity).mockRejectedValue(
      new AwsApiError('AWS refused the role (HTTP 403).', 403),
    )
    const err = (await connectAws(input).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AwsConnectError)
    expect(err.message).toContain('AWS refused that role')
    expect(err.message).toContain('Nothing was saved')
    expect(writes()).toHaveLength(0)
  })

  it('builds a refusal from the status alone, with nothing secret in it', async () => {
    for (const status of [400, 403, 500, 503]) {
      vi.mocked(assumeRoleWithWebIdentity).mockRejectedValue(
        new AwsApiError(`reply quoting assertion-for-org-uuid and ${ROLE}`, status),
      )
      const err = (await connectAws(input).catch((e: unknown) => e)) as Error
      expect(err).toBeInstanceOf(AwsConnectError)
      expect(err.message).toContain('Nothing was saved')
      expect(err.message).not.toContain('assertion-for')
      expect(err.message).not.toContain(ROLE)
      expect(err.message).not.toContain(ACCOUNT)
    }
    expect(writes()).toHaveLength(0)
  })

  it('says AWS may need a minute when the sign in itself is not accepted', async () => {
    vi.mocked(assumeRoleWithWebIdentity).mockRejectedValue(new AwsApiError('x', 400))
    const err = (await connectAws(input).catch((e: unknown) => e)) as Error
    expect(err.message).toContain('give AWS a minute')
  })

  it('says AWS did not answer on a network failure, and stores nothing', async () => {
    vi.mocked(assumeRoleWithWebIdentity).mockRejectedValue(
      new TypeError('fetch failed with token assertion-for-org-uuid'),
    )
    const err = (await connectAws(input).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AwsConnectError)
    expect(err.message).toBe('AWS did not answer. Nothing was saved. Try again in a minute.')
    expect(writes()).toHaveLength(0)
  })

  it('says so when this deployment cannot issue a token, and asks AWS nothing', async () => {
    vi.mocked(mintFederationAssertion).mockRejectedValue(new WorkloadIdentityUnavailableError())
    const err = (await connectAws(input).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AwsConnectError)
    expect(err.message).toBe(
      'AWS cannot be connected on this Talvext right now. Nothing was saved. Try again later.',
    )
    expect(assumeRoleWithWebIdentity).not.toHaveBeenCalled()
    expect(writes()).toHaveLength(0)
  })

  it('writes nothing when the same account and role are connected again', async () => {
    db.existing = { id: 'row-1', role_arn: ROLE }
    await connectAws(input)
    // Still proven against AWS; there is just nothing new to store.
    expect(assumeRoleWithWebIdentity).toHaveBeenCalledTimes(1)
    expect(writes()).toHaveLength(0)
  })

  it('changes the role in place for an account already connected, keeping the budget', async () => {
    db.existing = { id: 'row-1', role_arn: `arn:aws:iam::${ACCOUNT}:role/old-name` }
    await connectAws(input)
    expect(writes()).toHaveLength(1)
    expect(writes()[0].op).toBe('update')
    // One column: the budget and the pull history are not touched.
    expect(writes()[0].payload).toEqual({ role_arn: ROLE })
  })
})

describe('setAwsBudget', () => {
  it('says the connection is gone when the database matched no row', async () => {
    db.updatedRows = 0
    await expect(setAwsBudget('c0a8012e-5d3f-4b1a-9e21-000000000001', 50)).rejects.toThrow(
      'That connection is gone. Reload the page.',
    )
  })

  it('writes only the budget', async () => {
    await setAwsBudget('c0a8012e-5d3f-4b1a-9e21-000000000001', 50)
    expect(writes()[0].payload).toEqual({ monthly_budget: 50 })
  })
})

describe('listAwsDailyCosts', () => {
  it('reads past the first thousand rows instead of dropping the newest days', async () => {
    db.costRows = 2300
    const rows = await listAwsDailyCosts('2026-11-01')
    expect(rows).toHaveLength(2300)
    expect(db.ranges).toEqual([
      [0, 999],
      [1000, 1999],
      [2000, 2999],
    ])
    // Stored numbers arrive as strings; anything that is not a number is dropped.
    expect(rows[0]).toEqual({
      account_id: '123456789012',
      day: '2026-12-01',
      total_cost: 1.5,
      currency: 'USD',
      by_service: { 'AWS Lambda': 1.5 },
    })
  })
})
