import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * The monitoring sweep makes no call to a cloud, and cannot be made to by an
 * import nobody noticed.
 *
 * The failure this guards: the Azure and AWS cost pulls used to run inside
 * /api/cron/check-monitors, ahead of the stamp that says the sweep is alive
 * and inside the same sixty seconds. A cloud that answered slowly could hold
 * the sweep until the platform stopped it, with the heartbeat unwritten, so
 * monitoring read as dead because of work that is not monitoring. The pulls
 * moved to /api/cron/collect-costs (docs/DECISIONS.md 2026-12-26).
 *
 * A comment saying "do not add this back" does not hold. So this reads the
 * sweep's source and walks everything it imports, and fails if any cloud
 * client or any part of the cost collection job is reachable from it. It is
 * the same shape as the guards this repo already keeps over the workflow
 * YAML and the runbook: asserting the file, not trusting the intention.
 */

const ROOT = process.cwd()
const SWEEP = 'src/app/api/cron/check-monitors/route.ts'
const COLLECTION = 'src/app/api/cron/collect-costs/route.ts'

/** Everything a module names in an import, a re-export or a dynamic import.
 * Type only imports are skipped: they are erased and load nothing. */
function specifiers(source: string): string[] {
  const found: string[] = []
  const statement = /(?:^|\n)\s*(import|export)\s+(type\s+)?[^'"]*?from\s+['"]([^'"]+)['"]/g
  for (const match of source.matchAll(statement)) {
    if (!match[2]) found.push(match[3])
  }
  for (const match of source.matchAll(/(?:^|\n)\s*import\s+['"]([^'"]+)['"]/g)) found.push(match[1])
  for (const match of source.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1])
  return found
}

/** A specifier to a file in this repository, or null for a package. */
function resolve(fromFile: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('@/')) base = path.join('src', specifier.slice(2))
  else if (specifier.startsWith('.')) base = path.join(path.dirname(fromFile), specifier)
  else return null
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    const absolute = path.join(ROOT, candidate)
    if (existsSync(absolute) && statSync(absolute).isFile()) return path.normalize(candidate)
  }
  throw new Error(`${fromFile} imports ${specifier}, which this test could not find`)
}

/** Every repository file reachable from `entry` by imports that load code. */
function reachable(entry: string): Set<string> {
  const seen = new Set<string>()
  const queue = [entry]
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(path.join(ROOT, file), 'utf8')
    for (const specifier of specifiers(source)) {
      const target = resolve(file, specifier)
      if (target !== null) queue.push(target)
    }
  }
  return seen
}

/** The modules that speak to Azure or AWS, mint the identity either trusts,
 * or read a stored cloud credential. */
const CLOUD_CLIENTS = [
  'src/lib/azure/cost-client.ts',
  'src/lib/azure/connection-token.ts',
  'src/lib/azure/credential-vault.ts',
  'src/lib/azure/workload-identity.ts',
  'src/lib/aws/cost-explorer.ts',
  'src/lib/aws/sts.ts',
  'src/lib/aws/sigv4.ts',
]

describe('the monitoring sweep is not the cost collector', () => {
  const sweepSource = readFileSync(path.join(ROOT, SWEEP), 'utf8')
  const fromSweep = reachable(SWEEP)

  it('the walker works: it can see the cloud clients from the job that does use them', () => {
    // Without this, a walker that silently found nothing would pass every
    // assertion below and prove nothing.
    const fromCollection = reachable(COLLECTION)
    for (const client of CLOUD_CLIENTS) {
      expect(fromCollection.has(client), `collect-costs should reach ${client}`).toBe(true)
    }
    expect(fromSweep.size).toBeGreaterThan(10)
  })

  it('reaches no cloud client, directly or through anything it imports', () => {
    for (const client of CLOUD_CLIENTS) {
      expect(fromSweep.has(client), `the sweep must not load ${client}`).toBe(false)
    }
  })

  it('reaches nothing under the Azure, AWS or cloud libraries at all', () => {
    expect(
      [...fromSweep].filter((file) => /^src\/lib\/(azure|aws|cloud)\//.test(file)),
    ).toEqual([])
  })

  it('reaches no part of the cost collection job or its data layer', () => {
    expect(
      [...fromSweep].filter((file) => file.startsWith('src/app/api/cron/collect-costs/')),
    ).toEqual([])
    expect(fromSweep.has('src/lib/db/cost-collection.ts')).toBe(false)
  })

  it('imports nothing cloud shaped by name', () => {
    const imported = specifiers(sweepSource)
    expect(imported.filter((s) => /\/(azure|aws|cloud)\//.test(s) || /collect-costs/.test(s))).toEqual(
      [],
    )
    expect(imported.filter((s) => /aws-pull|azure-pull|azure-advice|azure-alerts/.test(s))).toEqual([])
  })

  it('calls none of the pull, tips or cost alert steps', () => {
    for (const name of [
      'pullAzureCosts',
      'pullAwsCosts',
      'pullDailyCostEntries',
      'pullAwsDailyCostEntries',
      'listCostRecommendations',
      'syncAzureAdvice',
      'evaluateAzureAlerts',
      'acquireConnectionToken',
      'notifyCostAlert',
      'runAzureCostPulls',
      'runAwsCostPulls',
    ]) {
      expect(sweepSource, `the sweep must not mention ${name}`).not.toContain(name)
    }
  })

  it('reads and writes no cloud cost table', () => {
    for (const table of [
      'azure_connections',
      'azure_daily_costs',
      'azure_recommendations',
      'aws_connections',
      'aws_daily_costs',
    ]) {
      expect(sweepSource).not.toContain(`'${table}'`)
    }
  })

  it('stamps the sweep row and never the cost row', () => {
    expect(sweepSource).toContain(".eq('id', 'sweep')")
    expect(sweepSource).not.toContain("'costs'")
  })
})

describe('the cost collection job does not lean on the sweep', () => {
  it('reaches nothing under the sweep route', () => {
    expect(
      [...reachable(COLLECTION)].filter((file) =>
        file.startsWith('src/app/api/cron/check-monitors/'),
      ),
    ).toEqual([])
  })

  it('stamps the cost row through its data layer and never the sweep row', () => {
    const route = readFileSync(path.join(ROOT, COLLECTION), 'utf8')
    const layer = readFileSync(path.join(ROOT, 'src/lib/db/cost-collection.ts'), 'utf8')
    expect(route).toContain('stampCostCollectionHeartbeat')
    expect(layer).toContain(".eq('id', 'costs')")
    expect(layer).not.toContain("'sweep'")
    expect(route).not.toContain("'sweep'")
  })
})

describe('the schedule', () => {
  const vercel = JSON.parse(readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')) as {
    crons?: Array<{ path: string; schedule: string }>
  }

  it('runs cost collection once a day, on Vercel Cron', () => {
    const entries = (vercel.crons ?? []).filter((c) => c.path === '/api/cron/collect-costs')
    expect(entries).toHaveLength(1)
    // Minute and hour fixed, every day: the only shape the plan accepts, and
    // the cadence the once per UTC day guard was written for.
    expect(entries[0].schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/)
  })

  it('keeps away from midnight UTC, where an hour of drift would cross the day a pull is due on', () => {
    // The schedule is only precise to the hour. A run that lands at 23:59 one
    // day and 00:01 two days later would skip a UTC day entirely.
    const entry = (vercel.crons ?? []).find((c) => c.path === '/api/cron/collect-costs')!
    const hour = Number(entry.schedule.split(' ')[1])
    expect(hour).toBeGreaterThanOrEqual(1)
    expect(hour).toBeLessThanOrEqual(22)
  })

  it('does not put the monitoring sweep on Vercel Cron, which could only run it daily', () => {
    expect((vercel.crons ?? []).some((c) => c.path === '/api/cron/check-monitors')).toBe(false)
  })

  it('answers GET, the method Vercel Cron calls with', () => {
    const route = readFileSync(path.join(ROOT, COLLECTION), 'utf8')
    expect(route).toMatch(/export async function GET\(/)
    expect(route).toMatch(/export async function POST\(/)
  })
})
