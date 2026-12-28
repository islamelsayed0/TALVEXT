import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AZURE_MAX_QUERY_PAGES } from '@/lib/azure/costs'

/**
 * The cost collection job, driven through its own front door with the
 * database layer and the two clouds replaced by fakes.
 *
 * What is real here: the route, the pull steps, the savings tips step, the
 * alert step and the whole Azure HTTP client. What is fake: every database
 * call (src/lib/db/cost-collection.ts is replaced by an in memory stand in),
 * the network (global fetch), the Azure sign in and the three AWS calls.
 *
 * The properties that matter, each of which was a way the old arrangement
 * could go wrong or could go wrong again:
 *   - one organization's failing pull does not stop the next one's;
 *   - the job's heartbeat is stamped whatever the pulls did;
 *   - a pull that failed leaves nothing behind but a 'failed' stamp;
 *   - nothing reaches a cloud for a connection that is not due or not paid.
 */

// Obviously fake material only.
const SECRET = 'test-cron-secret-not-a-real-one'
const NOW = Date.parse('2026-12-17T06:12:00.000Z')
const EARLIER_TODAY = '2026-12-17T00:03:00+00:00'
const YESTERDAY = '2026-12-16T06:20:00+00:00'
const TWO_DAYS_AGO = '2026-12-15T06:20:00+00:00'

const ORG_A = 'aaaaaaaa-0000-4000-8000-00000000000a'
const ORG_B = 'bbbbbbbb-0000-4000-8000-00000000000b'
const ORG_C = 'cccccccc-0000-4000-8000-00000000000c'
const ORG_D = 'dddddddd-0000-4000-8000-00000000000d'
const SUB_A = 'a1111111-aaaa-4111-8111-111111111111'
const SUB_B = 'b1111111-aaaa-4111-8111-111111111111'

type AzureRow = {
  id: string
  org_id: string
  subscription_id: string
  tenant_id: string
  client_id: string
  auth_kind: string
  last_pull_at: string | null
  credential_expires_at: string | null
  credential_alerted_threshold: string | null
  monthly_budget: number | null
  budget_alerted_for_month: string | null
  anomaly_alerted_for_day: string | null
}

type AwsRow = {
  id: string
  org_id: string
  account_id: string
  role_arn: string
  last_pull_at: string | null
  monthly_budget: number | null
  budget_alerted_for_month: string | null
  anomaly_alerted_for_day: string | null
}

function azureRow(org: string, subscription: string, lastPullAt: string | null): AzureRow {
  return {
    id: `azure-row-${subscription}`,
    org_id: org,
    subscription_id: subscription,
    tenant_id: '22222222-aaaa-4222-8222-222222222222',
    client_id: '33333333-aaaa-4333-8333-333333333333',
    auth_kind: 'federated',
    last_pull_at: lastPullAt,
    credential_expires_at: null,
    credential_alerted_threshold: null,
    monthly_budget: null,
    budget_alerted_for_month: null,
    anomaly_alerted_for_day: null,
  }
}

function awsRow(org: string, account: string, lastPullAt: string | null): AwsRow {
  return {
    id: `aws-row-${account}`,
    org_id: org,
    account_id: account,
    role_arn: `arn:aws:iam::${account}:role/talvext-cost-reader`,
    last_pull_at: lastPullAt,
    monthly_budget: null,
    budget_alerted_for_month: null,
    anomaly_alerted_for_day: null,
  }
}

/** A billing row on the one plan that includes cloud costs. */
function business(org: string) {
  return {
    org_id: org,
    plan: 'business',
    status: 'active',
    org_limit: 10,
    monitor_limit: null,
    ai_answers_included: 300,
    ai_addon: false,
    cancel_at_period_end: false,
    clickwrap_accepted_at: null,
    clickwrap_terms_version: null,
    current_period_end: null,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    created_at: YESTERDAY,
    updated_at: YESTERDAY,
  }
}

const h = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  layer: {
    listAzureConnectionsForCollection: vi.fn(),
    listAwsConnectionsForCollection: vi.fn(),
    readBillingByOrg: vi.fn(),
    readPlanGrantsByOrg: vi.fn(),
    readAlertRouting: vi.fn(),
    upsertAzureDailyCosts: vi.fn(),
    stampAzureConnection: vi.fn(),
    replaceAzureRecommendations: vi.fn(),
    readAzureCostRows: vi.fn(),
    upsertAwsDailyCosts: vi.fn(),
    stampAwsConnection: vi.fn(),
    readAwsCostRows: vi.fn(),
    stampCostCollectionHeartbeat: vi.fn(),
  },
  acquireConnectionToken: vi.fn(),
  mintFederationAssertion: vi.fn(),
  assumeRoleWithWebIdentity: vi.fn(),
  pullAwsDailyCostEntries: vi.fn(),
  recoverBilling: vi.fn(),
}))

vi.mock('@/lib/db/admin', () => ({ createAdminClient: h.createAdminClient }))
vi.mock('@/lib/db/cost-collection', () => h.layer)
vi.mock('@/lib/azure/connection-token', () => ({
  acquireConnectionToken: h.acquireConnectionToken,
}))
vi.mock('@/lib/azure/workload-identity', () => ({
  mintFederationAssertion: h.mintFederationAssertion,
}))
vi.mock('@/lib/aws/sts', () => ({ assumeRoleWithWebIdentity: h.assumeRoleWithWebIdentity }))
vi.mock('@/lib/aws/cost-explorer', () => ({ pullAwsDailyCostEntries: h.pullAwsDailyCostEntries }))
// The step that rides the end of the run (migration 036). Its own behavior
// is held by tests/billing-recovery.test.ts; here it is a spy, so these
// tests can say when the route calls it and with how much room. The
// arithmetic that turns the room into a limit stays the real one.
vi.mock('@/app/api/cron/collect-costs/billing-recovery', async (importActual) => ({
  ...(await importActual<typeof import('@/app/api/cron/collect-costs/billing-recovery')>()),
  recoverBilling: h.recoverBilling,
}))

/** The stand in for the database, rebuilt for every test. */
let db: {
  azure: AzureRow[]
  aws: AwsRow[]
  paidOrgs: string[]
  /** Organizations the operator gave a plan with the price waived
   * (migration 033), by the plan given. None of them has a billing row
   * unless it is also in paidOrgs. */
  grantedOrgs: Record<string, 'basic' | 'pro' | 'business'>
  azureCostWrites: Array<{ org_id: string; subscription_id: string; day: string; total_cost: number }>
  awsCostWrites: Array<{ org_id: string; account_id: string; day: string; total_cost: number }>
  azureStamps: Array<{ id: string; columns: Record<string, unknown> }>
  awsStamps: Array<{ id: string; columns: Record<string, unknown> }>
  heartbeats: Array<{ ranAt: string; stepFailures: number; durationMs: number }>
}

/** What each Azure subscription answers. A number is that many pages, every
 * one but the last naming a next page; a status is a refusal. */
let azureAnswers: Record<string, { pages: number } | { status: number }>
let fetchMock: ReturnType<typeof vi.fn>

const ADMIN = { marker: 'the service role client' }

function costPage(subscription: string, index: number, last: boolean) {
  return {
    properties: {
      columns: [
        { name: 'Cost', type: 'Number' },
        { name: 'UsageDate', type: 'Number' },
        { name: 'ServiceName', type: 'String' },
        { name: 'Currency', type: 'String' },
      ],
      rows: [[10, 20261216, `Service ${index}`, 'USD']],
      ...(last
        ? {}
        : {
            nextLink: `https://management.azure.com/subscriptions/${subscription}/providers/Microsoft.CostManagement/query?page=${index + 2}`,
          }),
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.stubEnv('CRON_SECRET', SECRET)
  // The route keeps its rate limit windows in module state, as it does in
  // production. A fresh module per test keeps one test's calls out of the
  // next test's window.
  vi.resetModules()

  db = {
    azure: [],
    aws: [],
    paidOrgs: [ORG_A, ORG_B, ORG_C, ORG_D],
    grantedOrgs: {},
    azureCostWrites: [],
    awsCostWrites: [],
    azureStamps: [],
    awsStamps: [],
    heartbeats: [],
  }
  azureAnswers = {}

  for (const fn of [
    h.createAdminClient,
    ...Object.values(h.layer),
    h.acquireConnectionToken,
    h.mintFederationAssertion,
    h.assumeRoleWithWebIdentity,
    h.pullAwsDailyCostEntries,
    h.recoverBilling,
  ]) {
    fn.mockReset()
  }
  // Nothing owed, unless a test says otherwise.
  h.recoverBilling.mockResolvedValue({ owed: 0, done: 0, failed: 0 })

  h.createAdminClient.mockReturnValue(ADMIN)
  h.layer.listAzureConnectionsForCollection.mockImplementation(async () => db.azure)
  h.layer.listAwsConnectionsForCollection.mockImplementation(async () => db.aws)
  h.layer.readBillingByOrg.mockImplementation(
    async (_db: unknown, orgIds: string[]) =>
      new Map(
        orgIds.filter((id) => db.paidOrgs.includes(id)).map((id) => [id, business(id)]),
      ),
  )
  h.layer.readPlanGrantsByOrg.mockImplementation(
    async (_db: unknown, orgIds: string[]) =>
      new Map(
        orgIds
          .filter((id) => id in db.grantedOrgs)
          .map((id) => [
            id,
            {
              id: `grant-${id}`,
              org_id: id,
              plan: db.grantedOrgs[id],
              reason: 'A school, approved by hand',
              granted_by: 'Talvext operator',
              include_managed_ai: false,
              granted_at: YESTERDAY,
              ends_at: null,
              revoked_at: null,
              revoked_by: null,
              revoke_reason: null,
            },
          ]),
      ),
  )
  // Nowhere to send an alert, for every org: the alert step is skipped and
  // these tests stay about the pulls.
  h.layer.readAlertRouting.mockImplementation(async () => ({
    settingsByOrg: new Map(),
    zoneByOrg: new Map(),
    failures: [],
  }))
  h.layer.upsertAzureDailyCosts.mockImplementation(
    async (_db: unknown, rows: typeof db.azureCostWrites) => {
      db.azureCostWrites.push(...rows)
    },
  )
  h.layer.stampAzureConnection.mockImplementation(
    async (_db: unknown, id: string, columns: Record<string, unknown>) => {
      db.azureStamps.push({ id, columns })
    },
  )
  h.layer.replaceAzureRecommendations.mockResolvedValue(undefined)
  h.layer.readAzureCostRows.mockResolvedValue([])
  h.layer.upsertAwsDailyCosts.mockImplementation(
    async (_db: unknown, rows: typeof db.awsCostWrites) => {
      db.awsCostWrites.push(...rows)
    },
  )
  h.layer.stampAwsConnection.mockImplementation(
    async (_db: unknown, id: string, columns: Record<string, unknown>) => {
      db.awsStamps.push({ id, columns })
    },
  )
  h.layer.readAwsCostRows.mockResolvedValue([])
  h.layer.stampCostCollectionHeartbeat.mockImplementation(
    async (_db: unknown, run: (typeof db.heartbeats)[number]) => {
      db.heartbeats.push(run)
    },
  )

  h.acquireConnectionToken.mockImplementation(
    async (connection: { subscription_id: string }) => `FAKE-TOKEN-${connection.subscription_id}`,
  )
  h.mintFederationAssertion.mockImplementation(async (org: string) => `fake-assertion-${org}`)
  h.assumeRoleWithWebIdentity.mockResolvedValue({
    accessKeyId: 'ASIAFAKEFAKEFAKEFAKE', // gitleaks:allow
    secretAccessKey: 'FAKEsecretFAKEsecretFAKEsecret/+FAKE1234', // gitleaks:allow
    sessionToken: 'FAKEsessionTOKEN/+FAKEsessionTOKEN==', // gitleaks:allow
  })
  h.pullAwsDailyCostEntries.mockResolvedValue([
    { day: '2026-12-16', cost: 7, currency: 'USD', service: 'AWS Lambda' },
  ])

  // Azure, as the real client sees it. Cost queries are answered per
  // subscription; the savings tips request is answered with none.
  const served = new Map<string, number>()
  fetchMock = vi.fn(async (input: unknown) => {
    const url = String(input)
    const subscription = /\/subscriptions\/([^/]+)\//.exec(url)?.[1] ?? ''
    if (url.includes('Microsoft.Advisor/recommendations')) return Response.json({ value: [] })
    if (!url.includes('Microsoft.CostManagement/query')) {
      throw new Error(`unexpected request in a test: ${new URL(url).pathname}`)
    }
    const answer = azureAnswers[subscription] ?? { pages: 1 }
    if ('status' in answer) return new Response('', { status: answer.status })
    const index = served.get(subscription) ?? 0
    served.set(subscription, index + 1)
    if (index >= answer.pages) throw new Error('asked for a page past the last one')
    return Response.json(costPage(subscription, index, index === answer.pages - 1))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function run(method: 'GET' | 'POST' = 'POST', headers: Record<string, string> = {}) {
  const route = await import('@/app/api/cron/collect-costs/route')
  const response = await route[method](
    new Request('https://talvext.example/api/cron/collect-costs', {
      method,
      headers: { authorization: `Bearer ${SECRET}`, ...headers },
    }),
  )
  return { status: response.status, body: (await response.json()) as Record<string, unknown> }
}

/** How many requests reached Azure's cost API for one subscription. */
function costRequests(subscription: string): number {
  return fetchMock.mock.calls.filter((call) => {
    const url = String(call[0])
    return url.includes(subscription) && url.includes('Microsoft.CostManagement/query')
  }).length
}

describe('the front door', () => {
  it('refuses a call with no token, and opens no client and reaches no cloud', async () => {
    const route = await import('@/app/api/cron/collect-costs/route')
    for (const method of ['GET', 'POST'] as const) {
      const response = await route[method](
        new Request('https://talvext.example/api/cron/collect-costs', { method }),
      )
      expect(response.status).toBe(401)
    }
    expect(h.createAdminClient).not.toHaveBeenCalled()
    for (const fn of Object.values(h.layer)) expect(fn).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('refuses a wrong token the same way', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, null)]
    const { status } = await run('POST', { authorization: 'Bearer not-the-secret' })
    expect(status).toBe(401)
    expect(h.createAdminClient).not.toHaveBeenCalled()
    expect(db.heartbeats).toEqual([])
  })

  it('runs on GET, which is what the daily schedule sends', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    const { status, body } = await run('GET')
    expect(status).toBe(200)
    expect(body.azure).toMatchObject({ due: 1, pulled: 1, failed: 0 })
    expect(db.heartbeats).toHaveLength(1)
  })

  it('hands every database call the service role client and nothing else', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, null)]
    db.aws = [awsRow(ORG_C, '111111111111', null)]
    await run()
    for (const fn of Object.values(h.layer)) {
      for (const call of fn.mock.calls) expect(call[0]).toBe(ADMIN)
    }
  })
})

describe('one organization failing does not stop the next', () => {
  it('Azure: a refused sign in for the first leaves the second pulled and stored', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, TWO_DAYS_AGO), azureRow(ORG_B, SUB_B, YESTERDAY)]
    h.acquireConnectionToken.mockImplementation(async (connection: { org_id: string }) => {
      if (connection.org_id === ORG_A) throw new Error('refused')
      return 'FAKE-TOKEN-B'
    })

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.azure).toMatchObject({ due: 2, pulled: 1, failed: 1 })
    // A reached no cost API and wrote no cost row.
    expect(costRequests(SUB_A)).toBe(0)
    expect(db.azureCostWrites.every((row) => row.org_id === ORG_B)).toBe(true)
    expect(db.azureCostWrites).toHaveLength(1)
    // Each is stamped on its own row with its own outcome.
    expect(db.azureStamps.find((s) => s.id === `azure-row-${SUB_A}`)?.columns).toMatchObject({
      last_pull_status: 'failed',
    })
    expect(
      db.azureStamps.find(
        (s) => s.id === `azure-row-${SUB_B}` && 'last_pull_status' in s.columns,
      )?.columns,
    ).toMatchObject({ last_pull_status: 'ok' })
  })

  it('Azure: an answer one page past the bound writes nothing for that organization, and the next is untouched by it', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, TWO_DAYS_AGO), azureRow(ORG_B, SUB_B, YESTERDAY)]
    azureAnswers[SUB_A] = { pages: AZURE_MAX_QUERY_PAGES + 1 }
    azureAnswers[SUB_B] = { pages: AZURE_MAX_QUERY_PAGES }

    const { body } = await run()

    expect(body.azure).toMatchObject({ due: 2, pulled: 1, failed: 1 })
    // A: read to the bound, refused whole. Not one of its rows was stored.
    expect(costRequests(SUB_A)).toBe(AZURE_MAX_QUERY_PAGES)
    expect(db.azureCostWrites.filter((row) => row.org_id === ORG_A)).toEqual([])
    const stampA = db.azureStamps.filter((s) => s.id === `azure-row-${SUB_A}`)
    expect(stampA).toHaveLength(1)
    expect(stampA[0].columns).toEqual({
      last_pull_at: new Date(NOW).toISOString(),
      last_pull_status: 'failed',
    })
    // B: exactly the bound, complete, stored with every page counted.
    expect(costRequests(SUB_B)).toBe(AZURE_MAX_QUERY_PAGES)
    expect(db.azureCostWrites).toEqual([
      expect.objectContaining({
        org_id: ORG_B,
        subscription_id: SUB_B,
        day: '2026-12-16',
        total_cost: 10 * AZURE_MAX_QUERY_PAGES,
      }),
    ])
    expect(db.heartbeats).toHaveLength(1)
  })

  it('AWS: a refused role for the first leaves the second pulled and stored', async () => {
    db.aws = [awsRow(ORG_C, '111111111111', TWO_DAYS_AGO), awsRow(ORG_D, '222222222222', YESTERDAY)]
    h.assumeRoleWithWebIdentity.mockImplementation(async (args: { roleArn: string }) => {
      if (args.roleArn.includes('111111111111')) throw new Error('refused')
      return { accessKeyId: 'ASIAFAKE', secretAccessKey: 'FAKE', sessionToken: 'FAKE' } // gitleaks:allow
    })

    const { body } = await run()

    expect(body.aws).toMatchObject({ due: 2, pulled: 1, failed: 1 })
    expect(db.awsCostWrites).toEqual([
      expect.objectContaining({ org_id: ORG_D, account_id: '222222222222' }),
    ])
    expect(db.awsStamps.find((s) => s.id === 'aws-row-111111111111')?.columns).toMatchObject({
      last_pull_status: 'failed',
    })
    expect(db.awsStamps.find((s) => s.id === 'aws-row-222222222222')?.columns).toMatchObject({
      last_pull_status: 'ok',
    })
  })

  it('a failing Azure organization does not stop an AWS one, or the reverse', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, TWO_DAYS_AGO)]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    azureAnswers[SUB_A] = { status: 403 }

    const { body } = await run()

    expect(body.azure).toMatchObject({ due: 1, pulled: 0, failed: 1 })
    expect(body.aws).toMatchObject({ due: 1, pulled: 1, failed: 0 })
    expect(db.awsCostWrites).toHaveLength(1)
  })

  it('the identity token for a pull is minted for the organization that owns the row', async () => {
    db.aws = [awsRow(ORG_C, '111111111111', null), awsRow(ORG_D, '222222222222', null)]
    await run()
    expect(h.mintFederationAssertion.mock.calls.map((call) => call[0]).sort()).toEqual([
      ORG_C,
      ORG_D,
    ])
    const exchanged = h.assumeRoleWithWebIdentity.mock.calls.map(
      (call) => call[0] as { roleArn: string; webIdentityToken: string },
    )
    for (const { roleArn, webIdentityToken } of exchanged) {
      const owner = roleArn.includes('111111111111') ? ORG_C : ORG_D
      expect(webIdentityToken).toBe(`fake-assertion-${owner}`)
    }
  })
})

describe('the cost heartbeat', () => {
  it('is stamped once after a clean run, as a success', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    const { body } = await run()
    expect(body.failures).toBe(0)
    expect(db.heartbeats).toEqual([
      { ranAt: new Date(NOW).toISOString(), stepFailures: 0, durationMs: 0 },
    ])
  })

  it('is stamped even when a pull fails', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    azureAnswers[SUB_A] = { status: 500 }
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.azure).toMatchObject({ pulled: 0, failed: 1 })
    expect(db.heartbeats).toHaveLength(1)
  })

  it('is stamped when every pull on both clouds fails', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY), azureRow(ORG_B, SUB_B, YESTERDAY)]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    h.acquireConnectionToken.mockRejectedValue(new Error('refused'))
    h.mintFederationAssertion.mockRejectedValue(new Error('no identity here'))

    const { body } = await run()

    expect(body.azure).toMatchObject({ pulled: 0, failed: 2 })
    expect(body.aws).toMatchObject({ pulled: 0, failed: 1 })
    expect(db.heartbeats).toHaveLength(1)
    // A tenant's refusal is that tenant's stale numbers. It is not a failed
    // step of the platform's job, so the job still counts as a clean run.
    expect(db.heartbeats[0].stepFailures).toBe(0)
  })

  it('is stamped on a run with nothing due, which is most runs of an extra schedule', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, EARLIER_TODAY)]
    db.aws = [awsRow(ORG_C, '111111111111', EARLIER_TODAY)]
    const { body } = await run()
    expect(body.azure).toMatchObject({ due: 0, pulled: 0, failed: 0 })
    expect(body.aws).toMatchObject({ due: 0, pulled: 0, failed: 0 })
    expect(db.heartbeats).toHaveLength(1)
  })

  it('records a failed step, and still stamps, when a list cannot be read', async () => {
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    h.layer.listAzureConnectionsForCollection.mockRejectedValue(new Error('database said no'))

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.failures).toBe(1)
    // The other cloud is still collected.
    expect(body.aws).toMatchObject({ due: 1, pulled: 1 })
    expect(db.heartbeats).toHaveLength(1)
    expect(db.heartbeats[0].stepFailures).toBe(1)
  })

  it('pulls nothing, and still stamps, when the plans cannot be read', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    h.layer.readBillingByOrg.mockRejectedValue(new Error('database said no'))

    const { body } = await run()

    // Guessing an entitlement would spend a customer's quota on the guess.
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.acquireConnectionToken).not.toHaveBeenCalled()
    expect(h.assumeRoleWithWebIdentity).not.toHaveBeenCalled()
    expect(body.failures).toBe(1)
    expect(db.heartbeats).toHaveLength(1)
    expect(db.heartbeats[0].stepFailures).toBe(1)
  })

  it('a heartbeat write that fails does not fail the run or undo a pull', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    h.layer.stampCostCollectionHeartbeat.mockRejectedValue(new Error('database said no'))
    const { status, body } = await run()
    expect(status).toBe(200)
    expect(body.azure).toMatchObject({ pulled: 1 })
    expect(db.azureCostWrites).toHaveLength(1)
  })
})

describe('what a run leaves alone', () => {
  it('a connection already attempted today is not asked again, whatever the attempt did', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, EARLIER_TODAY)]
    db.aws = [awsRow(ORG_C, '111111111111', EARLIER_TODAY)]
    await run()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.acquireConnectionToken).not.toHaveBeenCalled()
    expect(h.mintFederationAssertion).not.toHaveBeenCalled()
    expect(h.pullAwsDailyCostEntries).not.toHaveBeenCalled()
    expect(db.azureStamps).toEqual([])
    expect(db.awsStamps).toEqual([])
  })

  it('a second run on the same day asks no cloud a second time', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    // The stand in list reflects the stamp, as the real table would.
    h.layer.stampAzureConnection.mockImplementation(
      async (_db: unknown, id: string, columns: Record<string, unknown>) => {
        db.azureStamps.push({ id, columns })
        const row = db.azure.find((r) => r.id === id)
        if (row && typeof columns.last_pull_at === 'string') row.last_pull_at = columns.last_pull_at
      },
    )
    await run()
    expect(costRequests(SUB_A)).toBe(1)
    vi.setSystemTime(NOW + 60 * 60 * 1000)
    const second = await run()
    expect(second.body.azure).toMatchObject({ due: 0 })
    expect(costRequests(SUB_A)).toBe(1)
    expect(db.heartbeats).toHaveLength(2)
  })

  it('an organization whose plan does not include cloud costs reaches no cloud and is not stamped', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, null), azureRow(ORG_B, SUB_B, null)]
    db.aws = [awsRow(ORG_C, '111111111111', null)]
    db.paidOrgs = [ORG_B]

    const { body } = await run()

    expect(body.azure).toMatchObject({ due: 1, pulled: 1 })
    expect(body.aws).toMatchObject({ due: 0 })
    expect(costRequests(SUB_A)).toBe(0)
    expect(h.mintFederationAssertion).not.toHaveBeenCalled()
    expect(db.azureStamps.some((s) => s.id === `azure-row-${SUB_A}`)).toBe(false)
    expect(db.awsStamps).toEqual([])
  })

  it('a waived Business plan is collected like a paid one, with no billing row at all', async () => {
    // Migration 033: the plan a grant gives is the plan. An organization the
    // operator waived has never touched Stripe, so it has no billing row,
    // and the gate must still open for it.
    db.azure = [azureRow(ORG_A, SUB_A, null), azureRow(ORG_B, SUB_B, null)]
    db.paidOrgs = []
    db.grantedOrgs = { [ORG_A]: 'business', [ORG_B]: 'pro' }

    const { body } = await run()

    // Business carries cloud costs. A waived Pro does not, exactly as a paid
    // Pro does not, so it reaches no cloud.
    expect(body.azure).toMatchObject({ due: 1, pulled: 1 })
    expect(costRequests(SUB_A)).toBeGreaterThan(0)
    expect(costRequests(SUB_B)).toBe(0)
  })

  it('pulls nothing when the grants cannot be read, the same as the plans', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    h.layer.readPlanGrantsByOrg.mockRejectedValue(new Error('database said no'))

    const { body } = await run()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(h.acquireConnectionToken).not.toHaveBeenCalled()
    expect(body.failures).toBe(1)
    expect(db.heartbeats).toHaveLength(1)
  })

  it('a connection removed mid run is neither counted as failed nor stamped', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, null)]
    h.acquireConnectionToken.mockResolvedValue(null)
    const { body } = await run()
    expect(body.azure).toMatchObject({ due: 1, pulled: 0, failed: 0 })
    expect(db.azureStamps).toEqual([])
  })
})

describe('a run that is out of time', () => {
  it('stops starting pulls, leaves the rest due and unstamped, and still stamps the heartbeat', async () => {
    db.azure = [
      azureRow(ORG_A, SUB_A, TWO_DAYS_AGO),
      azureRow(ORG_B, SUB_B, YESTERDAY),
    ]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    // The first sign in takes forty seconds of the clock.
    h.acquireConnectionToken.mockImplementation(
      async (connection: { subscription_id: string }) => {
        vi.setSystemTime(Date.now() + 40_000)
        return `FAKE-TOKEN-${connection.subscription_id}`
      },
    )

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.deferred).toBe(2)
    expect(body.azure).toMatchObject({ due: 1, pulled: 1 })
    expect(body.aws).toMatchObject({ due: 0 })
    // Not attempted, so not stamped: still due for the next run.
    expect(costRequests(SUB_B)).toBe(0)
    expect(db.azureStamps.some((s) => s.id === `azure-row-${SUB_B}`)).toBe(false)
    expect(db.awsStamps).toEqual([])
    expect(h.pullAwsDailyCostEntries).not.toHaveBeenCalled()
    expect(db.heartbeats).toHaveLength(1)
    expect(db.heartbeats[0].durationMs).toBeGreaterThanOrEqual(40_000)
  })

  it('works the list oldest attempt first, never attempted before all, across both clouds', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY), azureRow(ORG_B, SUB_B, null)]
    db.aws = [awsRow(ORG_C, '111111111111', TWO_DAYS_AGO)]
    const order: string[] = []
    h.acquireConnectionToken.mockImplementation(
      async (connection: { subscription_id: string }) => {
        order.push(connection.subscription_id)
        return 'FAKE-TOKEN'
      },
    )
    h.mintFederationAssertion.mockImplementation(async (org: string) => {
      order.push(org)
      return 'fake-assertion'
    })

    await run()

    expect(order).toEqual([SUB_B, ORG_C, SUB_A])
  })
})

describe('the subscription cancels still owed to Stripe', () => {
  it('are asked about on every authorized run, with the service role client', async () => {
    await run()
    expect(h.recoverBilling).toHaveBeenCalledTimes(1)
    expect(h.recoverBilling.mock.calls[0][0]).toBe(ADMIN)
  })

  it('are asked about AFTER the heartbeat is stamped, so a slow Stripe cannot cost the stamp', async () => {
    const order: string[] = []
    h.layer.stampCostCollectionHeartbeat.mockImplementation(async () => {
      order.push('heartbeat')
    })
    h.recoverBilling.mockImplementation(async () => {
      order.push('cancels')
      return { owed: 0, done: 0, failed: 0 }
    })
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]

    await run()

    expect(order).toEqual(['heartbeat', 'cancels'])
  })

  it('are still asked about when the heartbeat could not be stamped', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    h.layer.stampCostCollectionHeartbeat.mockRejectedValue(new Error('connection lost'))
    const { status } = await run()
    expect(status).toBe(200)
    expect(h.recoverBilling).toHaveBeenCalledTimes(1)
  })

  it('are never asked about without the bearer token', async () => {
    const route = await import('@/app/api/cron/collect-costs/route')
    const response = await route.POST(
      new Request('https://talvext.example/api/cron/collect-costs', { method: 'POST' }),
    )
    expect(response.status).toBe(401)
    expect(h.recoverBilling).not.toHaveBeenCalled()
  })

  it('get the full allowance on a run with time to spare', async () => {
    await run()
    expect(h.recoverBilling.mock.calls[0][1]).toEqual({ limit: 4 })
  })

  it('get fewer asks, down to none, as the pulls use the run up', async () => {
    const { cancelLimitFor, CANCEL_RETRY_LIMIT, CANCEL_ATTEMPT_TIMEOUT_MS } = await import(
      '@/app/api/cron/collect-costs/billing-recovery'
    )
    expect(cancelLimitFor(60_000)).toBe(CANCEL_RETRY_LIMIT)
    expect(cancelLimitFor(CANCEL_ATTEMPT_TIMEOUT_MS * 2 + 1)).toBe(2)
    expect(cancelLimitFor(CANCEL_ATTEMPT_TIMEOUT_MS - 1)).toBe(0)
    expect(cancelLimitFor(-5_000)).toBe(0)

    // A run whose pulls took forty five seconds of the sixty: nine left
    // after the reserve, which is room for two asks of four seconds.
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    h.acquireConnectionToken.mockImplementation(async () => {
      vi.setSystemTime(NOW + 45_000)
      return 'FAKE-TOKEN'
    })
    await run()
    expect(h.recoverBilling.mock.calls[0][1]).toEqual({ limit: 2 })
  })

  it('their counts are in the answer and the log, and nothing else about them is', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)))
    h.recoverBilling.mockResolvedValue({ owed: 3, done: 2, failed: 1 })

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.cancellations).toEqual({ owed: 3, done: 2, failed: 1 })
    // A cancel that failed is that step's own report. It is not a failed
    // step of the cost run.
    expect(body.failures).toBe(0)
    const complete = lines.map((l) => JSON.parse(l)).find((l) => l.event === 'cron.costs.complete')
    expect(complete.outcome).toBe('ok')
    expect(complete.detail).toMatchObject({ cancels_owed: 3, cancels_done: 2, cancels_failed: 1 })
  })

  it('a table that could not be read answers null and does not fail the run', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)))
    h.recoverBilling.mockResolvedValue(null)
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]

    const { status, body } = await run()

    expect(status).toBe(200)
    expect(body.cancellations).toBeNull()
    expect(db.azureCostWrites.length).toBeGreaterThan(0)
    expect(db.heartbeats).toHaveLength(1)
    const complete = lines.map((l) => JSON.parse(l)).find((l) => l.event === 'cron.costs.complete')
    expect(Object.keys(complete.detail)).not.toContain('cancels_owed')
  })
})

describe('what the run says about itself', () => {
  it('answers with counts only: no organization, subscription or account', async () => {
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY)]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    const { body } = await run()
    expect(Object.keys(body).sort()).toEqual([
      'aws',
      'azure',
      'cancellations',
      'deferred',
      'failures',
    ])
    expect(body.cancellations).toEqual({ owed: 0, done: 0, failed: 0 })
    const text = JSON.stringify(body)
    for (const identifier of [ORG_A, ORG_C, SUB_A, '111111111111']) {
      expect(text).not.toContain(identifier)
    }
  })

  it('logs counts and error names, never an identifier or a token', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => void lines.push(String(line)))
    vi.spyOn(console, 'error').mockImplementation((line: unknown) => void lines.push(String(line)))
    db.azure = [azureRow(ORG_A, SUB_A, YESTERDAY), azureRow(ORG_B, SUB_B, YESTERDAY)]
    db.aws = [awsRow(ORG_C, '111111111111', YESTERDAY)]
    azureAnswers[SUB_A] = { pages: AZURE_MAX_QUERY_PAGES + 1 }
    h.assumeRoleWithWebIdentity.mockRejectedValue(new Error('refused'))

    await run()

    const logged = lines.join('\n')
    expect(logged).toContain('cron.costs.complete')
    expect(logged).toContain('azure.pull.failed')
    expect(logged).toContain('aws.pull.failed')
    for (const identifier of [ORG_A, ORG_B, ORG_C, SUB_A, SUB_B, '111111111111', 'FAKE-TOKEN']) {
      expect(logged).not.toContain(identifier)
    }
  })
})
