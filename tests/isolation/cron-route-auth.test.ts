import { afterEach, describe, expect, it, vi } from 'vitest'

import { isAuthorizedCronRequest } from '@/lib/monitoring/cron-auth'
import { GET } from '@/app/api/cron/check-monitors/route'
import {
  GET as collectCostsGET,
  POST as collectCostsPOST,
} from '@/app/api/cron/collect-costs/route'

// The cron sweep's front door (Phase 1 Task 1 architecture ruling): the
// route must reject any request that does not carry the CRON_SECRET bearer
// token, before touching the database. This lives in tests/isolation/
// because it guards the same boundary the RLS suite does: the route runs on
// the service role, so its bearer check is the ONLY thing between the
// public internet and an RLS bypassing client. CLAUDE.md rule 8 applies.
//
// The authorized happy path is deliberately not exercised here: it would
// run real network checks. Rejection is what needs proving, and rejection
// happens before any client is created, so no stack or env is required.

const url = 'http://localhost/api/cron/check-monitors'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isAuthorizedCronRequest', () => {
  it('accepts exactly the configured bearer token', () => {
    const request = new Request(url, {
      headers: { authorization: 'Bearer s3cret-value' },
    })
    expect(isAuthorizedCronRequest(request, 's3cret-value')).toBe(true)
  })

  it('rejects a missing header, wrong scheme, and wrong token', () => {
    expect(isAuthorizedCronRequest(new Request(url), 's3cret-value')).toBe(false)
    expect(
      isAuthorizedCronRequest(
        new Request(url, { headers: { authorization: 'Basic s3cret-value' } }),
        's3cret-value',
      ),
    ).toBe(false)
    expect(
      isAuthorizedCronRequest(
        new Request(url, { headers: { authorization: 'Bearer wrong' } }),
        's3cret-value',
      ),
    ).toBe(false)
    // Prefix of the real secret: catches naive startsWith comparisons.
    expect(
      isAuthorizedCronRequest(
        new Request(url, { headers: { authorization: 'Bearer s3cret' } }),
        's3cret-value',
      ),
    ).toBe(false)
  })

  it('fails closed when no secret is configured', () => {
    const request = new Request(url, {
      headers: { authorization: 'Bearer anything' },
    })
    expect(isAuthorizedCronRequest(request, undefined)).toBe(false)
    expect(isAuthorizedCronRequest(request, '')).toBe(false)
  })
})

describe('GET /api/cron/check-monitors', () => {
  it('returns 401 for a request without the secret', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const response = await GET(new Request(url))
    expect(response.status).toBe(401)
  })

  it('returns 401 for a request with the wrong secret', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const response = await GET(
      new Request(url, { headers: { authorization: 'Bearer not-it' } }),
    )
    expect(response.status).toBe(401)
  })

  it('returns 401 when CRON_SECRET is not configured, even with a token', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const response = await GET(
      new Request(url, { headers: { authorization: 'Bearer anything' } }),
    )
    expect(response.status).toBe(401)
  })
})

describe('the bearer check is not an unlimited guessing oracle', () => {
  /**
   * Without a limit, this endpoint answers an unbounded number of guesses at
   * whatever rate the network allows. The real scheduler presents a valid
   * token twelve times an hour and never touches this counter, so the limit
   * costs delivery nothing.
   *
   * Each case uses its own address because the limiter is module state that
   * lives for the process, which is also true in production.
   */
  function guess(ip: string, token = 'wrong') {
    return GET(
      new Request(url, {
        headers: { authorization: `Bearer ${token}`, 'x-forwarded-for': ip },
      }),
    )
  }

  it('answers 401 up to the limit, then 429', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const ip = '198.51.100.10'
    for (let i = 0; i < 10; i++) {
      expect((await guess(ip)).status).toBe(401)
    }
    expect((await guess(ip)).status).toBe(429)
  })

  it('limits per address, so one attacker does not lock out everyone', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const noisy = '198.51.100.11'
    for (let i = 0; i < 11; i++) await guess(noisy)
    expect((await guess(noisy)).status).toBe(429)
    // A different caller is unaffected and still gets the honest 401.
    expect((await guess('198.51.100.12')).status).toBe(401)
  })

  it('a rate limited request still creates no client and touches no database', async () => {
    // The route runs on the service role, so the thing worth proving is that a
    // refused caller never gets far enough to open one. No Supabase
    // environment is stubbed anywhere in this file: if a 429 or a 401 reached
    // createAdminClient it would throw AdminConfigError rather than return.
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const ip = '198.51.100.13'
    for (let i = 0; i < 11; i++) await guess(ip)
    const response = await guess(ip)
    expect(response.status).toBe(429)
    await expect(response.json()).resolves.toEqual({ error: 'too many requests' })
  })
})

// The second scheduled route (docs/DECISIONS.md 2026-12-26): the daily cloud
// cost collection. It runs on the service role exactly as the sweep does, and
// it reaches further: it reads every organization's cloud connections and can
// decrypt a stored Azure credential. Its bearer check is the same function
// and is held to the same proof. Both methods are covered because both are
// exported: Vercel Cron calls with GET, and POST is there for a manual run.
describe('/api/cron/collect-costs refuses a call without the secret', () => {
  const costsUrl = 'http://localhost/api/cron/collect-costs'
  const methods = [
    ['GET', collectCostsGET],
    ['POST', collectCostsPOST],
  ] as const

  it.each(methods)('%s returns 401 for a request without the secret', async (method, handler) => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const response = await handler(new Request(costsUrl, { method }))
    expect(response.status).toBe(401)
    await expect(response.json()).resolves.toEqual({ error: 'unauthorized' })
  })

  it.each(methods)('%s returns 401 for a request with the wrong secret', async (method, handler) => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const response = await handler(
      new Request(costsUrl, { method, headers: { authorization: 'Bearer not-it' } }),
    )
    expect(response.status).toBe(401)
  })

  it.each(methods)(
    '%s returns 401 when CRON_SECRET is not configured, even with a token',
    async (method, handler) => {
      vi.stubEnv('CRON_SECRET', '')
      const response = await handler(
        new Request(costsUrl, { method, headers: { authorization: 'Bearer anything' } }),
      )
      expect(response.status).toBe(401)
    },
  )

  it('a refused request creates no client and touches no database', async () => {
    // As for the sweep: no Supabase environment is stubbed anywhere in this
    // file, so a refused request that reached createAdminClient would throw
    // AdminConfigError instead of returning. It returns.
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '')
    const response = await collectCostsPOST(
      new Request(costsUrl, {
        method: 'POST',
        headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '198.51.100.40' },
      }),
    )
    expect(response.status).toBe(401)
  })

  it('answers 401 up to the limit, then 429, so the check is not a guessing oracle', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const guess = () =>
      collectCostsPOST(
        new Request(costsUrl, {
          method: 'POST',
          headers: { authorization: 'Bearer wrong', 'x-forwarded-for': '198.51.100.41' },
        }),
      )
    for (let i = 0; i < 10; i++) {
      expect((await guess()).status).toBe(401)
    }
    const limited = await guess()
    expect(limited.status).toBe(429)
    await expect(limited.json()).resolves.toEqual({ error: 'too many requests' })
  })

  it('limits per address, so one guesser does not lock out the scheduler', async () => {
    vi.stubEnv('CRON_SECRET', 'the-real-secret')
    const guess = (ip: string) =>
      collectCostsGET(
        new Request(costsUrl, {
          headers: { authorization: 'Bearer wrong', 'x-forwarded-for': ip },
        }),
      )
    for (let i = 0; i < 11; i++) await guess('198.51.100.42')
    expect((await guess('198.51.100.42')).status).toBe(429)
    expect((await guess('198.51.100.43')).status).toBe(401)
  })
})
