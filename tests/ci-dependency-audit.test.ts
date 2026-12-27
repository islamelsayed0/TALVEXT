import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

/**
 * The dependency audit job is a gate, and a gate is only worth having while
 * it can still fail. The easy ways to quietly disarm it are all one line
 * long: `|| true` on the audit, `continue-on-error`, or raising the level so
 * nothing ever reaches it. Each is asserted here, so disarming it takes a
 * deliberate edit to this file as well.
 */

const ci = readFileSync(path.resolve(__dirname, '../.github/workflows/ci.yml'), 'utf8')
const start = ci.indexOf('\n  dependency-audit:\n')
const next = ci.indexOf('\n  # ====', start + 1)
const job = ci.slice(start, next === -1 ? undefined : next)
// Comment lines explain the job; only the lines that run are judged.
const live = job
  .split('\n')
  .filter((line) => !line.trim().startsWith('#'))
  .join('\n')

describe('the dependency audit CI job', () => {
  it('exists', () => {
    expect(start).toBeGreaterThan(0)
  })

  it('fails on a high or critical advisory in what ships to users', () => {
    expect(live).toMatch(/^\s+run: npm audit --omit=dev --audit-level=high$/m)
  })

  it('cannot be disarmed without changing this test', () => {
    expect(live).not.toContain('continue-on-error')
    // The one allowed `|| true` is on the report step, never on the gate.
    expect(live.match(/\|\| true/g) ?? []).toHaveLength(1)
    expect(live).toMatch(/^\s+npm audit \|\| true$/m)
  })

  it('holds no secret and can only read the code', () => {
    expect(live).not.toContain('secrets.')
    expect(live).toMatch(/permissions:\n\s+contents: read\n/)
  })
})
