import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  CLAIM_SHAPES,
  createAnonClient,
  createMemberClient,
  createServiceClient,
  memberToken,
  preflight,
  type ClaimShape,
  type TestClient,
} from './local-stack'

// Isolation proof for AWS cost monitoring (migration 030). Extends the suite
// per CLAUDE.md rules 2 and 8 (never skip, weaken, or delete). An AWS
// connection holds no secret, so there is no ciphertext to hide here; what
// the database must still enforce, and what is proven below against a real
// Postgres, is everything else the Azure tables enforce:
//   - NOTHING SECRET IS STORED: the table has no column a secret could sit
//     in, checked against the exact list of columns the database returns.
//   - ADMIN ONLY: a member has no access to connections OR rollups at all,
//     and an admin claim in the token does not change that. Spend is money
//     data, scoped like billing.
//   - CROSS ORG: org B sees nothing of org A's connections or costs and
//     cannot write into A.
//   - SWEEP OWNED LEDGERS: the pull stamps and both alert ledgers hold no
//     authenticated write grant, so an org cannot forge freshness or replay
//     an alert by clearing its own stamp.
//   - SHAPE: the table itself refuses an account id that is not twelve
//     digits, a role that is not a plain role, and a role that lives in a
//     different account from the one the row is for.
//   - AUDIT: connect, a changed role, a budget change and disconnect are
//     trigger recorded; the budget detail carries the field NAME only.
//
// This file uses its OWN organizations, so the counts the other suites make
// over their orgs are not disturbed. Account ids and role names are made up;
// nothing here is a credential.

const ACCOUNTS = {
  a: '111122223333',
  b: '444455556666',
  c: '777788889999',
}
const roleFor = (accountId: string, name = 'talvext-cost-reader') =>
  `arn:aws:iam::${accountId}:role/${name}`

const runId = randomUUID()
const seed = {
  orgA: { clerk_org_id: `org_aws_a_${runId}`, name: 'AWS Test Org A' },
  orgB: { clerk_org_id: `org_aws_b_${runId}`, name: 'AWS Test Org B' },
  // The audit lifecycle runs in a third org, so its connect, change and
  // disconnect do not move the rows the read tests count in A and B.
  orgC: { clerk_org_id: `org_aws_c_${runId}`, name: 'AWS Test Org C' },
  adminA: `user_aws_admin_a_${runId}`,
  memberA: `user_aws_member_a_${runId}`,
  adminB: `user_aws_admin_b_${runId}`,
  adminC: `user_aws_admin_c_${runId}`,
}

let service: TestClient
let orgAId: string
let orgBId: string
let orgCId: string
let connectionAId: string
let connectionBId: string
let seeded = false

const asUser = (
  clerkUserId: string,
  clerkOrgId: string,
  shape: ClaimShape,
  claimRole?: 'member' | 'admin',
) => createMemberClient(memberToken({ clerkUserId, clerkOrgId, shape, claimRole }))

const asAdminA = (shape: ClaimShape = 'v2') => asUser(seed.adminA, seed.orgA.clerk_org_id, shape)
const asAdminB = (shape: ClaimShape = 'legacy') => asUser(seed.adminB, seed.orgB.clerk_org_id, shape)
const asAdminC = (shape: ClaimShape = 'v2') => asUser(seed.adminC, seed.orgC.clerk_org_id, shape)

const refused = (error: { code?: string; message?: string } | null) =>
  `${error?.code} ${error?.message}`

beforeAll(async () => {
  await preflight()
  service = createServiceClient()

  const { data: orgs, error: orgErr } = await service
    .from('organizations')
    .insert([seed.orgA, seed.orgB, seed.orgC])
    .select()
  if (orgErr || orgs.length !== 3) {
    throw new Error(`Seeding organizations failed: ${orgErr?.message}`)
  }
  orgAId = orgs.find((o) => o.clerk_org_id === seed.orgA.clerk_org_id)!.id
  orgBId = orgs.find((o) => o.clerk_org_id === seed.orgB.clerk_org_id)!.id
  orgCId = orgs.find((o) => o.clerk_org_id === seed.orgC.clerk_org_id)!.id

  const { error: memberErr } = await service.from('org_members').insert([
    { org_id: orgAId, clerk_user_id: seed.adminA, role: 'admin' },
    { org_id: orgAId, clerk_user_id: seed.memberA, role: 'member' },
    { org_id: orgBId, clerk_user_id: seed.adminB, role: 'admin' },
    { org_id: orgCId, clerk_user_id: seed.adminC, role: 'admin' },
  ])
  if (memberErr) throw new Error(`Seeding org_members failed: ${memberErr.message}`)

  // Org A's connection goes in through ADMIN A's OWN RLS session, proving
  // the admin insert policy and the insert grant. The token claim stays the
  // default member, proving the database column is the role authority.
  const { data: connA, error: insErr } = await asAdminA('legacy')
    .from('aws_connections')
    .insert({
      org_id: orgAId,
      account_id: ACCOUNTS.a,
      role_arn: roleFor(ACCOUNTS.a),
      created_by: seed.adminA,
    })
    .select('id')
    .single()
  if (insErr || !connA) {
    throw new Error(`Seeding org A connection as admin failed (admin policy?): ${insErr?.message}`)
  }
  connectionAId = connA.id

  // Org B gets a connection and both orgs get rollups, via the service role
  // (the sweep's role), so cross org reads have something real to miss.
  const { data: connB, error: connBErr } = await service
    .from('aws_connections')
    .insert({
      org_id: orgBId,
      account_id: ACCOUNTS.b,
      role_arn: roleFor(ACCOUNTS.b),
      created_by: seed.adminB,
    })
    .select('id')
    .single()
  if (connBErr || !connB) throw new Error(`Seeding org B connection failed: ${connBErr?.message}`)
  connectionBId = connB.id

  const { error: costErr } = await service.from('aws_daily_costs').insert([
    {
      org_id: orgAId,
      account_id: ACCOUNTS.a,
      day: '2026-12-01',
      total_cost: 12.34,
      currency: 'USD',
      by_service: { 'Amazon Simple Storage Service': 10.0, 'AWS Lambda': 2.34 },
    },
    {
      org_id: orgBId,
      account_id: ACCOUNTS.b,
      day: '2026-12-01',
      total_cost: 99.99,
      currency: 'USD',
      by_service: { 'Bravo Service Bravo': 99.99 },
    },
  ])
  if (costErr) throw new Error(`Seeding rollups failed: ${costErr.message}`)

  seeded = true
}, 60_000)

afterAll(async () => {
  if (!seeded) return
  await service
    .from('organizations')
    .delete()
    .in('clerk_org_id', [
      seed.orgA.clerk_org_id,
      seed.orgB.clerk_org_id,
      seed.orgC.clerk_org_id,
    ])
})

describe('control: the seed exists and an admin reads their own org', () => {
  it('admin A sees exactly their connection', async () => {
    const { data, error } = await asAdminA()
      .from('aws_connections')
      .select('account_id, role_arn, created_by, last_pull_status, monthly_budget')
    expect(error).toBeNull()
    expect(data).toEqual([
      {
        account_id: ACCOUNTS.a,
        role_arn: roleFor(ACCOUNTS.a),
        created_by: seed.adminA,
        last_pull_status: null,
        monthly_budget: null,
      },
    ])
  })

  it('admin A sees exactly their rollup row', async () => {
    const { data, error } = await asAdminA('legacy')
      .from('aws_daily_costs')
      .select('account_id, total_cost, by_service')
    expect(error).toBeNull()
    expect(data).toEqual([
      {
        account_id: ACCOUNTS.a,
        total_cost: 12.34,
        by_service: { 'Amazon Simple Storage Service': 10.0, 'AWS Lambda': 2.34 },
      },
    ])
  })
})

describe('nothing secret is stored', () => {
  it('the connection table has exactly these columns, and none could hold a secret', async () => {
    // The service role sees every column there is.
    const { data, error } = await service
      .from('aws_connections')
      .select()
      .eq('id', connectionAId)
      .single()
    expect(error).toBeNull()
    expect(Object.keys(data!).sort()).toEqual([
      'account_id',
      'anomaly_alerted_for_day',
      'budget_alerted_for_month',
      'created_at',
      'created_by',
      'id',
      'last_pull_at',
      'last_pull_status',
      'last_success_at',
      'monthly_budget',
      'org_id',
      'role_arn',
      'updated_at',
    ])
  })

  it('so an admin may read every column of their own row', async () => {
    // Unlike azure_connections, where the star select is refused because one
    // column is withheld, there is nothing here to withhold.
    const { data, error } = await asAdminA().from('aws_connections').select()
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
  })
})

describe('cross org: one organization cannot see or touch another', () => {
  it('admin B sees only org B, connections and costs', async () => {
    const connections = await asAdminB().from('aws_connections').select('account_id')
    expect(connections.error).toBeNull()
    expect(connections.data).toEqual([{ account_id: ACCOUNTS.b }])
    const costs = await asAdminB().from('aws_daily_costs').select('account_id, total_cost')
    expect(costs.error).toBeNull()
    expect(costs.data).toEqual([{ account_id: ACCOUNTS.b, total_cost: 99.99 }])
  })

  it('asking for org A by id returns nothing', async () => {
    const connections = await asAdminB('v2')
      .from('aws_connections')
      .select('account_id')
      .eq('org_id', orgAId)
    expect(connections.error).toBeNull()
    expect(connections.data).toEqual([])
    const byRow = await asAdminB('v2').from('aws_connections').select('id').eq('id', connectionAId)
    expect(byRow.data).toEqual([])
    const costs = await asAdminB('v2').from('aws_daily_costs').select('day').eq('org_id', orgAId)
    expect(costs.error).toBeNull()
    expect(costs.data).toEqual([])
  })

  it('admin B cannot connect an account into org A', async () => {
    const { error } = await asAdminB()
      .from('aws_connections')
      .insert({
        org_id: orgAId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: seed.adminB,
      })
    expect(error).not.toBeNull()
    const { data } = await service.from('aws_connections').select('account_id').eq('org_id', orgAId)
    expect(data).toEqual([{ account_id: ACCOUNTS.a }])
  })

  it('admin B cannot change or disconnect org A\'s connection', async () => {
    await asAdminB().from('aws_connections').update({ monthly_budget: 1 }).eq('id', connectionAId)
    await asAdminB()
      .from('aws_connections')
      .update({ role_arn: roleFor(ACCOUNTS.a, 'taken-over') })
      .eq('id', connectionAId)
    await asAdminB().from('aws_connections').delete().eq('id', connectionAId)
    const { data } = await service
      .from('aws_connections')
      .select('id, role_arn, monthly_budget')
      .eq('id', connectionAId)
    expect(data).toEqual([
      { id: connectionAId, role_arn: roleFor(ACCOUNTS.a), monthly_budget: null },
    ])
  })
})

describe.each(CLAIM_SHAPES)('members have no access at all (%s claim shape)', (shape) => {
  const asMemberA = () => asUser(seed.memberA, seed.orgA.clerk_org_id, shape)

  it('a member reads no connections and no costs', async () => {
    const connections = await asMemberA().from('aws_connections').select('account_id')
    expect(connections.error).toBeNull()
    expect(connections.data).toEqual([])
    const costs = await asMemberA().from('aws_daily_costs').select('day')
    expect(costs.error).toBeNull()
    expect(costs.data).toEqual([])
  })

  it('an admin token CLAIM does not open either table when the column says member', async () => {
    const claimed = () => asUser(seed.memberA, seed.orgA.clerk_org_id, shape, 'admin')
    expect((await claimed().from('aws_connections').select('account_id')).data).toEqual([])
    expect((await claimed().from('aws_daily_costs').select('day')).data).toEqual([])
  })

  it('a member cannot connect, change or disconnect', async () => {
    const insert = await asMemberA()
      .from('aws_connections')
      .insert({
        org_id: orgAId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: seed.memberA,
      })
    expect(insert.error).not.toBeNull()
    await asMemberA().from('aws_connections').update({ monthly_budget: 5 }).eq('id', connectionAId)
    await asMemberA().from('aws_connections').delete().eq('id', connectionAId)
    const { data } = await service
      .from('aws_connections')
      .select('account_id, monthly_budget')
      .eq('org_id', orgAId)
    expect(data).toEqual([{ account_id: ACCOUNTS.a, monthly_budget: null }])
  })
})

describe('anon is refused outright', () => {
  it('cannot read connections or costs', async () => {
    const connections = await createAnonClient().from('aws_connections').select('account_id')
    expect(connections.error).not.toBeNull()
    expect(refused(connections.error)).toMatch(/42501|permission denied/i)
    const costs = await createAnonClient().from('aws_daily_costs').select('day')
    expect(costs.error).not.toBeNull()
    expect(refused(costs.error)).toMatch(/42501|permission denied/i)
  })

  it('cannot write either table', async () => {
    const connection = await createAnonClient()
      .from('aws_connections')
      .insert({
        org_id: orgAId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: 'anon',
      })
    expect(refused(connection.error)).toMatch(/42501|permission denied/i)
    const cost = await createAnonClient()
      .from('aws_daily_costs')
      .insert({ org_id: orgAId, account_id: ACCOUNTS.a, day: '2026-12-02', total_cost: 0, currency: 'USD' })
    expect(refused(cost.error)).toMatch(/42501|permission denied/i)
  })
})

describe('an admin connects as themselves', () => {
  it('a connection cannot be recorded under someone else\'s name', async () => {
    const { error } = await asAdminA()
      .from('aws_connections')
      .insert({
        org_id: orgAId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: seed.adminB,
      })
    expect(error).not.toBeNull()
    const { data } = await service.from('aws_connections').select('account_id').eq('org_id', orgAId)
    expect(data).toEqual([{ account_id: ACCOUNTS.a }])
  })
})

describe('sweep owned ledgers hold no authenticated write grant', () => {
  it.each([
    ['last_pull_at', { last_pull_at: new Date().toISOString() }],
    ['last_pull_status', { last_pull_status: 'ok' }],
    ['last_success_at', { last_success_at: new Date().toISOString() }],
    ['budget_alerted_for_month', { budget_alerted_for_month: null }],
    ['anomaly_alerted_for_day', { anomaly_alerted_for_day: null }],
  ])('an admin updating %s is refused at the column grant', async (_column, patch) => {
    const { error } = await asAdminA('legacy')
      .from('aws_connections')
      .update(patch)
      .eq('id', connectionAId)
    expect(error).not.toBeNull()
    expect(refused(error)).toMatch(/42501|permission denied/i)
  })

  it.each([
    ['org_id', () => ({ org_id: orgBId })],
    ['account_id', () => ({ account_id: ACCOUNTS.c })],
    ['created_by', () => ({ created_by: seed.adminB })],
  ])('an admin cannot move a connection by rewriting %s', async (_column, patch) => {
    const { error } = await asAdminA().from('aws_connections').update(patch()).eq('id', connectionAId)
    expect(error).not.toBeNull()
    expect(refused(error)).toMatch(/42501|permission denied/i)
  })

  it('an admin cannot stamp a ledger while inserting either', async () => {
    const { error } = await asAdminA()
      .from('aws_connections')
      .insert({
        org_id: orgAId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: seed.adminA,
        last_pull_status: 'ok',
        last_success_at: new Date().toISOString(),
      })
    expect(error).not.toBeNull()
    expect(refused(error)).toMatch(/42501|permission denied/i)
  })

  it('an admin cannot write a rollup row', async () => {
    const { error } = await asAdminA()
      .from('aws_daily_costs')
      .insert({ org_id: orgAId, account_id: ACCOUNTS.a, day: '2026-12-02', total_cost: 0, currency: 'USD' })
    expect(error).not.toBeNull()
    expect(refused(error)).toMatch(/42501|permission denied/i)
  })

  it('an admin cannot rewrite or delete rollup history', async () => {
    await asAdminA('legacy').from('aws_daily_costs').update({ total_cost: 0 }).eq('org_id', orgAId)
    await asAdminA('legacy').from('aws_daily_costs').delete().eq('org_id', orgAId)
    const { data } = await service.from('aws_daily_costs').select('total_cost').eq('org_id', orgAId)
    expect(data).toEqual([{ total_cost: 12.34 }])
  })
})

describe('the table refuses what is not an AWS account and role', () => {
  // The service role, so it is the table's own checks answering and not a
  // grant or a policy. Every one of these fails, so nothing is left behind.
  const row = (overrides: Record<string, unknown>) => ({
    org_id: orgBId,
    account_id: ACCOUNTS.c,
    role_arn: roleFor(ACCOUNTS.c),
    created_by: seed.adminB,
    ...overrides,
  })

  it.each([
    ['eleven digits', '12345678901'],
    ['thirteen digits', '1234567890123'],
    ['letters', '12345678901a'],
    ['an empty value', ''],
  ])('an account id of %s', async (_what, accountId) => {
    const { error } = await service.from('aws_connections').insert(row({ account_id: accountId }))
    expect(error?.code).toBe('23514')
  })

  it.each([
    ['a user, not a role', `arn:aws:iam::${ACCOUNTS.c}:user/someone`],
    ['a role under a path', `arn:aws:iam::${ACCOUNTS.c}:role/team/reader`],
    ['a role with no name', `arn:aws:iam::${ACCOUNTS.c}:role/`],
    ['another partition', `arn:aws-cn:iam::${ACCOUNTS.c}:role/reader`],
    ['a bare name', 'talvext-cost-reader'],
    ['an assumed role session', `arn:aws:sts::${ACCOUNTS.c}:assumed-role/reader/session`],
    ['an access key in the wrong field', 'AKIAFAKEFAKEFAKEFAKE'], // gitleaks:allow
    ['a name longer than AWS allows', `arn:aws:iam::${ACCOUNTS.c}:role/${'a'.repeat(65)}`],
  ])('a role that is %s', async (_what, roleArn) => {
    const { error } = await service.from('aws_connections').insert(row({ role_arn: roleArn }))
    expect(error?.code).toBe('23514')
  })

  it('a role that lives in a different account from the row', async () => {
    const { error } = await service
      .from('aws_connections')
      .insert(row({ account_id: ACCOUNTS.c, role_arn: roleFor(ACCOUNTS.a) }))
    expect(error?.code).toBe('23514')
  })

  it('a budget of zero or less, and a pull status it does not know', async () => {
    const zero = await service.from('aws_connections').insert(row({ monthly_budget: 0 }))
    expect(zero.error?.code).toBe('23514')
    const negative = await service.from('aws_connections').insert(row({ monthly_budget: -5 }))
    expect(negative.error?.code).toBe('23514')
    const status = await service.from('aws_connections').insert(row({ last_pull_status: 'maybe' }))
    expect(status.error?.code).toBe('23514')
  })

  it('the same account twice in one org', async () => {
    const { error } = await service
      .from('aws_connections')
      .insert(row({ account_id: ACCOUNTS.b, role_arn: roleFor(ACCOUNTS.b, 'second-role') }))
    expect(error?.code).toBe('23505')
  })

  it('a rollup for something that is not an account, or with no currency', async () => {
    const account = await service
      .from('aws_daily_costs')
      .insert({ org_id: orgBId, account_id: 'not-an-account', day: '2026-12-03', total_cost: 1, currency: 'USD' })
    expect(account.error?.code).toBe('23514')
    const currency = await service
      .from('aws_daily_costs')
      .insert({ org_id: orgBId, account_id: ACCOUNTS.b, day: '2026-12-03', total_cost: 1, currency: ' ' })
    expect(currency.error?.code).toBe('23514')
  })

  it('left nothing behind', async () => {
    const { data } = await service.from('aws_connections').select('account_id').eq('org_id', orgBId)
    expect(data).toEqual([{ account_id: ACCOUNTS.b }])
  })
})

// Org B's connection is used for the ledger rule, so nothing org A's read
// tests count is moved.
describe('alert ledgers: readable, sweep written, and cleared when their subject changes', () => {
  const LEDGERS = 'budget_alerted_for_month, anomaly_alerted_for_day'

  async function ledgers() {
    const { data, error } = await service
      .from('aws_connections')
      .select(LEDGERS)
      .eq('id', connectionBId)
      .single()
    if (error || !data) throw new Error(`Reading org B connection failed: ${error?.message}`)
    return data
  }

  async function stampAll() {
    const { error } = await service
      .from('aws_connections')
      .update({ budget_alerted_for_month: '2026-12-01', anomaly_alerted_for_day: '2026-12-10' })
      .eq('id', connectionBId)
    if (error) throw new Error(`Stamping the ledgers failed: ${error.message}`)
  }

  it('the sweep can stamp both ledgers and the pull, and the stamps stay', async () => {
    await stampAll()
    const { error } = await service
      .from('aws_connections')
      .update({
        last_pull_at: '2026-12-17T11:00:00Z',
        last_pull_status: 'ok',
        last_success_at: '2026-12-17T11:00:00Z',
      })
      .eq('id', connectionBId)
    expect(error).toBeNull()
    expect(await ledgers()).toEqual({
      budget_alerted_for_month: '2026-12-01',
      anomaly_alerted_for_day: '2026-12-10',
    })
  })

  it('an admin can read the ledgers and the pull stamps of their own connection', async () => {
    await stampAll()
    const { data, error } = await asAdminB('v2')
      .from('aws_connections')
      .select(`${LEDGERS}, last_pull_status`)
    expect(error).toBeNull()
    expect(data).toEqual([
      {
        budget_alerted_for_month: '2026-12-01',
        anomaly_alerted_for_day: '2026-12-10',
        last_pull_status: 'ok',
      },
    ])
  })

  it('changing the budget clears the budget ledger and nothing else', async () => {
    await stampAll()
    const { error } = await asAdminB('v2')
      .from('aws_connections')
      .update({ monthly_budget: 900 })
      .eq('id', connectionBId)
    expect(error).toBeNull()
    expect(await ledgers()).toEqual({
      budget_alerted_for_month: null,
      anomaly_alerted_for_day: '2026-12-10',
    })
  })

  it('saving the same budget again clears nothing', async () => {
    await stampAll()
    const { error } = await asAdminB('v2')
      .from('aws_connections')
      .update({ monthly_budget: 900 })
      .eq('id', connectionBId)
    expect(error).toBeNull()
    expect((await ledgers()).budget_alerted_for_month).toBe('2026-12-01')
  })
})

// The whole life of a connection, in org C alone, so the audit rows it
// leaves can be counted exactly.
describe('audit: who connected, changed and disconnected an AWS account', () => {
  let connectionCId: string

  const auditRows = async () => {
    const { data, error } = await service
      .from('audit_log')
      .select('action, actor, detail')
      .eq('org_id', orgCId)
      .order('occurred_at', { ascending: true })
    if (error) throw new Error(`Reading the audit log failed: ${error.message}`)
    return data
  }

  it('connecting is recorded, with the account and who did it', async () => {
    const { data, error } = await asAdminC()
      .from('aws_connections')
      .insert({
        org_id: orgCId,
        account_id: ACCOUNTS.c,
        role_arn: roleFor(ACCOUNTS.c),
        created_by: seed.adminC,
      })
      .select('id')
      .single()
    expect(error).toBeNull()
    connectionCId = data!.id
    expect(await auditRows()).toEqual([
      { action: 'aws_connected', actor: seed.adminC, detail: { account_id: ACCOUNTS.c } },
    ])
  })

  it('a budget change records the field name and never the amount', async () => {
    const { error } = await asAdminC()
      .from('aws_connections')
      .update({ monthly_budget: 250 })
      .eq('id', connectionCId)
    expect(error).toBeNull()
    const rows = await auditRows()
    expect(rows).toHaveLength(2)
    expect(rows[1]).toEqual({
      action: 'aws_budget_changed',
      actor: seed.adminC,
      detail: { account_id: ACCOUNTS.c, changed: ['monthly_budget'] },
    })
    expect(JSON.stringify(rows[1].detail)).not.toContain('250')
  })

  it('an admin may point the connection at another role in the SAME account, and it is recorded', async () => {
    const { error } = await asAdminC()
      .from('aws_connections')
      .update({ role_arn: roleFor(ACCOUNTS.c, 'renamed-reader') })
      .eq('id', connectionCId)
    expect(error).toBeNull()
    const rows = await auditRows()
    expect(rows).toHaveLength(3)
    // A reconnect: the same fact as connecting. The role itself is not
    // copied into the log; the account identifies the connection.
    expect(rows[2]).toEqual({
      action: 'aws_connected',
      actor: seed.adminC,
      detail: { account_id: ACCOUNTS.c },
    })
  })

  it('but never at a role in a different account', async () => {
    const { error } = await asAdminC()
      .from('aws_connections')
      .update({ role_arn: roleFor(ACCOUNTS.a) })
      .eq('id', connectionCId)
    expect(error?.code).toBe('23514')
    const { data } = await service
      .from('aws_connections')
      .select('role_arn')
      .eq('id', connectionCId)
      .single()
    expect(data?.role_arn).toBe(roleFor(ACCOUNTS.c, 'renamed-reader'))
    expect(await auditRows()).toHaveLength(3)
  })

  it('the sweep stamping its ledgers records nothing', async () => {
    const { error } = await service
      .from('aws_connections')
      .update({
        last_pull_at: '2026-12-17T11:00:00Z',
        last_pull_status: 'ok',
        last_success_at: '2026-12-17T11:00:00Z',
        budget_alerted_for_month: '2026-12-01',
        anomaly_alerted_for_day: '2026-12-10',
      })
      .eq('id', connectionCId)
    expect(error).toBeNull()
    expect(await auditRows()).toHaveLength(3)
  })

  it('disconnecting is recorded, and the cost history stays', async () => {
    const { error: costErr } = await service.from('aws_daily_costs').insert({
      org_id: orgCId,
      account_id: ACCOUNTS.c,
      day: '2026-12-01',
      total_cost: 7.5,
      currency: 'USD',
    })
    expect(costErr).toBeNull()

    const { error } = await asAdminC().from('aws_connections').delete().eq('id', connectionCId)
    expect(error).toBeNull()

    const gone = await service.from('aws_connections').select('id').eq('org_id', orgCId)
    expect(gone.data).toEqual([])
    const rows = await auditRows()
    expect(rows).toHaveLength(4)
    expect(rows[3]).toEqual({
      action: 'aws_disconnected',
      actor: seed.adminC,
      detail: { account_id: ACCOUNTS.c },
    })
    // The connection goes; the numbers the org already has do not.
    const history = await asAdminC().from('aws_daily_costs').select('account_id, total_cost')
    expect(history.error).toBeNull()
    expect(history.data).toEqual([{ account_id: ACCOUNTS.c, total_cost: 7.5 }])
  })

  it('the audit rows of one org are not readable from another', async () => {
    const { data, error } = await asAdminB('v2')
      .from('audit_log')
      .select('action')
      .eq('org_id', orgCId)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})
