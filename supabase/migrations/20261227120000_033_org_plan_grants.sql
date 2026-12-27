-- Migration 033: plan grants. A price waived for one organization, by hand
-- (docs/DECISIONS.md 2026-12-27).
--
-- Schools, charities and other nonprofits may use Talvext with the price
-- waived, each one approved by the operator. Until now nothing could record
-- that: org_billing is the Stripe webhook's table (migration 022), and every
-- subscription event rewrites its plan, status and limits. A waiver written
-- into those columns would last until the next event from Stripe, and a
-- canceled subscription would erase it outright.
--
-- So a grant lives in its own table, which no Stripe code path reads or
-- writes. The entitlement resolver (src/lib/billing/entitlements.ts) reads
-- both and returns the better of the two, and that is the only place the two
-- meet.
--
-- Three pieces:
--
--   1. org_plan_grants. One row per grant: which organization, which plan,
--      why, who granted it, when, an optional end, and its revocation. At
--      most one grant per organization is open at a time, by a unique index.
--
--   2. A guard trigger that holds for EVERY caller, the service role
--      included: a grant is born open and stamped by the database, the only
--      change it ever sees is its revocation, once, and it is never deleted
--      while its organization exists. The table is its own history.
--
--   3. Two new words in the audit vocabulary, written by a trigger the way
--      every audit row is (migration 013): plan_waived and
--      plan_waiver_revoked. The organization's admins read them in their own
--      log, so a waiver is never something done to an organization quietly.
--
-- Who writes. Only the operator, through scripts/grant-plan.ts on the service
-- role. No signed in session holds a write verb or a write policy here, the
-- organization's own admins included: a writable grant would let a tenant
-- hand itself a plan.

-- ---------------------------------------------------------------------------
-- The table.

create table public.org_plan_grants (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null
                      references public.organizations (id) on delete cascade,
  -- A paid plan. Granting free would be granting nothing, so it is not a
  -- value this column can hold.
  plan                text not null
                      check (plan in ('basic', 'pro', 'business')),
  -- Why, in the operator's words. Members of the organization can read this
  -- row, so it is written for them to see.
  reason              text not null
                      check (char_length(btrim(reason)) between 3 and 500),
  -- Who approved it: a short label for the operator, never a credential.
  granted_by          text not null
                      check (char_length(btrim(granted_by)) between 1 and 120),
  -- Managed AI answers run on the platform's own provider key and cost the
  -- operator money per answer. A grant leaves them out unless this says
  -- otherwise: the organization's assistant runs on its own provider key and
  -- that usage stays its own.
  include_managed_ai  boolean not null default false,
  granted_at          timestamptz not null default now(),
  -- NULL means no end date. A grant whose end has passed gives nothing; the
  -- resolver compares this to the clock on every read.
  ends_at             timestamptz,
  -- NULL while the grant is open. Stamped once, by the guard trigger.
  revoked_at          timestamptz,
  revoked_by          text,
  revoke_reason       text,
  constraint org_plan_grants_ends_after_start check (
    ends_at is null or ends_at > granted_at
  ),
  -- All three or none. A revocation with no name or no reason is a half
  -- written one, and this is what makes one impossible. The two `is not
  -- null` tests are not decoration: a length test on a NULL is NULL, a check
  -- passes on NULL, and without them a bare revoked_at would be accepted.
  constraint org_plan_grants_revoked_together check (
    (revoked_at is null and revoked_by is null and revoke_reason is null)
    or (
      revoked_at is not null
      and revoked_by is not null
      and revoke_reason is not null
      and char_length(btrim(revoked_by)) between 1 and 120
      and char_length(btrim(revoke_reason)) between 3 and 500
    )
  )
);

comment on table public.org_plan_grants is
  'A plan granted to one organization with the price waived, approved by the operator by hand. Kept apart from org_billing so no Stripe event can erase it. Written only by scripts/grant-plan.ts on the service role; no user session holds a write verb. A row only ever changes once, when it is revoked, and is never deleted while its organization exists.';
comment on column public.org_plan_grants.plan is
  'The plan granted: basic, pro or business. The effective plan is the better of this and the Stripe plan.';
comment on column public.org_plan_grants.reason is
  'Why the price is waived, in the operator''s words. Readable by the organization''s members.';
comment on column public.org_plan_grants.include_managed_ai is
  'Whether the grant includes the plan''s managed AI answers, which the operator pays for. Off by default: the organization''s own AI provider usage stays its own.';
comment on column public.org_plan_grants.ends_at is
  'When the grant stops giving anything. NULL means no end date.';
comment on column public.org_plan_grants.revoked_at is
  'When the operator revoked the grant. NULL while it is open. Stamped by the guard trigger, never by a caller.';

-- Two open grants for one organization cannot exist. "Open" is "not
-- revoked", which an index can state; "not ended" depends on the clock and
-- cannot. So a grant whose end date has passed still holds the one open slot
-- until it is revoked, and the operator script closes it before it writes a
-- new one.
create unique index org_plan_grants_one_open_per_org
  on public.org_plan_grants (org_id)
  where revoked_at is null;

-- The list view reads one organization's grants newest first.
create index org_plan_grants_org_id_granted_at_idx
  on public.org_plan_grants (org_id, granted_at desc);

-- ---------------------------------------------------------------------------
-- The guard. Grants stop user sessions, but the service role writes this
-- table, and a script with a bug is still a script that can write. This
-- trigger is what makes the table's history true for every caller:
--
--   insert  the row is born open and stamped now, whatever was sent.
--   update  the only change is the revocation, once: revoked_at, revoked_by
--           and revoke_reason go from NULL to set, and nothing else moves.
--           The plan, the reason and the end date of a grant cannot be
--           edited. To change a grant, revoke it and grant again, which
--           leaves both in the table and both in the audit log.
--   delete  refused while the organization exists. When the organization row
--           is already gone the delete is the cascade, and the grants go
--           with their organization (the audit_log construction, 013).

create function public.org_plan_grants_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.granted_at := now();
    new.revoked_at := null;
    new.revoked_by := null;
    new.revoke_reason := null;
    return new;
  end if;

  if tg_op = 'DELETE' then
    if not exists (select 1 from public.organizations where id = old.org_id) then
      return old;
    end if;
    raise exception 'org_plan_grants keeps its history: revoke a grant, never delete it';
  end if;

  if old.revoked_at is not null then
    raise exception 'this grant is already revoked and cannot change';
  end if;
  if new.revoked_at is null then
    raise exception 'a grant cannot be edited: revoke it and grant again';
  end if;
  if (new.id, new.org_id, new.plan, new.reason, new.granted_by,
      new.include_managed_ai, new.granted_at, new.ends_at)
     is distinct from
     (old.id, old.org_id, old.plan, old.reason, old.granted_by,
      old.include_managed_ai, old.granted_at, old.ends_at) then
    raise exception 'a grant cannot be edited: revoke it and grant again';
  end if;

  new.revoked_at := now();
  return new;
end;
$$;

create trigger org_plan_grants_guard
before insert or update or delete on public.org_plan_grants
for each row execute function public.org_plan_grants_guard();

-- ---------------------------------------------------------------------------
-- Audit vocabulary: plan_waived and plan_waiver_revoked join the log.
--
-- The migration 031 rule holds: the list is EXTENDED from what the
-- constraint holds at the moment this runs, never restated from memory, so
-- this migration cannot drop an action that other work added.
--
-- The reading had to change, though. Migration 031 read the names with a
-- pattern for one quoted name at a time, which fits the constraint as every
-- migration before it wrote it: ARRAY['a'::text, 'b'::text]. But 031 put the
-- constraint back as `action = any ('{a,b}'::text[])`, one quoted list, and
-- its own pattern finds no name in that. Copied here unchanged it read
-- nothing and stopped on the guard below, which is the guard doing its job.
-- So this block reads BOTH spellings, and writes the constraint back as a
-- plain `in (...)` list, which Postgres stores in the first spelling. The
-- next migration to extend the vocabulary can read it either way.
do $$
declare
  v_def     text;
  v_actions text[];
begin
  select pg_catalog.pg_get_constraintdef(c.oid)
    into v_def
  from pg_catalog.pg_constraint c
  where c.conname = 'audit_log_action_allowed'
    and c.conrelid = 'public.audit_log'::regclass;

  if v_def is null then
    raise exception 'audit_log_action_allowed was not found';
  end if;

  select array_agg(distinct found.a order by found.a)
    into v_actions
  from (
    -- One quoted name at a time: ARRAY['a'::text, 'b'::text].
    select m[1] as a
    from regexp_matches(v_def, '''([a-z_]+)''', 'g') as m
    union
    -- One quoted list: '{a,b}'::text[].
    select unnest(string_to_array(m[1], ',')) as a
    from regexp_matches(v_def, '''\{([a-z_,]+)\}''', 'g') as m
  ) as found;

  if v_actions is null then
    raise exception 'audit_log_action_allowed lists no actions this migration can read: %', v_def;
  end if;

  select array_agg(distinct a order by a)
    into v_actions
  from unnest(v_actions || array['plan_waived', 'plan_waiver_revoked']) as a;

  alter table public.audit_log drop constraint audit_log_action_allowed;
  -- Adding the constraint checks every row already in the log against the
  -- new list, so an action this block failed to carry over cannot pass
  -- quietly: the statement fails and the whole migration rolls back.
  execute format(
    'alter table public.audit_log add constraint audit_log_action_allowed check (action in (%s))',
    (select string_agg(quote_literal(a), ', ' order by a) from unnest(v_actions) as a)
  );
end;
$$;

-- The fanout, the 013 definer pattern. A row transition is the source of
-- every recorded fact, so the operator script cannot forget to audit and
-- cannot write an audit row that disagrees with the grant.
--
-- The actor is NULL, which the log reads as the system: the script runs on
-- the service role and carries no user. Detail is identifiers and state: the
-- grant, the plan, when it ends and whether managed AI is part of it. The
-- reason stays on the grant row, where the organization can read it, and out
-- of the log, which records that a thing happened and not what was written
-- about it.
create function public.audit_org_plan_grants_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.organizations where id = new.org_id) then
    return null;
  end if;

  if tg_op = 'INSERT' then
    insert into public.audit_log (org_id, action, actor, detail)
    values (
      new.org_id,
      'plan_waived',
      public.clerk_user_id(),
      jsonb_build_object(
        'grant_id', new.id,
        'plan', new.plan,
        'ends_at', new.ends_at,
        'managed_ai', new.include_managed_ai
      )
    );
  elsif old.revoked_at is null and new.revoked_at is not null then
    insert into public.audit_log (org_id, action, actor, detail)
    values (
      new.org_id,
      'plan_waiver_revoked',
      public.clerk_user_id(),
      jsonb_build_object('grant_id', new.id, 'plan', new.plan)
    );
  end if;
  return null;
end;
$$;

create trigger audit_org_plan_grants_change
after insert or update on public.org_plan_grants
for each row execute function public.audit_org_plan_grants_change();

-- ---------------------------------------------------------------------------
-- RLS. Enabled before any policy so a mistake below fails closed, not open.

alter table public.org_plan_grants enable row level security;

-- Members read their own organization's grants and nobody else's. The plan
-- an organization is on already binds every member, and the billing screen
-- says a waiver is in force, so the row that says why is theirs to read.
create policy "members read their org's plan grants"
on public.org_plan_grants
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
);

-- No insert, update, or delete policies for user sessions: the operator
-- script writes on the service role. The grants below withhold the verbs
-- too, so the absence is enforced twice (migration 017 pattern).

-- ---------------------------------------------------------------------------
-- GRANTs. Revoke everything, grant back exactly what each role needs. anon
-- gets nothing.
--
-- The service role gets select, insert and update, and NOT the usual ALL.
-- The guard above is a row trigger, and TRUNCATE fires no row trigger, so a
-- role holding ALL could empty the history the guard exists to keep. Nothing
-- needs delete either: the only delete this table ever sees is the
-- organization cascade, which Postgres runs as the table's owner.

revoke all on table public.org_plan_grants from anon, authenticated, service_role;
grant select on table public.org_plan_grants to authenticated;
grant select, insert, update on table public.org_plan_grants to service_role;

-- Trigger functions fire regardless of the caller's execute privilege;
-- nothing calls them directly, so nobody may.
revoke execute on function public.org_plan_grants_guard()
  from public, anon, authenticated;
revoke execute on function public.audit_org_plan_grants_change()
  from public, anon, authenticated;
