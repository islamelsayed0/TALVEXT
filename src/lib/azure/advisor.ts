/**
 * Pure logic for Azure Advisor cost recommendations: shaping Advisor's
 * answer into the rows migration 028 stores, and ranking them. No I/O, the
 * costs.ts construction.
 *
 * Vocabulary: Azure Advisor is Azure's own reviewer. It watches a
 * subscription and lists things worth changing, in five categories. Only
 * Cost is read here. One recommendation names a problem ("virtual machine
 * is underutilized"), a solution ("right size or shut down"), the resource
 * it is about, an impact, and often an estimated saving.
 */

export type AzureRecommendation = {
  /** Advisor's own name for it; stable while the recommendation stands. */
  id: string
  impact: 'High' | 'Medium' | 'Low'
  problem: string
  solution: string
  resourceName: string | null
  resourceType: string | null
  /** Azure's estimate. Azure documents no period for this one. */
  savingsAmount: number | null
  /** Azure's estimate for a year, when it gives one. */
  annualSavingsAmount: number | null
  savingsCurrency: string | null
}

/** Pages of one Advisor answer the pull will follow. */
export const ADVISOR_MAX_PAGES = 3
/** Recommendations kept per subscription, the most valuable first. */
export const ADVISOR_MAX_KEPT = 50
/** Bound on any stored sentence or name (the table checks the same). */
const TEXT_MAX = 500
const NAME_MAX = 200

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const clean = value.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean
}

/** Advisor sends amounts as strings inside a free form object. */
function amount(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && value.trim() === '') return null
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? n : null
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

const IMPACTS = { high: 'High', medium: 'Medium', low: 'Low' } as const
/** A recommendation the admin already dealt with in Azure is not shown. */
const SETTLED = new Set(['dismissed', 'postponed', 'completed'])

/**
 * One page of GET .../Microsoft.Advisor/recommendations. Tolerant by
 * design: anything that is not a usable cost recommendation is skipped, and
 * a malformed page is an empty page, never a throw. The request already
 * filters to Cost; the category is checked again here because the filter is
 * a request parameter and this is the stored data.
 */
export function parseAdvisorPage(payload: unknown): AzureRecommendation[] {
  const value = record(payload).value
  if (!Array.isArray(value)) return []
  const out: AzureRecommendation[] = []
  for (const item of value) {
    const row = record(item)
    const props = record(row.properties)
    if (text(props.category, 40).toLowerCase() !== 'cost') continue
    if (SETTLED.has(text(props.recommendationStatus, 40).toLowerCase())) continue

    const id = text(row.name, NAME_MAX)
    const short = record(props.shortDescription)
    const problem = text(short.problem, TEXT_MAX)
    const solution = text(short.solution, TEXT_MAX)
    if (id === '' || (problem === '' && solution === '')) continue

    const impact = IMPACTS[text(props.impact, 20).toLowerCase() as keyof typeof IMPACTS]
    const extended = record(props.extendedProperties)
    const currency = text(extended.savingsCurrency, 10)
    out.push({
      id,
      impact: impact ?? 'Low',
      problem,
      solution,
      resourceName: text(props.impactedValue, NAME_MAX) || null,
      resourceType: text(props.impactedField, NAME_MAX) || null,
      savingsAmount: amount(extended.savingsAmount),
      annualSavingsAmount: amount(extended.annualSavingsAmount),
      savingsCurrency: currency === '' ? null : currency,
    })
  }
  return out
}

const IMPACT_ORDER = { High: 0, Medium: 1, Low: 2 } as const

/** What a recommendation is worth for ordering: the yearly figure when
 * Azure gives one, else the unlabelled one, else nothing. */
function worth(r: AzureRecommendation): number {
  return r.annualSavingsAmount ?? r.savingsAmount ?? 0
}

/**
 * The set to keep: one per id, the largest saving first, then the higher
 * impact, then the id so the order is total. Bounded at ADVISOR_MAX_KEPT.
 */
export function rankRecommendations(rows: AzureRecommendation[]): AzureRecommendation[] {
  const byId = new Map<string, AzureRecommendation>()
  for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, row)
  return [...byId.values()]
    .sort(
      (a, b) =>
        worth(b) - worth(a) ||
        IMPACT_ORDER[a.impact] - IMPACT_ORDER[b.impact] ||
        a.id.localeCompare(b.id),
    )
    .slice(0, ADVISOR_MAX_KEPT)
}
