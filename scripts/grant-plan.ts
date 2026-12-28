/**
 * The operator's tool for waiving a plan (migration 033, docs/DECISIONS.md
 * 2026-12-27). Schools, charities and other nonprofits may use Talvext with
 * the price waived, each one approved by hand; this script is the hand.
 *
 *   npm run grant-plan -- grant  --org <slug or id> --plan pro --reason "..."
 *   npm run grant-plan -- revoke --org <slug or id> --reason "..."
 *   npm run grant-plan -- list   [--org <slug or id>]
 *   then the command each rehearsal prints, which ends in --confirm
 *
 * Options for grant:
 *   --plan <basic|pro|business>   the plan to give
 *   --until <YYYY-MM-DD>          the last day it holds, in UTC. Leave it out
 *                                 for no end date
 *   --managed-ai                  include the plan's managed AI answers, which
 *                                 run on the platform key at the operator's
 *                                 cost. Off unless this flag is given. Refused
 *                                 with --plan basic, which includes none
 * Options for grant and revoke:
 *   --reason "<text>"             required. The organization's members can
 *                                 read a grant's reason, so write it for them
 *   --by "<name>"                 who approved it. Defaults to "Talvext operator"
 *   --confirm                     required to change anything, and then --org
 *                                 must be an id, not a slug
 *
 * --org takes any of the three handles an organization has: its status page
 * slug, its Clerk organization id (org_...), or its internal uuid.
 *
 * WITHOUT --confirm NOTHING IS WRITTEN. The script looks the organization
 * up, prints exactly what it would do, and stops with a non zero exit. That
 * is the default on purpose: the first run of any command is a rehearsal.
 *
 * WITH --confirm THE ORGANIZATION MUST BE NAMED BY AN ID, never by its slug
 * (docs/DECISIONS.md 2026-12-28). A slug belongs to whoever holds it today:
 * an admin can change it, and another organization can then take it. So a
 * rehearsal by slug and a confirmed run by the same slug could reach two
 * different organizations. The rehearsal therefore ends by printing the
 * exact command to run, with the organization's internal uuid in it, and a
 * confirmed run by slug is refused and prints the same.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from
 * .env.local (via node --env-file-if-exists) or the shell, and prints which
 * database host it is talking to before anything else. It never prints the
 * key, and no error path can: failures print a message and nothing more.
 *
 * Why a script and not a screen. A screen that waives a price is a screen
 * somebody can reach. This runs only where the service role key already is,
 * which is the operator's own terminal, and the database refuses the same
 * write from every signed in session.
 *
 * What the database does on its own, whatever this script does: stamps the
 * times, refuses a second open grant, refuses any edit but a revocation, and
 * writes the audit row an organization's admins read as "Plan waived by
 * Talvext" (migration 033). The checks here exist to say no clearly and
 * early, not to be the thing that keeps the data right.
 */

import { createClient } from '@supabase/supabase-js'

import { formatWaiverDate, planLabel } from '../src/lib/billing/waiver-view'
import {
  findOrganization,
  insertGrant,
  listGrants,
  readOpenGrant,
  revokeGrant,
  type GrantWithOrg,
  type NewGrant,
  type OrgForGrant,
  type OrgMatch,
} from '../src/lib/db/plan-grants'
import type { Database, GrantablePlan, OrgPlanGrant } from '../src/lib/db/types'

// ---------------------------------------------------------------------------
// Arguments. Pure: no environment, no network, no clock but the one passed in.

/** The arguments were wrong. The message is written for the operator. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UsageError'
  }
}

export const DEFAULT_OPERATOR = 'Talvext operator'

export type GrantCommand = {
  kind: 'grant'
  org: string
  plan: GrantablePlan
  reason: string
  by: string
  managedAi: boolean
  /** The last instant the grant holds, ISO, or null for no end date. */
  endsAt: string | null
  confirm: boolean
}
export type RevokeCommand = {
  kind: 'revoke'
  org: string
  reason: string
  by: string
  confirm: boolean
}
export type ListCommand = { kind: 'list'; org: string | null }
export type Command = GrantCommand | RevokeCommand | ListCommand

const VALUE_FLAGS = ['--org', '--plan', '--reason', '--until', '--by'] as const
const BARE_FLAGS = ['--managed-ai', '--confirm'] as const
type ValueFlag = (typeof VALUE_FLAGS)[number]
type BareFlag = (typeof BARE_FLAGS)[number]

const ALLOWED: Record<Command['kind'], ReadonlyArray<ValueFlag | BareFlag>> = {
  grant: ['--org', '--plan', '--reason', '--until', '--by', '--managed-ai', '--confirm'],
  revoke: ['--org', '--reason', '--by', '--confirm'],
  list: ['--org'],
}

function isValueFlag(arg: string): arg is ValueFlag {
  return (VALUE_FLAGS as readonly string[]).includes(arg)
}
function isBareFlag(arg: string): arg is BareFlag {
  return (BARE_FLAGS as readonly string[]).includes(arg)
}
function isGrantablePlan(value: string): value is GrantablePlan {
  return value === 'basic' || value === 'pro' || value === 'business'
}

/**
 * `--until 2027-06-30` as the last instant of that day in UTC. A real date,
 * in exactly that spelling, and not already past: a grant that has ended
 * before it starts gives nothing, and the database would refuse it anyway.
 */
export function parseUntil(value: string, now: Date): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new UsageError(`--until takes a date as YYYY-MM-DD. Got "${value}".`)
  }
  const endsAt = `${value}T23:59:59.999Z`
  const parsed = new Date(endsAt)
  // A day that does not exist (2027-02-30) either fails to parse or rolls
  // over into the next month; both show up as a different date coming back.
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== endsAt) {
    throw new UsageError(`--until "${value}" is not a real date.`)
  }
  if (parsed.getTime() <= now.getTime()) {
    throw new UsageError(`--until "${value}" has already passed. Give a date still to come.`)
  }
  return endsAt
}

function requireText(
  values: Map<ValueFlag, string>,
  flag: ValueFlag,
  bounds: { min: number; max: number },
  why: string,
): string {
  const value = (values.get(flag) ?? '').trim()
  if (value.length < bounds.min) throw new UsageError(`${flag} is required. ${why}`)
  if (value.length > bounds.max) {
    throw new UsageError(`${flag} is too long. Keep it under ${bounds.max} characters.`)
  }
  return value
}

/** argv, without node and the script path, to a command. Throws UsageError. */
export function parseArgs(argv: string[], now: Date = new Date()): Command {
  const [kind, ...rest] = argv
  if (kind !== 'grant' && kind !== 'revoke' && kind !== 'list') {
    throw new UsageError(
      kind ? `Unknown command "${kind}". Use grant, revoke or list.` : 'Say what to do: grant, revoke or list.',
    )
  }

  const values = new Map<ValueFlag, string>()
  const bare = new Set<BareFlag>()
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i]
    if (!isValueFlag(arg) && !isBareFlag(arg)) {
      throw new UsageError(`Unknown option "${arg}".`)
    }
    if (!ALLOWED[kind].includes(arg)) {
      throw new UsageError(`${arg} does not apply to ${kind}.`)
    }
    if (isBareFlag(arg)) {
      if (bare.has(arg)) throw new UsageError(`${arg} was given twice.`)
      bare.add(arg)
      continue
    }
    if (values.has(arg)) throw new UsageError(`${arg} was given twice.`)
    const value = rest[i + 1]
    // A value that looks like another option is a forgotten value, and
    // reading it as one would turn `--reason --confirm` into a reason.
    if (value === undefined || value.startsWith('--')) {
      throw new UsageError(`${arg} needs a value.`)
    }
    values.set(arg, value)
    i += 1
  }

  if (kind === 'list') {
    const org = (values.get('--org') ?? '').trim()
    return { kind, org: org === '' ? null : org }
  }

  const org = requireText(values, '--org', { min: 1, max: 200 }, 'Name the organization by its status page slug or an id.')
  const reason = requireText(
    values,
    '--reason',
    { min: 3, max: 500 },
    kind === 'grant'
      ? 'Say why the price is waived. The organization can read it.'
      : 'Say why the grant is being revoked.',
  )
  const by = values.has('--by')
    ? requireText(values, '--by', { min: 1, max: 120 }, 'Say who approved this.')
    : DEFAULT_OPERATOR
  const confirm = bare.has('--confirm')

  if (kind === 'revoke') return { kind, org, reason, by, confirm }

  const plan = (values.get('--plan') ?? '').trim().toLowerCase()
  if (!isGrantablePlan(plan)) {
    throw new UsageError(
      plan === 'free'
        ? '--plan free grants nothing. To take a grant away, use revoke.'
        : '--plan is required: basic, pro or business.',
    )
  }
  // Basic includes no managed AI answers on any footing, paid or waived, so
  // the flag would give nothing while the grant and the organization's audit
  // log went on saying it did. Refused here, and by a check on the table
  // (migration 036).
  if (plan === 'basic' && bare.has('--managed-ai')) {
    throw new UsageError(
      '--managed-ai does not apply to --plan basic. Basic includes no managed AI answers, so the flag would give nothing. Leave it out, or grant pro or business.',
    )
  }
  const until = values.get('--until')
  return {
    kind,
    org,
    plan,
    reason,
    by,
    managedAi: bare.has('--managed-ai'),
    endsAt: until === undefined ? null : parseUntil(until.trim(), now),
    confirm,
  }
}

// ---------------------------------------------------------------------------
// Running a command. Everything that touches the database arrives through
// `store`, so a test hands in a fake and proves what was and was not written.

export type GrantStore = {
  findOrganization: (ref: string) => Promise<OrgMatch>
  readOpenGrant: (orgId: string) => Promise<OrgPlanGrant | null>
  listGrants: (scope: { orgId: string } | { openOnly: true }) => Promise<GrantWithOrg[]>
  insertGrant: (grant: NewGrant) => Promise<OrgPlanGrant>
  revokeGrant: (
    grantId: string,
    revocation: { revokedBy: string; reason: string },
  ) => Promise<OrgPlanGrant | null>
}

export type RunDeps = {
  store: GrantStore
  print: (line: string) => void
  now: Date
}

/** Exit codes. Refused is its own code so a wrapper can tell "I did not do
 * it because you did not confirm" from "I tried and it failed". */
export const EXIT = { ok: 0, failed: 1, refused: 2 } as const

function describeOrg(org: OrgForGrant): string {
  const slug = org.status_page_slug ? `, status page ${org.status_page_slug}` : ''
  return `${org.name} (${org.clerk_org_id}, id ${org.id}${slug})`
}

function hasEnded(grant: Pick<OrgPlanGrant, 'ends_at'>, now: Date): boolean {
  return grant.ends_at !== null && Date.parse(grant.ends_at) <= now.getTime()
}

function describeTerm(endsAt: string | null): string {
  return endsAt ? `until ${formatWaiverDate(endsAt)} (${endsAt})` : 'no end date'
}

function describeGrant(grant: OrgPlanGrant, now: Date): string {
  const state =
    grant.revoked_at !== null
      ? `revoked ${grant.revoked_at} by ${grant.revoked_by}: ${grant.revoke_reason}`
      : hasEnded(grant, now)
        ? 'ENDED, still open'
        : 'in force'
  return (
    `${planLabel(grant.plan)}, ${describeTerm(grant.ends_at)}, ` +
    `managed AI ${grant.include_managed_ai ? 'included' : 'not included'}, ` +
    `granted ${grant.granted_at} by ${grant.granted_by}: ${grant.reason} [${state}]`
  )
}

/** One argument, quoted so a shell hands it back unchanged whatever is in
 * it. Single quotes stop every expansion; the one thing they cannot hold is
 * a single quote, which is closed, escaped and reopened. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

/**
 * The exact command that does what was just described, naming the
 * organization by its internal uuid. Built from the parsed command, not from
 * what was typed, so it says the same thing the rehearsal printed.
 */
export function confirmCommand(command: GrantCommand | RevokeCommand, orgId: string): string {
  const parts = ['npm run grant-plan --', command.kind, '--org', orgId]
  if (command.kind === 'grant') {
    parts.push('--plan', command.plan)
    // endsAt is the last instant of the day --until named, in UTC.
    if (command.endsAt) parts.push('--until', command.endsAt.slice(0, 10))
    if (command.managedAi) parts.push('--managed-ai')
  }
  parts.push('--reason', shellQuote(command.reason))
  if (command.by !== DEFAULT_OPERATOR) parts.push('--by', shellQuote(command.by))
  parts.push('--confirm')
  return parts.join(' ')
}

/**
 * Finds the organization a command names and says what was found. Answers
 * the organization and the handle it was found by, or the exit code to stop
 * with when there is nothing safe to act on.
 */
async function locate(
  ref: string,
  deps: RunDeps,
  changes: boolean,
): Promise<{ org: OrgForGrant; bySlug: boolean } | number> {
  const { store, print } = deps
  const match = await store.findOrganization(ref)
  const unchanged = changes ? ' Nothing was changed.' : ''
  if (match.kind === 'none') {
    print(`No organization matches "${ref}".${unchanged}`)
    return EXIT.failed
  }
  if (match.kind === 'ambiguous') {
    print(`"${ref}" names two organizations.`)
    print(`It is the id of: ${describeOrg(match.byId)}`)
    print(`It is the status page slug of: ${describeOrg(match.bySlug)}`)
    print(`Name the one you mean by its Clerk id (org_...).${unchanged}`)
    return EXIT.failed
  }
  return { org: match.org, bySlug: match.matchedBy === 'status_page_slug' }
}

/**
 * The end of a grant or revoke that must not write: a rehearsal, or a
 * confirmed run that named the organization by its slug. Both end the same
 * way, with the one command that is safe to run.
 */
function refuse(
  command: GrantCommand | RevokeCommand,
  org: OrgForGrant,
  bySlug: boolean,
  print: RunDeps['print'],
): number {
  if (command.confirm && bySlug) {
    print(
      'Nothing was changed. A change must name the organization by its id, not its status page slug: a slug can be changed, and then taken by another organization.',
    )
    print('To do it, run exactly this:')
  } else {
    print('Nothing was changed. To do it, run exactly this, which names the organization by its id:')
  }
  print(`  ${confirmCommand(command, org.id)}`)
  return EXIT.refused
}

async function runGrant(command: GrantCommand, deps: RunDeps): Promise<number> {
  const { store, print, now } = deps
  const found = await locate(command.org, deps, true)
  if (typeof found === 'number') return found
  const { org, bySlug } = found
  const open = await store.readOpenGrant(org.id)
  if (open && !hasEnded(open, now)) {
    print(`Organization: ${describeOrg(org)}`)
    print(`It already has a grant in force: ${describeGrant(open, now)}`)
    print('A grant cannot be edited. Revoke it first, then grant again. Nothing was changed.')
    return EXIT.failed
  }

  print(`Organization: ${describeOrg(org)}`)
  if (open) {
    print(`An earlier grant has ended and is still open: ${describeGrant(open, now)}`)
    print('It will be closed first, as revoked, so the new grant can be written.')
  }
  print(`Will grant: the ${planLabel(command.plan)} plan with the price waived, ${describeTerm(command.endsAt)}`)
  print(
    command.managedAi
      ? 'Managed AI answers: INCLUDED. They run on the platform key and the operator pays for them.'
      : "Managed AI answers: not included. The assistant runs on the organization's own provider key.",
  )
  print(`Reason, readable by the organization: ${command.reason}`)
  print(`Granted by: ${command.by}`)

  if (!command.confirm || bySlug) return refuse(command, org, bySlug, print)

  if (open) {
    await store.revokeGrant(open.id, {
      revokedBy: command.by,
      reason: 'Ended on its end date. Closed so a new grant could be written.',
    })
  }
  const grant = await store.insertGrant({
    orgId: org.id,
    plan: command.plan,
    reason: command.reason,
    grantedBy: command.by,
    includeManagedAi: command.managedAi,
    endsAt: command.endsAt,
  })
  print(`Done. Grant ${grant.id} is written and in force.`)
  print("The organization's audit log now reads: Plan waived by Talvext.")
  return EXIT.ok
}

async function runRevoke(command: RevokeCommand, deps: RunDeps): Promise<number> {
  const { store, print, now } = deps
  const found = await locate(command.org, deps, true)
  if (typeof found === 'number') return found
  const { org, bySlug } = found
  const open = await store.readOpenGrant(org.id)
  print(`Organization: ${describeOrg(org)}`)
  if (!open) {
    print('It has no open grant, so there is nothing to revoke. Nothing was changed.')
    return EXIT.failed
  }
  print(`Will revoke: ${describeGrant(open, now)}`)
  print(`Reason: ${command.reason}`)
  print(`Revoked by: ${command.by}`)
  print('From that moment the organization is on whatever plan it pays for, or the Free tier.')

  if (!command.confirm || bySlug) return refuse(command, org, bySlug, print)

  const revoked = await store.revokeGrant(open.id, {
    revokedBy: command.by,
    reason: command.reason,
  })
  if (!revoked) {
    print('That grant was revoked by someone else a moment ago. Nothing was changed by this run.')
    return EXIT.failed
  }
  print(`Done. Grant ${revoked.id} is revoked as of ${revoked.revoked_at}.`)
  print("The organization's audit log now reads: Plan waiver ended by Talvext.")
  return EXIT.ok
}

async function runList(command: ListCommand, deps: RunDeps): Promise<number> {
  const { store, print, now } = deps
  if (command.org === null) {
    const grants = await store.listGrants({ openOnly: true })
    print(grants.length === 0 ? 'No open grants.' : `Open grants: ${grants.length}`)
    for (const grant of grants) {
      print(`- ${grant.organization.name} (${grant.organization.clerk_org_id}): ${describeGrant(grant, now)}`)
    }
    return EXIT.ok
  }
  // A read, so a slug is as good a handle as any.
  const found = await locate(command.org, deps, false)
  if (typeof found === 'number') return found
  const { org } = found
  const grants = await store.listGrants({ orgId: org.id })
  print(`Organization: ${describeOrg(org)}`)
  print(grants.length === 0 ? 'It has never had a grant.' : `Grants, newest first: ${grants.length}`)
  for (const grant of grants) print(`- ${describeGrant(grant, now)}`)
  return EXIT.ok
}

export async function run(command: Command, deps: RunDeps): Promise<number> {
  if (command.kind === 'grant') return runGrant(command, deps)
  if (command.kind === 'revoke') return runRevoke(command, deps)
  return runList(command, deps)
}

// ---------------------------------------------------------------------------
// The entry point: the only part that reads the environment or builds a
// client. Kept out of the way of the tests by the guard at the bottom.

const USAGE = [
  'Usage:',
  '  npm run grant-plan -- grant  --org <slug or id> --plan <basic|pro|business> --reason "..." [--until YYYY-MM-DD] [--managed-ai] [--by "name"]',
  '  npm run grant-plan -- revoke --org <slug or id> --reason "..." [--by "name"]',
  '  npm run grant-plan -- list   [--org <slug or id>]',
  'Without --confirm, grant and revoke print what they would do, change nothing, and print the exact command that does it.',
  'With --confirm, --org must be an id (the uuid or org_...), never a slug.',
].join('\n')

/** The host of the database, for the operator to read before anything is
 * done. The host only: never the key, and never a path or query. */
export function databaseHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return 'an address that is not a URL'
  }
}

async function main(): Promise<number> {
  let command: Command
  try {
    command = parseArgs(process.argv.slice(2))
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    console.error(err.message)
    console.error(USAGE)
    return EXIT.failed
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !url.trim() || !key || !key.trim()) {
    console.error(
      'NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must both be set, in .env.local or the shell. See .env.example.',
    )
    return EXIT.failed
  }

  const host = databaseHost(url)
  const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
  console.log(`Database: ${host}${local ? ' (local)' : ' (NOT local: this is a real database)'}`)

  const db = createClient<Database>(url.trim(), key.trim(), { auth: { persistSession: false } })
  return run(command, {
    store: {
      findOrganization: (ref) => findOrganization(db, ref),
      readOpenGrant: (orgId) => readOpenGrant(db, orgId),
      listGrants: (scope) => listGrants(db, scope),
      insertGrant: (grant) => insertGrant(db, grant),
      revokeGrant: (grantId, revocation) => revokeGrant(db, grantId, revocation),
    },
    print: (line) => console.log(line),
    now: new Date(),
  })
}

// Run only when this file is the program, never when a test imports it.
if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((err: unknown) => {
      // The message is enough to act on. The key is never part of it: the
      // client sends it as a header and no error from it quotes a header.
      console.error(err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown failure')
      process.exit(EXIT.failed)
    })
}
