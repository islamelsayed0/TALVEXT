-- Azure cost alerts (BRD F23, part 3): the ledgers that remember which alert
-- has already been sent, so each one is sent once.
--
-- Migration 026 built one ledger, budget_alerted_for_month, and promised two
-- kinds of warning it never had a ledger for: the password expiring (its own
-- column comment names the 14 and 3 day thresholds) and nothing at all for a
-- day that cost far more than usual. This adds the two missing ledgers and
-- one rule that keeps all three honest.
--
--   - credential_alerted_threshold is the certificate construction (migration
--     020, monitors.cert_alerted_threshold): the deepest band already warned
--     about, so a password warns once at fourteen days, once at three, once
--     when it is gone, and never twice for the same band.
--   - anomaly_alerted_for_day is the last usage day an unusual spend alert
--     was sent for. Only later days can alert, so Azure restating a day that
--     already alerted does not alert again.
--   - Both are sweep owned, the 020 and 026 posture: readable by the org's
--     admin like every other ledger on this table, writable by no user
--     session. An org cannot replay an alert by clearing its own stamp.
--
-- The rule: when an admin changes the thing an alert is about, that alert's
-- ledger is cleared in the same statement. A replaced password is a new
-- password and gets its own warnings; a changed budget is a new line to
-- cross and is judged afresh. This is a BEFORE trigger writing NEW, so it
-- needs no grant: the admin's own update of credential_expires_at or
-- monthly_budget carries the reset with it, and the admin still holds no way
-- to write a ledger column directly.

alter table public.azure_connections
  add column credential_alerted_threshold text
    check (credential_alerted_threshold in ('14d', '3d', 'expired')),
  add column anomaly_alerted_for_day date;

comment on column public.azure_connections.credential_alerted_threshold is
  'The deepest password expiry band already warned about (14d, 3d, expired). NULL means none. The dedup ledger for expiry warnings. Written only by the cron sweep (service role), and cleared by trigger when credential_expires_at changes.';
comment on column public.azure_connections.anomaly_alerted_for_day is
  'The last usage day an unusual spend alert was sent for. Only later days can alert. Written only by the cron sweep (service role); no user session holds a grant on it.';

-- Readable facts, like the ledgers beside them; still not writable.
grant select (credential_alerted_threshold, anomaly_alerted_for_day)
  on table public.azure_connections to authenticated;

create function public.azure_connections_reset_alert_ledgers()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.credential_expires_at is distinct from old.credential_expires_at then
    new.credential_alerted_threshold := null;
  end if;
  if new.monthly_budget is distinct from old.monthly_budget then
    new.budget_alerted_for_month := null;
  end if;
  return new;
end;
$$;

comment on function public.azure_connections_reset_alert_ledgers() is
  'Clears an alert ledger when the admin changes what that alert is about: a new password expiry clears the expiry ledger, a new budget clears the budget ledger.';

create trigger azure_connections_reset_alert_ledgers
before update on public.azure_connections
for each row execute function public.azure_connections_reset_alert_ledgers();
