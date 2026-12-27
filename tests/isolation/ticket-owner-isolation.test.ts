import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  CLAIM_SHAPES,
  createAnonClient,
  createMemberClient,
  createServiceClient,
  memberToken,
  orglessToken,
  preflight,
  type ClaimShape,
  type TestClient,
} from './local-stack'

// The ticket ownership proof (migration 031), extending the suite per
// CLAUDE.md rules 2 and 8.
//
// What is under test is a single sentence: at most one person has a ticket,
// that person is an admin of the ticket's own organization, and they got it
// by taking it themselves while nobody else had it. Every case below is one
// way of trying to make that sentence false, run against a real Postgres.
//
// The shape of the thing matters for reading these. User sessions hold NO
// grant on tickets.owned_by or tickets.taken_at, for insert or for update.
// Their entire write path is two SECURITY DEFINER functions, take_ticket and
// hand_back_ticket, which accept a ticket id and nothing else. So "nobody can
// make somebody else the owner" is not a predicate being tight enough, it is
// the absence of any argument to put a name in, and the direct write cases
// assert that absence rather than assuming it.
//
// Below the functions sit rules that bind every caller, the service role
// included: the owner is a foreign key into org_members for the ticket's own
// org, and a trigger refuses a ticket born owned or passed straight from one
// person to another. Those are probed with the service client, which is the
// only caller able to reach the columns at all.

const runId = randomUUID()

const seed = {
  orgA: { clerk_org_id: `org_own_a_${runId}`, name: 'Owner Org A' },
  orgB: { clerk_org_id: `org_own_b_${runId}`, name: 'Owner Org B' },
  /** Org A member. Submits every ticket below unless stated. */
  member: `user_own_a_member_${runId}`,
  /** Org A, admin by column, plain member by claim. */
  adminOne: `user_own_a_admin1_${runId}`,
  /** Org A, a second admin, to race and to hand back for the first. */
  adminTwo: `user_own_a_admin2_${runId}`,
  /** Org A, role owner: admin grade without being called admin. */
  orgOwner: `user_own_a_owner_${runId}`,
  /** Org A, role technician: a staff sounding role that is not admin grade. */
  technician: `user_own_a_tech_${runId}`,
  /** Org A, plain member by column whose TOKEN claims admin. */
  claimsAdmin: `user_own_a_claims_${runId}`,
  /** Org A admin who is later demoted to member. */
  demoted: `user_own_a_demoted_${runId}`,
  /** Org A admin whose membership is later removed. */
  leaver: `user_own_a_leaver_${runId}`,
  /** Org B admin. Must never reach anything of A. */
  adminB: `user_own_b_admin_${runId}`,
}

let service: TestClient
let orgAId: string
let orgBId: string
let seeded = false

const asUser = (
  clerkUserId: string,
  clerkOrgId: string,
  shape: ClaimShape = 'legacy',
  claimRole: 'member' | 'admin' = 'member',
) => createMemberClient(memberToken({ clerkUserId, clerkOrgId, shape, claimRole }))

const asMember = (shape: ClaimShape = 'legacy') =>
  asUser(seed.member, seed.orgA.clerk_org_id, shape)
// Every admin TOKEN below claims plain member; only org_members.role says
// admin, so every admin capability is proved to come from the column.
const asAdminOne = (shape: ClaimShape = 'legacy') =>
  asUser(seed.adminOne, seed.orgA.clerk_org_id, shape)
const asAdminTwo = (shape: ClaimShape = 'legacy') =>
  asUser(seed.adminTwo, seed.orgA.clerk_org_id, shape)
const asOrgOwner = () => asUser(seed.orgOwner, seed.orgA.clerk_org_id)
const asAdminB = (shape: ClaimShape = 'legacy') =>
  asUser(seed.adminB, seed.orgB.clerk_org_id, shape)

/** A fresh open ticket, submitted through the submitter's own RLS session,
 * which is the real write path. */
async function newTicket(
  title: string,
  client: TestClient = asMember(),
  orgId: string = orgAId,
  submittedBy: string = seed.member,
): Promise<string> {
  const { data, error } = await client
    .from('tickets')
    .insert({
      org_id: orgId,
      submitted_by: submittedBy,
      title,
      description: 'Seeded by the ownership isolation suite.',
    })
    .select('id')
    .single()
  if (error || !data) throw new Error(`Seeding ticket failed: ${error?.message}`)
  return data.id
}

const take = (client: TestClient, ticketId: string) =>
  client.rpc('take_ticket', { p_ticket_id: ticketId })
const handBack = (client: TestClient, ticketId: string) =>
  client.rpc('hand_back_ticket', { p_ticket_id: ticketId })

/** The row as it really is, read past RLS. */
async function ownerOf(ticketId: string) {
  const { data, error } = await service
    .from('tickets')
    .select('owned_by, taken_at, status')
    .eq('id', ticketId)
    .single()
  if (error || !data) throw new Error(`Reading ticket failed: ${error?.message}`)
  return data
}

async function ownershipTrail(ticketId: string) {
  const { data } = await service
    .from('ticket_events')
    .select('event_type, actor, detail')
    .eq('ticket_id', ticketId)
    .in('event_type', ['taken', 'handed_back'])
    .order('occurred_at', { ascending: true })
  return data ?? []
}

async function auditFor(ticketId: string) {
  const { data } = await service
    .from('audit_log')
    .select('action, actor, detail')
    .eq('org_id', orgAId)
    .order('occurred_at', { ascending: true })
  return (data ?? []).filter(
    (row) =>
      typeof row.detail === 'object' &&
      row.detail !== null &&
      (row.detail as Record<string, unknown>).ticket_id === ticketId,
  )
}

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
    { org_id: orgAId, clerk_user_id: seed.member, role: 'member' },
    { org_id: orgAId, clerk_user_id: seed.adminOne, role: 'admin' },
    { org_id: orgAId, clerk_user_id: seed.adminTwo, role: 'admin' },
    { org_id: orgAId, clerk_user_id: seed.orgOwner, role: 'owner' },
    { org_id: orgAId, clerk_user_id: seed.technician, role: 'technician' },
    { org_id: orgAId, clerk_user_id: seed.claimsAdmin, role: 'member' },
    { org_id: orgAId, clerk_user_id: seed.demoted, role: 'admin' },
    { org_id: orgAId, clerk_user_id: seed.leaver, role: 'admin' },
    { org_id: orgBId, clerk_user_id: seed.adminB, role: 'admin' },
  ])
  if (memberErr) throw new Error(`Seeding org_members failed: ${memberErr.message}`)

  seeded = true
})

afterAll(async () => {
  if (!seeded) return
  await service.from('organizations').delete().in('id', [orgAId, orgBId])
})

// ---------------------------------------------------------------------------

describe('taking a ticket', () => {
  it('makes the calling admin the owner and stamps the time, in both claim shapes', async () => {
    for (const shape of CLAIM_SHAPES) {
      const id = await newTicket(`take ${shape}`)
      const before = Date.now()
      const { data, error } = await take(asAdminOne(shape), id)
      expect(error, `take should be allowed for ${shape}`).toBeNull()
      expect(data).toBe('taken')

      const row = await ownerOf(id)
      expect(row.owned_by).toBe(seed.adminOne)
      expect(row.taken_at).not.toBeNull()
      // Stamped by the database at the moment of the take, not sent by anyone.
      expect(Math.abs(Date.parse(row.taken_at!) - before)).toBeLessThan(60_000)
    }
  })

  it('is open to the owner role too: admin grade is owner or admin', async () => {
    const id = await newTicket('org owner takes')
    const { data, error } = await take(asOrgOwner(), id)
    expect(error).toBeNull()
    expect(data).toBe('taken')
    expect((await ownerOf(id)).owned_by).toBe(seed.orgOwner)
  })

  it('leaves the status alone: having a ticket and working it are separate facts', async () => {
    const id = await newTicket('status untouched')
    await take(asAdminOne(), id)
    expect((await ownerOf(id)).status).toBe('open')
  })

  it('answers already_yours to a second press and writes nothing more', async () => {
    const id = await newTicket('double press')
    await take(asAdminOne(), id)
    const first = await ownerOf(id)

    const { data, error } = await take(asAdminOne(), id)
    expect(error).toBeNull()
    expect(data).toBe('already_yours')

    // Same owner, same moment, one trail entry: the second press was a no op.
    expect(await ownerOf(id)).toEqual(first)
    expect(await ownershipTrail(id)).toHaveLength(1)
  })

  it('answers already_taken to a second admin, as a result and not an error', async () => {
    const id = await newTicket('second admin')
    await take(asAdminOne(), id)

    const { data, error } = await take(asAdminTwo(), id)
    // THE POINT OF THE RETURN VALUE. The loser is told what happened in a way
    // the screen can say plainly; nothing was thrown and nothing changed.
    expect(error).toBeNull()
    expect(data).toBe('already_taken')
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })
})

describe('who may not take', () => {
  it('refuses a regular member, even on their own ticket, in both claim shapes', async () => {
    const id = await newTicket('member cannot take')
    for (const shape of CLAIM_SHAPES) {
      const { data, error } = await take(asMember(shape), id)
      expect(error, `member take must be refused for ${shape}`).not.toBeNull()
      expect(error!.code).toBe('42501')
      expect(data).toBeNull()
    }
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses a member whose token claims admin: the column is the authority', async () => {
    const id = await newTicket('forged claim')
    for (const shape of CLAIM_SHAPES) {
      const forged = asUser(
        seed.claimsAdmin,
        seed.orgA.clerk_org_id,
        shape,
        'admin',
      )
      const { error } = await take(forged, id)
      expect(error, `forged ${shape} claim must be refused`).not.toBeNull()
    }
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses a technician: staff sounding is not admin grade', async () => {
    const id = await newTicket('technician cannot take')
    const { error } = await take(
      asUser(seed.technician, seed.orgA.clerk_org_id),
      id,
    )
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses an admin of another organization, in both claim shapes', async () => {
    const id = await newTicket('cross org take')
    for (const shape of CLAIM_SHAPES) {
      const { data, error } = await take(asAdminB(shape), id)
      expect(error, `cross org ${shape} must be refused`).not.toBeNull()
      expect(data).toBeNull()
    }
    expect((await ownerOf(id)).owned_by).toBeNull()

    // And org A's ticket was never visible to them at all.
    const { data: seen } = await asAdminB().from('tickets').select().eq('id', id)
    expect(seen).toEqual([])
  })

  it('refuses an org A admin acting under another active organization', async () => {
    // The same person, a real admin of A, holding a token whose active org is
    // B. The active org is the boundary: A's ticket is out of reach from
    // there, and so is anything of B, where they are nobody.
    const idA = await newTicket('wrong active org, A ticket')
    const idB = await newTicket(
      'wrong active org, B ticket',
      asAdminB(),
      orgBId,
      seed.adminB,
    )
    const stray = asUser(seed.adminOne, seed.orgB.clerk_org_id)
    for (const id of [idA, idB]) {
      const { error } = await take(stray, id)
      expect(error).not.toBeNull()
    }
    expect((await ownerOf(idA)).owned_by).toBeNull()
    const { data: rowB } = await service
      .from('tickets')
      .select('owned_by')
      .eq('id', idB)
      .single()
    expect(rowB).toEqual({ owned_by: null })
  })

  it('refuses a session with no active organization', async () => {
    const id = await newTicket('orgless')
    const { error } = await take(
      createMemberClient(orglessToken(seed.adminOne)),
      id,
    )
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses a caller with no session at all, for both functions', async () => {
    const id = await newTicket('anon')
    await take(asAdminOne(), id)
    const anon = createAnonClient()

    expect((await take(anon, id)).error).not.toBeNull()
    expect((await handBack(anon, id)).error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })

  it('answers not found for a ticket id that does not exist', async () => {
    const { error } = await take(asAdminOne(), randomUUID())
    expect(error).not.toBeNull()
    expect(error!.code).toBe('42501')
  })
})

describe('nobody can make somebody else the owner', () => {
  it('offers no argument to name an owner with', async () => {
    const id = await newTicket('no owner argument')
    // The signature is take_ticket(p_ticket_id). Sending a second argument is
    // not ignored, it finds no function at all. The cast is what lets the
    // test say something the generated types exist to forbid.
    const forged = { p_ticket_id: id, p_owner: seed.adminTwo } as unknown as {
      p_ticket_id: string
    }
    const { error } = await asAdminOne().rpc('take_ticket', forged)
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses an admin writing the column directly, to anyone', async () => {
    const id = await newTicket('direct write')
    for (const owner of [seed.adminTwo, seed.adminOne, seed.member, seed.adminB]) {
      const { error } = await asAdminOne()
        .from('tickets')
        .update({ owned_by: owner })
        .eq('id', id)
      // Refused as a missing privilege, before any policy runs: admins hold
      // update on status and on nothing else.
      expect(error, `writing owned_by = ${owner} must be refused`).not.toBeNull()
      expect(error!.code).toBe('42501')
    }
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses the column riding along with a legal status change', async () => {
    // THE PROBE THAT MATTERS. Status is a column an admin may write, so the
    // question is whether owned_by can be slipped into the same statement.
    // The whole statement is refused, and the legal half does not land either.
    const id = await newTicket('riding along')
    const { error } = await asAdminOne()
      .from('tickets')
      .update({ status: 'in_progress', owned_by: seed.adminTwo })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect(await ownerOf(id)).toMatchObject({ owned_by: null, status: 'open' })
  })

  it('refuses an admin stealing a taken ticket by writing the column', async () => {
    const id = await newTicket('steal')
    await take(asAdminOne(), id)
    const { error } = await asAdminTwo()
      .from('tickets')
      .update({ owned_by: seed.adminTwo })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })

  it('refuses a forged taken_at', async () => {
    const id = await newTicket('forged time')
    await take(asAdminOne(), id)
    const { taken_at: stamped } = await ownerOf(id)

    const { error } = await asAdminOne()
      .from('tickets')
      .update({ taken_at: '2001-01-01T00:00:00Z' })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).taken_at).toBe(stamped)
  })

  it('refuses a ticket created already owned, by a member or an admin', async () => {
    for (const [client, user] of [
      [asMember(), seed.member],
      [asAdminOne(), seed.adminOne],
    ] as const) {
      const { error } = await client.from('tickets').insert({
        org_id: orgAId,
        submitted_by: user,
        title: 'born owned',
        description: 'This must never exist.',
        owned_by: user,
      })
      expect(error).not.toBeNull()
    }
    const { data } = await service
      .from('tickets')
      .select('id')
      .eq('org_id', orgAId)
      .eq('title', 'born owned')
    expect(data).toEqual([])
  })

  it('gives a regular member no direct path to the column either', async () => {
    const id = await newTicket('member direct write')
    const { error } = await asMember()
      .from('tickets')
      .update({ owned_by: seed.member })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBeNull()
  })
})

describe('the owner belongs to the ticket s organization, for every caller', () => {
  // These go through the service client, which bypasses RLS and holds every
  // grant. What stops it is the table itself.

  it('refuses an owner from another organization, even from the service role', async () => {
    const id = await newTicket('foreign owner')
    const { error } = await service
      .from('tickets')
      .update({ owned_by: seed.adminB })
      .eq('id', id)
    expect(error).not.toBeNull()
    // Foreign key violation: there is no (org A, adminB) membership to point at.
    expect(error!.code).toBe('23503')
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('refuses an owner who is not a member of anything', async () => {
    const id = await newTicket('unknown owner')
    const { error } = await service
      .from('tickets')
      .update({ owned_by: `user_nobody_${runId}` })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect(error!.code).toBe('23503')
  })

  it('refuses passing a ticket straight from one person to another', async () => {
    // Reassignment is out of scope, and this is what makes that a property of
    // the table: changing hands is a hand back and then a take.
    const id = await newTicket('no direct swap')
    await take(asAdminOne(), id)
    const { error } = await service
      .from('tickets')
      .update({ owned_by: seed.adminTwo })
      .eq('id', id)
    expect(error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })

  it('refuses a ticket inserted already owned', async () => {
    const { error } = await service.from('tickets').insert({
      org_id: orgAId,
      submitted_by: seed.member,
      title: 'service born owned',
      description: 'This must never exist.',
      owned_by: seed.adminOne,
    })
    expect(error).not.toBeNull()
  })

  it('overrules a written taken_at: the time follows the owner and nothing else', async () => {
    const id = await newTicket('service forged time')
    await take(asAdminOne(), id)
    const { taken_at: stamped } = await ownerOf(id)

    await service
      .from('tickets')
      .update({ taken_at: '2001-01-01T00:00:00Z' })
      .eq('id', id)
    expect((await ownerOf(id)).taken_at).toBe(stamped)

    // And a time with no owner cannot be minted on a free ticket.
    const free = await newTicket('service time, no owner')
    await service
      .from('tickets')
      .update({ taken_at: '2001-01-01T00:00:00Z' })
      .eq('id', free)
    expect(await ownerOf(free)).toMatchObject({ owned_by: null, taken_at: null })
  })
})

describe('two admins at the same moment', () => {
  it('lets exactly one through, every time', async () => {
    // Three admin grade callers, each on their own connection, pressing at
    // once, over and over. The conditional update inside take_ticket is the
    // only thing between them; if it ever let two through, or none, one of
    // these rounds would show it.
    const callers = [
      { user: seed.adminOne, client: asAdminOne() },
      { user: seed.adminTwo, client: asAdminTwo('v2') },
      { user: seed.orgOwner, client: asOrgOwner() },
    ]
    const rounds = 15
    const ids = await Promise.all(
      Array.from({ length: rounds }, (_, i) => newTicket(`race ${i}`)),
    )

    for (const id of ids) {
      const results = await Promise.all(callers.map((c) => take(c.client, id)))
      for (const r of results) expect(r.error).toBeNull()

      const outcomes = results.map((r) => r.data)
      expect(outcomes.filter((o) => o === 'taken')).toHaveLength(1)
      expect(outcomes.filter((o) => o === 'already_taken')).toHaveLength(2)

      // The winner the callers were told about is the owner on the row.
      const winner = callers[outcomes.indexOf('taken')].user
      expect((await ownerOf(id)).owned_by).toBe(winner)

      // One take happened, so one trail entry and one audit row exist.
      const trail = await ownershipTrail(id)
      expect(trail).toEqual([
        { event_type: 'taken', actor: winner, detail: 'Ticket taken.' },
      ])
      expect(await auditFor(id)).toHaveLength(1)
    }
  }, 60_000)
})

describe('handing a ticket back', () => {
  it('lets the owner give it up, clearing the owner and the time together', async () => {
    for (const shape of CLAIM_SHAPES) {
      const id = await newTicket(`hand back ${shape}`)
      await take(asAdminOne(shape), id)

      const { data, error } = await handBack(asAdminOne(shape), id)
      expect(error).toBeNull()
      expect(data).toBe('handed_back')
      expect(await ownerOf(id)).toMatchObject({ owned_by: null, taken_at: null })
    }
  })

  it('lets any admin of the org clear somebody else s ticket', async () => {
    const id = await newTicket('admin clears another')
    await take(asAdminOne(), id)

    const { data, error } = await handBack(asAdminTwo(), id)
    expect(error).toBeNull()
    expect(data).toBe('handed_back')
    expect((await ownerOf(id)).owned_by).toBeNull()
  })

  it('leaves the ticket free for the next person', async () => {
    const id = await newTicket('changes hands')
    await take(asAdminOne(), id)
    await handBack(asAdminOne(), id)

    const { data, error } = await take(asAdminTwo(), id)
    expect(error).toBeNull()
    expect(data).toBe('taken')
    expect((await ownerOf(id)).owned_by).toBe(seed.adminTwo)
  })

  it('answers not_held when nobody has it, and writes nothing', async () => {
    const id = await newTicket('nothing to hand back')
    const { data, error } = await handBack(asAdminOne(), id)
    expect(error).toBeNull()
    expect(data).toBe('not_held')
    expect(await ownershipTrail(id)).toEqual([])
    expect(await auditFor(id)).toEqual([])
  })

  it('refuses a regular member, even the person who asked', async () => {
    const id = await newTicket('requester cannot clear')
    await take(asAdminOne(), id)
    for (const shape of CLAIM_SHAPES) {
      const { error } = await handBack(asMember(shape), id)
      expect(error, `member hand back must be refused for ${shape}`).not.toBeNull()
    }
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })

  it('tells a member the same thing whether a ticket is held, free, or absent', async () => {
    // A refusal that varied would let a member map out which tickets exist
    // and which are taken, one guess at a time.
    const held = await newTicket('probe held')
    await take(asAdminOne(), held)
    const free = await newTicket('probe free')

    const answers = []
    for (const id of [held, free, randomUUID()]) {
      const { error } = await handBack(
        asUser(seed.claimsAdmin, seed.orgA.clerk_org_id),
        id,
      )
      answers.push({ code: error?.code, message: error?.message })
    }
    expect(answers[0].code).toBe('42501')
    expect(answers[1]).toEqual(answers[0])
    expect(answers[2]).toEqual(answers[0])
  })

  it('refuses an admin of another organization, in both claim shapes', async () => {
    const id = await newTicket('cross org hand back')
    await take(asAdminOne(), id)
    for (const shape of CLAIM_SHAPES) {
      const { error } = await handBack(asAdminB(shape), id)
      expect(error, `cross org ${shape} must be refused`).not.toBeNull()
    }
    expect((await ownerOf(id)).owned_by).toBe(seed.adminOne)
  })

  it('still lets an owner who was since demoted give the ticket up, and not take another', async () => {
    const id = await newTicket('demoted owner')
    const demoted = asUser(seed.demoted, seed.orgA.clerk_org_id)
    expect((await take(demoted, id)).data).toBe('taken')

    const { error: roleErr } = await service
      .from('org_members')
      .update({ role: 'member' })
      .eq('org_id', orgAId)
      .eq('clerk_user_id', seed.demoted)
    expect(roleErr).toBeNull()

    // "The current owner" is a rule about the row, not about the role.
    const { data, error } = await handBack(demoted, id)
    expect(error).toBeNull()
    expect(data).toBe('handed_back')

    // But the role is read fresh on every take: no longer an admin, no take.
    const again = await take(demoted, id)
    expect(again.error).not.toBeNull()
    expect((await ownerOf(id)).owned_by).toBeNull()
  })
})

describe('when the owner leaves', () => {
  it('returns their tickets to nobody and records it as the system s doing', async () => {
    const id = await newTicket('owner leaves')
    const leaver = asUser(seed.leaver, seed.orgA.clerk_org_id)
    expect((await take(leaver, id)).data).toBe('taken')

    // What the Clerk webhook does when a membership is removed.
    const { error } = await service
      .from('org_members')
      .delete()
      .eq('org_id', orgAId)
      .eq('clerk_user_id', seed.leaver)
    expect(error).toBeNull()

    // The ticket itself is untouched apart from being free again.
    expect(await ownerOf(id)).toEqual({
      owned_by: null,
      taken_at: null,
      status: 'open',
    })

    const trail = await ownershipTrail(id)
    expect(trail.map((e) => [e.event_type, e.actor])).toEqual([
      ['taken', seed.leaver],
      ['handed_back', null],
    ])

    const audit = await auditFor(id)
    expect(audit.at(-1)).toMatchObject({
      action: 'ticket_handed_back',
      actor: null,
      detail: { owner: seed.leaver, actor_kind: 'system' },
    })
  })

  it('does not stand in the way of deleting an organization that has owned tickets', async () => {
    // The cascade removes memberships, which clears owners, which fires the
    // trail and audit triggers while the organization row is already gone. If
    // either tried to write, its own foreign key would fail the whole delete.
    const clerkOrgId = `org_own_c_${runId}`
    const admin = `user_own_c_admin_${runId}`
    const { data: org, error: orgErr } = await service
      .from('organizations')
      .insert({ clerk_org_id: clerkOrgId, name: 'Owner Org C' })
      .select('id')
      .single()
    expect(orgErr).toBeNull()
    await service
      .from('org_members')
      .insert({ org_id: org!.id, clerk_user_id: admin, role: 'admin' })

    const client = asUser(admin, clerkOrgId)
    const id = await newTicket('dies with its org', client, org!.id, admin)
    expect((await take(client, id)).data).toBe('taken')

    const { error } = await service.from('organizations').delete().eq('id', org!.id)
    expect(error).toBeNull()

    const { data: left } = await service.from('tickets').select('id').eq('id', id)
    expect(left).toEqual([])
  })
})

describe('what the rest of the ticket still does while somebody has it', () => {
  it('lets an admin change the status of an owned ticket', async () => {
    // The reason ownership could not be a narrowing of the update policy:
    // this has to keep working, for the owner and for every other admin.
    const id = await newTicket('status on owned')
    await take(asAdminOne(), id)

    for (const [client, status] of [
      [asAdminOne(), 'in_progress'],
      [asAdminTwo(), 'resolved'],
    ] as const) {
      const { error } = await client.from('tickets').update({ status }).eq('id', id)
      expect(error).toBeNull()
      expect(await ownerOf(id)).toMatchObject({
        status,
        owned_by: seed.adminOne,
      })
    }
  })

  it('lets the requester resolve their own owned ticket, and keeps the owner on it', async () => {
    const id = await newTicket('requester resolves owned')
    await take(asAdminOne(), id)
    const { taken_at: stamped } = await ownerOf(id)

    const { error } = await asMember().rpc('member_set_ticket_status', {
      p_ticket_id: id,
      p_status: 'resolved',
    })
    expect(error).toBeNull()
    expect(await ownerOf(id)).toEqual({
      status: 'resolved',
      owned_by: seed.adminOne,
      taken_at: stamped,
    })
  })
})

describe('who can see who has it', () => {
  it('shows the requester the owner of their own ticket, and the trail entry', async () => {
    const id = await newTicket('requester sees owner')
    await take(asAdminOne(), id)

    for (const shape of CLAIM_SHAPES) {
      const { data, error } = await asMember(shape)
        .from('tickets')
        .select('owned_by')
        .eq('id', id)
      expect(error).toBeNull()
      expect(data).toEqual([{ owned_by: seed.adminOne }])
    }

    const { data: trail } = await asMember()
      .from('ticket_events')
      .select('event_type, actor')
      .eq('ticket_id', id)
      .eq('event_type', 'taken')
    expect(trail).toEqual([{ event_type: 'taken', actor: seed.adminOne }])
  })

  it('shows another member of the same org nothing', async () => {
    const id = await newTicket('other member sees nothing')
    await take(asAdminOne(), id)
    const { data, error } = await asUser(seed.claimsAdmin, seed.orgA.clerk_org_id)
      .from('tickets')
      .select('owned_by')
      .eq('id', id)
    expect(error).toBeNull()
    expect(data).toEqual([])
  })

  it('shows another organization nothing', async () => {
    const id = await newTicket('other org sees nothing')
    await take(asAdminOne(), id)
    const ticket = await asAdminB().from('tickets').select().eq('id', id)
    expect(ticket.error).toBeNull()
    expect(ticket.data).toEqual([])

    const trail = await asAdminB()
      .from('ticket_events')
      .select()
      .eq('ticket_id', id)
    expect(trail.error).toBeNull()
    expect(trail.data).toEqual([])
  })
})

describe('the trail and the audit log record ownership, and only what happened', () => {
  it('writes one trail entry per change, each with the person who made it', async () => {
    const id = await newTicket('trail')
    await take(asAdminOne(), id)
    await handBack(asAdminTwo(), id)
    await take(asAdminTwo(), id)

    expect(await ownershipTrail(id)).toEqual([
      { event_type: 'taken', actor: seed.adminOne, detail: 'Ticket taken.' },
      // An admin cleared somebody else's ticket: the actor is the admin.
      { event_type: 'handed_back', actor: seed.adminTwo, detail: 'Ticket handed back.' },
      { event_type: 'taken', actor: seed.adminTwo, detail: 'Ticket taken.' },
    ])
  })

  it('writes one audit row per change, naming whose ticket it was', async () => {
    const id = await newTicket('audit')
    await take(asAdminOne(), id)
    await handBack(asAdminTwo(), id)

    const rows = await auditFor(id)
    expect(rows).toEqual([
      {
        action: 'ticket_taken',
        actor: seed.adminOne,
        detail: { ticket_id: id, owner: seed.adminOne, actor_kind: 'admin' },
      },
      {
        // Actor and owner differ here, which is why the owner is recorded:
        // the actor alone would not say who lost the ticket.
        action: 'ticket_handed_back',
        actor: seed.adminTwo,
        detail: { ticket_id: id, owner: seed.adminOne, actor_kind: 'admin' },
      },
    ])
  })

  it('never records a title, and adds no status row for a change of owner', async () => {
    const id = await newTicket('a title that must never be logged')
    await take(asAdminOne(), id)
    await handBack(asAdminOne(), id)

    const rows = await auditFor(id)
    expect(JSON.stringify(rows)).not.toContain('must never be logged')
    expect(rows.map((r) => r.action)).toEqual([
      'ticket_taken',
      'ticket_handed_back',
    ])
    for (const row of rows) {
      expect(Object.keys(row.detail as object).sort()).toEqual([
        'actor_kind',
        'owner',
        'ticket_id',
      ])
    }
  })

  it('writes nothing at all for a refused attempt', async () => {
    const id = await newTicket('refusals leave no mark')
    await take(asMember(), id)
    await take(asAdminB(), id)
    await handBack(asMember(), id)
    await asAdminOne().from('tickets').update({ owned_by: seed.adminTwo }).eq('id', id)

    expect(await ownershipTrail(id)).toEqual([])
    expect(await auditFor(id)).toEqual([])
  })

  it('cannot be forged: no user session writes either record', async () => {
    const id = await newTicket('no forged ownership trail')
    const trail = await asAdminOne().from('ticket_events').insert({
      org_id: orgAId,
      ticket_id: id,
      event_type: 'taken',
      actor: seed.adminTwo,
      detail: 'Ticket taken.',
    })
    expect(trail.error).not.toBeNull()

    const audit = await asAdminOne().from('audit_log').insert({
      org_id: orgAId,
      action: 'ticket_taken',
      actor: seed.adminTwo,
      detail: { ticket_id: id },
    })
    expect(audit.error).not.toBeNull()
  })

  it('extended the audit vocabulary without dropping or loosening any of it', async () => {
    // Migration 031 adds its two actions to whatever the constraint held when
    // it ran, instead of restating the list. That is only right if the older
    // actions survived and the constraint is still a constraint.
    const older = await service.from('audit_log').insert({
      org_id: orgAId,
      action: 'monitor_alerts_paused',
      actor: null,
      detail: { name: 'vocabulary probe' },
    })
    expect(older.error).toBeNull()

    const invented = await service.from('audit_log').insert({
      org_id: orgAId,
      action: 'ticket_assigned_to_someone_else',
      actor: null,
      detail: {},
    })
    expect(invented.error).not.toBeNull()
    expect(invented.error!.code).toBe('23514')
  })
})
