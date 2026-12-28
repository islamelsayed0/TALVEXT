-- Migration 036: billing recovery. What a review of the waiver and deletion
-- work found, and the schema half of fixing it (docs/DECISIONS.md
-- 2026-12-28).
--
-- Five pieces, each small:
--
--   1. subscription_cancellations. A cancellation Talvext owes Stripe,
--      written BEFORE the attempt and kept OUTSIDE the organization cascade.
--      Until now a failed cancel on organization delete was reported once and
--      then forgotten: org_billing went with the organization, and nothing in
--      the database remembered that Stripe was still charging someone. A row
--      here outlives the organization and is retried by a scheduled job until
--      Stripe confirms the subscription is gone.
--
--   2. deleted_organizations. One line per organization this database held
--      and then deleted: its Clerk id and when. A checkout opened before the
--      delete can still be paid after it, and the subscription event that
--      follows names an organization that is no longer here. This is what
--      lets the webhook tell "deleted here" from "never here" (a subscription
--      that belongs to another environment sharing the same Stripe account),
--      and cancel only the first.
--
--   3. org_billing.checkout_session_id. The one open Stripe Checkout session
--      an organization has. Two admins who both start checkout are handed the
--      same session, so two subscriptions cannot be bought side by side.
--
--   4. The plan grant read policy now requires a current membership. It
--      checked the active organization claim alone, so a person removed from
--      an organization could go on reading its grants until their token
--      ended.
--
--   5. A Basic grant cannot carry managed AI answers. Basic includes none,
--      so the flag gave nothing and the audit log said otherwise.
--
-- Safe on a database that already holds migrations 001 to 035 and real rows:
-- the two tables are new, the new column is nullable with no default to
-- backfill, the policy is replaced inside this one transaction, and the only
-- rows touched are Basic grants whose flag never gave anything.

-- ---------------------------------------------------------------------------
-- 1. subscription_cancellations

create table public.subscription_cancellations (
  -- The Stripe subscription id ('sub_...'), the natural key: recording the
  -- same cancellation twice is one row, which is what makes a repeated
  -- webhook delivery harmless.
  subscription_id  text primary key
                   check (char_length(subscription_id) between 1 and 255),
  -- Why it is owed. Fixed words, never free text.
  --   org_deleted         its organization was deleted
  --   orphan_checkout     it was paid for after its organization was deleted
  --   extra_subscription  its organization already had a living subscription
  reason           text not null
                   check (reason in ('org_deleted', 'orphan_checkout', 'extra_subscription')),
  recorded_at      timestamptz not null default now(),
  -- How many times Stripe has been asked, and when it was last asked.
  attempts         integer not null default 0
                   check (attempts >= 0),
  last_attempt_at  timestamptz,
  -- The CLASS of the last failure ('StripeConnectionError'), never its text:
  -- Stripe error text can quote request details.
  last_error       text
                   check (last_error is null or char_length(last_error) between 1 and 120),
  -- NULL while the cancellation is still owed. Stamped once Stripe has
  -- confirmed the cancel, or said the subscription is already gone.
  done_at          timestamptz
);

comment on table public.subscription_cancellations is
  'A Stripe subscription cancellation Talvext owes, recorded before the attempt and outside the organization cascade so a failed attempt is retried until Stripe confirms. Platform state: service role only, no user session holds any verb.';
comment on column public.subscription_cancellations.reason is
  'Why the cancellation is owed: org_deleted, orphan_checkout or extra_subscription.';
comment on column public.subscription_cancellations.last_error is
  'The class name of the last failure, never its message.';
comment on column public.subscription_cancellations.done_at is
  'When Stripe confirmed the subscription canceled or already gone. NULL while still owed.';

-- The retry reads what is still owed, oldest attempt first.
create index subscription_cancellations_outstanding_idx
  on public.subscription_cancellations (last_attempt_at nulls first)
  where done_at is null;

-- RLS on with no policies, the stripe_webhook_events construction (022):
-- even if a grant ever widened by mistake, the policy layer would still
-- return nothing to a user session. No organization foreign key on purpose:
-- the whole point of the row is to outlive its organization.
alter table public.subscription_cancellations enable row level security;

revoke all on table public.subscription_cancellations from anon, authenticated, service_role;
-- The four verbs and not ALL: nothing needs truncate, references or trigger.
-- Delete is for the scheduled job, which removes a finished row after thirty
-- days so an identifier is not kept forever.
grant select, insert, update, delete
  on table public.subscription_cancellations to service_role;

-- ---------------------------------------------------------------------------
-- 2. deleted_organizations

create table public.deleted_organizations (
  -- The Clerk organization id ('org_...'). Clerk never issues an id twice.
  clerk_org_id  text primary key
                check (char_length(clerk_org_id) between 1 and 255),
  deleted_at    timestamptz not null default now()
);

comment on table public.deleted_organizations is
  'One line per organization this database held and deleted: its Clerk id and when. Lets the Stripe webhook cancel a subscription paid for after the delete, without touching a subscription that was never ours. An identifier only, no name and no content. Removed by a scheduled job after thirty days. Service role only.';

alter table public.deleted_organizations enable row level security;

revoke all on table public.deleted_organizations from anon, authenticated, service_role;
grant select, insert, update, delete
  on table public.deleted_organizations to service_role;

-- ---------------------------------------------------------------------------
-- 3. The one open checkout session.

alter table public.org_billing
  add column checkout_session_id text;

comment on column public.org_billing.checkout_session_id is
  'The Stripe Checkout session this organization has open, if any. Claimed by the checkout action with a compare and set, so two admins are handed one session. Cleared when a subscription lands.';

-- ---------------------------------------------------------------------------
-- 4. Plan grants are read by CURRENT members.
--
-- How the other organization tables treat membership. Two patterns exist.
-- Tables every member reads (monitors, incidents) check the active
-- organization claim alone. Tables that hold administration data (billing,
-- the audit log, stored keys, inventory) also ask org_members through
-- is_org_admin (migration 005): the database, not the token, says who the
-- person is. A grant row carries the operator's reason and label, and it sat
-- on the weaker pattern.
--
-- It moves to the stronger one, with one difference kept on purpose: members
-- may read it, not only admins (docs/DECISIONS.md 2026-12-27: the plan binds
-- every member, so the reason is theirs to read). So the helper below is
-- is_org_admin without the role clause. Invoker rights for the same reason
-- is_org_admin has them: the org_members select policy already scopes what
-- it can read to the active organization, so asking about any other
-- organization answers false.

create function public.is_org_member(p_org_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.org_members m
    where m.org_id = p_org_id
      and m.clerk_user_id = public.clerk_user_id()
  )
$$;

comment on function public.is_org_member(uuid) is
  'True when the session user holds an org_members row for this org, in any role. The database, not the token claim, is the membership authority.';

revoke execute on function public.is_org_member(uuid) from public, anon;
grant execute on function public.is_org_member(uuid) to authenticated, service_role;

-- Replaced inside this migration's transaction, so there is no moment with
-- no policy (which would read as nothing, not as everything, in any case).
drop policy "members read their org's plan grants" on public.org_plan_grants;

create policy "current members read their org's plan grants"
on public.org_plan_grants
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_member(org_id)
);

-- ---------------------------------------------------------------------------
-- 5. A Basic grant carries no managed AI answers.
--
-- Basic includes none (the plan matrix in src/lib/billing/entitlements.ts),
-- so include_managed_ai on a Basic grant gave nothing while the audit entry
-- read "managed AI answers included". The operator script now refuses the
-- pair, and this constraint refuses it for any other writer.
--
-- A row that already holds the pair is corrected first, or the constraint
-- could not be added. The guard trigger (033) refuses every edit to a grant
-- but its revocation, so it is switched off for that one statement and back
-- on in the same transaction. Nothing an organization had changes: the flag
-- never gave a Basic organization an answer. The audit trigger does not fire
-- a row for this, because nothing is being granted or revoked. The block
-- does nothing at all when no such row exists.
do $$
begin
  if exists (
    select 1 from public.org_plan_grants
    where plan = 'basic' and include_managed_ai
  ) then
    alter table public.org_plan_grants disable trigger org_plan_grants_guard;
    update public.org_plan_grants
      set include_managed_ai = false
      where plan = 'basic' and include_managed_ai;
    alter table public.org_plan_grants enable trigger org_plan_grants_guard;
  end if;
end;
$$;

alter table public.org_plan_grants
  add constraint org_plan_grants_basic_has_no_managed_ai check (
    not (plan = 'basic' and include_managed_ai)
  );
