'use server'

import { auth } from '@clerk/nextjs/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'

import {
  FIRST_PULL_WAIT_MS,
  firstAzurePull,
  waitUpTo,
} from '@/app/api/cron/collect-costs/first-pull'
import { getActiveOrgViewer } from '@/lib/auth/org-viewer'
import { getEntitlements } from '@/lib/billing/entitlements'
import {
  AzureConnectError,
  connectAzure,
  disconnectAzure,
  setAzureBudget,
} from '@/lib/db/azure'

import { isRowId, parseBudget, parseConnectForm } from '../_costs/lib'

const PAGE = '/dashboard/costs'

const NOT_ON_PLAN =
  'Cloud costs come with the Business plan. See plans under Settings, then Billing.'

/**
 * What the connect form gets back after a refusal: the reason, and the
 * values worth keeping. The password is deliberately not among them. It is
 * never sent back to the browser, so a refused form asks for it again.
 */
export type ConnectFormState = {
  error: string | null
  values: {
    subscriptionId: string
    tenantId: string
    clientId: string
    expiresOn: string
  }
}

async function cloudCostsOnPlan(): Promise<boolean> {
  const { orgId } = await auth()
  if (!orgId) return false
  return (await getEntitlements(orgId)).cloudCosts
}

/**
 * Connects an Azure subscription. The order is the point: admin first, then
 * the plan (so a lower tier never stores a cloud credential, the August
 * packaging ruling), then the shape of what was pasted, and only then the
 * one sign in against Azure and the write. The first read of costs follows
 * a successful save and never a refused one.
 *
 * A refusal comes back as form state, not in the address bar: the ids and
 * the reason stay on the page and out of history and logs.
 */
export async function connectAzureAction(
  _previous: ConnectFormState,
  formData: FormData,
): Promise<ConnectFormState> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)

  const text = (name: string) => String(formData.get(name) ?? '')
  const raw = {
    subscriptionId: text('subscription_id'),
    tenantId: text('tenant_id'),
    clientId: text('client_id'),
    clientSecret: text('client_secret'),
    expiresOn: text('expires_on'),
    way: text('way') === 'federated' ? ('federated' as const) : ('secret' as const),
  }
  const values = {
    subscriptionId: raw.subscriptionId.trim(),
    tenantId: raw.tenantId.trim(),
    clientId: raw.clientId.trim(),
    expiresOn: raw.expiresOn.trim(),
  }

  if (!(await cloudCostsOnPlan())) return { error: NOT_ON_PLAN, values }

  const parsed = parseConnectForm(raw, Date.now())
  if (!parsed.ok) return { error: parsed.error, values }

  let saved: { orgId: string }
  try {
    saved = await connectAzure(parsed.value)
  } catch (err) {
    if (err instanceof AzureConnectError) return { error: err.message, values }
    throw err
  }

  // The first pull, right after the save: costs are otherwise read once a
  // day, so a new connection would show nothing until the next run. after()
  // keeps it alive once the response has gone, and the wait is short, so the
  // page usually arrives with numbers and a slow Azure never holds up Save.
  // It never throws, and it does nothing for a connection that already has
  // numbers.
  const firstPull = firstAzurePull({
    orgId: saved.orgId,
    subscriptionId: parsed.value.subscriptionId,
  })
  after(firstPull)
  await waitUpTo(firstPull, FIRST_PULL_WAIT_MS)

  revalidatePath(PAGE)
  redirect(`${PAGE}?${new URLSearchParams({ done: 'connected' })}`)
}

/** Sets or clears the monthly budget. The amount never goes in the URL. */
export async function saveAzureBudgetAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)

  const id = String(formData.get('id') ?? '')
  const sub = String(formData.get('sub') ?? '')
  const back = (params: Record<string, string>) =>
    `${PAGE}?${new URLSearchParams(sub ? { sub, ...params } : params)}`

  // The id comes from a hidden field. Anything that is not a row id is a
  // tampered form; it goes back to the page, not to Postgres as a cast error.
  if (!isRowId(id)) redirect(PAGE)

  if (!(await cloudCostsOnPlan())) redirect(back({ error: NOT_ON_PLAN }))

  const parsed = parseBudget(String(formData.get('budget') ?? ''))
  if (!parsed.ok) redirect(back({ error: parsed.error }))

  let failure: string | null = null
  try {
    await setAzureBudget(id, parsed.value)
  } catch (err) {
    if (err instanceof AzureConnectError) failure = err.message
    else throw err
  }
  if (failure !== null) redirect(back({ error: failure }))

  revalidatePath(PAGE)
  redirect(back({ done: 'budget' }))
}

/**
 * Disconnects. No plan check on purpose: an org whose plan lapsed must still
 * be able to take its credential back out.
 */
export async function disconnectAzureAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)

  const id = String(formData.get('id') ?? '')
  if (!isRowId(id)) redirect(PAGE)

  await disconnectAzure(id)

  revalidatePath(PAGE)
  redirect(`${PAGE}?${new URLSearchParams({ done: 'disconnected' })}`)
}
