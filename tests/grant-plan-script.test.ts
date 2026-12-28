import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import {
  confirmCommand,
  databaseHost,
  DEFAULT_OPERATOR,
  EXIT,
  parseArgs,
  parseUntil,
  run,
  shellQuote,
  UsageError,
  type GrantStore,
} from '../scripts/grant-plan'
import type { OrgForGrant, OrgMatch } from '@/lib/db/plan-grants'
import type { OrgPlanGrant } from '@/lib/db/types'

// scripts/grant-plan.ts is the only writer of a plan grant (migration 033),
// and it runs with the service role key against the real database. So the
// things worth pinning are the ones that keep a tired operator safe: it
// refuses wrong arguments before it reaches anything, and without --confirm
// it writes nothing at all. No network here: the database arrives through a
// store, and these tests hand in a fake and count what was called.

const NOW = new Date('2027-01-15T12:00:00Z')

const ORG: OrgForGrant = {
  id: '6f0c9f5e-3c1e-4c66-9a51-0d2f3b7a1e11',
  name: 'Riverside School',
  clerk_org_id: 'org_riverside',
  status_page_slug: 'riverside-school',
}

function openGrant(overrides: Partial<OrgPlanGrant> = {}): OrgPlanGrant {
  return {
    id: 'grant-1',
    org_id: ORG.id,
    plan: 'pro',
    reason: 'Public school, approved by hand',
    granted_by: DEFAULT_OPERATOR,
    include_managed_ai: false,
    granted_at: '2026-12-27T10:00:00+00:00',
    ends_at: null,
    revoked_at: null,
    revoked_by: null,
    revoke_reason: null,
    ...overrides,
  }
}

/** The lookup the real data layer does, over a list of organizations: the
 * id and the Clerk id name one organization for good, a slug names whoever
 * holds it now. */
function lookup(orgs: OrgForGrant[], ref: string): OrgMatch {
  const byId = orgs.find((o) => o.id === ref)
  const byClerk = orgs.find((o) => o.clerk_org_id === ref)
  const bySlug = orgs.find((o) => o.status_page_slug === ref)
  if (byId && bySlug && byId.id !== bySlug.id) return { kind: 'ambiguous', byId, bySlug }
  if (byId) return { kind: 'one', org: byId, matchedBy: 'id' }
  if (byClerk) return { kind: 'one', org: byClerk, matchedBy: 'clerk_org_id' }
  if (bySlug) return { kind: 'one', org: bySlug, matchedBy: 'status_page_slug' }
  return { kind: 'none' }
}

/** A store that knows one organization and, optionally, its open grant.
 * `orgs` is read on every lookup, so a test can move a slug between runs. */
function fakeStore(
  opts: { org?: OrgForGrant | null; open?: OrgPlanGrant | null; orgs?: OrgForGrant[] } = {},
) {
  const org = opts.org === undefined ? ORG : opts.org
  const orgs = opts.orgs ?? (org ? [org] : [])
  const open = opts.open ?? null
  const store = {
    findOrganization: vi.fn(async (ref: string) => lookup(orgs, ref)),
    readOpenGrant: vi.fn(async () => open),
    listGrants: vi.fn(async () =>
      open && org ? [{ ...open, organization: org }] : [],
    ),
    insertGrant: vi.fn(async (grant: Parameters<GrantStore['insertGrant']>[0]) =>
      openGrant({
        id: 'grant-new',
        plan: grant.plan,
        reason: grant.reason,
        granted_by: grant.grantedBy,
        include_managed_ai: grant.includeManagedAi,
        ends_at: grant.endsAt,
      }),
    ),
    revokeGrant: vi.fn(
      async (
        grantId: string,
        revocation: Parameters<GrantStore['revokeGrant']>[1],
      ): Promise<OrgPlanGrant | null> =>
        openGrant({
          id: grantId,
          revoked_at: '2027-01-15T12:00:01+00:00',
          revoked_by: revocation.revokedBy,
          revoke_reason: revocation.reason,
        }),
    ),
  } satisfies GrantStore
  return store
}

async function execute(argv: string[], store: GrantStore) {
  const lines: string[] = []
  const code = await run(parseArgs(argv, NOW), { store, print: (l) => lines.push(l), now: NOW })
  return { code, lines, text: lines.join('\n') }
}

// By slug: what an operator types first. Good for a rehearsal and for list.
const GRANT = ['grant', '--org', 'riverside-school', '--plan', 'pro', '--reason', 'Public school, approved by hand']
const REVOKE = ['revoke', '--org', 'riverside-school', '--reason', 'Asked to stop']
// By id: what the rehearsal prints, and the only kind a confirmed run takes.
const GRANT_BY_ID = ['grant', '--org', ORG.id, '--plan', 'pro', '--reason', 'Public school, approved by hand']
const REVOKE_BY_ID = ['revoke', '--org', ORG.id, '--reason', 'Asked to stop']

/** The arguments a printed command hands the script, split by a real shell,
 * so the quoting is proven by the thing that will read it. */
function shellSplit(commandLine: string): string[] {
  const prefix = 'npm run grant-plan -- '
  expect(commandLine.startsWith(prefix)).toBe(true)
  const out = execFileSync('/bin/sh', ['-c', `printf '%s\\0' ${commandLine.slice(prefix.length)}`], {
    encoding: 'utf8',
    env: { ...process.env, HOME: '/home/should-not-appear' },
  })
  return out.split('\0').slice(0, -1)
}

/** The command a rehearsal printed: the last line, indented. */
function printedCommand(lines: string[]): string {
  const last = lines[lines.length - 1]
  expect(last.startsWith('  npm run grant-plan -- ')).toBe(true)
  return last.trim()
}

describe('arguments: a full grant', () => {
  it('reads every option', () => {
    expect(
      parseArgs(
        [...GRANT, '--until', '2027-06-30', '--managed-ai', '--by', 'The owner', '--confirm'],
        NOW,
      ),
    ).toEqual({
      kind: 'grant',
      org: 'riverside-school',
      plan: 'pro',
      reason: 'Public school, approved by hand',
      by: 'The owner',
      managedAi: true,
      endsAt: '2027-06-30T23:59:59.999Z',
      confirm: true,
    })
  })

  it('defaults to the safe side of every optional thing', () => {
    const command = parseArgs(GRANT, NOW)
    expect(command).toMatchObject({
      kind: 'grant',
      // No end date unless one is given.
      endsAt: null,
      // Managed AI costs the operator money per answer: off unless asked for.
      managedAi: false,
      // And nothing is written unless the operator says so.
      confirm: false,
      by: DEFAULT_OPERATOR,
    })
  })

  it('takes the options in any order and trims what it is given', () => {
    const command = parseArgs(
      ['grant', '--confirm', '--reason', '  A charity  ', '--plan', 'BUSINESS', '--org', ' org_abc '],
      NOW,
    )
    expect(command).toMatchObject({ org: 'org_abc', plan: 'business', reason: 'A charity', confirm: true })
  })
})

describe('arguments: what is refused, before anything is reached', () => {
  const refused = (argv: string[], message: RegExp) => {
    expect(() => parseArgs(argv, NOW)).toThrow(UsageError)
    expect(() => parseArgs(argv, NOW)).toThrow(message)
  }

  it('no command, or one it does not know', () => {
    refused([], /grant, revoke or list/)
    refused(['delete', '--org', 'x'], /Unknown command "delete"/)
  })

  it('a grant or a revoke with no reason', () => {
    refused(['grant', '--org', 'x', '--plan', 'pro'], /--reason is required/)
    refused(['grant', '--org', 'x', '--plan', 'pro', '--reason', '  '], /--reason is required/)
    refused(['grant', '--org', 'x', '--plan', 'pro', '--reason', 'ok'], /--reason is required/)
    refused(['revoke', '--org', 'x'], /--reason is required/)
  })

  it('a reason longer than the column holds', () => {
    refused(['grant', '--org', 'x', '--plan', 'pro', '--reason', 'a'.repeat(501)], /too long/)
  })

  it('no organization', () => {
    refused(['grant', '--plan', 'pro', '--reason', 'A school'], /--org is required/)
    refused(['revoke', '--reason', 'Asked to stop'], /--org is required/)
  })

  it('no plan, an unknown plan, and the free plan', () => {
    refused(['grant', '--org', 'x', '--reason', 'A school'], /--plan is required/)
    refused(['grant', '--org', 'x', '--reason', 'A school', '--plan', 'enterprise'], /--plan is required/)
    refused(['grant', '--org', 'x', '--reason', 'A school', '--plan', 'free'], /grants nothing/)
  })

  it('an option it does not know, or one that belongs to another command', () => {
    refused([...GRANT, '--force'], /Unknown option "--force"/)
    refused([...GRANT, '-y'], /Unknown option "-y"/)
    refused([...REVOKE, '--plan', 'pro'], /--plan does not apply to revoke/)
    refused([...REVOKE, '--managed-ai'], /--managed-ai does not apply to revoke/)
    refused(['list', '--confirm'], /--confirm does not apply to list/)
  })

  it('managed AI answers on Basic, which includes none', () => {
    // The grant and the organization's audit log would both go on saying
    // managed AI was included, while the resolver gave Basic's zero answers.
    const basic = ['grant', '--org', 'x', '--plan', 'basic', '--reason', 'A school', '--managed-ai']
    refused(basic, /--managed-ai does not apply to --plan basic/)
    refused([...basic, '--confirm'], /Basic includes no managed AI answers/)
    // Basic without the flag, and the flag on the plans that have answers.
    expect(parseArgs(basic.slice(0, -1), NOW)).toMatchObject({ plan: 'basic', managedAi: false })
    for (const plan of ['pro', 'business']) {
      expect(
        parseArgs(['grant', '--org', 'x', '--plan', plan, '--reason', 'A school', '--managed-ai'], NOW),
      ).toMatchObject({ plan, managedAi: true })
    }
  })

  it('an option given twice, so the second cannot quietly win', () => {
    refused([...GRANT, '--plan', 'business'], /--plan was given twice/)
    refused([...GRANT, '--confirm', '--confirm'], /--confirm was given twice/)
  })

  it('an option with its value missing, never read from the next option', () => {
    refused(['grant', '--org', 'x', '--plan', 'pro', '--reason'], /--reason needs a value/)
    // Without this, `--reason --confirm` would grant with the reason
    // "--confirm" and no confirmation.
    refused(['grant', '--org', 'x', '--plan', 'pro', '--reason', '--confirm'], /--reason needs a value/)
    refused(['grant', '--org', '--plan', 'pro', '--reason', 'A school'], /--org needs a value/)
  })

  it('a stray word', () => {
    refused([...GRANT, 'yes'], /Unknown option "yes"/)
  })
})

describe('arguments: the end date', () => {
  it('is the last instant of that day in UTC, so "until June 30" includes June 30', () => {
    expect(parseUntil('2027-06-30', NOW)).toBe('2027-06-30T23:59:59.999Z')
  })

  it('refuses any spelling but YYYY-MM-DD', () => {
    for (const value of ['30/06/2027', '2027-6-30', 'June 30 2027', '2027-06-30T00:00:00Z', '']) {
      expect(() => parseUntil(value, NOW)).toThrow(UsageError)
    }
  })

  it('refuses a day that does not exist', () => {
    expect(() => parseUntil('2027-02-30', NOW)).toThrow(/not a real date/)
    expect(() => parseUntil('2027-13-01', NOW)).toThrow(/not a real date/)
  })

  it('refuses a day already past, and takes today', () => {
    expect(() => parseUntil('2027-01-14', NOW)).toThrow(/already passed/)
    expect(parseUntil('2027-01-15', NOW)).toBe('2027-01-15T23:59:59.999Z')
  })
})

describe('arguments: list and revoke', () => {
  it('list takes an organization or none', () => {
    expect(parseArgs(['list'], NOW)).toEqual({ kind: 'list', org: null })
    expect(parseArgs(['list', '--org', 'riverside-school'], NOW)).toEqual({
      kind: 'list',
      org: 'riverside-school',
    })
  })

  it('revoke needs the organization and a reason, and confirm is off by default', () => {
    expect(parseArgs(REVOKE, NOW)).toEqual({
      kind: 'revoke',
      org: 'riverside-school',
      reason: 'Asked to stop',
      by: DEFAULT_OPERATOR,
      confirm: false,
    })
  })
})

describe('without --confirm nothing is written', () => {
  it('a grant prints what it would do, then refuses', async () => {
    const store = fakeStore()
    const { code, text } = await execute(GRANT, store)

    expect(code).toBe(EXIT.refused)
    expect(code).not.toBe(0)
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()

    // What it would do, said first and in full.
    expect(text).toContain('Riverside School (org_riverside')
    expect(text).toContain('Will grant: the Pro plan with the price waived, no end date')
    expect(text).toContain('Managed AI answers: not included.')
    expect(text).toContain('Public school, approved by hand')
    expect(text).toContain(`Granted by: ${DEFAULT_OPERATOR}`)
    expect(text).not.toContain('Done.')
  })

  it('a rehearsal ends with the exact command to run, naming the organization by its id', async () => {
    const { lines } = await execute(GRANT, fakeStore())
    expect(lines[lines.length - 2]).toBe(
      'Nothing was changed. To do it, run exactly this, which names the organization by its id:',
    )
    expect(lines[lines.length - 1]).toBe(
      `  npm run grant-plan -- grant --org ${ORG.id} --plan pro --reason 'Public school, approved by hand' --confirm`,
    )

    const revoke = await execute(REVOKE, fakeStore({ open: openGrant() }))
    expect(revoke.lines[revoke.lines.length - 1]).toBe(
      `  npm run grant-plan -- revoke --org ${ORG.id} --reason 'Asked to stop' --confirm`,
    )
  })

  it('a revoke prints what it would do, then refuses', async () => {
    const store = fakeStore({ open: openGrant() })
    const { code, text } = await execute(REVOKE, store)

    expect(code).toBe(EXIT.refused)
    expect(store.revokeGrant).not.toHaveBeenCalled()
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(text).toContain('Will revoke: Pro, no end date')
    expect(text).toContain('Reason: Asked to stop')
    expect(text).toMatch(/Nothing was changed\./)
  })

  it('a grant over an ended grant says it would close it, and closes nothing', async () => {
    const store = fakeStore({ open: openGrant({ ends_at: '2027-01-01T23:59:59.999+00:00' }) })
    const { code, text } = await execute(GRANT, store)

    expect(code).toBe(EXIT.refused)
    expect(text).toContain('An earlier grant has ended and is still open')
    expect(text).toContain('It will be closed first')
    expect(store.revokeGrant).not.toHaveBeenCalled()
    expect(store.insertGrant).not.toHaveBeenCalled()
  })

  it('says loudly when managed AI answers would be included', async () => {
    const { text } = await execute([...GRANT, '--managed-ai'], fakeStore())
    expect(text).toContain('Managed AI answers: INCLUDED.')
    expect(text).toContain('the operator pays for them')
  })
})

describe('with --confirm it does exactly what it printed', () => {
  it('writes the grant it described', async () => {
    const store = fakeStore()
    const { code, text } = await execute([...GRANT_BY_ID, '--until', '2027-06-30', '--confirm'], store)

    expect(code).toBe(EXIT.ok)
    expect(store.insertGrant).toHaveBeenCalledTimes(1)
    expect(store.insertGrant).toHaveBeenCalledWith({
      orgId: ORG.id,
      plan: 'pro',
      reason: 'Public school, approved by hand',
      grantedBy: DEFAULT_OPERATOR,
      includeManagedAi: false,
      endsAt: '2027-06-30T23:59:59.999Z',
    })
    expect(store.revokeGrant).not.toHaveBeenCalled()
    expect(text).toContain('until June 30, 2027')
    expect(text).toContain('Done. Grant grant-new is written and in force.')
    expect(text).toContain('Plan waived by Talvext')
  })

  it('closes an ended grant first, then writes the new one', async () => {
    const store = fakeStore({ open: openGrant({ ends_at: '2027-01-01T23:59:59.999+00:00' }) })
    const { code } = await execute([...GRANT_BY_ID, '--confirm'], store)

    expect(code).toBe(EXIT.ok)
    expect(store.revokeGrant).toHaveBeenCalledTimes(1)
    expect(store.revokeGrant.mock.calls[0][0]).toBe('grant-1')
    expect(store.insertGrant).toHaveBeenCalledTimes(1)
    expect(store.revokeGrant.mock.invocationCallOrder[0]).toBeLessThan(
      store.insertGrant.mock.invocationCallOrder[0],
    )
  })

  it('revokes the open grant with the reason and the name given', async () => {
    const store = fakeStore({ open: openGrant() })
    const { code, text } = await execute([...REVOKE_BY_ID, '--by', 'The owner', '--confirm'], store)

    expect(code).toBe(EXIT.ok)
    expect(store.revokeGrant).toHaveBeenCalledWith('grant-1', {
      revokedBy: 'The owner',
      reason: 'Asked to stop',
    })
    expect(text).toContain('Done. Grant grant-1 is revoked')
    expect(text).toContain('Plan waiver ended by Talvext')
  })
})

describe('a confirmed change names the organization by an id, never by its slug', () => {
  // The finding: a slug belongs to whoever holds it today. A rehearsal by
  // slug and a confirmed run by the same slug are two separate lookups, and
  // an admin can change the slug in between, after which another
  // organization can take it.
  const OTHER: OrgForGrant = {
    id: '0b6a52d4-7f0e-4d0a-8f2a-51c6f1f0c222',
    name: 'Someone Else LLC',
    clerk_org_id: 'org_someone_else',
    status_page_slug: null,
  }

  it('refuses a confirmed grant by slug, writes nothing, and prints the command that is safe', async () => {
    const store = fakeStore()
    const { code, lines, text } = await execute([...GRANT, '--confirm'], store)

    expect(code).toBe(EXIT.refused)
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()
    expect(text).toContain('A change must name the organization by its id, not its status page slug')
    expect(text).not.toContain('Done.')
    expect(printedCommand(lines)).toContain(`--org ${ORG.id} `)
  })

  it('refuses a confirmed revoke by slug the same way', async () => {
    const store = fakeStore({ open: openGrant() })
    const { code, lines } = await execute([...REVOKE, '--confirm'], store)

    expect(code).toBe(EXIT.refused)
    expect(store.revokeGrant).not.toHaveBeenCalled()
    expect(printedCommand(lines)).toBe(
      `npm run grant-plan -- revoke --org ${ORG.id} --reason 'Asked to stop' --confirm`,
    )
  })

  it('takes the Clerk id for a confirmed change, since that never moves either', async () => {
    const store = fakeStore()
    const { code } = await execute(
      ['grant', '--org', ORG.clerk_org_id, '--plan', 'pro', '--reason', 'A school', '--confirm'],
      store,
    )
    expect(code).toBe(EXIT.ok)
    expect(store.insertGrant.mock.calls[0][0].orgId).toBe(ORG.id)
  })

  it('reaches the rehearsed organization even when the slug has moved to another one since', async () => {
    const orgs: OrgForGrant[] = [{ ...ORG }, { ...OTHER }]
    const store = fakeStore({ orgs })

    const rehearsal = await execute(GRANT, store)
    expect(rehearsal.text).toContain('Riverside School (org_riverside')
    const command = printedCommand(rehearsal.lines)

    // Between the two runs the school renames its status page, and another
    // organization takes the name it let go.
    orgs[0].status_page_slug = 'riverside-academy'
    orgs[1].status_page_slug = 'riverside-school'

    // The old way, the same slug again with --confirm, would now find the
    // other organization. It is refused, and nothing is written to anybody.
    const bySlug = await execute([...GRANT, '--confirm'], store)
    expect(bySlug.code).toBe(EXIT.refused)
    expect(bySlug.text).toContain('Someone Else LLC')
    expect(store.insertGrant).not.toHaveBeenCalled()

    // The printed command, run as printed, still reaches the school.
    const confirmed = await execute(shellSplit(command), store)
    expect(confirmed.code).toBe(EXIT.ok)
    expect(store.insertGrant).toHaveBeenCalledTimes(1)
    expect(store.insertGrant.mock.calls[0][0].orgId).toBe(ORG.id)
    expect(confirmed.text).toContain('Riverside School')
    expect(confirmed.text).not.toContain('Someone Else LLC')
  })

  it('refuses a reference that is one organization\'s id and another\'s slug, in both modes', async () => {
    // A slug may be spelled exactly like a uuid (migration 011 allows it).
    const squatter: OrgForGrant = { ...OTHER, status_page_slug: ORG.id }
    const store = fakeStore({ orgs: [{ ...ORG }, squatter] })

    for (const argv of [GRANT_BY_ID, [...GRANT_BY_ID, '--confirm'], [...REVOKE_BY_ID, '--confirm']]) {
      const { code, text } = await execute(argv, store)
      expect(code).toBe(EXIT.failed)
      expect(text).toContain(`"${ORG.id}" names two organizations.`)
      expect(text).toContain('Riverside School')
      expect(text).toContain('Someone Else LLC')
      expect(text).toContain('Name the one you mean by its Clerk id (org_...).')
    }
    expect(store.readOpenGrant).not.toHaveBeenCalled()
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()

    // The Clerk id still names exactly one of them.
    const byClerk = await execute(
      ['grant', '--org', squatter.clerk_org_id, '--plan', 'pro', '--reason', 'A charity', '--confirm'],
      store,
    )
    expect(byClerk.code).toBe(EXIT.ok)
    expect(store.insertGrant.mock.calls[0][0].orgId).toBe(squatter.id)
  })

  it('treats a uuid shaped slug as a slug: fine to rehearse, refused to confirm', async () => {
    const uuidSlug = '11111111-2222-4333-8444-555555555555'
    const store = fakeStore({ orgs: [{ ...ORG, status_page_slug: uuidSlug }] })
    const argv = ['grant', '--org', uuidSlug, '--plan', 'pro', '--reason', 'A school']

    const rehearsal = await execute(argv, store)
    expect(rehearsal.code).toBe(EXIT.refused)
    expect(printedCommand(rehearsal.lines)).toContain(`--org ${ORG.id} `)

    const confirmed = await execute([...argv, '--confirm'], store)
    expect(confirmed.code).toBe(EXIT.refused)
    expect(store.insertGrant).not.toHaveBeenCalled()
  })
})

describe('the printed command says exactly what the rehearsal described', () => {
  it('carries every option, and survives a shell whatever the reason holds', async () => {
    const reason = `The school's "IT club" asked; costs $HOME \`whoami\` nothing; 100% \\ sure`
    const argv = [
      'grant', '--org', 'riverside-school', '--plan', 'business', '--reason', reason,
      '--until', '2027-06-30', '--managed-ai', '--by', "The owner's deputy",
    ]
    const store = fakeStore()
    const rehearsal = await execute(argv, store)
    const command = printedCommand(rehearsal.lines)

    // A real shell reads the printed line back as the same arguments.
    const reread = shellSplit(command)
    expect(reread).toEqual([
      'grant', '--org', ORG.id, '--plan', 'business', '--until', '2027-06-30', '--managed-ai',
      '--reason', reason, '--by', "The owner's deputy", '--confirm',
    ])

    const confirmed = await execute(reread, store)
    expect(confirmed.code).toBe(EXIT.ok)
    expect(store.insertGrant).toHaveBeenCalledExactlyOnceWith({
      orgId: ORG.id,
      plan: 'business',
      reason,
      grantedBy: "The owner's deputy",
      includeManagedAi: true,
      endsAt: '2027-06-30T23:59:59.999Z',
    })
  })

  it('leaves out what was left at its default', () => {
    const command = parseArgs(GRANT, NOW)
    if (command.kind !== 'grant') throw new Error('not a grant')
    const line = confirmCommand(command, ORG.id)
    expect(line).not.toContain('--by')
    expect(line).not.toContain('--until')
    expect(line).not.toContain('--managed-ai')
    expect(line.endsWith(' --confirm')).toBe(true)
  })

  it('quotes so that nothing is expanded', () => {
    expect(shellQuote('plain')).toBe("'plain'")
    expect(shellQuote("it's")).toBe(`'it'\\''s'`)
    expect(shellQuote('$(rm -rf /)')).toBe("'$(rm -rf /)'")
  })
})

describe('--confirm does not override a refusal', () => {
  it('a second grant while one is in force is refused, confirm or not', async () => {
    const store = fakeStore({ open: openGrant() })
    for (const argv of [GRANT, [...GRANT_BY_ID, '--confirm']]) {
      const { code, text } = await execute(argv, store)
      expect(code).toBe(EXIT.failed)
      expect(text).toContain('It already has a grant in force')
      expect(text).toContain('Revoke it first, then grant again.')
    }
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()
  })

  it('an organization nobody can find changes nothing', async () => {
    const store = fakeStore({ org: null })
    for (const argv of [[...GRANT, '--confirm'], [...REVOKE, '--confirm']]) {
      const { code, text } = await execute(argv, store)
      expect(code).toBe(EXIT.failed)
      expect(text).toContain('No organization matches "riverside-school"')
    }
    expect(store.readOpenGrant).not.toHaveBeenCalled()
    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()
  })

  it('a revoke with nothing open changes nothing', async () => {
    const store = fakeStore()
    const { code, text } = await execute([...REVOKE_BY_ID, '--confirm'], store)
    expect(code).toBe(EXIT.failed)
    expect(text).toContain('nothing to revoke')
    expect(store.revokeGrant).not.toHaveBeenCalled()
  })

  it('a revoke that lost a race says so and does not claim to be done', async () => {
    const store = fakeStore({ open: openGrant() })
    store.revokeGrant.mockResolvedValueOnce(null)
    const { code, text } = await execute([...REVOKE_BY_ID, '--confirm'], store)
    expect(code).toBe(EXIT.failed)
    expect(text).not.toContain('Done.')
  })
})

describe('list reads and never writes', () => {
  it('lists every open grant, or one organization and its history', async () => {
    const store = fakeStore({ open: openGrant() })

    const all = await execute(['list'], store)
    expect(all.code).toBe(EXIT.ok)
    expect(store.listGrants).toHaveBeenLastCalledWith({ openOnly: true })
    expect(all.text).toContain('Open grants: 1')
    expect(all.text).toContain('Riverside School (org_riverside): Pro, no end date')
    expect(all.text).toContain('[in force]')

    const one = await execute(['list', '--org', 'riverside-school'], store)
    expect(one.code).toBe(EXIT.ok)
    expect(store.listGrants).toHaveBeenLastCalledWith({ orgId: ORG.id })

    expect(store.insertGrant).not.toHaveBeenCalled()
    expect(store.revokeGrant).not.toHaveBeenCalled()
  })

  it('marks a grant whose end has passed, so it is not read as in force', async () => {
    const store = fakeStore({ open: openGrant({ ends_at: '2027-01-01T23:59:59.999+00:00' }) })
    const { text } = await execute(['list'], store)
    expect(text).toContain('[ENDED, still open]')
  })
})

describe('the key is never printed', () => {
  it('the database line is the host and nothing else', () => {
    expect(databaseHost('https://abcdefgh.supabase.co')).toBe('abcdefgh.supabase.co')
    expect(databaseHost('http://127.0.0.1:54321')).toBe('127.0.0.1:54321')
    // Credentials, a path or a query in the address never reach the output.
    expect(databaseHost('https://user:secret@db.example.com/rest/v1?apikey=secret')).toBe(
      'db.example.com',
    )
    expect(databaseHost('not a url')).not.toContain('not a url')
  })

  it('the script reads the key into one variable and hands it only to the client', () => {
    const source = readFileSync('scripts/grant-plan.ts', 'utf8')
    // Every mention of the variable that is not its declaration or the
    // emptiness check is the one createClient call.
    // main() is the only function that can hold it: nothing above main reads
    // the environment at all.
    const [beforeMain, main] = source.split('async function main(): Promise<number> {')
    expect(beforeMain).not.toContain('process.env')
    const uses = main
      .split('\n')
      .filter((line) => /\bkey\b/.test(line) && !/^\s*(\/\/|\*)/.test(line))
    expect(uses).toEqual([
      '  const key = process.env.SUPABASE_SERVICE_ROLE_KEY',
      '  if (!url || !url.trim() || !key || !key.trim()) {',
      '  const db = createClient<Database>(url.trim(), key.trim(), { auth: { persistSession: false } })',
    ])
    // And nothing prints the environment wholesale.
    expect(source).not.toMatch(/console\.\w+\([^)]*process\.env/)
  })

  it('no run of the command, on any path, prints something shaped like a key', async () => {
    const outputs: string[] = []
    const commands: Array<[string[], GrantStore]> = [
      [GRANT, fakeStore()],
      [[...GRANT, '--confirm'], fakeStore()],
      [[...GRANT_BY_ID, '--confirm'], fakeStore()],
      [[...GRANT_BY_ID, '--confirm'], fakeStore({ open: openGrant() })],
      [REVOKE, fakeStore({ open: openGrant() })],
      [[...REVOKE, '--confirm'], fakeStore({ open: openGrant() })],
      [[...REVOKE_BY_ID, '--confirm'], fakeStore({ open: openGrant() })],
      [['list'], fakeStore({ open: openGrant() })],
    ]
    for (const [argv, store] of commands) outputs.push((await execute(argv, store)).text)
    const all = outputs.join('\n')
    expect(all).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/)
    expect(all).not.toMatch(/sb_secret_|service_role/i)
  })
})

describe('the script is the only writer of a grant', () => {
  const sourceFiles = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`
      if (entry.isDirectory()) return sourceFiles(path)
      return /\.(ts|tsx)$/.test(entry.name) ? [path] : []
    })
  const app = sourceFiles('src')

  it('the Stripe sync never names the grants table, so no event can erase a grant', () => {
    const sync = readFileSync('src/lib/db/stripe-sync.ts', 'utf8')
    expect(sync).not.toContain('org_plan_grants')
    expect(sync).not.toContain('plan-grants')
  })

  it('one file in the app queries the table: the data layer', () => {
    const querying = app.filter((path) =>
      readFileSync(path, 'utf8').includes(".from('org_plan_grants')"),
    )
    expect(querying).toEqual(['src/lib/db/plan-grants.ts'])
  })

  it('nothing in the app can grant or revoke: no route, action or page imports the two writers', () => {
    const callers = app.filter((path) => {
      if (path === 'src/lib/db/plan-grants.ts') return false
      return /\b(insertGrant|revokeGrant)\b/.test(readFileSync(path, 'utf8'))
    })
    expect(callers).toEqual([])
    // The script is where they are called.
    const script = readFileSync('scripts/grant-plan.ts', 'utf8')
    expect(script).toMatch(/\binsertGrant\b/)
    expect(script).toMatch(/\brevokeGrant\b/)
  })
})

describe('the script is wired up', () => {
  it('has an npm script that loads .env.local the way the seed script does', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as {
      scripts: Record<string, string>
    }
    expect(pkg.scripts['grant-plan']).toBe(
      'node --env-file-if-exists=.env.local --import tsx scripts/grant-plan.ts',
    )
  })
})
