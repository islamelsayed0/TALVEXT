import { randomInt, randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  listAwsConnectionsForCollection,
  listAzureConnectionsForCollection,
  readAlertRouting,
  readAwsConnectionForFirstPull,
  readAwsCostRows,
  readAzureConnectionForFirstPull,
  readAzureCostRows,
  readBillingByOrg,
  replaceAzureRecommendations,
  stampAwsConnection,
  stampAzureConnection,
  upsertAwsDailyCosts,
  upsertAzureDailyCosts,
} from '@/lib/db/cost-collection'

import { createServiceClient, preflight, type TestClient } from './local-stack'

// The cost collection job's data layer (src/lib/db/cost-collection.ts),
// driven against the real local stack.
//
// Every function in that module runs on the service role, so RLS is not in
// the room for any of it. The only thing between one organization's cost
// rows and another's is the filter each function writes into its own query.
// That is why this file lives in this directory: it guards the same boundary
// the RLS suites guard, at the one layer where the database will not do it
// for us. Project rule 8 applies: never skipped, weakened or deleted.
//
// What is proven, for two organizations that each have an Azure subscription
// and an AWS account:
//   - a write for A's connection changes A's rows and none of B's;
//   - replacing A's savings tips deletes A's stale tips and none of B's,
//     even when B holds a tip with the same id from the same moment;
//   - a read for A returns A's days and none of B's;
//   - the ledger stamp lands on the one connection it names;
//   - the lists the job starts from never carry the ciphertext column.
//
// The route's own tests (tests/cost-collection-route.test.ts) replace this
// module with a stand in. This file is what proves the real queries: the
// column names, the conflict targets and the filters.
//
// Obviously fake material only. The ciphertext is a marker string, not a
// credential, and nothing here signs in anywhere.

const FAKE_CIPHERTEXT = 'FAKE-CIPHERTEXT-not-a-secret' // gitleaks:allow

const runId = randomUUID()
const account = () => String(randomInt(100_000_000_000, 999_999_999_999))

const seed = {
  orgA: { clerk_org_id: `org_costjob_a_${runId}`, name: 'Cost Job Test Org A' },
  orgB: { clerk_org_id: `org_costjob_b_${runId}`, name: 'Cost Job Test Org B' },
  subA: randomUUID(),
  subB: randomUUID(),
  accountA: account(),
  accountB: account(),
}

let service: TestClient
let orgAId: string
let orgBId: string
let azureAId: string
let azureBId: string
let awsAId: string
let awsBId: string
let seeded = false

beforeAll(async () => {
  await preflight()
  service = createServiceClient()

  const { data: orgs, error: orgErr } = await service
    .from('organizations')
    .insert([seed.orgA, seed.orgB])
    .select()
  if (orgErr || orgs.length !== 2) {
    throw new Error(`Seeding organizations failed: ${orgErr?.message}`)
  }
  orgAId = orgs.find((o) => o.clerk_org_id === seed.orgA.clerk_org_id)!.id
  orgBId = orgs.find((o) => o.clerk_org_id === seed.orgB.clerk_org_id)!.id

  const { data: azure, error: azureErr } = await service
    .from('azure_connections')
    .insert([
      {
        org_id: orgAId,
        subscription_id: seed.subA,
        tenant_id: randomUUID(),
        client_id: randomUUID(),
        encrypted_secret: FAKE_CIPHERTEXT,
        created_by: `user_costjob_a_${runId}`,
      },
      {
        org_id: orgBId,
        subscription_id: seed.subB,
        tenant_id: randomUUID(),
        client_id: randomUUID(),
        encrypted_secret: FAKE_CIPHERTEXT,
        created_by: `user_costjob_b_${runId}`,
      },
    ])
    .select('id, org_id')
  if (azureErr || azure.length !== 2) {
    throw new Error(`Seeding Azure connections failed: ${azureErr?.message}`)
  }
  azureAId = azure.find((c) => c.org_id === orgAId)!.id
  azureBId = azure.find((c) => c.org_id === orgBId)!.id

  const { data: aws, error: awsErr } = await service
    .from('aws_connections')
    .insert([
      {
        org_id: orgAId,
        account_id: seed.accountA,
        role_arn: `arn:aws:iam::${seed.accountA}:role/talvext-cost-reader`,
        created_by: `user_costjob_a_${runId}`,
      },
      {
        org_id: orgBId,
        account_id: seed.accountB,
        role_arn: `arn:aws:iam::${seed.accountB}:role/talvext-cost-reader`,
        created_by: `user_costjob_b_${runId}`,
      },
    ])
    .select('id, org_id')
  if (awsErr || aws.length !== 2) {
    throw new Error(`Seeding AWS connections failed: ${awsErr?.message}`)
  }
  awsAId = aws.find((c) => c.org_id === orgAId)!.id
  awsBId = aws.find((c) => c.org_id === orgBId)!.id

  // What a complete pull left behind for B. Every test below that writes for
  // A reads these back afterwards and expects them untouched.
  const { error: costErr } = await service.from('azure_daily_costs').insert({
    org_id: orgBId,
    subscription_id: seed.subB,
    day: '2026-12-15',
    total_cost: 99.99,
    currency: 'USD',
    by_service: { Storage: 99.99 },
  })
  if (costErr) throw new Error(`Seeding B's Azure costs failed: ${costErr.message}`)

  const { error: awsCostErr } = await service.from('aws_daily_costs').insert({
    org_id: orgBId,
    account_id: seed.accountB,
    day: '2026-12-15',
    total_cost: 55.5,
    currency: 'USD',
    by_service: { 'AWS Lambda': 55.5 },
  })
  if (awsCostErr) throw new Error(`Seeding B's AWS costs failed: ${awsCostErr.message}`)

  seeded = true
}, 60_000)

afterAll(async () => {
  if (!seeded) return
  // Connections, costs and tips all cascade from the organization.
  await service
    .from('organizations')
    .delete()
    .in('clerk_org_id', [seed.orgA.clerk_org_id, seed.orgB.clerk_org_id])
})

async function azureConnection(id: string) {
  const { data, error } = await service
    .from('azure_connections')
    .select(
      'last_pull_at, last_pull_status, last_success_at, advisor_checked_at, advisor_status, budget_alerted_for_month, anomaly_alerted_for_day',
    )
    .eq('id', id)
    .single()
  if (error) throw new Error(error.message)
  return data
}

async function awsConnection(id: string) {
  const { data, error } = await service
    .from('aws_connections')
    .select(
      'last_pull_at, last_pull_status, last_success_at, budget_alerted_for_month, anomaly_alerted_for_day',
    )
    .eq('id', id)
    .single()
  if (error) throw new Error(error.message)
  return data
}

describe('the lists the job starts from', () => {
  it('lists Azure connections with what a pull needs', async () => {
    const rows = await listAzureConnectionsForCollection(service)
    const mine = rows.filter((row) => row.org_id === orgAId || row.org_id === orgBId)
    expect(mine).toHaveLength(2)
    expect(mine.find((row) => row.id === azureAId)).toMatchObject({
      org_id: orgAId,
      subscription_id: seed.subA,
      auth_kind: 'secret',
      last_pull_at: null,
    })
  })

  it('never carries the ciphertext: the list is not where a credential is read', async () => {
    const rows = await listAzureConnectionsForCollection(service)
    for (const row of rows) {
      expect(row).not.toHaveProperty('encrypted_secret')
      expect(JSON.stringify(row)).not.toContain(FAKE_CIPHERTEXT)
    }
  })

  it('lists AWS connections with what a pull needs', async () => {
    const rows = await listAwsConnectionsForCollection(service)
    expect(rows.find((row) => row.id === awsAId)).toMatchObject({
      org_id: orgAId,
      account_id: seed.accountA,
      role_arn: `arn:aws:iam::${seed.accountA}:role/talvext-cost-reader`,
    })
    expect(rows.find((row) => row.id === awsBId)?.org_id).toBe(orgBId)
  })

  it('reads plans only for the organizations asked about', async () => {
    const { error } = await service.from('org_billing').upsert(
      [
        { org_id: orgAId, plan: 'business', status: 'active' },
        { org_id: orgBId, plan: 'basic', status: 'active' },
      ],
      { onConflict: 'org_id' },
    )
    expect(error).toBeNull()

    const onlyA = await readBillingByOrg(service, [orgAId])
    expect([...onlyA.keys()]).toEqual([orgAId])
    expect(onlyA.get(orgAId)?.plan).toBe('business')

    const both = await readBillingByOrg(service, [orgAId, orgBId])
    expect(both.get(orgBId)?.plan).toBe('basic')

    // No ids is no query and no rows, never every row.
    expect((await readBillingByOrg(service, [])).size).toBe(0)
  })

  it('reads alert routing only for the organizations asked about', async () => {
    const { error } = await service.from('org_notification_settings').upsert(
      [
        { org_id: orgAId, notification_email: 'a-alerts@example.com' },
        { org_id: orgBId, notification_email: 'b-alerts@example.com' },
      ],
      { onConflict: 'org_id' },
    )
    expect(error).toBeNull()

    const routing = await readAlertRouting(service, [orgAId])
    expect(routing.failures).toEqual([])
    expect([...routing.settingsByOrg.keys()]).toEqual([orgAId])
    expect(routing.settingsByOrg.get(orgAId)?.notificationEmail).toBe('a-alerts@example.com')
    expect([...routing.zoneByOrg.keys()]).toEqual([orgAId])

    const none = await readAlertRouting(service, [])
    expect(none.settingsByOrg.size).toBe(0)
    expect(none.zoneByOrg.size).toBe(0)
  })
})

describe('Azure writes land on one organization', () => {
  it('stores A\'s days and leaves B\'s exactly as they were', async () => {
    await upsertAzureDailyCosts(service, [
      {
        org_id: orgAId,
        subscription_id: seed.subA,
        day: '2026-12-15',
        total_cost: 10,
        currency: 'USD',
        by_service: { Storage: 10 },
      },
      {
        org_id: orgAId,
        subscription_id: seed.subA,
        day: '2026-12-16',
        total_cost: 12.5,
        currency: 'USD',
        by_service: { Storage: 12.5 },
      },
    ])

    const a = await readAzureCostRows(
      service,
      { orgId: orgAId, subscriptionId: seed.subA },
      '2026-12-01',
    )
    expect(a.map((row) => [row.day, Number(row.total_cost)])).toEqual([
      ['2026-12-15', 10],
      ['2026-12-16', 12.5],
    ])

    const b = await readAzureCostRows(
      service,
      { orgId: orgBId, subscriptionId: seed.subB },
      '2026-12-01',
    )
    expect(b.map((row) => [row.day, Number(row.total_cost)])).toEqual([['2026-12-15', 99.99]])
  })

  it('a later pull replaces a restated day instead of adding a second one', async () => {
    await upsertAzureDailyCosts(service, [
      {
        org_id: orgAId,
        subscription_id: seed.subA,
        day: '2026-12-16',
        total_cost: 13.75,
        currency: 'USD',
        by_service: { Storage: 13.75 },
      },
    ])
    const a = await readAzureCostRows(
      service,
      { orgId: orgAId, subscriptionId: seed.subA },
      '2026-12-16',
    )
    expect(a).toHaveLength(1)
    expect(Number(a[0].total_cost)).toBe(13.75)
  })

  it('a read for A\'s org with B\'s subscription returns nothing', async () => {
    // Both halves of the scope are in the filter. Neither alone is enough,
    // and a mismatched pair must not fall back to either.
    const crossed = await readAzureCostRows(
      service,
      { orgId: orgAId, subscriptionId: seed.subB },
      '2026-01-01',
    )
    expect(crossed).toEqual([])
  })

  it('stamps the one connection it names', async () => {
    const before = await azureConnection(azureBId)
    const at = new Date().toISOString()

    await stampAzureConnection(service, azureAId, {
      last_pull_at: at,
      last_pull_status: 'failed',
    })

    const a = await azureConnection(azureAId)
    expect(Date.parse(a.last_pull_at!)).toBe(Date.parse(at))
    expect(a.last_pull_status).toBe('failed')
    // A failed pull does not move last_success_at: it was not in the write.
    expect(a.last_success_at).toBeNull()
    expect(await azureConnection(azureBId)).toEqual(before)
  })

  it('stamps the tips and alert ledgers through the same narrow write', async () => {
    const at = new Date().toISOString()
    await stampAzureConnection(service, azureAId, {
      advisor_checked_at: at,
      advisor_status: 'ok',
      budget_alerted_for_month: '2026-12-01',
    })
    const a = await azureConnection(azureAId)
    expect(a.advisor_status).toBe('ok')
    expect(a.budget_alerted_for_month).toBe('2026-12-01')
    expect((await azureConnection(azureBId)).advisor_status).toBeNull()
  })

  it('replacing A\'s savings tips removes A\'s stale ones and none of B\'s', async () => {
    const tip = (id: string) => ({
      id,
      impact: 'High' as const,
      problem: 'A virtual machine is mostly idle.',
      solution: 'Make it smaller or turn it off.',
      resourceName: 'test-vm',
      resourceType: 'Microsoft.Compute/virtualMachines',
      savingsAmount: 12,
      annualSavingsAmount: 144,
      savingsCurrency: 'USD',
    })
    const first = '2026-12-16T06:00:00.000Z'
    const second = '2026-12-17T06:00:00.000Z'

    // Yesterday both orgs were told the same two things, at the same moment.
    await replaceAzureRecommendations(
      service,
      { orgId: orgAId, subscriptionId: seed.subA },
      [tip('rec-keep'), tip('rec-gone')],
      first,
    )
    await replaceAzureRecommendations(
      service,
      { orgId: orgBId, subscriptionId: seed.subB },
      [tip('rec-keep'), tip('rec-gone')],
      first,
    )

    // Today Azure lists only one of them for A.
    await replaceAzureRecommendations(
      service,
      { orgId: orgAId, subscriptionId: seed.subA },
      [tip('rec-keep')],
      second,
    )

    const { data: a } = await service
      .from('azure_recommendations')
      .select('recommendation_id')
      .eq('org_id', orgAId)
      .order('recommendation_id')
    expect(a).toEqual([{ recommendation_id: 'rec-keep' }])

    // B's two are older than `second` too. They are still there, because the
    // delete carried A's org and A's subscription.
    const { data: b } = await service
      .from('azure_recommendations')
      .select('recommendation_id')
      .eq('org_id', orgBId)
      .order('recommendation_id')
    expect(b).toEqual([{ recommendation_id: 'rec-gone' }, { recommendation_id: 'rec-keep' }])
  })

  it('an empty answer from Azure clears A\'s tips and still none of B\'s', async () => {
    await replaceAzureRecommendations(
      service,
      { orgId: orgAId, subscriptionId: seed.subA },
      [],
      '2026-12-18T06:00:00.000Z',
    )
    const { data: a } = await service
      .from('azure_recommendations')
      .select('recommendation_id')
      .eq('org_id', orgAId)
    expect(a).toEqual([])
    const { data: b } = await service
      .from('azure_recommendations')
      .select('recommendation_id')
      .eq('org_id', orgBId)
    expect(b).toHaveLength(2)
  })
})

describe('AWS writes land on one organization', () => {
  it('stores A\'s days and leaves B\'s exactly as they were', async () => {
    await upsertAwsDailyCosts(service, [
      {
        org_id: orgAId,
        account_id: seed.accountA,
        day: '2026-12-15',
        total_cost: 3.25,
        currency: 'USD',
        by_service: { 'AWS Lambda': 3.25 },
      },
    ])
    // Twice: the second write of the same day replaces, it does not add.
    await upsertAwsDailyCosts(service, [
      {
        org_id: orgAId,
        account_id: seed.accountA,
        day: '2026-12-15',
        total_cost: 4,
        currency: 'USD',
        by_service: { 'AWS Lambda': 4 },
      },
    ])

    const a = await readAwsCostRows(service, { orgId: orgAId, accountId: seed.accountA }, '2026-12-01')
    expect(a.map((row) => [row.day, Number(row.total_cost)])).toEqual([['2026-12-15', 4]])

    const b = await readAwsCostRows(service, { orgId: orgBId, accountId: seed.accountB }, '2026-12-01')
    expect(b.map((row) => [row.day, Number(row.total_cost)])).toEqual([['2026-12-15', 55.5]])
  })

  it('a read for A\'s org with B\'s account returns nothing', async () => {
    const crossed = await readAwsCostRows(
      service,
      { orgId: orgAId, accountId: seed.accountB },
      '2026-01-01',
    )
    expect(crossed).toEqual([])
  })

  it('stamps the one connection it names', async () => {
    const before = await awsConnection(awsBId)
    const at = new Date().toISOString()

    await stampAwsConnection(service, awsAId, {
      last_pull_at: at,
      last_pull_status: 'ok',
      last_success_at: at,
    })

    const a = await awsConnection(awsAId)
    expect(a.last_pull_status).toBe('ok')
    expect(Date.parse(a.last_success_at!)).toBe(Date.parse(at))
    expect(await awsConnection(awsBId)).toEqual(before)
  })
})

describe('a refused write is an error, never a silent nothing', () => {
  it('a ledger value the table does not allow throws', async () => {
    await expect(
      stampAzureConnection(service, azureAId, {
        last_pull_status: 'partial',
      }),
    ).rejects.toThrow()
    // And A's row still says what it said.
    expect((await azureConnection(azureAId)).last_pull_status).toBe('failed')
  })

  it('a cost row for an organization that does not exist throws', async () => {
    await expect(
      upsertAzureDailyCosts(service, [
        {
          org_id: randomUUID(),
          subscription_id: seed.subA,
          day: '2026-12-15',
          total_cost: 1,
          currency: 'USD',
          by_service: {},
        },
      ]),
    ).rejects.toThrow()
  })
})

describe('the read behind the pull made when a connection is saved', () => {
  // collect-costs/first-pull.ts finds its row by the organization the save
  // resolved from the session, together with the subscription or account.
  // The service role sees every row, so that pair of filters is the whole
  // tenant boundary, and it is proven here against the real tables.
  it('finds A\'s own Azure connection', async () => {
    const row = await readAzureConnectionForFirstPull(service, {
      orgId: orgAId,
      subscriptionId: seed.subA,
    })
    expect(row).toMatchObject({ id: azureAId, org_id: orgAId, subscription_id: seed.subA })
    expect(row).toHaveProperty('last_success_at')
  })

  it('does not find B\'s subscription under A\'s organization, or A\'s under B\'s', async () => {
    // A subscription id pasted from another company's portal must not reach
    // that company's connection, credential or cost rows.
    expect(
      await readAzureConnectionForFirstPull(service, { orgId: orgAId, subscriptionId: seed.subB }),
    ).toBeNull()
    expect(
      await readAzureConnectionForFirstPull(service, { orgId: orgBId, subscriptionId: seed.subA }),
    ).toBeNull()
  })

  it('never carries the ciphertext', async () => {
    const row = await readAzureConnectionForFirstPull(service, {
      orgId: orgAId,
      subscriptionId: seed.subA,
    })
    expect(row).not.toHaveProperty('encrypted_secret')
    expect(JSON.stringify(row)).not.toContain(FAKE_CIPHERTEXT)
  })

  it('finds A\'s own AWS account and not B\'s', async () => {
    const own = await readAwsConnectionForFirstPull(service, {
      orgId: orgAId,
      accountId: seed.accountA,
    })
    expect(own).toMatchObject({ id: awsAId, org_id: orgAId, account_id: seed.accountA })
    expect(own).toHaveProperty('last_success_at')
    expect(
      await readAwsConnectionForFirstPull(service, { orgId: orgAId, accountId: seed.accountB }),
    ).toBeNull()
    expect(
      await readAwsConnectionForFirstPull(service, { orgId: orgBId, accountId: seed.accountA }),
    ).toBeNull()
  })

  it('returns nothing for a subscription nobody connected', async () => {
    expect(
      await readAzureConnectionForFirstPull(service, {
        orgId: orgAId,
        subscriptionId: randomUUID(),
      }),
    ).toBeNull()
  })
})
