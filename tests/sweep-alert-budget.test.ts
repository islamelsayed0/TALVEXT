import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The monitoring sweep against channels that do not answer.
 *
 * The sweep used to wait for each alert where the incident was written, one
 * monitor at a time and one channel after another. With Slack slow, a dozen
 * incidents used the route's whole sixty seconds, and what came after them
 * never ran: the remaining monitors, the certificate ledger, the pruning,
 * the rollups and the heartbeat stamp that says the sweep is alive.
 *
 * This file runs the real route handler with the database, the checker and
 * the three senders replaced, on fake timers, and asks one thing in several
 * ways: whatever the channels do, is the database work done on time and is
 * the heartbeat stamped inside the route's limit.
 *
 * Time here is the fake clock. A check takes CHECK_MS, a database call takes
 * none, and a channel takes whatever each test says.
 */

const CHECK_MS = 2_000

type Filter = [string, ...unknown[]]
type Call = {
  table: string
  op: 'select' | 'insert' | 'update' | 'delete' | 'rpc'
  payload: unknown
  filters: Filter[]
  /** Fake milliseconds since the sweep began. */
  at: number
}

const state = vi.hoisted(() => ({
  calls: [] as unknown[],
  respond: (() => null) as (call: unknown) => unknown,
  checkMs: 0,
  email: (() => Promise.resolve()) as () => Promise<void>,
  discord: (() => Promise.resolve({ ok: true })) as () => Promise<unknown>,
  slack: (() => Promise.resolve({ ok: true })) as () => Promise<unknown>,
  digestEmail: (() => Promise.resolve({ ok: true })) as () => Promise<unknown>,
  sent: { email: 0, discord: 0, slack: 0, digestEmail: 0 },
  compose: (() => null) as () => unknown,
}))

/**
 * A stand in for the service role client. Every call is recorded with the
 * fake time it resolved at, and answered by the test's `respond`. It filters
 * nothing itself: the answers below read the recorded filters.
 */
vi.mock('@/lib/db/admin', () => ({
  createAdminClient: () => {
    const builder = (table: string) => {
      const call = {
        table,
        op: 'select',
        payload: null as unknown,
        filters: [] as Filter[],
        at: 0,
      }
      const settle = () => {
        call.at = Date.now()
        state.calls.push(call)
        return { data: state.respond(call), error: null }
      }
      const q: Record<string, unknown> = {}
      const filter =
        (name: string) =>
        (...args: unknown[]) => {
          call.filters.push([name, ...args])
          return q
        }
      for (const name of ['eq', 'in', 'not', 'is', 'lt', 'lte', 'gt', 'order', 'limit']) {
        q[name] = filter(name)
      }
      // After a write, select() only asks for the row back.
      q.select = () => q
      for (const op of ['insert', 'update', 'delete'] as const) {
        q[op] = (payload: unknown) => {
          call.op = op
          call.payload = payload ?? null
          return q
        }
      }
      q.single = async () => {
        const result = settle()
        const data = Array.isArray(result.data) ? result.data[0] : result.data
        return { data, error: null }
      }
      q.maybeSingle = async () => {
        call.filters.push(['maybeSingle'])
        const result = settle()
        const data = Array.isArray(result.data) ? (result.data[0] ?? null) : result.data
        return { data, error: null }
      }
      q.then = (resolve: (v: unknown) => unknown) => resolve(settle())
      return q
    }
    return {
      from: builder,
      rpc: async (name: string, args: unknown) => {
        const call = { table: name, op: 'rpc', payload: args, filters: [], at: Date.now() }
        state.calls.push(call)
        return { data: null, error: null }
      },
    }
  },
}))

vi.mock('@/lib/monitoring/check', () => ({
  runMonitorCheck: () =>
    new Promise((resolve) =>
      setTimeout(
        () =>
          resolve({
            status: 'down',
            responseTimeMs: null,
            errorMessage: 'timed out',
            certExpiresAt: null,
          }),
        state.checkMs,
      ),
    ),
}))

vi.mock('@/lib/notifications/email', async (original) => ({
  ...(await original<typeof import('@/lib/notifications/email')>()),
  sendAlertEmail: () => {
    state.sent.email++
    return state.email()
  },
  sendAlertEmailResult: () => {
    state.sent.digestEmail++
    return state.digestEmail()
  },
}))
vi.mock('@/lib/notifications/discord', async (original) => ({
  ...(await original<typeof import('@/lib/notifications/discord')>()),
  postDiscordWebhook: () => {
    state.sent.discord++
    return state.discord()
  },
}))
vi.mock('@/lib/notifications/slack', async (original) => ({
  ...(await original<typeof import('@/lib/notifications/slack')>()),
  postSlackWebhook: () => {
    state.sent.slack++
    return state.slack()
  },
}))

// The digest is entitled and has something to say whenever a test turns it
// on; what it would say is not what is under test here.
vi.mock('@/lib/billing/entitlements', () => ({
  resolveEntitlements: () => ({ dailyDigest: true }),
}))
vi.mock('@/lib/db/plan-grants', () => ({ readOpenGrantsByOrg: async () => new Map() }))
vi.mock('@/lib/notifications/digest', async (original) => ({
  ...(await original<typeof import('@/lib/notifications/digest')>()),
  composeDigest: () => state.compose(),
}))

// logError with report: true posts to the operator channel. Not here.
vi.mock('@/lib/ops/report', () => ({ reportOpsError: async () => {} }))

import { maxDuration, POST } from '@/app/api/cron/check-monitors/route'
import { CHANNEL_TIMEOUT_MS } from '@/lib/notifications/dispatch'

const ROUTE_LIMIT_MS = maxDuration * 1000
const START = Date.parse('2026-12-27T12:00:00.000Z')

const never = <T,>() => new Promise<T>(() => {})
const after = <T,>(ms: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))

/** Monitors already one failure in, so this sweep's failure opens an incident. */
function failingMonitors(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `mon-${i + 1}`,
    org_id: 'org-1',
    name: `Monitor ${i + 1}`,
    url: `http://m${i + 1}.example.com/`,
    interval_seconds: 300,
    last_checked_at: null,
    failing_since: '2026-12-27T11:55:00.000Z',
    cert_expires_at: null,
    cert_alerted_threshold: null,
    suppress_until: null,
    suppress_set_at: null,
  }))
}

const has = (call: Call, name: string, column: string) =>
  call.filters.some((f) => f[0] === name && f[1] === column)

/** The database the sweep sees: `count` failing monitors, every channel on. */
function database(count: number, options: { digest?: boolean } = {}) {
  let incident = 0
  return (raw: unknown) => {
    const call = raw as Call
    const { table, op } = call
    if (table === 'monitors' && op === 'select') {
      // The sweep's own list. The catch up pass and the digest ask for other
      // monitors and find none.
      return has(call, 'eq', 'active') && !has(call, 'eq', 'org_id') ? failingMonitors(count) : []
    }
    if (table === 'incidents' && op === 'select') {
      // The one read of a single row is "the last resolved incident": none.
      return call.filters.some((f) => f[0] === 'maybeSingle') ? null : []
    }
    if (table === 'incidents' && op === 'insert') return { id: `inc-${++incident}` }
    if (table === 'monitor_checks' && op === 'insert') {
      return (call.payload as { monitor_id: string }[]).map((row) => ({
        id: `chk-${row.monitor_id}`,
        monitor_id: row.monitor_id,
      }))
    }
    if (table === 'org_notification_settings' && op === 'select') {
      if (has(call, 'eq', 'digest_enabled')) {
        return options.digest
          ? [
              {
                org_id: 'org-1',
                notification_email: 'it@example.com',
                digest_send_time: '07:30',
                digest_last_sent_on: null,
              },
            ]
          : []
      }
      return [
        {
          org_id: 'org-1',
          notification_email: 'it@example.com',
          discord_webhook: 'https://discord.com/api/webhooks/123/fake-token',
          slack_webhook: 'https://hooks.slack.com/services/T000/B000/fake',
          email_on_open: true,
          email_on_resolve: true,
          alert_cooldown_minutes: 30,
        },
      ]
    }
    if (table === 'organizations') return [{ id: 'org-1', timezone: 'UTC' }]
    if (table === 'org_billing') return [{ org_id: 'org-1' }]
    return op === 'select' ? [] : null
  }
}

function calls(table: string, op: Call['op']): Call[] {
  return (state.calls as Call[]).filter((c) => c.table === table && c.op === op)
}

/** Runs one sweep to the end of the route's time, and says when it answered. */
async function sweep() {
  let answeredAt: number | null = null
  let body: Record<string, unknown> | null = null
  void POST(
    new Request('https://talvext.example/api/cron/check-monitors', {
      method: 'POST',
      headers: { authorization: 'Bearer sweep-secret' },
    }),
  ).then(async (response) => {
    answeredAt = Date.now() - START
    body = (await response.json()) as Record<string, unknown>
  })
  await vi.advanceTimersByTimeAsync(ROUTE_LIMIT_MS)
  return { answeredAt: answeredAt as number | null, body: body as Record<string, unknown> | null }
}

const elapsed = (call: Call) => call.at - START

/** Every write the sweep owes the database, and when the last of each landed. */
function databaseWork(monitors: number) {
  const incidentsOpened = calls('incidents', 'insert')
  const timelines = calls('incident_events', 'insert')
  const statuses = calls('monitors', 'update')
  const prune = calls('monitor_checks', 'delete')
  const rollups = calls('upsert_monitor_daily_rollups', 'rpc')
  const heartbeat = calls('platform_heartbeat', 'update')
  expect(incidentsOpened).toHaveLength(monitors)
  expect(timelines).toHaveLength(monitors)
  expect(statuses).toHaveLength(monitors)
  expect(prune).toHaveLength(1)
  expect(rollups).toHaveLength(2)
  expect(heartbeat).toHaveLength(1)
  return {
    lastIncidentAt: Math.max(...incidentsOpened.map(elapsed)),
    lastStatusAt: Math.max(...statuses.map(elapsed)),
    pruneAt: elapsed(prune[0]),
    rollupsAt: Math.max(...rollups.map(elapsed)),
    heartbeatAt: elapsed(heartbeat[0]),
    heartbeat: heartbeat[0].payload as { step_failures: number; last_success_at?: string },
  }
}

let errorLines: { event: string; outcome: string; detail?: Record<string, unknown> }[] = []

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(START)
  vi.stubEnv('CRON_SECRET', 'sweep-secret')
  state.calls = []
  state.checkMs = CHECK_MS
  state.email = () => Promise.resolve()
  state.discord = () => Promise.resolve({ ok: true })
  state.slack = () => Promise.resolve({ ok: true })
  state.digestEmail = () => Promise.resolve({ ok: true })
  state.compose = () => null
  state.sent = { email: 0, discord: 0, slack: 0, digestEmail: 0 }
  errorLines = []
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
    errorLines.push(JSON.parse(String(line)))
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('a sweep whose channels all hang', () => {
  // Twenty monitors, two batches of ten, two seconds a batch: the checks and
  // every write that follows them are done four seconds in.
  const MONITORS = 20
  const CHECKS_DONE_MS = 2 * CHECK_MS

  beforeEach(() => {
    state.respond = database(MONITORS)
    // Email and Discord never answer at all: neither transport has a timeout
    // of its own. Slack gives up at its own five seconds.
    state.email = () => never()
    state.discord = () => never()
    state.slack = () => after(5_000, { ok: false, error: 'Slack webhook request failed' })
  })

  it('writes every incident, status, prune and rollup without waiting for a channel', async () => {
    await sweep()

    const work = databaseWork(MONITORS)
    // Not one of these waited on a channel: they are done when the checks are.
    expect(work.lastIncidentAt).toBe(CHECKS_DONE_MS)
    expect(work.lastStatusAt).toBe(CHECKS_DONE_MS)
    expect(work.pruneAt).toBe(CHECKS_DONE_MS)
    expect(work.rollupsAt).toBe(CHECKS_DONE_MS)
  })

  it('stamps the heartbeat inside the route limit, a clean sweep, and answers', async () => {
    const { answeredAt, body } = await sweep()

    const work = databaseWork(MONITORS)
    // The checks, then at most the alert budget of twelve seconds.
    expect(work.heartbeatAt).toBe(CHECKS_DONE_MS + 12_000)
    expect(work.heartbeatAt).toBeLessThan(ROUTE_LIMIT_MS)
    expect(answeredAt).toBe(work.heartbeatAt)
    // A channel that hangs is not a failed step: the sweep itself was clean.
    expect(work.heartbeat.step_failures).toBe(0)
    expect(work.heartbeat.last_success_at).toBeDefined()
    expect(body).toMatchObject({
      checked: MONITORS,
      down: MONITORS,
      incidents: { opened: MONITORS },
      failures: 0,
    })
  })

  it('sends five at a time, drops what did not fit, and says so in one reported line', async () => {
    const { body } = await sweep()

    // Five start when the first batch is written (2s), five at 8s, five at
    // 14s. The sweep stops waiting at 16s: ten came back, five are still out,
    // five never started.
    expect(body?.alerts).toEqual({ started: 15, finished: 10, unfinished: 5, dropped: 5 })
    expect(state.sent).toMatchObject({ email: 15, discord: 15, slack: 15 })

    const spent = errorLines.filter((l) => l.event === 'cron.alerts.budget_spent')
    expect(spent).toEqual([
      {
        ts: expect.any(String),
        level: 'error',
        event: 'cron.alerts.budget_spent',
        outcome: 'skipped',
        detail: { dropped: 5, unfinished: 5, finished: 10, waited_ms: 12_000 },
      },
    ])
  })

  it('stamps an incident as notified only when its alert came back', async () => {
    await sweep()

    const stamps = calls('incidents', 'update').filter(
      (c) => 'last_notified_at' in (c.payload as object),
    )
    // By the end of the route's time the five left behind have come back too
    // (each at its ceiling), so fifteen are stamped. The five dropped ones
    // never are: nothing was sent for them.
    expect(stamps).toHaveLength(15)
    const stamped = new Set(stamps.map((c) => c.filters.find((f) => f[0] === 'eq')?.[2]))
    expect(stamped.size).toBe(15)
    for (let i = 16; i <= 20; i++) expect(stamped.has(`inc-${i}`)).toBe(false)
    // And each alert took exactly the ceiling, not three timeouts in a row.
    expect(elapsed(stamps[0])).toBe(CHECK_MS + CHANNEL_TIMEOUT_MS)
  })
})

describe('a sweep whose channels answer', () => {
  it('waits for nothing: the alerts went out while the checks ran', async () => {
    state.respond = database(20)

    const { body } = await sweep()

    const work = databaseWork(20)
    expect(work.heartbeatAt).toBe(2 * CHECK_MS)
    expect(body?.alerts).toEqual({ started: 20, finished: 20, unfinished: 0, dropped: 0 })
    expect(state.sent).toMatchObject({ email: 20, discord: 20, slack: 20 })
    expect(calls('incidents', 'update')).toHaveLength(20)
    expect(errorLines.filter((l) => l.event === 'cron.alerts.budget_spent')).toEqual([])
  })
})

describe('a sweep whose checks ran long', () => {
  // Fifty monitors that each take the checker's whole ten seconds: five
  // batches, fifty seconds, which is past the mark where notifications stop.
  beforeEach(() => {
    state.checkMs = 10_000
    state.email = () => never()
    state.discord = () => never()
    state.slack = () => never()
  })

  it('does not wait for alerts at all once it is past the stop mark', async () => {
    state.respond = database(50)

    const { answeredAt, body } = await sweep()

    const work = databaseWork(50)
    expect(work.heartbeatAt).toBe(50_000)
    expect(answeredAt).toBe(50_000)
    expect(answeredAt).toBeLessThan(ROUTE_LIMIT_MS)
    // Alerts did go out during the checks, a ceiling's worth at a time.
    const alerts = body?.alerts as { started: number; dropped: number; unfinished: number }
    expect(alerts.started).toBeGreaterThan(0)
    expect(alerts.started + alerts.dropped).toBe(50)
    const spent = errorLines.find((l) => l.event === 'cron.alerts.budget_spent')
    expect(spent?.detail).toMatchObject({ waited_ms: 0 })
  })

  it('leaves a due digest for the next sweep: not sent, not stamped, counted', async () => {
    state.respond = database(50, { digest: true })
    state.compose = () => ({ subject: 'Your day', text: 'Two things.' })

    const { body } = await sweep()

    expect(body?.digests).toEqual({ due: 1, sent: 0, quiet: 0, failed: 0, deferred: 1 })
    expect(state.sent.digestEmail).toBe(0)
    expect(calls('org_notification_settings', 'update')).toEqual([])
    expect(errorLines.find((l) => l.event === 'cron.digest.deferred')?.detail).toEqual({
      digests: 1,
    })
    expect(calls('platform_heartbeat', 'update')).toHaveLength(1)
  })
})

describe('a digest whose email never answers', () => {
  it('is given up on at the channel ceiling, left unstamped, and the heartbeat still lands', async () => {
    state.respond = database(1, { digest: true })
    state.compose = () => ({ subject: 'Your day', text: 'Two things.' })
    state.digestEmail = () => never()

    const { answeredAt, body } = await sweep()

    expect(state.sent.digestEmail).toBe(1)
    expect(body?.digests).toEqual({ due: 1, sent: 0, quiet: 0, failed: 1, deferred: 0 })
    // Unstamped, so the next sweep sends it again.
    expect(calls('org_notification_settings', 'update')).toEqual([])
    expect(answeredAt).toBe(CHECK_MS + CHANNEL_TIMEOUT_MS)
    expect(elapsed(calls('platform_heartbeat', 'update')[0])).toBe(CHECK_MS + CHANNEL_TIMEOUT_MS)
  })

  it('is sent and stamped when the email answers', async () => {
    state.respond = database(1, { digest: true })
    state.compose = () => ({ subject: 'Your day', text: 'Two things.' })

    const { body } = await sweep()

    expect(body?.digests).toEqual({ due: 1, sent: 1, quiet: 0, failed: 0, deferred: 0 })
    expect(calls('org_notification_settings', 'update')).toHaveLength(1)
  })
})
