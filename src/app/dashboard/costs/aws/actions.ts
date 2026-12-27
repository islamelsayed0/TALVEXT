'use server'

import { auth } from '@clerk/nextjs/server'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { after } from 'next/server'

import {
  FIRST_PULL_WAIT_MS,
  firstAwsPull,
  waitUpTo,
} from '@/app/api/cron/collect-costs/first-pull'

import { getActiveOrgViewer } from '@/lib/auth/org-viewer'
import { getEntitlements } from '@/lib/billing/entitlements'
import { AwsConnectError, connectAws, disconnectAws, setAwsBudget } from '@/lib/db/aws'

import { awsAccountKey, isRowId, parseAwsConnectForm, parseBudget } from '../../_costs/lib'

const PAGE = '/dashboard/costs'

const NOT_ON_PLAN =
  'Cloud costs come with the Business plan. See plans under Settings, then Billing.'

/** What the AWS connect form gets back after a refusal: the reason, and the
 * role as it was pasted. A role is a name, not a secret, so it is safe to
 * hand back. */
export type AwsConnectFormState = {
  error: string | null
  values: { roleArn: string }
}

async function cloudCostsOnPlan(): Promise<boolean> {
  const { orgId } = await auth()
  if (!orgId) return false
  return (await getEntitlements(orgId)).cloudCosts
}

/**
 * Connects an AWS account. The same order as the Azure action: admin first,
 * then the plan, then the shape of what was pasted, and only then the one
 * request to AWS and the write.
 *
 * A refusal comes back as form state, not in the address bar.
 */
export async function connectAwsAction(
  _previous: AwsConnectFormState,
  formData: FormData,
): Promise<AwsConnectFormState> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)

  const roleArn = String(formData.get('role_arn') ?? '')
  const values = { roleArn: roleArn.trim() }

  if (!(await cloudCostsOnPlan())) return { error: NOT_ON_PLAN, values }

  const parsed = parseAwsConnectForm({ roleArn })
  if (!parsed.ok) return { error: parsed.error, values }

  let saved: { orgId: string }
  try {
    saved = await connectAws(parsed.value)
  } catch (err) {
    if (err instanceof AwsConnectError) return { error: err.message, values }
    throw err
  }

  // The first pull, right after the save, as for Azure (costs/actions.ts).
  // AWS bills the customer for each cost request, so this makes one only for
  // an account with no numbers yet, and the daily job does not repeat it the
  // same day.
  const firstPull = firstAwsPull({ orgId: saved.orgId, accountId: parsed.value.accountId })
  after(firstPull)
  await waitUpTo(firstPull, FIRST_PULL_WAIT_MS)

  revalidatePath(PAGE)
  redirect(
    `${PAGE}?${new URLSearchParams({
      sub: awsAccountKey(parsed.value.accountId),
      done: 'aws-connected',
    })}`,
  )
}

/** Sets or clears the monthly budget. The amount never goes in the URL. */
export async function saveAwsBudgetAction(formData: FormData): Promise<void> {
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
    await setAwsBudget(id, parsed.value)
  } catch (err) {
    if (err instanceof AwsConnectError) failure = err.message
    else throw err
  }
  if (failure !== null) redirect(back({ error: failure }))

  revalidatePath(PAGE)
  redirect(back({ done: 'budget' }))
}

/**
 * Disconnects. No plan check on purpose: an org whose plan lapsed must still
 * be able to take its connection back out.
 */
export async function disconnectAwsAction(formData: FormData): Promise<void> {
  const viewer = await getActiveOrgViewer()
  if (!viewer.isAdmin) redirect(PAGE)

  const id = String(formData.get('id') ?? '')
  if (!isRowId(id)) redirect(PAGE)

  await disconnectAws(id)

  revalidatePath(PAGE)
  redirect(`${PAGE}?${new URLSearchParams({ done: 'aws-disconnected' })}`)
}
