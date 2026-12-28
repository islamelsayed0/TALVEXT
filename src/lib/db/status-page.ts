import 'server-only'

import {
  isValidStatusSlug,
  uptimeWindow,
  type UptimeWindow,
} from '@/lib/status/status-view'

import { createAnonClient, createOrgScopedClient } from './client'
import { OrgNotSyncedError } from './monitors'

/**
 * Data layer for the public status page (BRD F9, CLAUDE.md rule 7). Two halves:
 * the anonymous public read (createAnonClient, no session), which the RLS
 * policies in migration 011 constrain to opted-in orgs and narrow columns; and
 * the admin settings read and save (org scoped client), gated by the admin
 * update policy on organizations. The database is the boundary either way.
 */

export type PublicStatusMonitor = {
  id: string
  name: string
  last_status: 'up' | 'down' | null
}
export type PublicStatusRollup = {
  monitor_id: string
  day: string
  uptime_percent: number
  check_count: number
}
export type PublicStatusIncident = {
  id: string
  monitor_id: string
  status: string
  opened_at: string
  resolved_at: string | null
}
export type PublicStatusPage = {
  org: { id: string; name: string; slug: string }
  monitors: PublicStatusMonitor[]
  /** Every rollup inside `window`, and none outside it. */
  rollups: PublicStatusRollup[]
  /** The days the rollups were asked for. The page draws exactly these. */
  window: UptimeWindow
  incidents: PublicStatusIncident[]
}

/** How far back the public page reaches. Exported because the privacy policy
 * states both numbers, and tests/legal-pages.test.ts fails when they differ.
 * These bound the page's own queries only: the anon policies in migration
 * 011 carry no date, which the policy also says. */
export const HEATMAP_DAYS = 90
export const INCIDENT_DAYS = 30

/**
 * The uptime window: HEATMAP_DAYS UTC calendar days, ending today and
 * counting today. Ninety days ending 27 December begin on 29 September.
 *
 * The lower bound used to be "today minus ninety days", which with today
 * counted is ninety one days. The heatmap drew ninety of them and the
 * headline figure was averaged over all ninety one. Exported for tests.
 */
export function rollupWindow(now: Date = new Date()): UptimeWindow {
  return uptimeWindow(now.toISOString().slice(0, 10), HEATMAP_DAYS)
}

/**
 * How many rollups one request asks for. The API hands back at most 1,000
 * rows to a single read (max_rows in supabase/config.toml) and says nothing
 * when it cuts one short, so the window is read a page at a time.
 */
export const ROLLUP_PAGE_SIZE = 1000

/** A stop for a read that never ends. A million rows is past any real page. */
const ROLLUP_MAX_PAGES = 1000

type AnonClient = Pick<ReturnType<typeof createAnonClient>, 'from'>

/**
 * Every rollup of one organization inside the window, read in pages.
 *
 * One row is one monitor on one day, so fifteen monitors with a full window
 * are 1,350 rows: more than a single read returns. The single read this
 * replaces came back cut at 1,000 with no error, in no stated order, and the
 * page printed uptime figures from whichever rows had survived.
 *
 * The order is day then monitor, which is the table's primary key in another
 * order, so it is total: no two rows tie and a page boundary always falls in
 * the same place. Rows are only ever added for today and yesterday, at the
 * end of that order, so a sweep writing while this reads cannot shift an
 * earlier page.
 *
 * It stops on an empty page and on nothing else. Stopping at the first short
 * page would be one request cheaper and would be wrong on any project whose
 * row cap is lower than the page size, which is the same silent cut again.
 * The page is rebuilt at most once a minute, so the extra request is cheap.
 *
 * A failed read throws. Rendering what arrived before the failure would be
 * the truncated figure this function exists to prevent. Exported for tests.
 */
export async function readRollupWindow(
  anon: AnonClient,
  orgId: string,
  window: UptimeWindow,
): Promise<PublicStatusRollup[]> {
  const byKey = new Map<string, PublicStatusRollup>()
  let from = 0
  for (let page = 0; ; page++) {
    if (page === ROLLUP_MAX_PAGES) {
      throw new Error('The uptime window did not end after its last allowed page.')
    }
    const { data, error } = await anon
      .from('monitor_daily_rollups')
      .select('monitor_id, day, uptime_percent, check_count')
      .eq('org_id', orgId)
      .gte('day', window.firstDay)
      .lte('day', window.lastDay)
      .order('day', { ascending: true })
      .order('monitor_id', { ascending: true })
      .range(from, from + ROLLUP_PAGE_SIZE - 1)
    if (error) throw error
    if (!data || data.length === 0) break
    // Keyed, so a row that a concurrent write pushed onto two pages counts once.
    for (const row of data) byKey.set(`${row.day}/${row.monitor_id}`, row)
    from += data.length
  }
  return [...byKey.values()]
}
function utcCutoffTimestamp(daysAgo: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - daysAgo)
  return d.toISOString()
}

/**
 * The public status page for a slug, or null when the slug is unknown OR the
 * page is disabled: the anon RLS returns rows only for opted-in orgs, so both
 * cases are the same empty result, and the route renders one 404 for each. Runs
 * entirely as the anon role.
 */
export async function getStatusPage(slug: string): Promise<PublicStatusPage | null> {
  const anon = createAnonClient()

  const { data: org, error: orgErr } = await anon
    .from('organizations')
    .select('id, name, status_page_slug')
    .eq('status_page_slug', slug)
    .maybeSingle()
  if (orgErr) throw orgErr
  if (!org || !org.status_page_slug) return null

  const orgId = org.id
  const window = rollupWindow()
  const [mon, rollups, inc] = await Promise.all([
    anon
      .from('monitors')
      .select('id, name, last_status')
      .eq('org_id', orgId)
      .order('name', { ascending: true }),
    readRollupWindow(anon, orgId, window),
    anon
      .from('incidents')
      .select('id, monitor_id, status, opened_at, resolved_at')
      .eq('org_id', orgId)
      .gte('opened_at', utcCutoffTimestamp(INCIDENT_DAYS))
      .order('opened_at', { ascending: false }),
  ])

  return {
    org: { id: org.id, name: org.name, slug: org.status_page_slug },
    // last_status is a checked text column, so the generated type is string.
    // The check constraint guarantees up, down, or null.
    monitors: (mon.data ?? []).map((m) => ({
      id: m.id,
      name: m.name,
      last_status: m.last_status as 'up' | 'down' | null,
    })),
    rollups,
    window,
    incidents: inc.data ?? [],
  }
}

// ---------------------------------------------------------------------------
// Admin settings.

/** Slug or enable input failed validation. Safe to show on the settings form. */
export class StatusPageValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StatusPageValidationError'
  }
}

export type StatusPageSettings = { enabled: boolean; slug: string | null }

/**
 * Releases the active org's status page address: the page goes dark and the
 * slug is freed for anyone, immediately. This is the ONLY release path; the
 * settings form cannot express it, because saving refuses an empty slug while
 * the page is enabled and a disabled page deliberately keeps its slug so
 * re enabling restores the same URL. That keep is the right default and it is
 * also a trap without this: a disabled page silently holds the address
 * reserved, which is how the Talvext slug flip got stuck (2026-08-06). RLS
 * (migration 011) makes the write admin only; for anyone else it matches
 * zero rows.
 */
export async function releaseStatusPageAddress(): Promise<void> {
  const { client, orgId } = await createOrgScopedClient()
  const { error } = await client
    .from('organizations')
    .update({ status_page_enabled: false, status_page_slug: null })
    .eq('clerk_org_id', orgId)
  if (error) throw error
}

/** The active org's status page settings. Admin only by the org scoped client. */
export async function getStatusPageSettings(): Promise<StatusPageSettings> {
  const { client, orgId } = await createOrgScopedClient()
  const { data, error } = await client
    .from('organizations')
    .select('status_page_enabled, status_page_slug')
    .eq('clerk_org_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new OrgNotSyncedError()
  return { enabled: data.status_page_enabled, slug: data.status_page_slug }
}

/**
 * Validates and saves the active org's status page settings. The slug is
 * validated server side against the exact rules the check constraint enforces,
 * and a globally unique conflict comes back as a form error, not a 500. RLS
 * (migration 011) makes the write admin only; for anyone else it matches zero
 * rows. Disabling keeps the slug so re enabling restores the same URL.
 */
export async function saveStatusPageSettings(input: {
  enabled: boolean
  slug: string
}): Promise<void> {
  const slug = input.slug.trim().toLowerCase()

  if (input.enabled && slug === '') {
    throw new StatusPageValidationError(
      'Choose a slug for the status page URL before you enable it.',
    )
  }
  if (slug !== '' && !isValidStatusSlug(slug)) {
    throw new StatusPageValidationError(
      'The slug can use lowercase letters, numbers and single hyphens, 3 to 63 characters.',
    )
  }

  const finalSlug = slug === '' ? null : slug

  const { client, orgId } = await createOrgScopedClient()
  const { error } = await client
    .from('organizations')
    .update({ status_page_enabled: input.enabled, status_page_slug: finalSlug })
    .eq('clerk_org_id', orgId)

  if (error) {
    if (error.code === '23505') {
      throw new StatusPageValidationError(
        'That slug is already taken. Pick a different one.',
      )
    }
    throw error
  }
}
