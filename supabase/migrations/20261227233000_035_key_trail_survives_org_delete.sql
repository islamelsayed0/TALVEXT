-- Migration 035: deleting an organization that holds a stored AI key.
--
-- The bug. Migration 007 gave org_api_keys a trail writer that records every
-- insert, update and delete in api_key_events, with the acting admin's Clerk
-- id in a NOT NULL actor column. That is right for every key action an admin
-- takes. It is wrong for one path nobody takes by hand: when Clerk tells us
-- an organization was deleted, the webhook (service role, no Clerk user)
-- deletes the organizations row and the cascade removes the key rows. The
-- trail writer then fired for each key with a NULL actor, the NOT NULL
-- constraint refused the row, and the whole delete rolled back. An
-- organization with a stored key could not be deleted at all.
--
-- Migration 013 met the same shape for the audit log and solved it by having
-- its writers skip when the organization row is already gone. This does the
-- same here. Nothing of value is lost: api_key_events cascades away with the
-- organization, so the row this used to attempt would have been deleted in
-- the same statement.
--
-- What does not change: the actor column stays NOT NULL, so a key action
-- with the organization still in place must still come from a signed in
-- admin. The insert and update branches are untouched. Grants and policies
-- are untouched (create or replace keeps the function's existing grants).

create or replace function public.org_api_keys_write_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.api_key_events (org_id, event_type, provider, key_last_four, actor)
    values (new.org_id, 'added', new.provider, new.key_last_four, public.clerk_user_id());
    return new;
  elsif tg_op = 'UPDATE' then
    insert into public.api_key_events (org_id, event_type, provider, key_last_four, actor)
    values (new.org_id, 'replaced', new.provider, new.key_last_four, public.clerk_user_id());
    return new;
  else
    -- The organization cascade: the parent row is gone by the time this
    -- fires, and the trail is about to cascade away with it.
    if not exists (select 1 from public.organizations where id = old.org_id) then
      return old;
    end if;
    insert into public.api_key_events (org_id, event_type, provider, key_last_four, actor)
    values (old.org_id, 'deleted', old.provider, old.key_last_four, public.clerk_user_id());
    return old;
  end if;
end;
$$;

comment on function public.org_api_keys_write_event() is
  'Writes the key management trail. Skips the delete event when the organization itself is being deleted, because the trail cascades away with it and the webhook that deletes an organization has no acting admin.';
