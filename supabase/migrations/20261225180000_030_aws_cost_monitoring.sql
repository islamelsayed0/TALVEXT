-- AWS cost monitoring: a second cloud on the cloud costs page (past BRD F23,
-- which names Azure only; see docs/DECISIONS.md).
--
-- An AWS connection stores NO secret, and there is no column to put one in.
-- AWS trusts this Talvext organization directly (web identity federation):
-- the customer makes a role in their account that a token from Talvext's
-- hosting platform may assume, and the sweep trades a fresh token for
-- credentials that last fifteen minutes. What is stored is the role's name,
-- which is an identifier, not a credential. This is the migration 029
-- construction with the password way left out entirely.
--
-- Everything else is the Azure posture, table for table:
--   - Connections are admin only and org scoped (026).
--   - Pull bookkeeping and the alert ledgers are sweep owned: no user
--     session holds a write grant on any of them, so an org cannot forge
--     freshness or replay an alert by clearing its own stamp (017/020/027).
--   - Daily costs are the azure_daily_costs shape, keyed by the account id
--     and not by a foreign key to the connection, ON PURPOSE: disconnecting
--     must keep the cost history.
--
-- The pull rides the five minute sweep with a one attempt per UTC day due
-- check, like Azure's. It matters more here: AWS charges the customer for
-- every request to its cost API.

-- ---------------------------------------------------------------------------
-- aws_connections: one row per connected AWS account.

create table public.aws_connections (
  id                       uuid primary key default gen_random_uuid(),
  org_id                   uuid not null references public.organizations (id) on delete cascade,
  -- An AWS account id is twelve digits. Text, not a number: leading zeros
  -- are part of it.
  account_id               text not null check (account_id ~ '^\d{12}$'),
  -- The role Talvext assumes. The shape check refuses anything that is not a
  -- plain role in the commercial partition, which also refuses a pasted
  -- access key or a user's name landing in this field.
  role_arn                 text not null check (
    role_arn ~ '^arn:aws:iam::\d{12}:role/[\w+=,.@-]{1,64}$'
  ),
  created_by               text not null,
  -- Sweep owned pull ledger, the 026 split: last_pull_at stamps every
  -- attempt and drives the one attempt per day due check; last_success_at
  -- moves only on success and is what the staleness notice measures against.
  last_pull_at             timestamptz,
  last_pull_status         text check (last_pull_status in ('ok', 'failed')),
  last_success_at          timestamptz,
  -- The one budget number per account. NULL means no budget set. The admin
  -- writes this; the ledgers next to it are sweep owned.
  monthly_budget           numeric check (monthly_budget > 0),
  -- Which org timezone month ('YYYY-MM-01') has already alerted.
  budget_alerted_for_month date,
  -- The last usage day an unusual spend alert was sent for.
  anomaly_alerted_for_day  date,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  -- The role must live in the account the row says it is for. 'arn:aws:iam::'
  -- is thirteen characters, so the account id starts at the fourteenth.
  constraint aws_connections_role_in_account
    check (substring(role_arn from 14 for 12) = account_id),
  -- One connection per account per org; reconnecting is an update.
  unique (org_id, account_id)
);

comment on table public.aws_connections is
  'AWS accounts connected for cost monitoring, one row per account. Holds no secret: Talvext assumes role_arn with a short lived platform identity token. Pull and alert ledgers are sweep owned.';
comment on column public.aws_connections.role_arn is
  'The IAM role Talvext assumes to read costs. An identifier, not a credential: assuming it needs a token whose audience names this organization.';
comment on column public.aws_connections.last_pull_at is
  'When the sweep last attempted a cost pull, success or failure. One attempt per UTC day. Written only by the cron sweep (service role).';
comment on column public.aws_connections.last_pull_status is
  'Outcome of the most recent pull attempt (ok, failed). NULL means never pulled. Written only by the cron sweep (service role).';
comment on column public.aws_connections.last_success_at is
  'When a pull last succeeded. What the staleness notice measures against. Written only by the cron sweep (service role).';
comment on column public.aws_connections.monthly_budget is
  'The admin set monthly budget for this account, in the account''s billing currency. NULL means no budget.';
comment on column public.aws_connections.budget_alerted_for_month is
  'First day of the org timezone month that has already sent its budget alert. Written only by the cron sweep (service role), and cleared by trigger when monthly_budget changes.';
comment on column public.aws_connections.anomaly_alerted_for_day is
  'The last usage day an unusual spend alert was sent for. Only later days can alert. Written only by the cron sweep (service role).';

create trigger aws_connections_set_updated_at
before update on public.aws_connections
for each row execute function public.set_updated_at();

-- The 027 rule: when an admin changes the thing an alert is about, that
-- alert's ledger is cleared in the same statement. A BEFORE trigger writing
-- NEW needs no grant, so the admin still cannot write a ledger directly.
create function public.aws_connections_reset_alert_ledgers()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.monthly_budget is distinct from old.monthly_budget then
    new.budget_alerted_for_month := null;
  end if;
  return new;
end;
$$;

comment on function public.aws_connections_reset_alert_ledgers() is
  'Clears the budget alert ledger when the admin changes the budget: a new budget is a new line to cross.';

create trigger aws_connections_reset_alert_ledgers
before update on public.aws_connections
for each row execute function public.aws_connections_reset_alert_ledgers();

-- ---------------------------------------------------------------------------
-- aws_daily_costs: per account per day cost rollups, the azure_daily_costs
-- shape. AWS restates recent days as usage settles, so the pull re-upserts a
-- trailing window and the upsert must stay idempotent.

create table public.aws_daily_costs (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  account_id  text not null check (account_id ~ '^\d{12}$'),
  -- Cost Explorer's usage date: AWS's own day bucket, in UTC.
  day         date not null,
  -- Can be negative: credits and refunds land as negative cost.
  total_cost  numeric not null,
  currency    text not null check (btrim(currency) <> ''),
  -- Cost by AWS service for the day, top services only, bounded in the pull
  -- code: { "Amazon Simple Storage Service": 1.23, ... }.
  by_service  jsonb not null default '{}'::jsonb,
  primary key (org_id, account_id, day)
);

comment on table public.aws_daily_costs is
  'Daily AWS cost rollups per account. Written only by the cron sweep (service role); admin readable, org scoped. Survives disconnect on purpose: the connection goes, the history stays.';
comment on column public.aws_daily_costs.day is
  'Cost Explorer usage date (AWS''s own day bucket, UTC).';
comment on column public.aws_daily_costs.by_service is
  'Cost by AWS service name for this day, top services only (bounded in the pull path). Values are numbers in the row currency.';

create index aws_daily_costs_org_id_day_idx
  on public.aws_daily_costs (org_id, day);

-- ---------------------------------------------------------------------------
-- RLS. Enabled before any policy so a mistake below fails closed, not open.

alter table public.aws_connections enable row level security;
alter table public.aws_daily_costs enable row level security;

-- Connections: admin only, org scoped, the 026 policies word for word.

create policy "org admins read their aws connections"
on public.aws_connections
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
);

create policy "org admins connect aws accounts"
on public.aws_connections
for insert
to authenticated
with check (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
  and created_by = (select public.clerk_user_id())
);

create policy "org admins update their aws connections"
on public.aws_connections
for update
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
)
with check (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
);

create policy "org admins disconnect aws accounts"
on public.aws_connections
for delete
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
);

-- Rollups: admin read only. No write policy for user sessions on purpose;
-- the cron sweep writes these through the service role, which bypasses RLS.

create policy "org admins read their aws daily costs"
on public.aws_daily_costs
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
);

-- ---------------------------------------------------------------------------
-- GRANTs. Revoke everything, grant back exactly the verbs and columns each
-- role needs. anon gets nothing.

revoke all on table public.aws_connections from anon, authenticated;
-- Every column is readable by the org's admin: there is no secret to
-- withhold. The list is still spelled out, so a column added later is
-- unreadable until someone decides it should not be.
grant select (
  id, org_id, account_id, role_arn, created_by, last_pull_at,
  last_pull_status, last_success_at, monthly_budget,
  budget_alerted_for_month, anomaly_alerted_for_day, created_at, updated_at
) on table public.aws_connections to authenticated;
grant insert (org_id, account_id, role_arn, created_by)
  on table public.aws_connections to authenticated;
-- The role can be renamed for an account already connected (the table's
-- check keeps it inside that account), and the budget is the one setting.
-- The pull and alert ledgers are absent: service role only.
grant update (role_arn, monthly_budget)
  on table public.aws_connections to authenticated;
grant delete on table public.aws_connections to authenticated;
grant all on table public.aws_connections to service_role;

revoke all on table public.aws_daily_costs from anon, authenticated;
grant select on table public.aws_daily_costs to authenticated;
grant all on table public.aws_daily_costs to service_role;

-- ---------------------------------------------------------------------------
-- Audit vocabulary, extended by constraint swap exactly as 013 planned.

alter table public.audit_log drop constraint audit_log_action_allowed;
alter table public.audit_log add constraint audit_log_action_allowed check (
  action in (
    'member_role_changed',
    'api_key_added',
    'api_key_replaced',
    'api_key_deleted',
    'monitor_deleted',
    'status_page_enabled',
    'status_page_disabled',
    'status_page_slug_changed',
    'timezone_changed',
    'notification_settings_changed',
    'article_created',
    'article_published',
    'article_unpublished',
    'article_updated',
    'article_deleted',
    'member_tags_changed',
    'inventory_item_created',
    'inventory_item_updated',
    'inventory_item_deleted',
    'ticket_status_changed',
    'ticket_canceled',
    'ticket_reopened',
    'monitor_alerts_paused',
    'monitor_alerts_resumed',
    'azure_connected',
    'azure_disconnected',
    'azure_budget_changed',
    'aws_connected',
    'aws_disconnected',
    'aws_budget_changed'
  )
);

-- AWS connection fanout, the 026 definer function for a table with no
-- secret. Detail carries the account id (an identifier the admin screen
-- already shows) and, for a budget change, the changed field NAME only.
-- Sweep ledger stamps record nothing: bookkeeping, not administration.

create function public.audit_aws_connections_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.audit_log (org_id, action, actor, detail)
    values (
      new.org_id,
      'aws_connected',
      public.clerk_user_id(),
      jsonb_build_object('account_id', new.account_id)
    );
  elsif tg_op = 'UPDATE' then
    -- A different role for the same account is a reconnect: the same fact
    -- as connecting.
    if new.role_arn is distinct from old.role_arn then
      insert into public.audit_log (org_id, action, actor, detail)
      values (
        new.org_id,
        'aws_connected',
        public.clerk_user_id(),
        jsonb_build_object('account_id', new.account_id)
      );
    end if;
    if new.monthly_budget is distinct from old.monthly_budget then
      insert into public.audit_log (org_id, action, actor, detail)
      values (
        new.org_id,
        'aws_budget_changed',
        public.clerk_user_id(),
        jsonb_build_object(
          'account_id', new.account_id,
          'changed', jsonb_build_array('monthly_budget')
        )
      );
    end if;
  else
    -- Deletes fire during an org cascade too; skip when the org row is
    -- already gone (the 013 construction).
    if exists (select 1 from public.organizations where id = old.org_id) then
      insert into public.audit_log (org_id, action, actor, detail)
      values (
        old.org_id,
        'aws_disconnected',
        public.clerk_user_id(),
        jsonb_build_object('account_id', old.account_id)
      );
    end if;
  end if;
  return null;
end;
$$;

create trigger aws_connections_audit
after insert or update or delete on public.aws_connections
for each row execute function public.audit_aws_connections_change();

revoke execute on function public.audit_aws_connections_change()
  from public, anon, authenticated;
