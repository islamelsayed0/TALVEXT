import { auth } from '@clerk/nextjs/server'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { resolveUserNames } from '@/lib/auth/user-names'
import { getEntitlements } from '@/lib/billing/entitlements'
import {
  listAzureConnections,
  listAzureDailyCosts,
  listAzureRecommendations,
} from '@/lib/db/azure'
import { getNotificationSettings } from '@/lib/db/notification-settings'
import { getOrgTimezone } from '@/lib/db/usage'

import {
  alertsCanReach,
  costsWindowStart,
  pickSubscription,
  savingsView,
  summarizeCosts,
  unusualDaySentence,
} from '../_costs/lib'
import { CostsScreen, type CostsFlash } from '../_costs/ui'

export const metadata = { title: 'Cloud costs — Talvext' }

const FLASHES: readonly string[] = ['connected', 'budget', 'disconnected']

/**
 * Cloud costs (BRD F23): what the org's Azure subscription has cost this
 * month. Admin only, like billing: spend is money data. The page fetches and
 * the screen decides; every rule about what may be claimed is in
 * _costs/lib.ts.
 *
 * The plan is read here and passed down. Without it the page explains the
 * plan instead of showing controls, and the connect action and the sweep
 * enforce the same rule on their own side.
 */
export default async function CostsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const sp = await searchParams
  const asString = (v: string | string[] | undefined) =>
    typeof v === 'string' ? v : ''

  await requireAdmin()

  const nowMs = new Date().getTime()
  const { orgId } = await auth()
  const [entitlements, org] = await Promise.all([
    orgId ? getEntitlements(orgId) : Promise.resolve(null),
    getOrgTimezone(),
  ])
  const timeZone = org.timezone

  const [connections, rows, notifications] = await Promise.all([
    listAzureConnections(),
    listAzureDailyCosts(costsWindowStart(nowMs, timeZone)),
    getNotificationSettings(),
  ])

  const { choices, selected } = pickSubscription({
    connected: connections.map((c) => c.subscriptionId),
    withHistory: rows.map((r) => r.subscription_id),
    wanted: asString(sp.sub),
  })
  const connection =
    connections.find((c) => c.subscriptionId === selected?.subscriptionId) ?? null
  const selectedRows = selected
    ? rows.filter((r) => r.subscription_id === selected.subscriptionId)
    : []
  const summary = selected
    ? summarizeCosts({ rows: selectedRows, nowMs, timeZone })
    : null

  // Advice is read only for a live connection whose last ask was answered:
  // nothing else would be shown.
  const [names, recommendations] = await Promise.all([
    connection ? resolveUserNames([connection.createdBy]) : new Map<string, string>(),
    connection && connection.advisorStatus === 'ok'
      ? listAzureRecommendations(connection.subscriptionId)
      : [],
  ])

  const done = asString(sp.done)
  return (
    <CostsScreen
      entitled={entitlements?.cloudCosts ?? false}
      choices={choices}
      selected={selected}
      connection={connection}
      connectedBy={connection ? (names.get(connection.createdBy) ?? null) : null}
      summary={summary}
      unusualDay={unusualDaySentence(selectedRows, nowMs)}
      savings={
        connection
          ? savingsView({
              status: connection.advisorStatus,
              checkedAt: connection.advisorCheckedAt,
              recommendations,
              nowMs,
              timeZone,
            })
          : null
      }
      alertsCanReach={alertsCanReach(notifications)}
      flash={FLASHES.includes(done) ? (done as CostsFlash) : null}
      error={asString(sp.error) || null}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
