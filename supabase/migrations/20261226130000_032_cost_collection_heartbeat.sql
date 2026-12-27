-- Migration 032: cost collection gets its own heartbeat
-- (docs/DECISIONS.md 2026-12-26).
--
-- Why. The daily Azure and AWS cost pulls used to run inside the five minute
-- monitoring sweep, ahead of the stamp that says the sweep is alive. A cloud
-- that answered slowly could push the sweep past its sixty seconds, and the
-- function was then stopped before it stamped. Monitoring had done its work
-- and still read as dead, because of a call that has nothing to do with
-- monitoring. The pulls now run in their own scheduled job
-- (/api/cron/collect-costs), and that job needs somewhere to say it ran that
-- is not the sweep's row.
--
-- Why a second row and not new columns on the first. Everything the sweep
-- records about itself is what the cost job needs to record too: when it
-- last ran, when it last ran clean, how many times, how many steps failed,
-- how long it took. A row per job keeps each of those meaning one thing, and
-- the trigger that counts runs already works a row at a time. Columns would
-- have meant a cost stamp bumping the sweep's run_count.
--
-- Why not a new table. This IS the platform state table (migration 018), and
-- the 2026-07-30 ruling is that there is one. The new row is the same kind
-- of fact: the platform's own job ran. It names no organization and counts
-- nothing that belongs to one, so the `using (true)` read for signed in
-- sessions stays correct for it.

-- ---------------------------------------------------------------------------
-- The table stops being one row and becomes one row per job, still closed.
--
-- Migration 018 pinned the primary key to the literal 'sweep'. The pin is
-- widened to exactly two literals, not removed: a third job still cannot get
-- a row without a migration that says why, and no role, the service role
-- included, can invent one.

alter table public.platform_heartbeat
  drop constraint platform_heartbeat_id_check;

alter table public.platform_heartbeat
  add constraint platform_heartbeat_id_check check (id in ('sweep', 'costs'));

-- Created here with null timestamps, the migration 018 construction, so the
-- job only ever updates and nobody needs an insert grant. Null reads as "has
-- not reported yet", which is the truth on the day this is applied.
insert into public.platform_heartbeat (id) values ('costs');

comment on table public.platform_heartbeat is
  'One row per scheduled platform job: sweep (the five minute monitoring sweep) and costs (the daily cloud cost collection). Each records that its job ran, so a dead scheduler is visible instead of silent. Platform state, not org data: it names no tenant. Written only by the job itself (service role).';
comment on column public.platform_heartbeat.id is
  'Which job this row belongs to. Pinned by a check constraint to sweep or costs; a new job needs a migration.';
comment on column public.platform_heartbeat.last_run_at is
  'When this job last completed, whether or not every step succeeded. This is the freshness clock.';
comment on column public.platform_heartbeat.last_success_at is
  'When this job last completed with no failed steps. Lags last_run_at whenever a step is failing.';

-- ---------------------------------------------------------------------------
-- RLS and grants.
--
-- authenticated: unchanged. The select policy is `using (true)` and the
-- table grant is select, so a signed in session reads the new row the way it
-- reads the sweep's. No user role holds a write verb or a write policy, so
-- the new row is service role only from the moment it exists, exactly like
-- the first: a writable heartbeat would let a user fake liveness.
--
-- anon: narrowed to the sweep row. anon reads this table for one reason, the
-- public freshness endpoint the external watcher polls (/api/ops/heartbeat),
-- and that endpoint reads the sweep row and nothing else. Nothing public
-- reads the cost row, so anon does not get it. The column grant from
-- migration 018 (id, last_run_at, last_success_at) is untouched and still
-- keeps the operational counts out of anything anon can select.

drop policy "anon reads the platform heartbeat" on public.platform_heartbeat;

create policy "anon reads the sweep heartbeat"
on public.platform_heartbeat
for select
to anon
using (id = 'sweep');
