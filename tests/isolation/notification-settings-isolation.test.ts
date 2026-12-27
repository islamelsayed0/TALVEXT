import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  CLAIM_SHAPES,
  createAnonClient,
  createMemberClient,
  createServiceClient,
  memberToken,
  preflight,
  type ClaimShape,
  type TestClient,
} from './local-stack'

// Isolation proof for notification settings (F10, migration 010). Extends the
// suite per CLAUDE.md rules 2 and 8 (never skip, weaken, or delete). Under
// test, all enforced at the database:
//   - ADMIN ONLY: a member has no useful access to org_notification_settings:
//     select returns nothing, insert and update are refused or match zero
//     rows. Admins (per org_members.role, not the token claim) manage.
//   - CROSS ORG: an admin of org B reads nothing of org A's settings and
//     cannot write into A.
//   - NO DELETE: the delete verb is not granted to authenticated at all; the
//     row dies only with the org cascade.
//   - CRON COLUMN: incidents.last_notified_at is service role only, like
//     every other cron managed column; no user session can write incidents.
//   - SLACK (migration 034): the Slack webhook address has exactly the reach
//     the Discord one has. An admin of the org reads and writes it, a member
//     reaches nothing, another org reads and writes nothing, anon is refused.
//     And one rule Discord does not have: the column holds only an address
//     on hooks.slack.com under /services/, so no session, the service role
//     included, can store an address that points the server anywhere else.

const runId = randomUUID()
const seed = {
  orgA: { clerk_org_id: `org_notif_a_${runId}`, name: 'Notif Test Org A' },
  orgB: { clerk_org_id: `org_notif_b_${runId}`, name: 'Notif Test Org B' },
  adminA: `user_notif_admin_a_${runId}`,
  memberA: `user_notif_member_a_${runId}`,
  adminB: `user_notif_admin_b_${runId}`,
}

const WEBHOOK_A = 'https://discord.com/api/webhooks/1111/fake-a'
// Shaped like Slack's addresses and deliberately too short to be a real one.
const SLACK_A = 'https://hooks.slack.com/services/T000A/B000A/fakea'
const SLACK_HIJACK = 'https://hooks.slack.com/services/T000B/B000B/hijack'

let service: TestClient
let orgAId: string
let orgBId: string
let incidentAId: string
let seeded = false

/** A database refusal as one string: its code and its message. */
const refusal = (error: { code?: string; message?: string } | null) =>
  `${error?.code ?? ''} ${error?.message ?? ''}`
/** Refused by a row level security policy. */
const REFUSED_BY_POLICY = /42501|row-level security/i
/** Refused because the role holds no grant at all. */
const REFUSED_BY_GRANT = /42501|permission denied/i
/** Refused by the check constraint on the Slack column (migration 034). */
const REFUSED_BY_SHAPE = /23514|org_notification_settings_slack_webhook_shape/i

const asUser = (
  clerkUserId: string,
  clerkOrgId: string,
  shape: ClaimShape,
  claimRole?: 'member' | 'admin',
) => createMemberClient(memberToken({ clerkUserId, clerkOrgId, shape, claimRole }))

beforeAll(async () => {
  await preflight()
  service = createServiceClient()

  const { data: orgs, error: orgErr } = await service
    .from('organizations')
    .insert([seed.orgA, seed.orgB])
    .select()
  if (orgErr || orgs.length !== 2) {
    throw new Error(`Seeding organizations failed: ${orgErr?.message}`)
  }
  orgAId = orgs.find((o) => o.clerk_org_id === seed.orgA.clerk_org_id)!.id
  orgBId = orgs.find((o) => o.clerk_org_id === seed.orgB.clerk_org_id)!.id

  const { error: memberErr } = await service.from('org_members').insert([
    { org_id: orgAId, clerk_user_id: seed.adminA, role: 'admin' },
    { org_id: orgAId, clerk_user_id: seed.memberA, role: 'member' },
    { org_id: orgBId, clerk_user_id: seed.adminB, role: 'admin' },
  ])
  if (memberErr) throw new Error(`Seeding org_members failed: ${memberErr.message}`)

  // Seed org A's settings through ADMIN A's OWN RLS session, proving admins
  // can manage. The token claim stays the default member, proving the
  // database column (org_members.role = admin) is the authority.
  const { error: insErr } = await asUser(seed.adminA, seed.orgA.clerk_org_id, 'legacy')
    .from('org_notification_settings')
    .insert({
      org_id: orgAId,
      notification_email: 'ops-a@example.com',
      discord_webhook: WEBHOOK_A,
      slack_webhook: SLACK_A,
    })
  if (insErr) {
    throw new Error(`Seeding org A settings as admin failed (admin policy?): ${insErr.message}`)
  }

  // An incident to prove last_notified_at is service role only. The cron
  // path is the only production writer of both rows.
  const { data: monitor, error: monErr } = await service
    .from('monitors')
    .insert({ org_id: orgAId, name: 'Notif Monitor A', url: 'https://example.com' })
    .select('id')
    .single()
  if (monErr) throw new Error(`Seeding monitor failed: ${monErr.message}`)
  const { data: incident, error: incErr } = await service
    .from('incidents')
    .insert({
      org_id: orgAId,
      monitor_id: monitor.id,
      status: 'open',
      opened_at: new Date().toISOString(),
    })
    .select('id')
    .single()
  if (incErr) throw new Error(`Seeding incident failed: ${incErr.message}`)
  incidentAId = incident.id

  seeded = true
}, 60_000)

afterAll(async () => {
  if (!seeded) return
  await service
    .from('organizations')
    .delete()
    .in('clerk_org_id', [seed.orgA.clerk_org_id, seed.orgB.clerk_org_id])
})

describe('admins manage their own org settings', () => {
  it('an admin reads and updates the row', async () => {
    const asAdminA = asUser(seed.adminA, seed.orgA.clerk_org_id, 'v2')
    const { data, error } = await asAdminA
      .from('org_notification_settings')
      .select('notification_email, email_on_open, alert_cooldown_minutes')
    expect(error).toBeNull()
    expect(data).toEqual([
      { notification_email: 'ops-a@example.com', email_on_open: true, alert_cooldown_minutes: 30 },
    ])

    const { error: upErr } = await asAdminA
      .from('org_notification_settings')
      .update({ alert_cooldown_minutes: 45 })
      .eq('org_id', orgAId)
    expect(upErr).toBeNull()
    const { data: after } = await service
      .from('org_notification_settings')
      .select('alert_cooldown_minutes')
      .eq('org_id', orgAId)
      .single()
    expect(after!.alert_cooldown_minutes).toBe(45)
  })

  it('an admin reads, changes, clears and restores the Slack address', async () => {
    const asAdminA = asUser(seed.adminA, seed.orgA.clerk_org_id, 'v2')
    const { data, error } = await asAdminA
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(error).toBeNull()
    expect(data).toEqual([{ slack_webhook: SLACK_A }])

    const stored = async () => {
      const { data: row } = await service
        .from('org_notification_settings')
        .select('slack_webhook')
        .eq('org_id', orgAId)
        .single()
      return row!.slack_webhook
    }

    const changed = 'https://hooks.slack.com/services/T000A/B000A/changed'
    const { error: upErr } = await asAdminA
      .from('org_notification_settings')
      .update({ slack_webhook: changed })
      .eq('org_id', orgAId)
    expect(upErr).toBeNull()
    expect(await stored()).toBe(changed)

    // Clearing the channel is an update to null, never a delete.
    const { error: clearErr } = await asAdminA
      .from('org_notification_settings')
      .update({ slack_webhook: null })
      .eq('org_id', orgAId)
    expect(clearErr).toBeNull()
    expect(await stored()).toBeNull()

    const { error: backErr } = await asAdminA
      .from('org_notification_settings')
      .update({ slack_webhook: SLACK_A })
      .eq('org_id', orgAId)
    expect(backErr).toBeNull()
    expect(await stored()).toBe(SLACK_A)
  })

  it('no session holds the delete verb, admin included', async () => {
    const { error } = await asUser(seed.adminA, seed.orgA.clerk_org_id, 'legacy')
      .from('org_notification_settings')
      .delete()
      .eq('org_id', orgAId)
    expect(error).not.toBeNull()
    const { data } = await service
      .from('org_notification_settings')
      .select('org_id')
      .eq('org_id', orgAId)
    expect(data).toHaveLength(1)
  })
})

describe.each(CLAIM_SHAPES)('members have no access (%s claim shape)', (shape) => {
  const asMemberA = () => asUser(seed.memberA, seed.orgA.clerk_org_id, shape)

  it('a member cannot select the settings, even in their own org', async () => {
    const { data, error } = await asMemberA()
      .from('org_notification_settings')
      .select('notification_email')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('a member cannot insert a settings row', async () => {
    const { error } = await asMemberA().from('org_notification_settings').insert({
      org_id: orgBId,
      notification_email: 'member-smuggled@example.com',
    })
    expect(error).not.toBeNull()
  })

  it('a member cannot update the existing row (matches zero rows)', async () => {
    await asMemberA()
      .from('org_notification_settings')
      .update({ notification_email: 'hijacked@example.com' })
      .eq('org_id', orgAId)
    const { data } = await service
      .from('org_notification_settings')
      .select('notification_email')
      .eq('org_id', orgAId)
      .single()
    expect(data!.notification_email).toBe('ops-a@example.com')
  })

  it('a member cannot read the Slack address, even in their own org', async () => {
    const { data, error } = await asMemberA()
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(error).toBeNull()
    expect(data).toEqual([])
    // Asking for the row by the address itself finds nothing either.
    const { data: byValue } = await asMemberA()
      .from('org_notification_settings')
      .select('org_id')
      .eq('slack_webhook', SLACK_A)
    expect(byValue).toEqual([])
  })

  it('a member cannot write the Slack address (insert refused, update matches zero rows)', async () => {
    const { error } = await asMemberA().from('org_notification_settings').insert({
      org_id: orgAId,
      slack_webhook: SLACK_HIJACK,
    })
    expect(error).not.toBeNull()
    expect(refusal(error)).toMatch(REFUSED_BY_POLICY)
    await asMemberA()
      .from('org_notification_settings')
      .update({ slack_webhook: SLACK_HIJACK })
      .eq('org_id', orgAId)
    await asMemberA()
      .from('org_notification_settings')
      .update({ slack_webhook: null })
      .eq('org_id', orgAId)
    const { data } = await service
      .from('org_notification_settings')
      .select('slack_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.slack_webhook).toBe(SLACK_A)
  })

  it('an admin token CLAIM does not grant access when the column says member', async () => {
    const claimingAdmin = asUser(seed.memberA, seed.orgA.clerk_org_id, shape, 'admin')
    const { data } = await claimingAdmin.from('org_notification_settings').select('org_id')
    expect(data).toEqual([])
    const { data: slack } = await claimingAdmin
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(slack).toEqual([])
    const { error } = await claimingAdmin.from('org_notification_settings').insert({
      org_id: orgAId,
      notification_email: 'claimed@example.com',
    })
    expect(error).not.toBeNull()
  })
})

describe.each(CLAIM_SHAPES)('cross org isolation (%s claim shape)', (shape) => {
  it('org B admin sees nothing of org A settings', async () => {
    const { data, error } = await asUser(seed.adminB, seed.orgB.clerk_org_id, shape)
      .from('org_notification_settings')
      .select('notification_email')
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('org B admin cannot write a settings row into org A', async () => {
    const { error } = await asUser(seed.adminB, seed.orgB.clerk_org_id, shape)
      .from('org_notification_settings')
      .insert({ org_id: orgAId, notification_email: 'cross-org@example.com' })
    expect(error).not.toBeNull()
  })

  it('org B admin cannot rewrite org A settings (matches zero rows)', async () => {
    await asUser(seed.adminB, seed.orgB.clerk_org_id, shape)
      .from('org_notification_settings')
      .update({ discord_webhook: 'https://discord.com/api/webhooks/9/hijack' })
      .eq('org_id', orgAId)
    const { data } = await service
      .from('org_notification_settings')
      .select('discord_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.discord_webhook).toBe(WEBHOOK_A)
  })
})

describe.each(CLAIM_SHAPES)('the Slack address across orgs (%s claim shape)', (shape) => {
  const asAdminB = () => asUser(seed.adminB, seed.orgB.clerk_org_id, shape)

  it('org B admin cannot read org A Slack address', async () => {
    const { data, error } = await asAdminB()
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(error).toBeNull()
    expect(data).toEqual([])
    // Not by org id, and not by already knowing the address.
    const { data: byOrg } = await asAdminB()
      .from('org_notification_settings')
      .select('slack_webhook')
      .eq('org_id', orgAId)
    expect(byOrg).toEqual([])
    const { data: byValue } = await asAdminB()
      .from('org_notification_settings')
      .select('org_id')
      .eq('slack_webhook', SLACK_A)
    expect(byValue).toEqual([])
  })

  it('org B admin cannot write a Slack address into org A', async () => {
    const { error } = await asAdminB()
      .from('org_notification_settings')
      .insert({ org_id: orgAId, slack_webhook: SLACK_HIJACK })
    expect(error).not.toBeNull()
    expect(refusal(error)).toMatch(REFUSED_BY_POLICY)
  })

  it('org B admin cannot rewrite or clear org A Slack address (matches zero rows)', async () => {
    await asAdminB()
      .from('org_notification_settings')
      .update({ slack_webhook: SLACK_HIJACK })
      .eq('org_id', orgAId)
    await asAdminB()
      .from('org_notification_settings')
      .update({ slack_webhook: null })
      .eq('org_id', orgAId)
    // Without a filter too: an update that names no org still reaches only
    // the caller's own org, where there is no row.
    await asAdminB()
      .from('org_notification_settings')
      .update({ slack_webhook: SLACK_HIJACK })
      .neq('org_id', orgBId)
    const { data } = await service
      .from('org_notification_settings')
      .select('slack_webhook, discord_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.slack_webhook).toBe(SLACK_A)
    expect(data!.discord_webhook).toBe(WEBHOOK_A)
  })

  it('org B admin saving their own Slack address leaves org A untouched', async () => {
    const own = 'https://hooks.slack.com/services/T000B/B000B/ownb'
    // Org B has no settings row at this point, so this is a first save.
    const { error } = await asAdminB()
      .from('org_notification_settings')
      .insert({ org_id: orgBId, slack_webhook: own })
    expect(error).toBeNull()

    const { data: mine } = await asAdminB()
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(mine).toEqual([{ slack_webhook: own }])
    // Org A's admin still sees only org A's, and org A's is unchanged.
    const { data: seenByA } = await asUser(seed.adminA, seed.orgA.clerk_org_id, shape)
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(seenByA).toEqual([{ slack_webhook: SLACK_A }])

    // Org B goes back to having no row, so the tests around this one keep
    // meaning "org B sees nothing" and not "org B sees only its own".
    const { error: cleanupErr } = await service
      .from('org_notification_settings')
      .delete()
      .eq('org_id', orgBId)
    expect(cleanupErr).toBeNull()
  })
})

describe('the Slack address is refused to anon', () => {
  it('anon cannot read or write it', async () => {
    const read = await createAnonClient()
      .from('org_notification_settings')
      .select('slack_webhook')
    expect(read.error).not.toBeNull()
    expect(refusal(read.error)).toMatch(REFUSED_BY_GRANT)
    expect(read.data ?? []).toEqual([])
    const write = await createAnonClient()
      .from('org_notification_settings')
      .update({ slack_webhook: SLACK_HIJACK })
      .eq('org_id', orgAId)
    expect(write.error).not.toBeNull()
    expect(refusal(write.error)).toMatch(REFUSED_BY_GRANT)
    const { data } = await service
      .from('org_notification_settings')
      .select('slack_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.slack_webhook).toBe(SLACK_A)
  })
})

describe('the Slack column holds only a Slack address (migration 034)', () => {
  // The application validates before saving, but an admin session can reach
  // the column through the API directly, and the server later makes a request
  // to whatever is stored. So the shape is a constraint, proven here.
  const NOT_SLACK = [
    'http://hooks.slack.com/services/T000A/B000A/fakea',
    'https://hooks.slack.com.evil.example/services/T000A/B000A/fakea',
    'https://evil.example/services/T000A/B000A/fakea',
    'https://user:secret@hooks.slack.com/services/T000A/B000A/fakea',
    'https://hooks.slack.com:8443/services/T000A/B000A/fakea',
    'http://169.254.169.254/latest/meta-data/',
    'https://localhost/services/T000A/B000A/fakea',
    'https://hooks.slack.com/services/',
    'https://hooks.slack.com/triggers/T000A/1/fakea',
    `${SLACK_A}?next=http://localhost`,
    ` ${SLACK_A}`,
    '',
  ]

  it.each(NOT_SLACK)('an admin cannot store %j', async (address) => {
    const { error } = await asUser(seed.adminA, seed.orgA.clerk_org_id, 'v2')
      .from('org_notification_settings')
      .update({ slack_webhook: address })
      .eq('org_id', orgAId)
    expect(error).not.toBeNull()
    expect(refusal(error)).toMatch(REFUSED_BY_SHAPE)
    const { data } = await service
      .from('org_notification_settings')
      .select('slack_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.slack_webhook).toBe(SLACK_A)
  })

  it('the service role cannot store one either', async () => {
    const { error } = await service
      .from('org_notification_settings')
      .update({ slack_webhook: 'http://169.254.169.254/latest/meta-data/' })
      .eq('org_id', orgAId)
    expect(error).not.toBeNull()
    expect(refusal(error)).toMatch(REFUSED_BY_SHAPE)
    const { data } = await service
      .from('org_notification_settings')
      .select('slack_webhook')
      .eq('org_id', orgAId)
      .single()
    expect(data!.slack_webhook).toBe(SLACK_A)
  })
})

describe.each(CLAIM_SHAPES)('incidents.last_notified_at is service role only (%s)', (shape) => {
  it('no user session can write it, admin of the owning org included', async () => {
    const { data: before } = await service
      .from('incidents')
      .select('last_notified_at')
      .eq('id', incidentAId)
      .single()
    const { error } = await asUser(seed.adminA, seed.orgA.clerk_org_id, shape)
      .from('incidents')
      .update({ last_notified_at: new Date().toISOString() })
      .eq('id', incidentAId)
    // The authenticated role has no update grant on incidents at all, so
    // this is refused at the verb (42501), not silently filtered.
    expect(error).not.toBeNull()
    const { data: after } = await service
      .from('incidents')
      .select('last_notified_at')
      .eq('id', incidentAId)
      .single()
    expect(after!.last_notified_at).toBe(before!.last_notified_at)
  })

  it('the service role writes it, as the cron path does', async () => {
    const stamp = new Date().toISOString()
    const { error } = await service
      .from('incidents')
      .update({ last_notified_at: stamp })
      .eq('id', incidentAId)
    expect(error).toBeNull()
    const { data } = await service
      .from('incidents')
      .select('last_notified_at')
      .eq('id', incidentAId)
      .single()
    expect(data!.last_notified_at).not.toBeNull()
  })
})
