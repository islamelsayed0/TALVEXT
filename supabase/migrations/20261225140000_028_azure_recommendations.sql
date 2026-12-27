-- Migration 028: Azure Advisor cost recommendations, the "ways to spend
-- less" pane on the cloud costs page (BRD F23, extended; see
-- docs/DECISIONS.md 2026-12-25).
--
-- Azure Advisor already works out where a subscription is overpaying: an
-- idle virtual machine, a disk nobody attached, a database a size too big.
-- The Cost Management Reader role the connection already holds can read
-- those. The daily pull fetches the cost ones with the token it already
-- has, and this table holds the current set per subscription.
--
-- It is a current set, not a history: each successful fetch replaces it.
-- A recommendation Azure no longer lists is gone from here the same day.

create table public.azure_recommendations (
  org_id                uuid not null references public.organizations (id) on delete cascade,
  subscription_id       text not null check (
    subscription_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ),
  -- Advisor's own name for the recommendation (a GUID in practice). Kept as
  -- text and bounded, never trusted to be a GUID.
  recommendation_id     text not null check (
    btrim(recommendation_id) <> '' and char_length(recommendation_id) <= 200
  ),
  impact                text not null check (impact in ('High', 'Medium', 'Low')),
  -- Azure's own sentences, bounded in the pull code. Shown to the org's
  -- admins as Azure wrote them.
  problem               text not null check (char_length(problem) <= 500),
  solution              text not null check (char_length(solution) <= 500),
  -- The resource the recommendation is about, as Azure names it. This is
  -- the one place a resource name is stored; it is admin readable only and
  -- never logged.
  resource_name         text check (resource_name is null or char_length(resource_name) <= 200),
  resource_type         text check (resource_type is null or char_length(resource_type) <= 200),
  -- Azure documents no period for savingsAmount, so the page claims none
  -- for it. annual_savings_amount is a year by its name.
  savings_amount        numeric check (savings_amount is null or savings_amount >= 0),
  annual_savings_amount numeric check (annual_savings_amount is null or annual_savings_amount >= 0),
  savings_currency      text check (savings_currency is null or btrim(savings_currency) <> ''),
  last_seen_at          timestamptz not null default now(),
  primary key (org_id, subscription_id, recommendation_id)
);

comment on table public.azure_recommendations is
  'The current Azure Advisor cost recommendations per subscription (BRD F23). Replaced by the cron sweep (service role) on each successful fetch; admin readable, org scoped. Removed with the connection.';

alter table public.azure_recommendations enable row level security;

-- Money data, like the rollups: admins of the org only.
create policy "org admins read their azure recommendations"
on public.azure_recommendations
for select
to authenticated
using (
  org_id in (
    select id from public.organizations
    where clerk_org_id = (select public.clerk_active_org_id())
  )
  and public.is_org_admin(org_id)
);

revoke all on table public.azure_recommendations from anon, authenticated;
grant select on table public.azure_recommendations to authenticated;
grant all on table public.azure_recommendations to service_role;

-- When the advice was last asked for, and whether Azure answered. Sweep
-- owned like the pull ledgers: readable, never writable, by a user session.
alter table public.azure_connections
  add column advisor_checked_at timestamptz,
  add column advisor_status text check (advisor_status in ('ok', 'failed'));

comment on column public.azure_connections.advisor_checked_at is
  'When the sweep last asked Azure Advisor for cost recommendations. NULL means never. Written only by the cron sweep (service role).';
comment on column public.azure_connections.advisor_status is
  'Whether that last ask was answered. A failed ask leaves the stored recommendations as they were. Written only by the cron sweep (service role).';

grant select (advisor_checked_at, advisor_status)
  on public.azure_connections to authenticated;

-- Unlike cost history, advice does not outlive its connection: with no
-- credential nothing can refresh it, and stale advice about someone's
-- resources is worse than none. The admin's delete of the connection row
-- runs as the admin, who holds no grant on this table, so the cleanup is a
-- definer trigger that can only ever remove that one subscription's rows.
create or replace function public.azure_connections_drop_recommendations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.azure_recommendations
  where org_id = old.org_id
    and subscription_id = old.subscription_id;
  return old;
end;
$$;

revoke all on function public.azure_connections_drop_recommendations() from public, anon, authenticated;

create trigger azure_connections_drop_recommendations
after delete on public.azure_connections
for each row execute function public.azure_connections_drop_recommendations();
