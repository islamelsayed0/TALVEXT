-- Migration 034: Slack as the third alert channel
-- (docs/DECISIONS.md 2026-12-27).
--
-- Alerts go to exactly three places: email, Discord and Slack. Email and
-- Discord have been on the F10 settings row since migration 010. This adds the
-- Slack incoming webhook address beside the Discord one, on the same row, for
-- the same reason migration 017 put the digest there: it is one more channel
-- setting for the same org, read by the same sweep at the same point.
--
-- Free on every plan. The BRD called Slack a paid feature; the 2026-12-27
-- decision overrides that, so nothing here encodes a plan check, exactly as
-- migration 010 encodes none for email and Discord.
--
-- Reach, unchanged from migration 010 and deliberately so:
--   - Admin only at the DATABASE. The three policies on this table are not
--     column scoped, so the new column rides them as it stands: an admin of
--     the org (per org_members.role, not the token claim) can read and write
--     it, a member reads nothing, another org reads nothing. No policy is
--     added or changed here.
--   - Column reach on this table has always been grant controlled, so the
--     insert and update grants are extended by one column each. Column grants
--     are additive; every column listed in migrations 010 and 017 keeps
--     exactly the reach it had. The select grant is table wide already.
--   - No delete, as before. Clearing the channel is an update to null.
--   - service_role needs nothing: migration 010 granted it ALL at the table
--     level, which covers a column added later. The sweep reads the address
--     through it at dispatch time.
--   - The audit trigger from migration 013 walks the row as jsonb, so a change
--     to this column is recorded by name with no edit to that function. The
--     value never reaches the audit log.
--
-- The address is a secret in the way the Discord one is: anyone holding it can
-- post into the org's channel. It stays admin only and is never logged.
--
-- One thing is stricter than Discord. The application validates the address
-- before saving (https, host exactly hooks.slack.com, a path under
-- /services/), but the application is not the only writer: an admin session
-- can reach this column through the API directly. The server later makes a
-- request to whatever is stored here, so the shape is also a constraint. A
-- row cannot hold an address on any other host, which means this column can
-- never be used to point the server at an internal address.

alter table public.org_notification_settings
  add column slack_webhook text;

alter table public.org_notification_settings
  add constraint org_notification_settings_slack_webhook_shape check (
    slack_webhook is null
    or slack_webhook ~ '^https://hooks\.slack\.com/services/[A-Za-z0-9_-]+(/[A-Za-z0-9_-]+)*$'
  );

comment on column public.org_notification_settings.slack_webhook is
  'A Slack incoming webhook address, or NULL when Slack is not configured. Capability bearing: admin only, never logged. The check constraint pins it to https://hooks.slack.com/services/, the same rule the application applies before saving and again before sending.';

comment on table public.org_notification_settings is
  'Per org incident notification channels: Resend email, Discord webhook and Slack webhook. Admin managed, read by the cron sweep at dispatch time. Never gated by tier.';

-- ---------------------------------------------------------------------------
-- GRANTs. Additive, the migration 017 construction. anon still holds nothing.

grant insert (slack_webhook)
  on table public.org_notification_settings to authenticated;
grant update (slack_webhook)
  on table public.org_notification_settings to authenticated;
