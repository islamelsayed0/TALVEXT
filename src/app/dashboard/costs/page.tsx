import { auth } from '@clerk/nextjs/server'

import { requireAdmin } from '@/lib/auth/org-viewer'
import { resolveUserNames } from '@/lib/auth/user-names'
import { getEntitlements } from '@/lib/billing/entitlements'
import { listAwsConnections, listAwsDailyCosts } from '@/lib/db/aws'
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
  pickSource,
  savingsView,
  summarizeCosts,
  unusualDaySentence,
} from '../_costs/lib'
import { CostsScreen, type CostsConnection, type CostsFlash } from '../_costs/ui'

export const metadata = { title: 'Cloud costs — Talvext' }

const FLASHES: readonly string[] = [
  'connected',
  'budget',
  'disconnected',
  'aws-connected',
  'aws-disconnected',
]

/**
 * Cloud costs (BRD F23): what the org's Azure subscription or AWS account
 * has cost this month. Admin only, like billing: spend is money data. The
 * page fetches and the screen decides; every rule about what may be claimed
 * is in _costs/lib.ts.
 *
 * The two clouds are read side by side and turned into one list of sources.
 * From there the page handles the selected one without caring which cloud
 * it is, apart from the words.
 *
 * The plan is read here and passed down. Without it the page explains the
 * plan instead of showing controls, and the connect action and the daily
 * collection enforce the same rule on their own side.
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

  const from = costsWindowStart(nowMs, timeZone)
  const [azureConnections, azureRows, awsConnections, awsRows, notifications] =
    await Promise.all([
      listAzureConnections(),
      listAzureDailyCosts(from),
      listAwsConnections(),
      listAwsDailyCosts(from),
      getNotificationSettings(),
    ])

  const { choices, selected } = pickSource({
    azure: {
      connected: azureConnections.map((c) => c.subscriptionId),
      withHistory: azureRows.map((r) => r.subscription_id),
    },
    aws: {
      connected: awsConnections.map((c) => c.accountId),
      withHistory: awsRows.map((r) => r.account_id),
    },
    wanted: asString(sp.sub),
  })

  const azureConnection =
    selected?.cloud === 'azure'
      ? (azureConnections.find((c) => c.subscriptionId === selected.id) ?? null)
      : null
  const awsConnection =
    selected?.cloud === 'aws'
      ? (awsConnections.find((c) => c.accountId === selected.id) ?? null)
      : null
  const connection: CostsConnection | null = azureConnection
    ? {
        id: azureConnection.id,
        cloud: 'azure',
        sourceId: azureConnection.subscriptionId,
        roleArn: null,
        credentialExpiresAt: azureConnection.credentialExpiresAt,
        authKind: azureConnection.authKind,
        createdAt: azureConnection.createdAt,
        lastPullAt: azureConnection.lastPullAt,
        lastPullStatus: azureConnection.lastPullStatus,
        lastSuccessAt: azureConnection.lastSuccessAt,
        monthlyBudget: azureConnection.monthlyBudget,
      }
    : awsConnection
      ? {
          id: awsConnection.id,
          cloud: 'aws',
          sourceId: awsConnection.accountId,
          roleArn: awsConnection.roleArn,
          // No password, so nothing that expires and nothing stored.
          credentialExpiresAt: null,
          authKind: 'federated',
          createdAt: awsConnection.createdAt,
          lastPullAt: awsConnection.lastPullAt,
          lastPullStatus: awsConnection.lastPullStatus,
          lastSuccessAt: awsConnection.lastSuccessAt,
          monthlyBudget: awsConnection.monthlyBudget,
        }
      : null

  const selectedRows =
    selected?.cloud === 'azure'
      ? azureRows.filter((r) => r.subscription_id === selected.id)
      : selected?.cloud === 'aws'
        ? awsRows.filter((r) => r.account_id === selected.id)
        : []
  const summary = selected
    ? summarizeCosts({ rows: selectedRows, nowMs, timeZone })
    : null

  // Advice is Azure Advisor's, so it is read only for a live Azure
  // connection whose last ask was answered: nothing else would be shown.
  const createdBy = azureConnection?.createdBy ?? awsConnection?.createdBy ?? null
  const [names, recommendations] = await Promise.all([
    createdBy ? resolveUserNames([createdBy]) : new Map<string, string>(),
    azureConnection && azureConnection.advisorStatus === 'ok'
      ? listAzureRecommendations(azureConnection.subscriptionId)
      : [],
  ])

  const done = asString(sp.done)
  return (
    <CostsScreen
      entitled={entitlements?.cloudCosts ?? false}
      choices={choices}
      selected={selected}
      connection={connection}
      connectedBy={createdBy ? (names.get(createdBy) ?? null) : null}
      summary={summary}
      unusualDay={unusualDaySentence(selectedRows, nowMs, selected?.cloud ?? 'azure')}
      savings={
        azureConnection
          ? savingsView({
              status: azureConnection.advisorStatus,
              checkedAt: azureConnection.advisorCheckedAt,
              recommendations,
              nowMs,
              timeZone,
            })
          : null
      }
      alertsCanReach={alertsCanReach(notifications)}
      connected={{ azure: azureConnections.length > 0, aws: awsConnections.length > 0 }}
      flash={FLASHES.includes(done) ? (done as CostsFlash) : null}
      error={asString(sp.error) || null}
      nowMs={nowMs}
      timeZone={timeZone}
    />
  )
}
