import { randomUUID } from 'node:crypto'

import type Stripe from 'stripe'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { getEntitlements } from '@/lib/billing/entitlements'
import { checkOrgAccess } from '@/lib/billing/org-access'
import { AUDIT_ACTIONS } from '@/lib/db/audit'
import { deleteOrganization, type ClerkSyncDeps } from '@/lib/db/clerk-sync'
import {
  findOrganization,
  insertGrant,
  listGrants,
  readOpenGrant,
  readOpenGrantsByOrg,
  revokeGrant,
} from '@/lib/db/plan-grants'
import { applyStripeEvent } from '@/lib/db/stripe-sync'
import {
  CLAIM_SHAPES,
  createAnonClient,
  createMemberClient,
  createServiceClient,
  memberToken,
  orglessToken,
  preflight,
  type TestClient,
} from './local-stack'
import { STRIPE_UNTOUCHED, stripeStandIn } from './stripe-stand-in'

// Isolation proof for plan grants (migration 033, docs/DECISIONS.md
// 2026-12-27): a plan the operator gives one organization with the price
// waived. Extends the suite per CLAUDE.md rules 2 and 8 (never skip, weaken,
// or delete). A writable grant is a tenant handing itself a plan, so this
// file is about who can write one. Under test:
//
//   - A GRANT IS READ BY ITS OWN ORGANIZATION AND NOBODY ELSE: members and
//     admins of the organization read it, in either Clerk claim shape;
//     another organization reads nothing, even asking by id; a session with
//     no organization reads nothing; anon holds no verb at all.
//   - AND ONLY BY ITS CURRENT MEMBERS (migration 036): the token naming the
//     organization is not enough. A person whose membership row is gone
//     reads nothing, while their token still says they are in it.
//   - NO USER SESSION CAN WRITE ONE: insert, update and delete are refused at
//     the verb (42501) for the organization's own admin, for a member, and
//     for anon. An organization cannot grant itself a plan, extend the one it
//     has, undo a revocation, or delete the record.
//   - THE TABLE KEEPS ITS OWN HISTORY, EVEN FROM THE SERVICE ROLE: two open
//     grants for one organization cannot exist; a grant is born open and
//     stamped by the database; its only change is its revocation, once; it is
//     never deleted while its organization exists.
//   - EVERY GRANT AND REVOCATION IS IN THE ORGANIZATION'S AUDIT LOG, written
//     by the database, read by that organization's admins and no one else.
//     And the rebuilt audit vocabulary lost no earlier action.
//   - STRIPE CANNOT ERASE A GRANT: real webhook events are applied through
//     the real sync, the billing row goes to canceled and free, and the
//     effective plan is still the granted one. The grant row is untouched.
//   - A REVOKED OR ENDED GRANT GIVES NOTHING, resolved through the real
//     database and the real resolver.
//   - AN ORGANIZATION THAT HOLDS A GRANT CAN STILL BE DELETED, through the
//     real deletion path (clerk-sync.ts). The guard that refuses every other
//     delete lets the cascade through, and a waived organization that also
//     pays still has its subscription canceled before the row goes, once,
//     however many times the event is delivered.
//   - BASIC WITH MANAGED AI ANSWERS CANNOT BE WRITTEN (migration 036): Basic
//     includes none, so the pair would say something false.

const runId = randomUUID()
const slug = `grant-${runId.slice(0, 8)}`
const seed = {
  orgA: { clerk_org_id: `org_grant_a_${runId}`, name: 'Grant Test Org A', status_page_slug: slug },
  orgB: { clerk_org_id: `org_grant_b_${runId}`, name: 'Grant Test Org B' },
  orgC: { clerk_org_id: `org_grant_c_${runId}`, name: 'Grant Test Org C' },
  orgD: { clerk_org_id: `org_grant_d_${runId}`, name: 'Grant Test Org D' },
  orgE: { clerk_org_id: `org_grant_e_${runId}`, name: 'Grant Test Org E' },
  orgF: { clerk_org_id: `org_grant_f_${runId}`, name: 'Grant Test Org F' },
  adminA: `user_grant_admin_a_${runId}`,
  memberA: `user_grant_member_a_${runId}`,
  adminB: `user_grant_admin_b_${runId}`,
  multi: `user_grant_multi_${runId}`,
  // Joins A and is removed again inside one test (migration 036).
  formerA: `user_grant_former_a_${runId}`,
}

let service: TestClient
const orgId: Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F', string> = {
  A: '',
  B: '',
  C: '',
  D: '',
  E: '',
  F: '',
}
let grantAId: string
let seeded = false

const asUser = (
  clerkUserId: string,
  clerkOrgId: string,
  shape: (typeof CLAIM_SHAPES)[number],
  claimRole?: 'member' | 'admin',
) => createMemberClient(memberToken({ clerkUserId, clerkOrgId, shape, claimRole }))

const OPERATOR = 'Isolation suite'

/** A subscription shaped as the webhook sees one (the billing suite's helper). */
function subscription(opts: {
  id: string
  customer: string
  clerkOrgId: string
  lookupKey: string
}): Stripe.Subscription {
  return {
    id: opts.id,
    object: 'subscription',
    status: 'active',
    customer: opts.customer,
    metadata: { clerk_org_id: opts.clerkOrgId },
    items: {
      object: 'list',
      data: [
        {
          id: 'si_0',
          object: 'subscription_item',
          current_period_end: 1_830_000_000,
          price: { id: 'price_0', object: 'price', lookup_key: opts.lookupKey },
        },
      ],
    },
  } as unknown as Stripe.Subscription
}

let eventCounter = 0
function event(type: string, object: unknown): Stripe.Event {
  eventCounter += 1
  return {
    id: `evt_grant_${runId}_${eventCounter}`,
    object: 'event',
    type,
    data: { object },
  } as unknown as Stripe.Event
}

// What Stripe holds, as apart from what an event says (migration 036).
const stripe = stripeStandIn()

beforeAll(async () => {
  await preflight()
  service = createServiceClient()

  const { data: orgs, error: orgErr } = await service
    .from('organizations')
    .insert([seed.orgA, seed.orgB, seed.orgC, seed.orgD, seed.orgE, seed.orgF])
    .select()
  if (orgErr || orgs.length !== 6) {
    throw new Error(`Seeding organizations failed: ${orgErr?.message}`)
  }
  const idFor = (clerkOrgId: string) => orgs.find((o) => o.clerk_org_id === clerkOrgId)!.id
  orgId.A = idFor(seed.orgA.clerk_org_id)
  orgId.B = idFor(seed.orgB.clerk_org_id)
  orgId.C = idFor(seed.orgC.clerk_org_id)
  orgId.D = idFor(seed.orgD.clerk_org_id)
  orgId.E = idFor(seed.orgE.clerk_org_id)
  orgId.F = idFor(seed.orgF.clerk_org_id)

  const { error: memberErr } = await service.from('org_members').insert([
    { org_id: orgId.A, clerk_user_id: seed.adminA, role: 'admin' },
    { org_id: orgId.A, clerk_user_id: seed.memberA, role: 'member' },
    { org_id: orgId.B, clerk_user_id: seed.adminB, role: 'admin' },
    // One person in two organizations, D joined first: the allowance case.
    { org_id: orgId.D, clerk_user_id: seed.multi, role: 'admin' },
  ])
  if (memberErr) throw new Error(`Seeding org_members failed: ${memberErr.message}`)
  const { error: laterErr } = await service.from('org_members').insert({
    org_id: orgId.E,
    clerk_user_id: seed.multi,
    role: 'admin',
    created_at: new Date(Date.now() + 1000).toISOString(),
  })
  if (laterErr) throw new Error(`Seeding org_members failed: ${laterErr.message}`)

  // Org A's grant, written the way the operator script writes it. Org B has
  // none, and never gets one in this file.
  const grant = await insertGrant(service, {
    orgId: orgId.A,
    plan: 'pro',
    reason: 'A school, approved by hand',
    grantedBy: OPERATOR,
    includeManagedAi: false,
    endsAt: null,
  })
  grantAId = grant.id

  seeded = true
}, 60_000)

afterAll(async () => {
  if (!seeded) return
  // The grants go with their organizations: the cascade is the one delete
  // the guard allows.
  await service
    .from('organizations')
    .delete()
    .in(
      'clerk_org_id',
      [seed.orgA, seed.orgB, seed.orgC, seed.orgD, seed.orgE, seed.orgF].map((o) => o.clerk_org_id),
    )
  await service.from('stripe_webhook_events').delete().like('id', `evt_grant_${runId}_%`)
})

describe.each(CLAIM_SHAPES)('org_plan_grants reads (%s claim shape)', (shape) => {
  it('an admin reads their own organization grant and only that one', async () => {
    const { data, error } = await asUser(seed.adminA, seed.orgA.clerk_org_id, shape)
      .from('org_plan_grants')
      .select('id, org_id, plan, reason')
    expect(error).toBeNull()
    expect(data).toEqual([
      { id: grantAId, org_id: orgId.A, plan: 'pro', reason: 'A school, approved by hand' },
    ])
  })

  it('a member reads it too: the plan binds every member, so the reason is theirs to read', async () => {
    const { data, error } = await asUser(seed.memberA, seed.orgA.clerk_org_id, shape)
      .from('org_plan_grants')
      .select('id, plan')
    expect(error).toBeNull()
    expect(data).toEqual([{ id: grantAId, plan: 'pro' }])
  })

  it('cross org: organization B reads nothing, with no filter at all', async () => {
    const { data, error } = await asUser(seed.adminB, seed.orgB.clerk_org_id, shape)
      .from('org_plan_grants')
      .select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('cross org: organization B cannot reach organization A grant by its id or its org id', async () => {
    const b = asUser(seed.adminB, seed.orgB.clerk_org_id, shape, 'admin')
    const byId = await b.from('org_plan_grants').select('id').eq('id', grantAId)
    expect(byId.error).toBeNull()
    expect(byId.data).toEqual([])
    const byOrg = await b.from('org_plan_grants').select('id').eq('org_id', orgId.A)
    expect(byOrg.error).toBeNull()
    expect(byOrg.data).toEqual([])
  })

  it('a removed member reads nothing, while their token still names the organization', async () => {
    // The finding migration 036 closes. Clerk mints a session token for a
    // minute at a time, and the membership row is deleted by a webhook, so
    // there is a window in which a person who was removed still carries a
    // token naming the organization. The policy used to trust that claim
    // alone.
    const { error: joinErr } = await service
      .from('org_members')
      .insert({ org_id: orgId.A, clerk_user_id: seed.formerA, role: 'member' })
    expect(joinErr).toBeNull()

    // The same token before and after: nothing about the session changes.
    const session = asUser(seed.formerA, seed.orgA.clerk_org_id, shape)
    const asMember = await session.from('org_plan_grants').select('id')
    expect(asMember.error).toBeNull()
    expect(asMember.data).toEqual([{ id: grantAId }])

    const { error: leaveErr } = await service
      .from('org_members')
      .delete()
      .eq('org_id', orgId.A)
      .eq('clerk_user_id', seed.formerA)
    expect(leaveErr).toBeNull()

    const afterRemoval = await session.from('org_plan_grants').select('id, plan, reason')
    expect(afterRemoval.error).toBeNull()
    expect(afterRemoval.data).toEqual([])
    // Asking for it by id, or by the organization, finds nothing either.
    expect((await session.from('org_plan_grants').select('id').eq('id', grantAId)).data).toEqual([])
    expect((await session.from('org_plan_grants').select('id').eq('org_id', orgId.A)).data).toEqual([])

    // The grant is still there, and people who are members still read it.
    const still = await asUser(seed.memberA, seed.orgA.clerk_org_id, shape)
      .from('org_plan_grants')
      .select('id')
    expect(still.data).toEqual([{ id: grantAId }])
  })

  it('a person who was never a member reads nothing, whatever role their token claims', async () => {
    const stranger = `user_grant_stranger_${runId}`
    for (const claimRole of ['member', 'admin'] as const) {
      const { data, error } = await asUser(stranger, seed.orgA.clerk_org_id, shape, claimRole)
        .from('org_plan_grants')
        .select('id')
      expect(error).toBeNull()
      expect(data).toEqual([])
    }
  })

  it('a member of another organization pointing their token at A reads nothing of A', async () => {
    // B's admin is a real member, of B. A token that names A does not make
    // them one of A's.
    const { data, error } = await asUser(seed.adminB, seed.orgA.clerk_org_id, shape, 'admin')
      .from('org_plan_grants')
      .select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('a member of A carrying B as the active organization sees nothing of A', async () => {
    // The row filter follows the token's active organization, not the
    // person: A's member, pointed at B, is in B and B has no grant.
    const { data, error } = await asUser(seed.memberA, seed.orgB.clerk_org_id, shape)
      .from('org_plan_grants')
      .select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })
})

describe('org_plan_grants reads with no organization, or no session', () => {
  it('an org less session reads nothing, silently', async () => {
    const { data, error } = await createMemberClient(orglessToken(seed.adminA))
      .from('org_plan_grants')
      .select('id')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('anon cannot even select', async () => {
    const { error } = await createAnonClient().from('org_plan_grants').select('id')
    expect(error).not.toBeNull()
    expect(error!.code).toBe('42501')
  })
})

describe('no user session can write a grant', () => {
  /** Org A's grant, read past RLS, for the "nothing moved" assertions. */
  const grantA = async () => {
    const { data, error } = await service
      .from('org_plan_grants')
      .select('*')
      .eq('id', grantAId)
      .single()
    if (error) throw new Error(error.message)
    return data
  }

  // The most privileged session a tenant can hold: an admin by the column
  // AND by the token claim, in each claim shape. If the write is refused
  // even here, it is refused by the grant, not by a role.
  describe.each(CLAIM_SHAPES)('the organization own admin (%s claim shape)', (shape) => {
    const admin = () => asUser(seed.adminA, seed.orgA.clerk_org_id, shape, 'admin')

    it('cannot give its organization a second, better grant', async () => {
      const { error } = await admin().from('org_plan_grants').insert({
        org_id: orgId.A,
        plan: 'business',
        reason: 'We would like Business',
        granted_by: seed.adminA,
        include_managed_ai: true,
      })
      expect(error).not.toBeNull()
      expect(error!.code).toBe('42501')
    })

    it('cannot raise the plan, turn on managed AI, or push the end date out', async () => {
      const before = await grantA()
      for (const change of [
        { plan: 'business' },
        { include_managed_ai: true },
        { ends_at: '2099-01-01T00:00:00Z' },
        { reason: 'Rewritten by the tenant' },
      ]) {
        const { error } = await admin().from('org_plan_grants').update(change).eq('id', grantAId)
        expect(error, JSON.stringify(change)).not.toBeNull()
        expect(error!.code).toBe('42501')
      }
      expect(await grantA()).toEqual(before)
    })

    it('cannot revoke it either: that is the operator decision, not the tenant', async () => {
      const { error } = await admin()
        .from('org_plan_grants')
        .update({
          revoked_at: new Date().toISOString(),
          revoked_by: seed.adminA,
          revoke_reason: 'Revoked by the tenant',
        })
        .eq('id', grantAId)
      expect(error).not.toBeNull()
      expect(error!.code).toBe('42501')
      expect((await grantA()).revoked_at).toBeNull()
    })

    it('cannot delete the record', async () => {
      const { error } = await admin().from('org_plan_grants').delete().eq('id', grantAId)
      expect(error).not.toBeNull()
      expect(error!.code).toBe('42501')
      expect((await grantA()).id).toBe(grantAId)
    })
  })

  it('an organization with no grant cannot hand itself one', async () => {
    // The whole point of the table. Org B has never been granted anything.
    for (const shape of CLAIM_SHAPES) {
      const { error } = await asUser(seed.adminB, seed.orgB.clerk_org_id, shape, 'admin')
        .from('org_plan_grants')
        .insert({
          org_id: orgId.B,
          plan: 'business',
          reason: 'Self service',
          granted_by: seed.adminB,
        })
      expect(error).not.toBeNull()
      expect(error!.code).toBe('42501')
    }
    expect(await readOpenGrant(service, orgId.B)).toBeNull()
    expect((await getEntitlements(seed.orgB.clerk_org_id, service)).plan).toBe('free')
  })

  it('an admin of B cannot write a grant for A, or for B under A id', async () => {
    const b = asUser(seed.adminB, seed.orgB.clerk_org_id, 'legacy', 'admin')
    const insert = await b.from('org_plan_grants').insert({
      org_id: orgId.A,
      plan: 'business',
      reason: 'Cross organization',
      granted_by: seed.adminB,
    })
    expect(insert.error?.code).toBe('42501')
    const update = await b.from('org_plan_grants').update({ plan: 'basic' }).eq('id', grantAId)
    expect(update.error?.code).toBe('42501')
    const del = await b.from('org_plan_grants').delete().eq('id', grantAId)
    expect(del.error?.code).toBe('42501')
    expect((await grantA()).plan).toBe('pro')
  })

  it('a member cannot insert, update, or delete', async () => {
    const member = asUser(seed.memberA, seed.orgA.clerk_org_id, 'v2')
    const before = await grantA()

    const insert = await member.from('org_plan_grants').insert({
      org_id: orgId.A,
      plan: 'business',
      reason: 'A member tries',
      granted_by: seed.memberA,
    })
    expect(insert.error?.code).toBe('42501')
    const update = await member
      .from('org_plan_grants')
      .update({ plan: 'business' })
      .eq('id', grantAId)
    expect(update.error?.code).toBe('42501')
    const del = await member.from('org_plan_grants').delete().eq('id', grantAId)
    expect(del.error?.code).toBe('42501')

    expect(await grantA()).toEqual(before)
  })

  it('an org less session cannot write', async () => {
    const orgless = createMemberClient(orglessToken(seed.adminA))
    const insert = await orgless.from('org_plan_grants').insert({
      org_id: orgId.A,
      plan: 'business',
      reason: 'No organization',
      granted_by: seed.adminA,
    })
    expect(insert.error?.code).toBe('42501')
    const update = await orgless
      .from('org_plan_grants')
      .update({ plan: 'business' })
      .eq('id', grantAId)
    expect(update.error?.code).toBe('42501')
    const del = await orgless.from('org_plan_grants').delete().eq('id', grantAId)
    expect(del.error?.code).toBe('42501')
  })

  it('anon cannot insert, update, or delete', async () => {
    const anon = createAnonClient()
    const before = await grantA()

    const insert = await anon.from('org_plan_grants').insert({
      org_id: orgId.B,
      plan: 'business',
      reason: 'Nobody at all',
      granted_by: 'anon',
    })
    expect(insert.error?.code).toBe('42501')
    const update = await anon.from('org_plan_grants').update({ plan: 'business' }).eq('id', grantAId)
    expect(update.error?.code).toBe('42501')
    const del = await anon.from('org_plan_grants').delete().eq('id', grantAId)
    expect(del.error?.code).toBe('42501')

    expect(await grantA()).toEqual(before)
    expect(await readOpenGrant(service, orgId.B)).toBeNull()
  })
})

describe('the table keeps its own history, even from the service role', () => {
  it('two open grants for one organization cannot exist', async () => {
    const { error } = await service.from('org_plan_grants').insert({
      org_id: orgId.A,
      plan: 'business',
      reason: 'A second open grant',
      granted_by: OPERATOR,
    })
    expect(error).not.toBeNull()
    expect(error!.code).toBe('23505')
    expect(error!.message).toContain('org_plan_grants_one_open_per_org')

    const grants = await listGrants(service, { orgId: orgId.A })
    expect(grants.filter((g) => g.revoked_at === null)).toHaveLength(1)
  })

  it('a grant is born open and stamped now, whatever the caller sent', async () => {
    const { data, error } = await service
      .from('org_plan_grants')
      .insert({
        org_id: orgId.F,
        plan: 'basic',
        reason: 'Backdated and already revoked',
        granted_by: OPERATOR,
        granted_at: '2020-01-01T00:00:00Z',
        revoked_at: '2020-06-01T00:00:00Z',
        revoked_by: 'somebody',
        revoke_reason: 'never happened',
      })
      .select()
      .single()
    expect(error).toBeNull()
    expect(Date.now() - Date.parse(data!.granted_at)).toBeLessThan(60_000)
    expect(data!.revoked_at).toBeNull()
    expect(data!.revoked_by).toBeNull()
    expect(data!.revoke_reason).toBeNull()
  })

  it('Basic with managed AI answers cannot be written, by the data layer or by hand', async () => {
    // Basic includes no managed answers, so the pair would give nothing and
    // the audit entry would say it gave something (migration 036). Org B has
    // no grant, so only the constraint can be what refuses these.
    await expect(
      insertGrant(service, {
        orgId: orgId.B,
        plan: 'basic',
        reason: 'Basic, with a flag that gives nothing',
        grantedBy: OPERATOR,
        includeManagedAi: true,
        endsAt: null,
      }),
    ).rejects.toThrow()

    const { error } = await service.from('org_plan_grants').insert({
      org_id: orgId.B,
      plan: 'basic',
      reason: 'Basic, with a flag that gives nothing',
      granted_by: OPERATOR,
      include_managed_ai: true,
    })
    expect(error).not.toBeNull()
    expect(error!.code).toBe('23514')
    expect(error!.message).toContain('org_plan_grants_basic_has_no_managed_ai')

    expect(await listGrants(service, { orgId: orgId.B })).toEqual([])
    // And no audit entry claims a grant that was never made.
    const { data: audit } = await service
      .from('audit_log')
      .select('id')
      .eq('org_id', orgId.B)
      .eq('action', 'plan_waived')
    expect(audit).toEqual([])
  })

  it('a grant cannot be edited: not its plan, its term, its reason, or its managed AI flag', async () => {
    const open = (await readOpenGrant(service, orgId.F))!
    for (const change of [
      { plan: 'business' },
      { ends_at: '2099-01-01T00:00:00Z' },
      { reason: 'A different reason' },
      { include_managed_ai: true },
      { granted_by: 'Someone else' },
      { org_id: orgId.B },
    ]) {
      const { error } = await service.from('org_plan_grants').update(change).eq('id', open.id)
      expect(error, JSON.stringify(change)).not.toBeNull()
      expect(error!.message).toContain('a grant cannot be edited')
    }
    // Nor smuggled through beside a real revocation.
    const { error } = await service
      .from('org_plan_grants')
      .update({
        plan: 'business',
        revoked_at: new Date().toISOString(),
        revoked_by: OPERATOR,
        revoke_reason: 'Revoked, and edited on the way',
      })
      .eq('id', open.id)
    expect(error?.message).toContain('a grant cannot be edited')
    expect(await readOpenGrant(service, orgId.F)).toEqual(open)
  })

  it('a revocation needs a name and a reason, and is stamped by the database', async () => {
    const open = (await readOpenGrant(service, orgId.F))!

    const bare = await service
      .from('org_plan_grants')
      .update({ revoked_at: new Date().toISOString() })
      .eq('id', open.id)
    expect(bare.error).not.toBeNull()
    expect(bare.error!.code).toBe('23514')

    const revoked = await revokeGrant(service, open.id, {
      revokedBy: OPERATOR,
      reason: 'End of the trial term',
    })
    expect(revoked).not.toBeNull()
    expect(revoked!.revoked_by).toBe(OPERATOR)
    expect(revoked!.revoke_reason).toBe('End of the trial term')
    expect(Math.abs(Date.now() - Date.parse(revoked!.revoked_at!))).toBeLessThan(60_000)
    // Everything else is exactly as it was granted.
    expect({ ...revoked, revoked_at: null, revoked_by: null, revoke_reason: null }).toEqual(open)
  })

  it('a revoked grant cannot be revoked again, reopened, or rewritten', async () => {
    const [revoked] = await listGrants(service, { orgId: orgId.F })
    expect(revoked.revoked_at).not.toBeNull()

    // The data layer answers null for a second revoke: no row is still open.
    expect(
      await revokeGrant(service, revoked.id, { revokedBy: OPERATOR, reason: 'Again' }),
    ).toBeNull()

    for (const change of [
      { revoked_at: null, revoked_by: null, revoke_reason: null },
      { revoke_reason: 'A kinder reason' },
      { revoked_at: '2030-01-01T00:00:00Z' },
    ]) {
      const { error } = await service.from('org_plan_grants').update(change).eq('id', revoked.id)
      expect(error, JSON.stringify(change)).not.toBeNull()
      expect(error!.message).toContain('already revoked')
    }
  })

  it('a revocation frees the slot: the organization can be granted again, and both rows stay', async () => {
    const again = await insertGrant(service, {
      orgId: orgId.F,
      plan: 'pro',
      reason: 'A second term',
      grantedBy: OPERATOR,
      includeManagedAi: false,
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    })
    const history = await listGrants(service, { orgId: orgId.F })
    expect(history).toHaveLength(2)
    expect(history[0].id).toBe(again.id)
    expect(history[1].revoked_at).not.toBeNull()
  })

  it('the service role cannot delete a grant: it holds no delete verb on the table', async () => {
    const { error } = await service.from('org_plan_grants').delete().eq('org_id', orgId.F)
    expect(error).not.toBeNull()
    expect(error!.code).toBe('42501')
    expect(await listGrants(service, { orgId: orgId.F })).toHaveLength(2)
  })

  it('refuses a plan that is not a paid plan, an end before the start, and an empty reason', async () => {
    const base = { org_id: orgId.B, reason: 'A real reason', granted_by: OPERATOR }
    for (const bad of [
      { ...base, plan: 'free' },
      { ...base, plan: 'enterprise' },
      { ...base, plan: 'pro', ends_at: '2020-01-01T00:00:00Z' },
      { ...base, plan: 'pro', reason: '  ' },
      { ...base, plan: 'pro', granted_by: ' ' },
    ]) {
      const { error } = await service.from('org_plan_grants').insert(bad)
      expect(error, JSON.stringify(bad)).not.toBeNull()
      expect(error!.code).toBe('23514')
    }
    expect(await readOpenGrant(service, orgId.B)).toBeNull()
  })
})

describe("every grant and revocation is in the organization's audit log", () => {
  const waiverRows = async (client: TestClient, org: string) => {
    const { data, error } = await client
      .from('audit_log')
      .select('action, actor, detail, org_id')
      .eq('org_id', org)
      .in('action', ['plan_waived', 'plan_waiver_revoked'])
      .order('occurred_at', { ascending: true })
    return { data: data ?? [], error }
  }

  it("the grant wrote 'plan_waived', by the system, with the plan and term and no reason", async () => {
    const { data } = await waiverRows(service, orgId.A)
    expect(data).toEqual([
      {
        action: 'plan_waived',
        // The operator script runs on the service role and carries no user.
        actor: null,
        org_id: orgId.A,
        detail: { grant_id: grantAId, plan: 'pro', ends_at: null, managed_ai: false },
      },
    ])
    // The operator's reason stays on the grant row and out of the log.
    expect(JSON.stringify(data)).not.toContain('approved by hand')
  })

  it('a revocation wrote its own row, and the two together tell the whole story', async () => {
    const { data } = await waiverRows(service, orgId.F)
    expect(data.map((row) => row.action)).toEqual([
      'plan_waived',
      'plan_waiver_revoked',
      'plan_waived',
    ])
    expect(data[1].detail).toMatchObject({ plan: 'basic' })
    expect(data[2].detail).toMatchObject({ plan: 'pro', managed_ai: false })
  })

  it('the refused writes above left no trace: only what happened is in the log', async () => {
    expect((await waiverRows(service, orgId.B)).data).toEqual([])
  })

  it.each(CLAIM_SHAPES)(
    "the organization's admin reads the waiver in their own log (%s claim shape)",
    async (shape) => {
      const { data, error } = await waiverRows(
        asUser(seed.adminA, seed.orgA.clerk_org_id, shape),
        orgId.A,
      )
      expect(error).toBeNull()
      expect(data.map((row) => row.action)).toEqual(['plan_waived'])
    },
  )

  it('another organization does not, and neither does a member: the log is an admin surface', async () => {
    const other = await waiverRows(asUser(seed.adminB, seed.orgB.clerk_org_id, 'legacy'), orgId.A)
    expect(other.data).toEqual([])
    const member = await waiverRows(asUser(seed.memberA, seed.orgA.clerk_org_id, 'legacy'), orgId.A)
    expect(member.data).toEqual([])
  })

  it('the log entry cannot be removed or rewritten, by anyone', async () => {
    const update = await service
      .from('audit_log')
      .update({ action: 'monitor_deleted' })
      .eq('org_id', orgId.A)
      .eq('action', 'plan_waived')
    expect(update.error?.message).toContain('append only')
    const del = await service
      .from('audit_log')
      .delete()
      .eq('org_id', orgId.A)
      .eq('action', 'plan_waived')
    expect(del.error?.message).toContain('append only')
  })

  it('the rebuilt vocabulary lost no action the log already knew', async () => {
    // Migration 033 reads the constraint's current list and writes it back
    // with two names added. If the read had missed a name, an ordinary save
    // somewhere else in the product would start failing its audit trigger.
    // Every action the app knows, and the two only the database knows, must
    // still be accepted; an unknown one must still be refused.
    const known = [...AUDIT_ACTIONS, 'monitor_alerts_paused', 'monitor_alerts_resumed']
    expect(known).toContain('plan_waived')
    expect(known).toContain('ticket_handed_back')
    const { error } = await service
      .from('audit_log')
      .insert(known.map((action) => ({ org_id: orgId.E, action, detail: { probe: true } })))
    expect(error).toBeNull()

    const unknown = await service
      .from('audit_log')
      .insert({ org_id: orgId.E, action: 'plan_waiver_invented', detail: {} })
    expect(unknown.error).not.toBeNull()
    expect(unknown.error!.code).toBe('23514')
  })
})

describe('Stripe cannot erase a grant', () => {
  const subId = `sub_grant_c_${runId}`
  const custId = `cus_grant_c_${runId}`
  let grantC: Awaited<ReturnType<typeof insertGrant>>

  it('a waived organization with no billing row is on the granted plan', async () => {
    grantC = await insertGrant(service, {
      orgId: orgId.C,
      plan: 'pro',
      reason: 'A charity, approved by hand',
      grantedBy: OPERATOR,
      includeManagedAi: false,
      endsAt: null,
    })
    const e = await getEntitlements(seed.orgC.clerk_org_id, service)
    expect(e.plan).toBe('pro')
    expect(e.paidPlan).toBe('free')
    expect(e.monitorLimit).toBeNull()
    expect(e.dailyDigest).toBe(true)
    // Managed AI is not part of the grant: the managed path stays closed.
    expect(e.aiAnswersIncluded).toBe(0)
    expect(e.waiver).toMatchObject({ plan: 'pro', endsAt: null, managedAi: false })
  })

  it('a subscription below the grant does not lower it', async () => {
    const paidBasic = subscription({
      id: subId,
      customer: custId,
      clerkOrgId: seed.orgC.clerk_org_id,
      lookupKey: 'talvext_basic_monthly',
    })
    stripe.holds(paidBasic)
    const result = await applyStripeEvent(
      service,
      event('customer.subscription.created', paidBasic),
      stripe.deps,
    )
    expect(result.action).toBe('subscription applied')

    const e = await getEntitlements(seed.orgC.clerk_org_id, service)
    expect(e.paidPlan).toBe('basic')
    expect(e.plan).toBe('pro')
    expect(e.monitorLimit).toBeNull()
    expect(e.stripeSubscriptionId).toBe(subId)
  })

  it('a failed payment and then a canceled subscription leave the granted plan in force', async () => {
    stripe.holds({
      ...subscription({
        id: subId,
        customer: custId,
        clerkOrgId: seed.orgC.clerk_org_id,
        lookupKey: 'talvext_basic_monthly',
      }),
      status: 'past_due',
    })
    const failed = await applyStripeEvent(
      service,
      event('invoice.payment_failed', { id: `in_${runId}`, object: 'invoice', customer: custId }),
      stripe.deps,
    )
    expect(failed.action).toBe('payment failure recorded')
    expect((await getEntitlements(seed.orgC.clerk_org_id, service)).plan).toBe('pro')

    const deleted = await applyStripeEvent(
      service,
      event('customer.subscription.deleted', { id: subId, object: 'subscription' }),
      // A delete is final at Stripe: nothing is read back.
      STRIPE_UNTOUCHED,
    )
    expect(deleted.action).toBe('subscription canceled')

    // The webhook did what it always does to the billing row.
    const { data: billing } = await service
      .from('org_billing')
      .select('plan, status, monitor_limit, stripe_subscription_id')
      .eq('org_id', orgId.C)
      .single()
    expect(billing).toEqual({
      plan: 'free',
      status: 'canceled',
      monitor_limit: 2,
      stripe_subscription_id: null,
    })

    // And the organization is still on the plan it was granted.
    const e = await getEntitlements(seed.orgC.clerk_org_id, service)
    expect(e.status).toBe('canceled')
    expect(e.paidPlan).toBe('free')
    expect(e.plan).toBe('pro')
    expect(e.monitorLimit).toBeNull()
    expect(e.dailyDigest).toBe(true)
  })

  it('no webhook event touched the grant row', async () => {
    expect(await readOpenGrant(service, orgId.C)).toEqual(grantC)
  })

  it('a grant past its end date gives nothing, read through the real resolver', async () => {
    const ending = await insertGrant(service, {
      orgId: orgId.D,
      plan: 'business',
      reason: 'One term',
      grantedBy: OPERATOR,
      includeManagedAi: true,
      endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    })
    const beforeEnd = await getEntitlements(seed.orgD.clerk_org_id, service)
    expect(beforeEnd.plan).toBe('business')
    expect(beforeEnd.orgLimit).toBe(10)
    expect(beforeEnd.cloudCosts).toBe(true)
    // The flag was given, so this grant carries the plan's allowance.
    expect(beforeEnd.aiAnswersIncluded).toBe(300)

    const afterEnd = await getEntitlements(
      seed.orgD.clerk_org_id,
      service,
      new Date(Date.parse(ending.ends_at!) + 1),
    )
    expect(afterEnd.plan).toBe('free')
    expect(afterEnd.orgLimit).toBe(1)
    expect(afterEnd.aiAnswersIncluded).toBe(0)
    expect(afterEnd.waiver).toBeNull()
  })

  it('a granted Business plan raises the organization allowance, and revoking it lowers it', async () => {
    // One person, two organizations, D first. Free allows one, so E is over
    // the allowance until D's Business grant raises it to ten.
    expect(await checkOrgAccess(seed.multi, seed.orgE.clerk_org_id, service)).toEqual({
      allowed: true,
    })

    const open = (await readOpenGrant(service, orgId.D))!
    await revokeGrant(service, open.id, { revokedBy: OPERATOR, reason: 'The term is over' })

    expect(await checkOrgAccess(seed.multi, seed.orgE.clerk_org_id, service)).toMatchObject({
      allowed: false,
      allowance: 1,
    })
    expect((await getEntitlements(seed.orgD.clerk_org_id, service)).plan).toBe('free')
  })

  it('a revoked grant gives nothing from the moment it is revoked', async () => {
    await revokeGrant(service, grantC.id, { revokedBy: OPERATOR, reason: 'Asked to stop' })
    const e = await getEntitlements(seed.orgC.clerk_org_id, service)
    expect(e.plan).toBe('free')
    expect(e.monitorLimit).toBe(2)
    expect(e.dailyDigest).toBe(false)
    expect(e.waiver).toBeNull()
    // The canceled subscription's facts are still the billing row's.
    expect(e.status).toBe('canceled')
    expect(e.stripeCustomerId).toBe(custId)
  })
})

describe('the operator script reads only what it asks for', () => {
  it('finds an organization by each of its three handles, says which one, and by nothing else', async () => {
    const org = {
      id: orgId.A,
      name: seed.orgA.name,
      clerk_org_id: seed.orgA.clerk_org_id,
      status_page_slug: slug,
    }
    // Which handle matched is part of the answer (migration 036): the two
    // ids never move, and a slug can. The script refuses to write by slug.
    expect(await findOrganization(service, orgId.A)).toEqual({ kind: 'one', org, matchedBy: 'id' })
    expect(await findOrganization(service, seed.orgA.clerk_org_id)).toEqual({
      kind: 'one',
      org,
      matchedBy: 'clerk_org_id',
    })
    expect(await findOrganization(service, slug)).toEqual({
      kind: 'one',
      org,
      matchedBy: 'status_page_slug',
    })
    // A name is not a handle: names are not unique.
    expect(await findOrganization(service, seed.orgA.name)).toEqual({ kind: 'none' })
    expect(await findOrganization(service, 'org_grant_nobody')).toEqual({ kind: 'none' })
    expect(await findOrganization(service, randomUUID())).toEqual({ kind: 'none' })
  })

  it('a slug spelled like another organization\'s id is not silently read as either', async () => {
    // The database allows it: a slug is lowercase letters, digits and
    // dashes, and a uuid is exactly that. Organization B takes A's id as its
    // status page slug.
    const { error: takeErr } = await service
      .from('organizations')
      .update({ status_page_slug: orgId.A })
      .eq('id', orgId.B)
    expect(takeErr).toBeNull()
    try {
      const match = await findOrganization(service, orgId.A)
      expect(match.kind).toBe('ambiguous')
      if (match.kind !== 'ambiguous') return
      expect(match.byId.id).toBe(orgId.A)
      expect(match.bySlug.id).toBe(orgId.B)
      // In capitals it is still the same uuid, and still both.
      expect((await findOrganization(service, orgId.A.toUpperCase())).kind).toBe('ambiguous')
      // The Clerk id names exactly one, always.
      expect(await findOrganization(service, seed.orgB.clerk_org_id)).toMatchObject({
        kind: 'one',
        matchedBy: 'clerk_org_id',
        org: { id: orgId.B },
      })

      // A uuid shaped slug that is nobody's id is found, as a slug.
      const lonely = randomUUID()
      await service.from('organizations').update({ status_page_slug: lonely }).eq('id', orgId.B)
      expect(await findOrganization(service, lonely)).toMatchObject({
        kind: 'one',
        matchedBy: 'status_page_slug',
        org: { id: orgId.B },
      })
    } finally {
      await service.from('organizations').update({ status_page_slug: null }).eq('id', orgId.B)
    }
  })

  it('open grants are read for exactly the organizations named', async () => {
    const onlyA = await readOpenGrantsByOrg(service, [orgId.A])
    expect([...onlyA.keys()]).toEqual([orgId.A])

    const several = await readOpenGrantsByOrg(service, [orgId.A, orgId.B, orgId.C, orgId.F])
    // B never had one and C's was revoked. F's second grant is open.
    expect([...several.keys()].sort()).toEqual([orgId.A, orgId.F].sort())

    expect((await readOpenGrantsByOrg(service, [])).size).toBe(0)
  })

  it('the platform wide list names each open grant with its own organization', async () => {
    const open = await listGrants(service, { openOnly: true })
    const mine = open.filter((g) => g.organization.clerk_org_id.endsWith(runId))
    expect(mine.map((g) => g.organization.id).sort()).toEqual([orgId.A, orgId.F].sort())
    for (const g of mine) expect(g.organization.id).toBe(g.org_id)
  })
})

describe('deleting an organization that holds a grant', () => {
  // The real handler for Clerk's organization.deleted, against the real
  // database. Its Stripe half is handed in, as the route hands it in, so no
  // test reaches Stripe and each one can see what was asked of it.
  const gone = {
    waivedOnly: `org_grant_del_a_${runId}`,
    waivedAndPaying: `org_grant_del_b_${runId}`,
    cancelFails: `org_grant_del_c_${runId}`,
  }
  const ids: Record<keyof typeof gone, string> = { waivedOnly: '', waivedAndPaying: '', cancelFails: '' }

  const deps = (cancel: ClerkSyncDeps['cancelSubscription']) => ({
    cancelSubscription: vi.fn(cancel),
    reportCancelFailure: vi.fn<ClerkSyncDeps['reportCancelFailure']>(async () => {}),
    expireCheckoutSession: vi.fn<ClerkSyncDeps['expireCheckoutSession']>(async () => {}),
  })

  const subFor = (key: 'waivedAndPaying' | 'cancelFails') => `sub_grant_del_${key}_${runId}`

  /** The cancellation written down for a subscription (migration 036). It
   * belongs to no organization, so it is read on its own. */
  const cancellation = async (subscriptionId: string) => {
    const { data, error } = await service
      .from('subscription_cancellations')
      .select('reason, attempts, last_error, done_at')
      .eq('subscription_id', subscriptionId)
      .maybeSingle()
    expect(error).toBeNull()
    return data
  }

  /** Everything this suite could have left behind for one organization. */
  const remains = async (orgIdValue: string) => {
    const [org, grants, billing, audit] = await Promise.all([
      service.from('organizations').select('id').eq('id', orgIdValue),
      service.from('org_plan_grants').select('id').eq('org_id', orgIdValue),
      service.from('org_billing').select('org_id').eq('org_id', orgIdValue),
      service.from('audit_log').select('id').eq('org_id', orgIdValue),
    ])
    for (const read of [org, grants, billing, audit]) expect(read.error).toBeNull()
    return {
      organizations: org.data!.length,
      grants: grants.data!.length,
      billing: billing.data!.length,
      audit: audit.data!.length,
    }
  }

  beforeAll(async () => {
    const { data, error } = await service
      .from('organizations')
      .insert(
        Object.values(gone).map((clerk_org_id) => ({ clerk_org_id, name: 'Grant Deletion Org' })),
      )
      .select()
    if (error || data.length !== 3) throw new Error(`Seeding failed: ${error?.message}`)
    for (const key of Object.keys(gone) as Array<keyof typeof gone>) {
      ids[key] = data.find((o) => o.clerk_org_id === gone[key])!.id
    }

    // Every one holds an open grant. The first also holds a revoked one, so
    // the cascade has history to take, not only the open row.
    const first = await insertGrant(service, {
      orgId: ids.waivedOnly,
      plan: 'basic',
      reason: 'A first term',
      grantedBy: OPERATOR,
      includeManagedAi: false,
      endsAt: null,
    })
    await revokeGrant(service, first.id, { revokedBy: OPERATOR, reason: 'Raised to Pro' })
    for (const key of Object.keys(gone) as Array<keyof typeof gone>) {
      await insertGrant(service, {
        orgId: ids[key],
        plan: 'pro',
        reason: 'A charity, approved by hand',
        grantedBy: OPERATOR,
        includeManagedAi: false,
        endsAt: null,
      })
    }

    // Two of them also pay for a plan below the grant.
    for (const key of ['waivedAndPaying', 'cancelFails'] as const) {
      const paid = subscription({
        id: subFor(key),
        customer: `cus_grant_del_${key}_${runId}`,
        clerkOrgId: gone[key],
        lookupKey: 'talvext_basic_monthly',
      })
      stripe.holds(paid)
      const result = await applyStripeEvent(
        service,
        event('customer.subscription.created', paid),
        stripe.deps,
      )
      if (result.action !== 'subscription applied') throw new Error(result.action)
    }
  }, 60_000)

  afterAll(async () => {
    // Only matters when a test above failed before its delete.
    await service.from('organizations').delete().in('clerk_org_id', Object.values(gone))
    // The two recovery tables follow no organization, so they are cleared
    // by hand.
    await service
      .from('subscription_cancellations')
      .delete()
      .in('subscription_id', [subFor('waivedAndPaying'), subFor('cancelFails')])
    await service.from('deleted_organizations').delete().in('clerk_org_id', Object.values(gone))
  })

  it('a waived organization that pays nothing is deleted, and its grants go with it', async () => {
    expect(await remains(ids.waivedOnly)).toEqual({
      organizations: 1,
      grants: 2,
      billing: 0,
      // plan_waived, plan_waiver_revoked, plan_waived.
      audit: 3,
    })

    const d = deps(async () => 'canceled')
    const result = await deleteOrganization(service, gone.waivedOnly, d)

    expect(result).toEqual({ action: 'org deleted', clerkOrgId: gone.waivedOnly })
    // No subscription, so Stripe is never asked: a waiver is not one.
    expect(d.cancelSubscription).not.toHaveBeenCalled()
    expect(await remains(ids.waivedOnly)).toEqual({
      organizations: 0,
      grants: 0,
      billing: 0,
      audit: 0,
    })
  })

  it('a waived organization that also pays: two deliveries, one cancellation, and it is deleted', async () => {
    // On the granted plan, and still a paying customer underneath it.
    const before = await getEntitlements(gone.waivedAndPaying, service)
    expect(before.plan).toBe('pro')
    expect(before.paidPlan).toBe('basic')

    const stillThereAtCancel: number[] = []
    const d = deps(async () => {
      // The cancel runs before the row goes, while the id can still be read.
      stillThereAtCancel.push((await remains(ids.waivedAndPaying)).organizations)
      return 'canceled'
    })

    // Clerk delivers organization.deleted, and then delivers it again. Both
    // deliveries are in this one test and share one set of spies, so "once"
    // is counted across the two and depends on no other test.
    const first = await deleteOrganization(service, gone.waivedAndPaying, d)
    const second = await deleteOrganization(service, gone.waivedAndPaying, d)

    expect(first.action).toBe('org deleted, subscription canceled')
    expect(second.action).toBe('org delete ignored, org unknown')
    expect(d.cancelSubscription).toHaveBeenCalledExactlyOnceWith(subFor('waivedAndPaying'))
    expect(stillThereAtCancel).toEqual([1])
    expect(d.reportCancelFailure).not.toHaveBeenCalled()
    expect(await remains(ids.waivedAndPaying)).toEqual({
      organizations: 0,
      grants: 0,
      billing: 0,
      audit: 0,
    })
    // Written down, settled, and exactly one row for the two deliveries.
    const { data: rows } = await service
      .from('subscription_cancellations')
      .select('reason, attempts, last_error')
      .eq('subscription_id', subFor('waivedAndPaying'))
    expect(rows).toEqual([{ reason: 'org_deleted', attempts: 1, last_error: null }])
    expect((await cancellation(subFor('waivedAndPaying')))!.done_at).not.toBeNull()
  })

  it('when Stripe refuses the cancel: reported once, kept on record, and the grant does not hold the delete up', async () => {
    const d = deps(async () => {
      throw new Error('stripe is down')
    })
    const first = await deleteOrganization(service, gone.cancelFails, d)
    const second = await deleteOrganization(service, gone.cancelFails, d)

    expect(first.action).toBe(
      'org deleted, subscription cancel failed, recorded for retry and reported',
    )
    expect(second.action).toBe('org delete ignored, org unknown')
    expect(d.cancelSubscription).toHaveBeenCalledTimes(1)
    expect(d.reportCancelFailure).toHaveBeenCalledTimes(1)
    expect(d.reportCancelFailure.mock.calls[0][0]).toBe(subFor('cancelFails'))
    expect(d.reportCancelFailure.mock.calls[0][2]).toBe('org_deleted')
    expect(await remains(ids.cancelFails)).toEqual({
      organizations: 0,
      grants: 0,
      billing: 0,
      audit: 0,
    })
    // The organization, its grant and its billing row are gone. The debt to
    // Stripe is not: it is what the daily retry reads.
    expect(await cancellation(subFor('cancelFails'))).toEqual({
      reason: 'org_deleted',
      attempts: 1,
      last_error: 'Error',
      done_at: null,
    })
  })

  it('the grants of every other organization are untouched', async () => {
    expect(await readOpenGrant(service, orgId.A)).toMatchObject({ id: grantAId, plan: 'pro' })
    expect(await listGrants(service, { orgId: orgId.F })).toHaveLength(2)
  })
})
