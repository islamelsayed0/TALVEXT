import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import * as copy from '@/app/_landing/copy'
import { SHOTS, type ShotCut } from '@/app/_landing/shots'
import { alt as shareAlt } from '@/app/opengraph-image'
import Home, { metadata } from '@/app/page'
import { PLAN_LIMITS } from '@/lib/billing/entitlements'
import { AI_PROVIDER_LABELS, AI_PROVIDERS } from '@/lib/chat/providers-meta'
import { decide, type EngineState } from '@/lib/monitoring/incident-engine'

// The page shows one thing to a visitor and another to someone signed in.
// Nobody is signed in here, so the visitor's branch is what gets rendered.
vi.mock('@clerk/nextjs', () => ({
  Show: ({ when, children }: { when: string; children: unknown }) =>
    when === 'signed-out' ? children : null,
}))

/**
 * The landing page, held to the house rules and to the code it describes.
 *
 *  - The words: no hyphens in prose (CLAUDE.md), "documents" never
 *    "articles" (2026-07-29 ruling), no email address, nothing promised that
 *    does not ship.
 *  - The large sentences: each one is a quote of the sample screen in its
 *    picture, held to what the capture run read off that screen.
 *  - The claims: every "live" row maps to something that exists, every "not
 *    yet" row to something that is absent, and the numbers come from the
 *    code that enforces them.
 *  - The rendered page: one h1, one main, a logical heading order, and
 *    every picture with its size and its words.
 *  - Silence: the moving background has no sound, by attribute, by script
 *    and in the file itself.
 *
 * What needs a real browser (the phone menu, sideways scroll, the focus
 * ring, the background playing) is in tests/e2e/landing.spec.mjs.
 */

const ROOT = path.resolve(__dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')
const exists = (file: string) => existsSync(path.join(ROOT, file))

/** Collect every prose string reachable from the copy module. */
function proseStrings(): string[] {
  const out: string[] = []
  const walk = (value: unknown): void => {
    if (typeof value === 'string') out.push(value)
    else if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object')
      Object.values(value).forEach(walk)
  }
  for (const [name, value] of Object.entries(copy)) {
    if (name === 'REPO_URL' || name === 'ISSUES_URL') continue // URLs, not prose
    walk(value)
  }
  return out
}

const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i

const html = renderToStaticMarkup(createElement(Home))
/** What a reader sees: the markup with every tag taken out. */
const text = html
  .replace(/<[^>]+>/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&#x27;/g, "'")
  .replace(/&quot;/g, '"')
  .replace(/\s+/g, ' ')

describe('landing copy', () => {
  it('contains no hyphens in prose', () => {
    for (const s of proseStrings()) {
      expect(s, `hyphen in: "${s}"`).not.toMatch(/-/)
    }
  })

  it('says documents, never articles', () => {
    for (const s of proseStrings()) {
      expect(s.toLowerCase(), `"article" in: "${s}"`).not.toContain('article')
    }
  })

  it('says systems and outages, never monitors and incidents', () => {
    for (const s of proseStrings()) {
      expect(s, `old word in: "${s}"`).not.toMatch(/\bmonitors?\b|\bincidents?\b/i)
    }
  })

  it('never promises what does not ship', () => {
    const banned = [
      /\bsms\b/i,
      /text message/i,
      /quiet hours/i,
      /automatically (opens|creates) a ticket/i,
      /hipaa/i,
      /complian(t|ce)/i,
      /every (minute|60 seconds)/i,
      // The assistant answers everyday IT questions and is handed the
      // office's documents when they match. It is not limited to them.
      /only (from|with|using) (your|the)( own| published)? documents/i,
      // A waiver is approved by hand today. Nothing is promised about later.
      /stays? waived/i,
      /when paid plans arrive/i,
      // Billing runs in test mode: there is a free plan, not an early access
      // period, and nobody is charged.
      /early access/i,
      // Nothing invented about who uses it.
      /trusted by/i,
      /\b\d[\d,.]*\+? (offices|teams|customers|organizations|users)\b/i,
    ]
    for (const s of proseStrings()) {
      for (const rule of banned) {
        expect(s, `banned claim in: "${s}"`).not.toMatch(rule)
      }
    }
  })

  it('gives no email address, in the words or on the page', () => {
    for (const s of proseStrings()) expect(s, `email in: "${s}"`).not.toMatch(EMAIL)
    expect(html).not.toMatch(EMAIL)
    expect(html).not.toContain('mailto:')
  })

  it('points the repository link at the real repository', () => {
    expect(copy.REPO_URL).toBe('https://github.com/islamelsayed0/TALVEXT')
  })

  it('sends a school or a charity to the repository issues to ask', () => {
    expect(copy.ISSUES_URL).toBe(`${copy.REPO_URL}/issues/new`)
    const link = html.match(/<a href="([^"]+)"[^>]*>([^<]*)<\/a>/g)?.find((a) => a.includes(copy.PRICE.nonprofits.cta))
    expect(link).toBeDefined()
    expect(link).toContain(`href="${copy.ISSUES_URL}"`)
    // And the words beside it say what happens: waived, approved by hand,
    // ask by opening an issue.
    expect(copy.PRICE.nonprofits.body).toMatch(/waived/)
    expect(copy.PRICE.nonprofits.body).toMatch(/approved by hand/)
    expect(copy.PRICE.nonprofits.body).toMatch(/open an issue/)
  })
})

describe('landing sentences: each one is what its picture shows', () => {
  /** The screen's heading, its opening sentence, or the two read together. */
  function shownOn(id: keyof typeof SHOTS, says: string): boolean {
    const { heading, sentence } = SHOTS[id].screen
    return sentence.includes(says) || heading === says || `${heading}. ${sentence}` === says
  }

  const quoted = [{ id: copy.HERO.shot, says: copy.HERO.says }, ...copy.SCREENS]

  it('has one large sentence for every picture on the page', () => {
    expect(quoted.map((q) => q.id).sort()).toEqual(Object.keys(SHOTS).sort())
  })

  it.each(quoted.map((q) => [q.id, q.says] as const))('%s says what its screen said when it was captured', (id, says) => {
    expect(SHOTS[id].screen.heading).not.toBe('')
    expect(shownOn(id, says), `"${says}" is not on the ${id} screen`).toBe(true)
  })

  it.each(copy.SCREENS.map((s) => [s.id, s] as const))('%s puts its sentence directly above its own picture', (id, screen) => {
    const section = html.slice(html.indexOf(`<section id="${id}"`))
    const says = section.indexOf(`>${screen.says.replace(/&/g, '&amp;')}</p>`)
    const picture = section.indexOf(SHOTS[id].desktop.files[0].src)
    expect(says).toBeGreaterThan(-1)
    expect(picture).toBeGreaterThan(says)
    expect(picture).toBeLessThan(section.indexOf('</section>'))
  })

  it('quotes the dashboard sentence in the caption of the first picture', () => {
    const caption = html.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/)?.[1] ?? ''
    expect(caption).toContain(`“${copy.HERO.says}”`)
    expect(html.indexOf(SHOTS.dashboard.desktop.files[0].src)).toBeLessThan(html.indexOf('<figcaption'))
  })

  it('says, beside the first picture, that the screens are rendered with sample data', () => {
    const caption = html.match(/<figcaption[^>]*>([\s\S]*?)<\/figcaption>/)?.[1] ?? ''
    expect(caption).toContain('These are the real screens rendered with sample data.')
    expect(caption).toContain('a made up law office')
  })
})

describe('landing claims: each one maps to something the code has, or lacks', () => {
  const notifications = readdirSync(path.join(ROOT, 'src/lib/notifications'))

  /** What makes each "live" row true. A row with no entry here fails. */
  const LIVE: Record<string, () => void> = {
    'Alerts by email, Discord and Slack': () => {
      // A sender for each of the three channels.
      expect(notifications).toContain('email.ts')
      expect(notifications).toContain('discord.ts')
      expect(notifications).toContain('slack.ts')
      // And the one place alerts fan out sends on all three, for an outage,
      // a certificate warning and a cost alert alike. One function holds the
      // three sends, and each of the three kinds of alert goes through it.
      const dispatch = read('src/lib/notifications/dispatch.ts')
      const deliver = dispatch.slice(
        dispatch.indexOf('async function deliver('),
        dispatch.indexOf('const INCIDENT_EVENTS'),
      )
      for (const call of ['senders.sendEmail(', 'senders.postDiscord(', 'senders.postSlack(']) {
        expect(deliver.split(call).length - 1, call).toBe(1)
        expect(dispatch.split(call).length - 1, call).toBe(1)
      }
      for (const fanOut of ['notifyIncidentEvent', 'notifyCertExpiry', 'notifyCostAlert']) {
        const body = dispatch.slice(dispatch.indexOf(`export async function ${fanOut}(`))
        const end = body.indexOf('\n}\n')
        expect(body.slice(0, end), fanOut).toMatch(
          /await deliver\(senders, (INCIDENT|CERT|COST)_EVENTS, \{\s*email:[\s\S]*discord:[\s\S]*slack:/,
        )
      }
      // "On every plan": no plan carries a switch for any of them.
      for (const limits of Object.values(PLAN_LIMITS)) {
        expect(
          Object.keys(limits).filter((k) => /alert|incident|outage|discord|slack/i.test(k)),
        ).toEqual([])
      }
    },
    'Public status pages': () => {
      expect(exists('src/app/status/[slug]/page.tsx')).toBe(true)
    },
    Inventory: () => {
      expect(exists('src/app/dashboard/inventory/page.tsx')).toBe(true)
    },
  }

  /** What makes each "not yet" row true: the thing is absent. Empty today.
   * "Alerts in Slack" was the one entry, and its check failed, as it was
   * written to, the day Slack code appeared under src/lib/notifications. */
  const ABSENT: Record<string, () => void> = {}

  it('has a check for every row, and no check without a row', () => {
    expect(copy.ALSO_LIVE.map((r) => r.what).sort()).toEqual(Object.keys(LIVE).sort())
    expect(copy.NOT_YET.map((r) => r.what).sort()).toEqual(Object.keys(ABSENT).sort())
  })

  it.each(Object.entries(LIVE))('live: %s', (_what, check) => check())

  // One case for each "not yet" row, named for it, so a row's check runs and
  // fails by itself. With no rows there is nothing to run, and a loop over
  // nothing passes without having looked at anything. So the empty list gets
  // a case of its own that looks at the page instead.
  const absent = Object.entries(ABSENT)
  if (absent.length > 0) {
    it.each(absent)('not yet: %s', (_what, check) => check())
  } else {
    it('lists nothing as "not yet", and the page draws no such row', () => {
      expect(copy.NOT_YET).toEqual([])
      expect(html).not.toContain(`>${copy.ALSO.notYet}</span>`)
      expect(copy.ALSO.says).not.toMatch(/not built yet/)
    })
  }

  it('counts the rows it then lists', () => {
    // The second sentence is there exactly when something is not built, so
    // the page never says "0 are not built yet" and never hides a row.
    const notBuilt = copy.NOT_YET.length
    const second =
      notBuilt === 0 ? '' : ` ${notBuilt} ${notBuilt === 1 ? 'is' : 'are'} not built yet.`
    expect(copy.ALSO.says).toBe(`${copy.ALSO_LIVE.length} more things are live today.${second}`)
    expect(html.split(`>${copy.ALSO.live}</span>`)).toHaveLength(copy.ALSO_LIVE.length + 1)
    expect(html.split(`>${copy.ALSO.notYet}</span>`)).toHaveLength(copy.NOT_YET.length + 1)
  })

  it('keeps a row that left the table from leaving a claim behind', () => {
    // The outage paragraph leans on status pages, and the systems paragraph
    // on email, Discord and Slack. Both must still be rows.
    const outages = copy.SCREENS.find((s) => s.id === 'outages')!.body
    const systems = copy.SCREENS.find((s) => s.id === 'systems')!.body
    expect(outages).toMatch(/status page/)
    expect(systems).toMatch(/an alert by email, in Discord or in Slack/)
    expect(Object.keys(LIVE)).toContain('Public status pages')
    expect(Object.keys(LIVE)).toContain('Alerts by email, Discord and Slack')
  })

  const WORD = ['zero', 'one', 'two', 'three', 'four', 'five']

  it('states the free plan as the code enforces it', () => {
    const { orgLimit, monitorLimit } = PLAN_LIMITS.free
    expect(copy.PRICE.says).toContain(
      `covers ${WORD[orgLimit]} organization and ${WORD[monitorLimit!]} systems`,
    )
  })

  it('names the plan that carries cloud costs', () => {
    const plans = Object.entries(PLAN_LIMITS).filter(([, l]) => l.cloudCosts).map(([p]) => p)
    expect(plans).toEqual(['business'])
    expect(copy.SCREENS.find((s) => s.id === 'costs')!.body).toContain('part of the Business plan')
  })

  it('says how far cloud costs have met a real cloud, as the README and the write up do', () => {
    const body = copy.SCREENS.find((s) => s.id === 'costs')!.body
    const flat = (file: string) => read(file).replace(/\s+/g, ' ')

    // The two documents, in their own words: one real call, and three things
    // that have not had one.
    for (const doc of [flat('README.md'), flat('docs/WRITEUP.md')]) {
      expect(doc).toContain('The Azure cost API was called against a real subscription once')
      expect(doc).toMatch(
        /The federated connection, the daily job and everything on AWS have not( run against a real cloud)?\./,
      )
      expect(doc).toContain('Their tests use answers written by hand')
    }
    // The page, in plainer words, with the same line between the two.
    expect(body).toContain('Reading costs from Azure was checked once against a real subscription.')
    expect(body).toContain(
      'Connecting without a password, the daily run and everything on AWS have not been run against a real cloud yet.',
    )
    expect(body).toContain('Their tests use answers written by hand.')
    // It used to say no real account had ever been touched, which the
    // README contradicts.
    expect(body).not.toMatch(/not against a live account|recorded answers|never/i)

    // And the tree agrees with both: a live check that runs only when a real
    // subscription is configured, beside unit tests that say they imitate.
    expect(read('tests/azure-live-verification.test.ts')).toContain(
      "describe.skipIf(!configured)('live Azure pull against the real subscription'",
    )
    expect(read('tests/azure-costs.test.ts')).toContain('Everything here is FIXTURE tested')
    expect(exists('tests/aws-live-verification.test.ts')).toBe(false)
  })

  it('states the shortest check interval, which is the same on every plan', () => {
    // src/lib/db/monitors.ts refuses anything under 300 seconds, for every
    // plan alike, so "every five minutes on every plan" holds for free too.
    const monitors = read('src/lib/db/monitors.ts')
    expect(monitors).toMatch(/intervalSeconds < 300\b/)
    expect(copy.SCREENS.find((s) => s.id === 'systems')!.body).toContain(
      `as often as every ${WORD[300 / 60]} minutes on every plan`,
    )
  })

  it('states when an outage opens: on the second failed check in a row', () => {
    // Asked of the engine that decides, not of a comment in it. A system
    // with nothing wrong fails a check, then fails the next one.
    const healthy: EngineState = { failingSince: null, openIncidentId: null, lastResolved: null }
    const first = decide(healthy, {
      id: 'check-1',
      status: 'down',
      checkedAt: '2026-12-27T10:00:00.000Z',
    })
    // The first failure opens nothing. It is remembered and waited on.
    expect(first).toEqual({ kind: 'await_confirmation', failingSince: '2026-12-27T10:00:00.000Z' })
    const afterFirst: EngineState = { ...healthy, failingSince: '2026-12-27T10:00:00.000Z' }

    const second = decide(afterFirst, {
      id: 'check-2',
      status: 'down',
      checkedAt: '2026-12-27T10:05:00.000Z',
    })
    // The second in a row opens the outage, dated from the first.
    expect(second.kind).toBe('open')
    expect(second).toMatchObject({ openedAt: '2026-12-27T10:00:00.000Z' })

    // "One missed check does not raise an alarm": a failure followed by a
    // healthy check opens nothing at all.
    const recovered = decide(afterFirst, {
      id: 'check-2',
      status: 'up',
      checkedAt: '2026-12-27T10:05:00.000Z',
    })
    expect(recovered).toEqual({ kind: 'record_blip' })

    // "It closes by itself when the system is back."
    const back = decide(
      { failingSince: null, openIncidentId: 'outage-1', lastResolved: null },
      { id: 'check-3', status: 'up', checkedAt: '2026-12-27T10:10:00.000Z' },
    )
    expect(back.kind).toBe('resolve')

    const body = copy.SCREENS.find((s) => s.id === 'outages')!.body
    expect(body).toContain('fails two checks in a row, so one missed check does not raise an alarm')
    expect(body).toContain('It closes by itself when the system is back.')
  })

  it('describes the assistant as the code builds it', () => {
    expect(read('src/lib/chat/system-prompt.ts')).toContain('everyday IT questions')
    expect(copy.HERO.sub).toContain('everyday IT questions, using your own documents')
    // Published documents only, and only those the asker may read.
    expect(read('src/lib/chat/retrieval.ts')).toContain(".eq('status', 'published')")
    expect(copy.SCREENS.find((s) => s.id === 'documents')!.body).toMatch(/never uses a draft/)
  })

  it('names the AI providers a key can come from', () => {
    const names = AI_PROVIDERS.map((p) => AI_PROVIDER_LABELS[p])
    expect(copy.PRICE.everyone.body).toContain(
      `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]} key`,
    )
  })

  it('shows the ticket policy word for word as the migration has it', () => {
    const migration = read('supabase/migrations/20260723230000_005_tickets.sql')
    expect(migration).toContain(copy.BUILT.policy)
    expect(html).toContain('members read own tickets, org admins read all')
  })

  it('backs the rows of "How it is built" that name a thing in the tree', () => {
    expect(exists('infra/azure-cost-reader')).toBe(true)
    expect(exists('infra/aws-cost-reader')).toBe(true)
    expect(read('supabase/migrations/20260729100000_013_audit_log.sql')).toContain('audit_log is append only')
    expect(exists('tests/isolation')).toBe(true)
    expect(exists('src/app/(legal)/accessibility/page.tsx')).toBe(true)
  })

  /** Every migration, comment lines taken out, so prose in a comment can
   * neither satisfy a check nor trip one. */
  const MIGRATIONS = readdirSync(path.join(ROOT, 'supabase/migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .map((file) => ({
      file,
      sql: read(`supabase/migrations/${file}`)
        .split('\n')
        .filter((line) => !line.trimStart().startsWith('--'))
        .join('\n'),
    }))
  const migration = (name: string) => MIGRATIONS.find((m) => m.file.includes(name))!.sql
  const builtRow = (term: string) => copy.BUILT.rows.find((r) => r.term === term)!.body

  it('says of the audit log what migration 013 enforces, and no more', () => {
    const sql = migration('_013_audit_log')
    const row = builtRow('Audit log')

    // "A trigger refuses edits and deletions of its rows": a row trigger,
    // before every update and every delete, that raises.
    expect(sql).toMatch(
      /create trigger audit_log_block_rewrite\s+before update or delete on public\.audit_log\s+for each row execute function public\.audit_log_block_rewrite\(\);/,
    )
    expect(sql).toContain("raise exception 'audit_log is append only: % is not allowed', tg_op;")

    // "by any signed in user": a session can read the log and do nothing
    // else to it, and a visitor cannot even read it.
    expect(sql).toContain('revoke all on table public.audit_log from anon, authenticated;')
    expect(sql).toContain('grant select on table public.audit_log to authenticated;')
    expect(sql).not.toMatch(/create policy[^;]*on public\.audit_log\s+for (insert|update|delete|all)/)

    // "and by Talvext's own server code": the server's role is the one that
    // holds every privilege on the table, so for it the trigger is the only
    // thing in the way, and the trigger makes no exception for it.
    expect(sql).toContain('grant all on table public.audit_log to service_role;')
    const guard = sql.slice(
      sql.indexOf('create function public.audit_log_block_rewrite()'),
      sql.indexOf('create trigger audit_log_block_rewrite'),
    )
    expect(guard).not.toMatch(/service_role|current_user|session_user|auth\.role|current_setting/)

    // "The one exception is deleting an organization, which removes its log
    // with it": the cascade, and the one branch of the trigger that lets a
    // delete through, taken only when the organization is already gone.
    expect(sql).toMatch(
      /org_id\s+uuid not null references public\.organizations \(id\) on delete cascade/,
    )
    expect(guard.match(/return old;/g)).toHaveLength(1)
    expect(guard).toMatch(
      /if tg_op = 'DELETE'\s+and not exists \(select 1 from public\.organizations where id = old\.org_id\) then\s+return old;\s+end if;\s+raise exception/,
    )

    // No later migration loosens any of it: none touches the trigger, its
    // function or the table's privileges, and none empties the table.
    for (const m of MIGRATIONS.filter((x) => !x.file.includes('_013_audit_log'))) {
      expect(m.sql, m.file).not.toMatch(/audit_log_block_rewrite/)
      expect(m.sql, m.file).not.toMatch(/(grant|revoke)[^;]*on table public\.audit_log\b/i)
      expect(m.sql, m.file).not.toMatch(/truncate[^;]*\baudit_log\b/i)
      expect(m.sql, m.file).not.toMatch(/drop (table|trigger)[^;]*\baudit_log\b/i)
    }

    expect(row).toBe(
      'Append only at the database. A trigger refuses edits and deletions of its rows by any signed in user and by Talvext’s own server code. The one exception is deleting an organization, which removes its log with it.',
    )
    // What it used to say, and cannot. "grant all" includes truncation, which
    // fires no row trigger, and the owner of the database is above any
    // trigger. The server has no way to ask for either, but a role does.
    expect(row).not.toMatch(/every role|any role|including ours|no one can|nobody can/i)
  })

  it('says of the status page role what migration 011 grants, and no more', () => {
    const sql = migration('_011_status_pages')
    const row = builtRow('Status pages')

    // "A fixed list of columns on four tables": the grants, read from the SQL.
    const granted = Object.fromEntries(
      [...sql.matchAll(/grant select \(([^)]+)\)\s+on table public\.(\w+) to anon;/g)].map((m) => [
        m[2],
        m[1].split(',').map((c) => c.trim()),
      ]),
    )
    expect(granted).toEqual({
      organizations: ['id', 'name', 'status_page_slug'],
      monitors: ['id', 'org_id', 'name', 'last_status'],
      monitor_daily_rollups: ['monitor_id', 'org_id', 'day', 'uptime_percent', 'check_count'],
      incidents: ['id', 'org_id', 'monitor_id', 'status', 'opened_at', 'resolved_at'],
    })
    expect(row).toContain(
      `granted read access to a fixed list of columns on ${WORD[Object.keys(granted).length]} tables`,
    )

    // "Read access", and "not to every column": in no migration is the
    // anonymous role given a whole table, or any verb but select. Every
    // grant it holds on a table names its columns.
    const anonGrants = MIGRATIONS.flatMap((m) =>
      [...m.sql.matchAll(/grant\s+([^;]*?)\s+on table public\.(\w+)\s+to\s+([^;]*);/gi)]
        .filter((g) => /\banon\b/.test(g[3]))
        .map((g) => ({ file: m.file, verbs: g[1].replace(/\s+/g, ' '), table: g[2] })),
    )
    expect(anonGrants.map((g) => g.table).sort()).toEqual(
      [...Object.keys(granted), 'platform_heartbeat'].sort(),
    )
    for (const g of anonGrants) {
      expect(g.verbs, `${g.file}: ${g.table}`).toMatch(/^select \([a-z_, ]+\)$/)
    }
    // And the columns left out are real ones: the address a system is
    // checked at, and the identifier that ties an organization to its
    // sign in. Neither is in the list.
    expect(migration('_003_monitors')).toMatch(/create table public\.monitors \([^;]*\burl\b/)
    expect(granted.monitors).not.toContain('url')
    expect(granted.organizations).not.toContain('clerk_org_id')

    // "Only for organizations that turned their page on": one policy for
    // each of the four tables, each asking the same question.
    const policies = [
      ...sql.matchAll(
        /on public\.(\w+)\s+for select\s+to anon\s+using \(public\.status_page_is_public\((?:id|org_id)\)\);/g,
      ),
    ].map((m) => m[1])
    expect(policies.sort()).toEqual(Object.keys(granted).sort())
    expect(row).toContain('and only for organizations that turned their page on')

    // The page asks for nothing outside the list. Some of what it asks for
    // it never prints (the identifiers, the daily check count), which is why
    // the sentence says "a fixed list" and not "what the page shows".
    const layer = read('src/lib/db/status-page.ts')
    const asked = [...layer.matchAll(/anon\s*\.from\('(\w+)'\)\s*\.select\('([^']+)'\)/g)].map(
      (m) => ({ table: m[1], columns: m[2].split(',').map((c) => c.trim()) }),
    )
    expect(asked.map((a) => a.table).sort()).toEqual(Object.keys(granted).sort())
    for (const a of asked) {
      for (const column of a.columns) expect(granted[a.table], `${a.table}.${column}`).toContain(column)
    }
    expect(read('src/lib/status/status-view.ts')).toContain('check_count')
    expect(html).not.toContain('check_count')

    expect(row).toBe(
      'They read the database as an anonymous role. For status pages that role is granted read access to a fixed list of columns on four tables, not to every column, and only for organizations that turned their page on.',
    )
    expect(row).not.toMatch(/only the columns the page shows/)
  })

  it('does not link the pricing page, which stays unlinked until billing is live', () => {
    expect(html).not.toContain('/pricing')
  })
})

describe('landing page, as rendered', () => {
  it('has exactly one h1, in two lines that never wrap', () => {
    expect(html.split('<h1').length - 1).toBe(1)
    const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)![1]
    const lines = [...h1.matchAll(/<span class="([^"]*)">([^<]*)<\/span>/g)]
    expect(lines.map((l) => l[2].trim())).toEqual([...copy.HERO.title])
    for (const line of lines) expect(line[1]).toContain('whitespace-nowrap')
  })

  it('has one main, and it is the skip link target', () => {
    expect(html.split('<main').length - 1).toBe(1)
    expect(html).toContain('<main id="main-content">')
  })

  it('keeps a logical heading order: never a level skipped on the way down', () => {
    const levels = [...html.matchAll(/<h([1-6])[\s>]/g)].map((m) => Number(m[1]))
    expect(levels[0]).toBe(1)
    for (let i = 1; i < levels.length; i++) {
      expect(levels[i] - levels[i - 1], `h${levels[i - 1]} then h${levels[i]}`).toBeLessThanOrEqual(1)
    }
  })

  it('names every section by its heading', () => {
    const sections = [...html.matchAll(/<section id="([^"]+)"( aria-labelledby="([^"]+)")?/g)]
    for (const s of sections.filter((m) => m[1] !== 'top')) {
      expect(s[3], `section ${s[1]}`).toBeDefined()
      expect(html).toContain(`<h2 id="${s[3]}"`)
    }
    // The order the owner approved, with the Dashboard section gone.
    expect(sections.map((m) => m[1])).toEqual([
      'top', 'systems', 'outages', 'support', 'tickets', 'documents', 'costs', 'live', 'price', 'built', 'start',
    ])
  })

  it('points every link on the page at something that is there', () => {
    const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))
    for (const [, href] of html.matchAll(/<a[^>]* href="#([^"]+)"/g)) {
      expect(ids.has(href), `#${href}`).toBe(true)
    }
    expect([...ids].length).toBe([...html.matchAll(/ id="([^"]+)"/g)].length)
  })

  it('underlines every link that sits inside a sentence', () => {
    for (const label of [copy.HERO.noteLink, 'Read the statement']) {
      const link = html.match(new RegExp(`<a[^>]*class="([^"]*)"[^>]*>${label}</a>`))
      expect(link, label).not.toBeNull()
      expect(link![1]).toMatch(/\bunderline\b/)
    }
  })

  it('shows no hyphen anywhere a reader can see', () => {
    expect(text).not.toMatch(/-/)
  })

  it('carries the title and description the tab and a shared link show', () => {
    expect(metadata.title).toBe('Talvext: your office IT, in plain sentences')
    expect(String(metadata.title)).not.toMatch(/[-–—]/)
    expect(metadata.description).toBe(copy.HERO.sub)
    // The picture a shared link shows says the same thing.
    expect(shareAlt).toBe('Talvext: your office IT, in plain sentences')
    const share = read('src/app/opengraph-image.tsx')
    // Drawn large it is the headline less its first two words, which is
    // what fits the picture's one title line.
    const drawn = share.match(/title: '([^']+)'/)?.[1] ?? ''
    expect(drawn).not.toBe('')
    expect(copy.HERO.title.join(' ')).toContain(drawn)
    expect(share).not.toMatch(/calm place/)
  })
})

describe('landing pictures', () => {
  /** The pixel size of a WebP file, read from its header. */
  function webpSize(file: string): { width: number; height: number } {
    const b = readFileSync(file)
    expect(b.toString('ascii', 0, 4)).toBe('RIFF')
    expect(b.toString('ascii', 8, 12)).toBe('WEBP')
    const kind = b.toString('ascii', 12, 16)
    if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
    if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
    }
    throw new Error(`unknown WebP kind ${kind} in ${file}`)
  }

  const cuts = Object.entries(SHOTS).flatMap(([id, shot]) =>
    (['phone', 'tablet', 'desktop'] as const).map((art) => [`${id} ${art}`, shot[art] as ShotCut] as const),
  )

  it.each(cuts)('%s: every file is there, at the size the page declares', (_name, cut) => {
    expect(cut.files.map((f) => f.w)).toEqual([cut.width, cut.width * 2])
    for (const f of cut.files) {
      const file = path.join(ROOT, 'public', f.src)
      expect(existsSync(file), f.src).toBe(true)
      const real = webpSize(file)
      expect(real.width, f.src).toBe(f.w)
      // The same shape as the box the page holds open for it, so nothing
      // moves when it arrives.
      expect(Math.abs(real.height - (cut.height * f.w) / cut.width), f.src).toBeLessThanOrEqual(1)
    }
  })

  it('gives every image a width, a height and words', () => {
    const imgs = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0])
    expect(imgs).toHaveLength(Object.keys(SHOTS).length)
    for (const img of imgs) {
      expect(img).toMatch(/ width="\d+"/)
      expect(img).toMatch(/ height="\d+"/)
      const alt = img.match(/ alt="([^"]*)"/)?.[1] ?? ''
      expect(alt.trim().length, img).toBeGreaterThan(40)
    }
  })

  it('gives every other source its own width and height too', () => {
    const sources = [...html.matchAll(/<source[^>]*srcSet="[^"]*"[^>]*>|<source[^>]*srcset="[^"]*"[^>]*>/g)].map((m) => m[0])
    expect(sources).toHaveLength(Object.keys(SHOTS).length * 2)
    for (const s of sources) {
      expect(s).toMatch(/ width="\d+"/)
      expect(s).toMatch(/ height="\d+"/)
      expect(s).toMatch(/ media="\(max-width: \d+px\)"/)
      expect(s).toMatch(/ sizes="[^"]+"/)
    }
  })

  it('serves nothing the page does not name, and names nothing that is missing', () => {
    const named = new Set(
      Object.values(SHOTS).flatMap((s) => [s.phone, s.tablet, s.desktop].flatMap((c) => c.files.map((f) => path.basename(f.src)))),
    )
    const onDisk = readdirSync(path.join(ROOT, 'public/landing'))
    // The two files of the moving background, and the pictures. Nothing else.
    expect(onDisk.filter((f) => !named.has(f)).sort()).toEqual(['hero-poster.jpg', 'hero.mp4'])
    for (const f of named) expect(html, f).toContain(`/landing/${f}`)
  })

  it('fetches the first picture first and leaves the rest until they are near', () => {
    const imgs = [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0])
    expect(imgs[0]).toMatch(/fetchPriority="high"|fetchpriority="high"/)
    expect(imgs[0]).not.toContain('loading="lazy"')
    for (const img of imgs.slice(1)) expect(img).toContain('loading="lazy"')
  })
})

describe('landing footer', () => {
  const footer = html.slice(html.indexOf('<footer'))
  const opening = footer.slice(0, footer.indexOf('>') + 1)

  it('stands on the solid page ground, with its space inside that ground', () => {
    expect(opening).toContain('bg-background')
    expect(opening).not.toMatch(/\bmt-\d/)
    expect(opening).toMatch(/\bpt-/)
  })

  it('carries every legal link the other public pages carry', () => {
    const shared = read('src/components/site-footer.tsx')
    const links = [...shared.slice(shared.indexOf('LEGAL_LINKS'), shared.indexOf('] as const')).matchAll(/href: '([^']+)', label: '([^']+)'/g)]
    expect(links.length).toBeGreaterThanOrEqual(3)
    for (const [, href, label] of links) {
      expect(footer).toMatch(new RegExp(`<a[^>]*href="${href}"[^>]*>${label}</a>`))
    }
  })

  it('gives every link room for a finger on a touch screen', () => {
    const links = [...footer.matchAll(/<a[^>]*class="([^"]*)"/g)].map((m) => m[1])
    expect(links.length).toBeGreaterThan(8)
    for (const cls of links) {
      expect(cls).toContain('max-lg:min-h-11')
      expect(cls).toContain('pointer-coarse:min-h-11')
    }
  })
})

describe('landing background: it moves, it can be stopped, and it is silent', () => {
  const video = html.match(/<video[^>]*>/)?.[0] ?? ''

  /**
   * The handler type of every track in an MP4 file: 'vide' for pictures,
   * 'soun' for sound. Walks moov > trak > mdia > hdlr, which is where a
   * track says what it is.
   */
  function trackKinds(file: Buffer): string[] {
    const kinds: string[] = []
    const walk = (start: number, end: number, trail: string) => {
      let at = start
      while (at + 8 <= end) {
        let size = file.readUInt32BE(at)
        const type = file.toString('latin1', at + 4, at + 8)
        let header = 8
        if (size === 1) {
          size = Number(file.readBigUInt64BE(at + 8))
          header = 16
        } else if (size === 0) size = end - at
        if (size < header) break
        const here = `${trail}/${type}`
        if (here === '/moov' || here === '/moov/trak' || here === '/moov/trak/mdia') {
          walk(at + header, at + size, here)
        } else if (here === '/moov/trak/mdia/hdlr') {
          // version and flags, a reserved word, then the handler type.
          kinds.push(file.toString('latin1', at + header + 8, at + header + 12))
        }
        at += size
      }
    }
    walk(0, file.length, '')
    return kinds
  }

  /** A box: its size, its name, its contents. */
  const box = (type: string, ...parts: Buffer[]) => {
    const body = Buffer.concat(parts)
    const head = Buffer.alloc(8)
    head.writeUInt32BE(body.length + 8)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, body])
  }
  const track = (kind: string) =>
    box('trak', box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from(kind, 'latin1'), Buffer.alloc(12))))

  it('can tell a file with sound from one without (the check is able to fail)', () => {
    expect(trackKinds(box('moov', track('vide')))).toEqual(['vide'])
    expect(trackKinds(box('moov', track('vide'), track('soun')))).toEqual(['vide', 'soun'])
  })

  it('has no sound track in the file itself', () => {
    const kinds = trackKinds(readFileSync(path.join(ROOT, 'public/landing/hero.mp4')))
    expect(kinds).toEqual(['vide'])
  })

  it('is muted, plays inline and offers no controls', () => {
    expect(video).not.toBe('')
    expect(video).toMatch(/ muted=""/)
    expect(video).toMatch(/ playsInline=""| playsinline=""/)
    expect(video).not.toMatch(/ controls\b/)
  })

  it('reasserts the mute and pins the volume to zero when it mounts', () => {
    const source = read('src/app/_landing/hero-background.tsx')
    expect(source).toContain('v.muted = true')
    expect(source).toContain('v.volume = 0')
    expect(source).not.toMatch(/muted = false|volume = (?!0\b)/)
  })

  it('has nothing else on the page that could make a sound', () => {
    const files = [
      'src/app/page.tsx',
      ...readdirSync(path.join(ROOT, 'src/app/_landing')).map((f) => `src/app/_landing/${f}`),
    ].filter((f) => statSync(path.join(ROOT, f)).isFile())
    expect(files.length).toBeGreaterThan(4)
    for (const f of files) {
      const source = read(f)
      expect(source, f).not.toMatch(/<audio\b/)
      expect(source, f).not.toMatch(/new Audio\(/)
      expect(source, f).not.toMatch(/AudioContext/)
    }
    expect(html).not.toContain('<audio')
    expect(html.split('<video').length - 1).toBe(1)
  })

  it('is decoration: hidden from assistive technology and out of the tab order', () => {
    expect(video).toContain('aria-hidden="true"')
    expect(html).toMatch(/<div class="landing-backdrop" aria-hidden="true">/)
  })

  it('shows the poster first and fetches the video only when it will play', () => {
    expect(video).toContain('poster="/landing/hero-poster.jpg"')
    expect(video).toContain('preload="none"')
    // No autoplay attribute: the script starts it, after it has checked what
    // the visitor asked their system for. With no script the poster stays.
    expect(video).not.toMatch(/autoplay/i)
    const source = read('src/app/_landing/hero-background.tsx')
    expect(source).toContain("window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false")
    expect(source).toContain('saveData')
  })

  it('can be stopped, by a button that says what it does (WCAG 2.2.2)', () => {
    // Before any script the background is still, so the button offers to
    // start it; once it plays the same button offers to stop it.
    expect(html).toMatch(new RegExp(`<button type="button"[^>]*>[\\s\\S]*?${copy.HERO.motion.play}</button>`))
    const source = read('src/app/_landing/hero-background.tsx')
    expect(source).toContain('{moving ? pause : play}')
    expect(source).toContain('v.pause()')
  })

  it('belongs to the hero: cut to it, and faded into the page', () => {
    const css = read('src/app/globals.css')
    const backdrop = css.match(/\.landing-backdrop\s*\{[^}]*\}/)?.[0] ?? ''
    expect(backdrop).toContain('position: absolute')
    expect(backdrop).toContain('overflow: hidden')
    expect(backdrop).toMatch(/mask-image: linear-gradient\(to bottom, #000 0, #000 \d+%, transparent 100%\)/)
    const rule = css.match(/\.landing-hero-video\s*\{[^}]*\}/)?.[0] ?? ''
    expect(rule).toContain('position: absolute')
    expect(css).not.toMatch(/\.landing-hero-(video|overlay)\s*\{[^}]*position: fixed/)
    // And it is inside the hero section, not beside the page.
    const hero = html.slice(html.indexOf('<section id="top"'), html.indexOf('<section id="systems"'))
    expect(hero).toContain('<video')
  })
})
