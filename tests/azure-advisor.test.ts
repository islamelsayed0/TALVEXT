import { afterEach, describe, expect, it, vi } from 'vitest'

import { syncAzureAdvice, type AzureAdviceDeps } from '@/app/api/cron/check-monitors/azure-advice'
import { SAVINGS_SHOWN, savingsView } from '@/app/dashboard/_costs/lib'
import {
  ADVISOR_MAX_KEPT,
  ADVISOR_MAX_PAGES,
  parseAdvisorPage,
  rankRecommendations,
  type AzureRecommendation,
} from '@/lib/azure/advisor'
import { AzureApiError, listCostRecommendations } from '@/lib/azure/cost-client'

// Azure Advisor's cost recommendations: shaping the answer, ranking it,
// wording the pane, and the order of the daily step. No network: the one
// call is exercised against a stubbed fetch.

const SUB = '0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41'
const TZ = 'America/New_York'
const NOW = Date.parse('2026-12-17T20:00:00Z')

function item(overrides: Record<string, unknown> = {}, extended: Record<string, unknown> = {}) {
  return {
    id: `/subscriptions/${SUB}/providers/Microsoft.Advisor/recommendations/rec-1`,
    name: 'rec-1',
    type: 'Microsoft.Advisor/recommendations',
    properties: {
      category: 'Cost',
      impact: 'High',
      impactedField: 'Microsoft.Compute/virtualMachines',
      impactedValue: 'frontdesk-vm',
      shortDescription: {
        problem: 'Right-size or shutdown underutilized virtual machines',
        solution: 'Right-size or shutdown underutilized virtual machines',
      },
      extendedProperties: {
        savingsAmount: '41.20',
        annualSavingsAmount: '494.40',
        savingsCurrency: 'USD',
        ...extended,
      },
      ...overrides,
    },
  }
}

function tip(overrides: Partial<AzureRecommendation> = {}): AzureRecommendation {
  return {
    id: 'rec-1',
    impact: 'Medium',
    problem: 'A disk is not attached to anything',
    solution: 'Delete the disk or attach it',
    resourceName: 'old-data-disk',
    resourceType: 'Microsoft.Compute/disks',
    savingsAmount: 4,
    annualSavingsAmount: 48,
    savingsCurrency: 'USD',
    ...overrides,
  }
}

describe('parseAdvisorPage', () => {
  it('reads a cost recommendation, with the amounts Azure sends as strings', () => {
    expect(parseAdvisorPage({ value: [item()] })).toEqual([
      {
        id: 'rec-1',
        impact: 'High',
        problem: 'Right-size or shutdown underutilized virtual machines',
        solution: 'Right-size or shutdown underutilized virtual machines',
        resourceName: 'frontdesk-vm',
        resourceType: 'Microsoft.Compute/virtualMachines',
        savingsAmount: 41.2,
        annualSavingsAmount: 494.4,
        savingsCurrency: 'USD',
      },
    ])
  })

  it('keeps only cost, whatever the request filter did', () => {
    const page = { value: [item({ category: 'Security' }), item({ category: 'cost' })] }
    expect(parseAdvisorPage(page)).toHaveLength(1)
  })

  it('leaves out what the admin already settled in Azure', () => {
    for (const status of ['Dismissed', 'Postponed', 'Completed']) {
      expect(parseAdvisorPage({ value: [item({ recommendationStatus: status })] })).toEqual([])
    }
    expect(parseAdvisorPage({ value: [item({ recommendationStatus: 'New' })] })).toHaveLength(1)
  })

  it('treats a missing or unusable estimate as no estimate, never as zero', () => {
    const [row] = parseAdvisorPage({
      value: [item({}, { savingsAmount: 'n/a', annualSavingsAmount: '', savingsCurrency: '' })],
    })
    expect(row).toMatchObject({
      savingsAmount: null,
      annualSavingsAmount: null,
      savingsCurrency: null,
    })
    const [negative] = parseAdvisorPage({ value: [item({}, { savingsAmount: '-5' })] })
    expect(negative.savingsAmount).toBeNull()
  })

  it('falls back to Low for an impact it does not know', () => {
    expect(parseAdvisorPage({ value: [item({ impact: 'Severe' })] })[0].impact).toBe('Low')
  })

  it('bounds a sentence that is far too long', () => {
    const long = 'x'.repeat(2000)
    const [row] = parseAdvisorPage({
      value: [item({ shortDescription: { problem: long, solution: long } })],
    })
    expect(row.solution.length).toBeLessThanOrEqual(500)
  })

  it('skips an item with no name or no words, and survives a malformed page', () => {
    expect(parseAdvisorPage({ value: [{ ...item(), name: '' }] })).toEqual([])
    expect(parseAdvisorPage({ value: [item({ shortDescription: {} })] })).toEqual([])
    expect(parseAdvisorPage({ value: [null, 7, 'x', {}] })).toEqual([])
    expect(parseAdvisorPage(null)).toEqual([])
    expect(parseAdvisorPage({ value: 'nope' })).toEqual([])
  })
})

describe('rankRecommendations', () => {
  it('puts the largest saving first, then the higher impact', () => {
    const ranked = rankRecommendations([
      tip({ id: 'small', annualSavingsAmount: 48 }),
      tip({ id: 'none-high', annualSavingsAmount: null, savingsAmount: null, impact: 'High' }),
      tip({ id: 'big', annualSavingsAmount: 900 }),
      tip({ id: 'none-low', annualSavingsAmount: null, savingsAmount: null, impact: 'Low' }),
    ])
    expect(ranked.map((r) => r.id)).toEqual(['big', 'small', 'none-high', 'none-low'])
  })

  it('keeps one row per id and never more than the bound', () => {
    expect(rankRecommendations([tip(), tip()])).toHaveLength(1)
    const many = Array.from({ length: ADVISOR_MAX_KEPT + 20 }, (_, i) => tip({ id: `r${i}` }))
    expect(rankRecommendations(many)).toHaveLength(ADVISOR_MAX_KEPT)
  })
})

describe('savingsView', () => {
  const base = { nowMs: NOW, timeZone: TZ, checkedAt: '2026-12-17T11:02:00Z' }

  it('says nothing before the first check', () => {
    expect(
      savingsView({ ...base, status: null, checkedAt: null, recommendations: [tip()] }),
    ).toBeNull()
  })

  it('shows no list after a check Azure did not answer', () => {
    const view = savingsView({ ...base, status: 'failed', recommendations: [tip()] })
    expect(view).toEqual({
      kind: 'failed',
      sentence:
        'Azure did not share its savings suggestions on the last check. Talvext asks again with the next daily check.',
    })
  })

  it('says so plainly when Azure has nothing to suggest, and when it was asked', () => {
    expect(savingsView({ ...base, status: 'ok', recommendations: [] })).toEqual({
      kind: 'none',
      sentence: 'Azure has no savings to suggest right now. Checked today at 6:02 AM.',
    })
  })

  it('claims a year only when Azure gave a yearly figure', () => {
    const view = savingsView({
      ...base,
      status: 'ok',
      recommendations: [
        tip({ id: 'a', annualSavingsAmount: 494.4 }),
        tip({ id: 'b', annualSavingsAmount: null, savingsAmount: 12.5 }),
        tip({ id: 'c', annualSavingsAmount: null, savingsAmount: null }),
        tip({ id: 'd', savingsCurrency: null }),
      ],
    })
    if (view?.kind !== 'tips') throw new Error('expected tips')
    expect(Object.fromEntries(view.tips.map((t) => [t.id, t.saving]))).toEqual({
      a: '$494 a year',
      b: '$12.50 estimated',
      c: null,
      d: null,
    })
  })

  it('names the resource, or the problem when Azure names none', () => {
    const view = savingsView({
      ...base,
      status: 'ok',
      recommendations: [
        tip({ id: 'a' }),
        tip({ id: 'b', resourceName: null, annualSavingsAmount: 1 }),
        tip({ id: 'c', resourceName: null, problem: 'Same', solution: 'Same', annualSavingsAmount: 0.5 }),
      ],
    })
    if (view?.kind !== 'tips') throw new Error('expected tips')
    expect(view.tips.map((t) => t.where)).toEqual([
      'On old-data-disk',
      'A disk is not attached to anything',
      '',
    ])
    expect(view.tips[0].text).toBe('Delete the disk or attach it')
  })

  it('lists the first few and says how many more Azure has', () => {
    const recommendations = Array.from({ length: SAVINGS_SHOWN + 3 }, (_, i) =>
      tip({ id: `r${i}`, annualSavingsAmount: 100 - i }),
    )
    const view = savingsView({ ...base, status: 'ok', recommendations })
    if (view?.kind !== 'tips') throw new Error('expected tips')
    expect(view.tips).toHaveLength(SAVINGS_SHOWN)
    expect(view.tips[0].id).toBe('r0')
    expect(view.note).toBe(
      "These are Azure Advisor's own suggestions, checked today at 6:02 AM. Azure lists 3 more.",
    )
  })

  it('has no hyphenated word in the copy Talvext wrote', () => {
    const views = [
      savingsView({ ...base, status: 'failed', recommendations: [] }),
      savingsView({ ...base, status: 'ok', recommendations: [] }),
      savingsView({ ...base, status: 'ok', recommendations: [tip({ resourceName: null })] }),
    ]
    for (const view of views) {
      const ours = view?.kind === 'tips' ? view.note : (view?.sentence ?? '')
      expect(ours).not.toMatch(/[A-Za-z]-[A-Za-z]/)
    }
  })
})

describe('syncAzureAdvice', () => {
  const AT = '2026-12-17T11:02:00.000Z'

  function fakes(opts: { rows?: AzureRecommendation[]; fetchThrows?: boolean; replaceThrows?: boolean } = {}) {
    const calls: string[] = []
    const stored: { rows: AzureRecommendation[]; seenAt: string }[] = []
    const stamps: { status: string; at: string }[] = []
    const deps: AzureAdviceDeps = {
      fetchRecommendations: async () => {
        calls.push('fetch')
        if (opts.fetchThrows) throw new AzureApiError('Azure Advisor returned HTTP 403.', 403)
        return opts.rows ?? [tip({ id: 'small', annualSavingsAmount: 1 }), tip({ id: 'big', annualSavingsAmount: 9 })]
      },
      replace: async (rows, seenAt) => {
        calls.push('replace')
        if (opts.replaceThrows) throw new Error('database away')
        stored.push({ rows, seenAt })
      },
      stamp: async (status, at) => {
        calls.push('stamp')
        stamps.push({ status, at })
      },
    }
    return { deps, calls, stored, stamps }
  }

  it('fetches, replaces the set in ranked order, then stamps ok', async () => {
    const f = fakes()
    expect(await syncAzureAdvice(AT, f.deps)).toEqual({ ok: true, kept: 2 })
    expect(f.calls).toEqual(['fetch', 'replace', 'stamp'])
    expect(f.stored[0].rows.map((r) => r.id)).toEqual(['big', 'small'])
    expect(f.stored[0].seenAt).toBe(AT)
    expect(f.stamps).toEqual([{ status: 'ok', at: AT }])
  })

  it('replaces with an empty set when Azure has nothing, so old tips clear', async () => {
    const f = fakes({ rows: [] })
    expect(await syncAzureAdvice(AT, f.deps)).toEqual({ ok: true, kept: 0 })
    expect(f.stored).toEqual([{ rows: [], seenAt: AT }])
  })

  it('leaves the stored set alone when Azure refuses, and stamps failed', async () => {
    const f = fakes({ fetchThrows: true })
    expect(await syncAzureAdvice(AT, f.deps)).toEqual({ ok: false, kept: 0 })
    expect(f.calls).toEqual(['fetch', 'stamp'])
    expect(f.stamps).toEqual([{ status: 'failed', at: AT }])
  })

  it('stamps failed when the set could not be stored', async () => {
    const f = fakes({ replaceThrows: true })
    expect(await syncAzureAdvice(AT, f.deps)).toEqual({ ok: false, kept: 0 })
    expect(f.stamps).toEqual([{ status: 'failed', at: AT }])
  })

  it('never throws, even when the stamp does', async () => {
    const f = fakes()
    f.deps.stamp = async () => {
      throw new Error('database away')
    }
    await expect(syncAzureAdvice(AT, f.deps)).resolves.toEqual({ ok: true, kept: 2 })
  })
})

describe('listCostRecommendations', () => {
  afterEach(() => vi.unstubAllGlobals())

  const TOKEN = 'fake-token-for-tests' // gitleaks:allow
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  it('asks for cost recommendations only, with the bearer token', async () => {
    const fetchMock = vi.fn(async () => json({ value: [item()] }))
    vi.stubGlobal('fetch', fetchMock)
    const rows = await listCostRecommendations({ subscriptionId: SUB, accessToken: TOKEN })
    expect(rows).toHaveLength(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain(`/subscriptions/${SUB}/providers/Microsoft.Advisor/recommendations`)
    expect(decodeURIComponent(url)).toContain("$filter=Category eq 'Cost'")
    expect(init.method ?? 'GET').toBe('GET')
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`)
  })

  it('follows nextLink, but only to Azure and only so far', async () => {
    const next = 'https://management.azure.com/next-page'
    const fetchMock = vi.fn(async () => json({ value: [item()], nextLink: next }))
    vi.stubGlobal('fetch', fetchMock)
    await listCostRecommendations({ subscriptionId: SUB, accessToken: TOKEN })
    expect(fetchMock).toHaveBeenCalledTimes(ADVISOR_MAX_PAGES)

    const elsewhere = vi.fn(async () => json({ value: [], nextLink: 'https://example.com/steal' }))
    vi.stubGlobal('fetch', elsewhere)
    await listCostRecommendations({ subscriptionId: SUB, accessToken: TOKEN })
    expect(elsewhere).toHaveBeenCalledTimes(1)
  })

  it('builds its error from the status alone, never from what Azure said', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ error: { message: `secret detail about ${SUB}` } }, 403)),
    )
    const err = await listCostRecommendations({ subscriptionId: SUB, accessToken: TOKEN }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(AzureApiError)
    expect((err as AzureApiError).status).toBe(403)
    expect((err as AzureApiError).message).not.toContain(SUB)
    expect((err as AzureApiError).message).not.toContain('secret detail')
  })
})
