import { afterEach, describe, expect, it, vi } from 'vitest'

import { pullAwsDailyCostEntries } from '@/lib/aws/cost-explorer'
import {
  AWS_MAX_COST_PAGES,
  awsPullRange,
  costAndUsageRequest,
  parseCostAndUsagePage,
} from '@/lib/aws/costs'
import { AwsApiError } from '@/lib/aws/errors'
import { rollupDailyCosts } from '@/lib/azure/costs'

/**
 * The Cost Explorer side of the AWS pull: which days are asked for, how the
 * answer is read, and how far a paged answer is followed. Every page costs
 * the customer money, so the bound on paging is tested as a spending limit.
 */

// Obviously fake material only.
const CREDENTIALS = {
  accessKeyId: 'ASIAFAKEFAKEFAKEFAKE', // gitleaks:allow
  secretAccessKey: 'FAKEsecretFAKEsecretFAKEsecret/+FAKE1234', // gitleaks:allow
  sessionToken: 'FAKEsessionTOKEN/+FAKEsessionTOKEN==', // gitleaks:allow
}

function group(service: string, amount: string, unit = 'USD') {
  return { Keys: [service], Metrics: { UnblendedCost: { Amount: amount, Unit: unit } } }
}

function bucket(day: string, groups: unknown[]) {
  return { TimePeriod: { Start: day, End: day }, Total: {}, Groups: groups, Estimated: false }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('awsPullRange', () => {
  it('covers last month and this month up to, not including, today', () => {
    expect(awsPullRange(Date.parse('2026-12-17T20:00:00Z'))).toEqual({
      start: '2026-11-01',
      endExclusive: '2026-12-17',
    })
  })

  it('never asks for a day in the future, on any day of the year', () => {
    for (let ms = Date.parse('2026-01-01T00:00:00Z'); ms < Date.parse('2027-01-02T00:00:00Z'); ms += 6 * 60 * 60 * 1000) {
      const range = awsPullRange(ms)
      expect(range.endExclusive <= new Date(ms).toISOString().slice(0, 10)).toBe(true)
      // And the window is never empty: AWS refuses a start that is not
      // before the end.
      expect(range.start < range.endExclusive).toBe(true)
    }
  })

  it('reaches back across a new year', () => {
    expect(awsPullRange(Date.parse('2027-01-01T00:30:00Z'))).toEqual({
      start: '2026-12-01',
      endExclusive: '2027-01-01',
    })
  })
})

describe('costAndUsageRequest', () => {
  const range = { start: '2026-11-01', endExclusive: '2026-12-17' }

  it('asks for daily unblended cost grouped by service', () => {
    expect(costAndUsageRequest(range, null)).toEqual({
      TimePeriod: { Start: '2026-11-01', End: '2026-12-17' },
      Granularity: 'DAILY',
      Metrics: ['UnblendedCost'],
      GroupBy: [{ Type: 'DIMENSION', Key: 'SERVICE' }],
    })
  })

  it('carries the page token only when there is one', () => {
    expect(costAndUsageRequest(range, 'page-2')).toMatchObject({ NextPageToken: 'page-2' })
    expect(costAndUsageRequest(range, null)).not.toHaveProperty('NextPageToken')
  })
})

describe('parseCostAndUsagePage', () => {
  it('reads one entry per day per service, with the amount as a number', () => {
    const { entries, nextPageToken } = parseCostAndUsagePage({
      ResultsByTime: [
        bucket('2026-12-15', [
          group('Amazon Simple Storage Service', '39.1603300457'),
          group('AWS Lambda', '0.25'),
        ]),
        bucket('2026-12-16', [group('Amazon Simple Storage Service', '41')]),
      ],
    })
    expect(entries).toEqual([
      { day: '2026-12-15', cost: 39.1603300457, currency: 'USD', service: 'Amazon Simple Storage Service' },
      { day: '2026-12-15', cost: 0.25, currency: 'USD', service: 'AWS Lambda' },
      { day: '2026-12-16', cost: 41, currency: 'USD', service: 'Amazon Simple Storage Service' },
    ])
    expect(nextPageToken).toBeNull()
  })

  it('keeps a credit as a negative cost', () => {
    const { entries } = parseCostAndUsagePage({
      ResultsByTime: [bucket('2026-12-15', [group('Refund', '-12.5')])],
    })
    expect(entries[0].cost).toBe(-12.5)
  })

  it('skips what it cannot read instead of calling it zero', () => {
    const { entries } = parseCostAndUsagePage({
      ResultsByTime: [
        null,
        { TimePeriod: { Start: 'not a day' }, Groups: [group('A', '1')] },
        { TimePeriod: { Start: '2026-12-15' } },
        bucket('2026-12-15', [
          null,
          group('No amount', ''),
          group('Not a number', 'abc'),
          group('No unit', '3', ''),
          { Keys: ['No metric'], Metrics: {} },
          { Keys: [], Metrics: { UnblendedCost: { Amount: '2', Unit: 'USD' } } },
          group('Good', '5'),
        ]),
      ],
    })
    expect(entries).toEqual([
      // A group with no name still counts toward the day.
      { day: '2026-12-15', cost: 2, currency: 'USD', service: 'Other' },
      { day: '2026-12-15', cost: 5, currency: 'USD', service: 'Good' },
    ])
  })

  it('reads nothing from an answer of the wrong shape', () => {
    for (const bad of [null, 'text', 7, [], {}, { ResultsByTime: 'no' }]) {
      expect(parseCostAndUsagePage(bad).entries).toEqual([])
    }
  })

  it('hands back the next page token when AWS gives one', () => {
    expect(parseCostAndUsagePage({ ResultsByTime: [], NextPageToken: 'more' }).nextPageToken).toBe('more')
    expect(parseCostAndUsagePage({ ResultsByTime: [], NextPageToken: '' }).nextPageToken).toBeNull()
  })

  it('produces entries the shared rollup turns into daily rows', () => {
    const { entries } = parseCostAndUsagePage({
      ResultsByTime: [
        bucket('2026-12-15', [group('Amazon Simple Storage Service', '39.164'), group('AWS Lambda', '0.25')]),
      ],
    })
    expect(rollupDailyCosts(entries)).toEqual([
      {
        day: '2026-12-15',
        total_cost: 39.41,
        currency: 'USD',
        by_service: { 'Amazon Simple Storage Service': 39.16, 'AWS Lambda': 0.25 },
      },
    ])
  })
})

describe('pullAwsDailyCostEntries', () => {
  const args = { credentials: CREDENTIALS, start: '2026-11-01', endExclusive: '2026-12-17' }

  function stubPages(pages: unknown[]) {
    let served = 0
    const fetchMock = vi.fn<typeof fetch>(async () => {
      const page = pages[Math.min(served, pages.length - 1)]
      served++
      return new Response(JSON.stringify(page), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('sends one signed request to the Cost Explorer endpoint', async () => {
    const fetchMock = stubPages([{ ResultsByTime: [bucket('2026-12-15', [group('AWS Lambda', '1')])] }])
    const entries = await pullAwsDailyCostEntries(args)
    expect(entries).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ce.us-east-1.amazonaws.com/')
    expect(init?.method).toBe('POST')
    const headers = init?.headers as Record<string, string>
    expect(headers['content-type']).toBe('application/x-amz-json-1.1')
    expect(headers['x-amz-target']).toBe('AWSInsightsIndexService.GetCostAndUsage')
    expect(headers['x-amz-security-token']).toBe(CREDENTIALS.sessionToken)
    expect(headers['x-amz-date']).toMatch(/^\d{8}T\d{6}Z$/)
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=ASIAFAKEFAKEFAKEFAKE\/\d{8}\/us-east-1\/ce\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, Signature=[0-9a-f]{64}$/,
    )
    // The secret key signs the request and is never sent.
    expect(JSON.stringify(init)).not.toContain(CREDENTIALS.secretAccessKey)
    expect(JSON.parse(String(init?.body))).toEqual(
      costAndUsageRequest({ start: '2026-11-01', endExclusive: '2026-12-17' }, null),
    )
  })

  it('follows the page token and sends it back with the next request', async () => {
    const fetchMock = stubPages([
      { ResultsByTime: [bucket('2026-12-15', [group('A', '1')])], NextPageToken: 'page-2' },
      { ResultsByTime: [bucket('2026-12-16', [group('B', '2')])] },
    ])
    const entries = await pullAwsDailyCostEntries(args)
    expect(entries.map((e) => e.service)).toEqual(['A', 'B'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).NextPageToken).toBe('page-2')
  })

  it('stops at the page bound, because every page is charged for', async () => {
    const fetchMock = stubPages([
      { ResultsByTime: [bucket('2026-12-15', [group('A', '1')])], NextPageToken: 'again' },
    ])
    // An unfinished answer is refused whole: a total built from part of it
    // would be too low and would look exactly like a real one.
    await expect(pullAwsDailyCostEntries(args)).rejects.toThrow(
      /more cost data than Talvext reads in one pull/,
    )
    expect(fetchMock).toHaveBeenCalledTimes(AWS_MAX_COST_PAGES)
  })

  it('accepts an answer that ends exactly on the last allowed page', async () => {
    const pages = Array.from({ length: AWS_MAX_COST_PAGES }, (_, i) => ({
      ResultsByTime: [bucket('2026-12-15', [group(`S${i}`, '1')])],
      ...(i < AWS_MAX_COST_PAGES - 1 ? { NextPageToken: `page-${i + 2}` } : {}),
    }))
    const fetchMock = stubPages(pages)
    const entries = await pullAwsDailyCostEntries(args)
    expect(entries).toHaveLength(AWS_MAX_COST_PAGES)
    expect(fetchMock).toHaveBeenCalledTimes(AWS_MAX_COST_PAGES)
  })

  it('builds a refusal from the status alone, with no credential in it', async () => {
    for (const status of [400, 403, 429, 500]) {
      const response = new Response(
        JSON.stringify({ __type: 'AccessDeniedException', message: `key ${CREDENTIALS.accessKeyId}` }),
        { status },
      )
      const json = vi.spyOn(response, 'json')
      const fetchMock = vi.fn(async () => response)
      vi.stubGlobal('fetch', fetchMock)
      const err = (await pullAwsDailyCostEntries(args).catch((e: unknown) => e)) as AwsApiError
      expect(err).toBeInstanceOf(AwsApiError)
      expect(err.status).toBe(status)
      expect(err.message).toContain(`HTTP ${status}`)
      for (const secret of Object.values(CREDENTIALS)) expect(err.message).not.toContain(secret)
      expect(json).not.toHaveBeenCalled()
      // One attempt. A retry would bill the customer for the same question.
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  })
})
