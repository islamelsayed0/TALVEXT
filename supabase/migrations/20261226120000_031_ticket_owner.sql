-- Migration 031: ticket ownership. "Take ticket" and "Hand it back".
--
-- A ticket has had a requester since migration 005 and nobody on the other
-- side. A small IT team settles "who has this" in the hallway, which works
-- until two people fix the same printer or nobody does. This migration adds
-- the smallest honest answer: at most one owner per ticket, taken by the
-- person themselves, visible to everyone who can see the ticket.
--
-- What it is NOT, on purpose (docs/DECISIONS.md, 2026-12-26): no assigning a
-- ticket to somebody else, no reassigning in one step, no teams, no routing
-- rules, no priority, no board. Ownership does not touch status and status
-- does not touch ownership.
--
-- Four pieces:
--
--   1. tickets.owned_by and tickets.taken_at. The owner is a Clerk user id
--      stored as text, exactly as submitted_by is. Unlike submitted_by it is
--      also a foreign key into org_members, so "the owner belongs to this
--      ticket's organization" is a fact about the table rather than a promise
--      made by whichever code path wrote the row.
--
--   2. A row trigger that keeps the two columns honest for EVERY caller,
--      service role included: a ticket is born with no owner, an owner only
--      ever appears on an unowned ticket or disappears from an owned one, and
--      taken_at is stamped here and nowhere else.
--
--   3. take_ticket() and hand_back_ticket(), the entire write path for user
--      sessions. See the long comment above them for why these are functions
--      and not a policy.
--
--   4. The two existing record keepers learn the two new facts: the ticket
--      trail (ticket_events, migration 005) and the org wide audit log
--      (audit_log, migration 013). No new mechanism, two new words in each
--      vocabulary.

-- ---------------------------------------------------------------------------
-- The columns.

alter table public.tickets
  add column owned_by text,
  add column taken_at timestamptz;

comment on column public.tickets.owned_by is
  'Clerk user id of the admin who has this ticket, or NULL when nobody does. Written only through take_ticket() and hand_back_ticket(); user sessions hold no insert or update grant on it.';
comment on column public.tickets.taken_at is
  'When the current owner took the ticket. NULL exactly when owned_by is NULL. Trigger managed, never written by a client.';

-- Both or neither. A ticket with an owner and no time, or a time and no
-- owner, is a half written take, and this is what makes one impossible.
alter table public.tickets
  add constraint tickets_owner_taken_together check (
    (owned_by is null) = (taken_at is null)
  );

-- The owner is a member of the ticket's own organization, by construction.
-- org_members' primary key is (org_id, clerk_user_id), so pairing the
-- ticket's org_id with owned_by makes a cross organization owner
-- unrepresentable: there is no org_members row for it to point at.
--
-- ON DELETE SET NULL (owned_by), the column list form: when a membership row
-- is removed (the Clerk webhook, when somebody leaves the organization) only
-- owned_by is cleared. Plain SET NULL would also null org_id, which is NOT
-- NULL and is the tenant boundary. The effect is that a ticket never stays
-- with someone who is no longer there: it goes back to nobody, and the trail
-- and the audit log record the hand back as the system's doing.
alter table public.tickets
  add constraint tickets_owner_is_org_member
  foreign key (org_id, owned_by)
  references public.org_members (org_id, clerk_user_id)
  on delete set null (owned_by);

-- "What does this person have" and the foreign key's own lookup when a
-- membership row goes away are the same question. Partial, because most
-- tickets most of the time have no owner and those rows are never asked for
-- by this column.
create index tickets_owned_by_idx on public.tickets (org_id, owned_by)
  where owned_by is not null;

-- ---------------------------------------------------------------------------
-- The rules that hold for every caller, enforced where they cannot be
-- skipped (the tickets_apply_status_change construction from migration 005).
--
--   - Born unowned. Nobody creates a ticket that is already somebody's, so
--     every ownership in the system has a take behind it and a trail entry
--     to show for it.
--   - Never straight from one person to another. An owner appears on an
--     unowned ticket or leaves an owned one. Reassignment is out of scope by
--     ruling, and this makes "out of scope" a property of the table instead
--     of a habit of the screens: changing hands is a hand back and then a
--     take, two events, each with its own actor.
--   - taken_at follows owned_by. A caller who writes it is overruled.

create function public.tickets_apply_owner_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.owned_by is not null then
      raise exception 'a ticket is created with no owner'
        using errcode = '23514';
    end if;
    new.taken_at := null;
    return new;
  end if;

  if new.owned_by is not distinct from old.owned_by then
    new.taken_at := old.taken_at;
    return new;
  end if;

  if old.owned_by is not null and new.owned_by is not null then
    raise exception 'a ticket must be handed back before somebody else takes it'
      using errcode = '23514';
  end if;

  if new.owned_by is null then
    new.taken_at := null;
  else
    new.taken_at := now();
  end if;
  return new;
end;
$$;

create trigger tickets_apply_owner_change
before insert or update on public.tickets
for each row execute function public.tickets_apply_owner_change();

revoke execute on function public.tickets_apply_owner_change()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The trail learns two event types. Constraint swap by name, the migration
-- 006 and 008 idiom; existing rows satisfy the wider set.

alter table public.ticket_events
  drop constraint ticket_events_event_type_check,
  add constraint ticket_events_event_type_check check (
    event_type in (
      'created',
      'status_changed',
      'auto_closed',
      'created_from_incident',
      'created_from_chat',
      'taken',
      'handed_back'
    )
  );

-- The trail writer, extended by one block on UPDATE.
--
-- THE INSERT BRANCHES AND THE STATUS BRANCH ARE MIGRATION 019'S, UNCHANGED.
-- `create or replace` replaces the whole function, so they are carried
-- forward here exactly as 019 said the next replacement must.
--
-- The owner block is its own `if`, not another `elsif`, so a single update
-- that changed both status and owner would record both. Nothing in the
-- product does that today; the trail should not depend on it staying so.
--
-- The actor is the session behind the change: the person taking, the owner
-- or admin handing back, or NULL when the system did it (a membership row
-- removed by the Clerk webhook, which clears owned_by through the foreign
-- key on the service role token).
--
-- The organization guard is the migration 013 one, and it is load bearing
-- here in a way it was not for status. Deleting an organization cascades to
-- org_members, and each removed membership clears owned_by on that person's
-- tickets, which fires this trigger while the organizations row is already
-- gone. Writing a trail row then would break ticket_events' own foreign key
-- and fail the whole delete. Those tickets are about to cascade away with
-- their trail regardless, so the block records nothing.
create or replace function public.tickets_write_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text := public.clerk_user_id();
begin
  if tg_op = 'INSERT' then
    if new.conversation_id is not null then
      insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
      values (new.org_id, new.id, 'created_from_chat', new.submitted_by,
              'Created from chat conversation ' || new.conversation_id || '.');
    elsif new.incident_id is not null then
      insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
      values (new.org_id, new.id, 'created_from_incident', new.submitted_by,
              'Created from incident ' || new.incident_id || '.');
    else
      insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
      values (new.org_id, new.id, 'created', new.submitted_by, 'Ticket submitted.');
    end if;
    return null;
  end if;

  if old.status is distinct from new.status then
    insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
    values (new.org_id, new.id, 'status_changed', v_actor,
            'Status changed from ' || replace(old.status, '_', ' ')
              || ' to ' || replace(new.status, '_', ' ') || '.');
  end if;

  if old.owned_by is distinct from new.owned_by
     and exists (select 1 from public.organizations where id = new.org_id) then
    if new.owned_by is not null then
      insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
      values (new.org_id, new.id, 'taken', v_actor, 'Ticket taken.');
    else
      insert into public.ticket_events (org_id, ticket_id, event_type, actor, detail)
      values (new.org_id, new.id, 'handed_back', v_actor, 'Ticket handed back.');
    end if;
  end if;

  return null;
end;
$$;

-- The trigger binding from migration 005 still points at this function. The
-- revoke is reasserted for the same reason as every time before: nothing
-- calls this directly, so nobody may.
revoke execute on function public.tickets_write_event() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The write path for user sessions.
--
-- WHY THIS IS TWO FUNCTIONS AND NOT A POLICY. Three things have to be true of
-- a take, and row level security can say none of them.
--
--   1. "Only when nobody has it." A policy is written per command, not per
--      column. Admins already update tickets through the migration 005
--      policy, and that update has to keep working on a ticket somebody owns,
--      because that is how its status changes. So the update policy cannot
--      also say "only rows with no owner": permissive policies are OR'd
--      together and a restrictive one would lock status on every owned
--      ticket. And a policy sees the old row in USING and the new row in
--      WITH CHECK but never both at once, so it cannot tell a take from a
--      steal in the first place.
--
--   2. "As yourself, and only if the database says you are an admin." That
--      much a WITH CHECK could say. It is said here instead so the whole rule
--      lives in one place, next to the one statement it guards.
--
--   3. "Tell the loser what happened." Two admins press the button at the
--      same moment. Exactly one must win, and the other deserves "somebody
--      else just took this", not an error. Under a policy the loser's update
--      matches zero rows, which is also what a ticket in another organization
--      looks like and what a ticket that does not exist looks like. A
--      function can tell those apart and answer each honestly.
--
-- What this buys, the migration 019 argument again: user sessions are granted
-- NOTHING on owned_by or taken_at. They are in neither the insert grant nor
-- the update grant, so the existing admin update policy cannot reach them and
-- a request that tries is refused as a missing privilege before any policy
-- runs. These two functions are the entire write surface, and each writes
-- exactly one column on exactly one row.
--
-- THE TAKE IS ONE STATEMENT. `update ... where owned_by is null` is the whole
-- concurrency story: the second of two simultaneous takes waits on the first
-- one's row lock, re-reads the row when it is released, finds owned_by no
-- longer null, and updates nothing. No advisory lock, no retry, no window.
-- Everything after that statement only decides how to describe a miss.
--
-- Role authority is org_members.role through is_org_admin() (migration 005),
-- never the token's role claim. The token says who the caller is and which
-- organization is active, and nothing else is believed. The caller passes a
-- ticket id and no other argument, so there is nothing to forge: not the
-- owner, not the organization.
--
-- Definer safety, the migration 011, 014 and 019 shape: pinned empty
-- search_path, every object schema qualified, execute revoked from public and
-- anon.

create function public.take_ticket(p_ticket_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  text := public.clerk_user_id();
  v_org   uuid;
  v_owner text;
begin
  if v_user is null then
    raise exception 'this action needs a signed in user' using errcode = '42501';
  end if;

  select id into v_org
  from public.organizations
  where clerk_org_id = public.clerk_active_org_id();
  if v_org is null then
    raise exception 'this action needs an active organization' using errcode = '42501';
  end if;

  -- Refused before any ticket is looked at, so a member learns nothing about
  -- a ticket from how this fails: theirs, somebody else's, and nonexistent
  -- all read the same.
  if not public.is_org_admin(v_org) then
    raise exception 'only an admin can take a ticket' using errcode = '42501';
  end if;

  -- The take. The owner is the caller and cannot be anybody else, the ticket
  -- is in the caller's active organization and cannot be in any other, and it
  -- succeeds only while nobody has it.
  update public.tickets
  set owned_by = v_user
  where id = p_ticket_id
    and org_id = v_org
    and owned_by is null;
  if found then
    return 'taken';
  end if;

  -- A miss. Say which kind.
  select owned_by into v_owner
  from public.tickets
  where id = p_ticket_id
    and org_id = v_org;
  if not found then
    raise exception 'ticket not found' using errcode = '42501';
  end if;
  if v_owner = v_user then
    -- A double press. Already true, nothing written, no second trail entry.
    return 'already_yours';
  end if;
  -- Somebody else has it. (If they handed it back in the instant between the
  -- two statements above, this still reports the miss that happened; the
  -- screen it lands on shows the ticket free again.)
  return 'already_taken';
end;
$$;

comment on function public.take_ticket(uuid) is
  'The caller becomes the owner of a ticket in their active organization, if and only if nobody has it and org_members.role makes them an admin. One conditional update is the atomic step. Returns taken, already_yours, or already_taken; raises for anyone who may not take at all.';

create function public.hand_back_ticket(p_ticket_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  text := public.clerk_user_id();
  v_org   uuid;
  v_admin boolean;
begin
  if v_user is null then
    raise exception 'this action needs a signed in user' using errcode = '42501';
  end if;

  select id into v_org
  from public.organizations
  where clerk_org_id = public.clerk_active_org_id();
  if v_org is null then
    raise exception 'this action needs an active organization' using errcode = '42501';
  end if;

  v_admin := public.is_org_admin(v_org);

  -- The owner gives up their own ticket; an admin may clear anyone's, which
  -- is the way out when the owner is away or no longer an admin. One
  -- statement, same as the take.
  update public.tickets
  set owned_by = null
  where id = p_ticket_id
    and org_id = v_org
    and owned_by is not null
    and (owned_by = v_user or v_admin);
  if found then
    return 'handed_back';
  end if;

  -- A miss. Anyone who is not an admin is told the same thing whatever the
  -- reason, so this cannot be used to probe which tickets exist or who has
  -- them.
  if not v_admin then
    raise exception 'ticket not found' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.tickets where id = p_ticket_id and org_id = v_org
  ) then
    raise exception 'ticket not found' using errcode = '42501';
  end if;
  -- It exists and nobody has it: somebody got there first. Already true,
  -- nothing written.
  return 'not_held';
end;
$$;

comment on function public.hand_back_ticket(uuid) is
  'Clears the owner of a ticket in the caller''s active organization. Allowed for the current owner and for any admin of that organization. Returns handed_back or not_held; raises for anyone else.';

revoke execute on function public.take_ticket(uuid) from public, anon;
grant execute on function public.take_ticket(uuid) to authenticated;
revoke execute on function public.hand_back_ticket(uuid) from public, anon;
grant execute on function public.hand_back_ticket(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Audit vocabulary: ticket_taken and ticket_handed_back join the log.
--
-- Same constraint, same name, same swap as every extension since 013. The one
-- difference is that the list is EXTENDED from what the constraint holds at
-- the moment this runs rather than restated from memory. A restated list is
-- only correct when this migration's author knew every action that exists,
-- and other work in flight extends this same vocabulary: whichever of two
-- restated lists runs second silently drops the other's actions, and the
-- first sign is an audit trigger failing its check inside somebody's ordinary
-- save. Reading the current list and adding to it has no such ordering.
do $$
declare
  v_actions text[];
begin
  select array_agg(distinct m[1] order by m[1])
    into v_actions
  from pg_catalog.pg_constraint c
  cross join lateral regexp_matches(
    pg_catalog.pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g'
  ) as m
  where c.conname = 'audit_log_action_allowed'
    and c.conrelid = 'public.audit_log'::regclass;

  if v_actions is null then
    raise exception 'audit_log_action_allowed was not found, or lists no actions';
  end if;

  select array_agg(distinct a order by a)
    into v_actions
  from unnest(v_actions || array['ticket_taken', 'ticket_handed_back']) as a;

  alter table public.audit_log drop constraint audit_log_action_allowed;
  execute format(
    'alter table public.audit_log add constraint audit_log_action_allowed check (action = any (%L::text[]))',
    v_actions
  );
end;
$$;

-- Ownership fanout, the 013 definer pattern and the sibling of
-- audit_tickets_status_change (019). Fires only on a real change of owner.
--
-- Detail is three facts: which ticket, whose it became or stopped being, and
-- what kind of actor did it. No title, no comment, no note, as ever. `owner`
-- is recorded because the actor alone does not answer the question a reader
-- of this log will have about a hand back: an admin clearing somebody else's
-- ticket has an actor who is not the person who lost it.
create function public.audit_tickets_owner_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor text := public.clerk_user_id();
  v_kind  text;
begin
  if old.owned_by is not distinct from new.owned_by
     or not exists (select 1 from public.organizations where id = new.org_id) then
    return null;
  end if;

  if v_actor is null then
    v_kind := 'system';
  elsif public.is_org_admin(new.org_id) then
    v_kind := 'admin';
  else
    v_kind := 'member';
  end if;

  insert into public.audit_log (org_id, action, actor, detail)
  values (
    new.org_id,
    case when new.owned_by is not null then 'ticket_taken'
         else 'ticket_handed_back' end,
    v_actor,
    jsonb_build_object(
      'ticket_id', new.id,
      'owner', coalesce(new.owned_by, old.owned_by),
      'actor_kind', v_kind
    )
  );
  return null;
end;
$$;

create trigger audit_tickets_owner_change
after update on public.tickets
for each row execute function public.audit_tickets_owner_change();

revoke execute on function public.audit_tickets_owner_change()
  from public, anon, authenticated;

comment on table public.tickets is
  'Help requests submitted by org members. Admins update status through the migration 005 policy and take or hand back ownership only through take_ticket() and hand_back_ticket(); requesters act only through member_set_ticket_status() and member_hide_ticket(), holding no update verb of their own. Timestamps and the trail are trigger managed.';
