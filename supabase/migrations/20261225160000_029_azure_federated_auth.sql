-- Migration 029: a second way to connect Azure, with no stored secret
-- (docs/DECISIONS.md 2026-12-25).
--
-- Until now a connection was a service principal with a client secret,
-- AES encrypted in encrypted_secret. A federated connection stores nothing
-- secret at all: the customer's app registration trusts a short lived
-- identity token that the hosting platform issues to Talvext, pinned to an
-- audience that names their own Talvext organization. Azure checks the
-- token's issuer, subject and audience and hands back an access token.
-- There is nothing here to steal, rotate or expire.
--
-- Both kinds stay supported. An existing row is a 'secret' row and nothing
-- about it changes.

alter table public.azure_connections
  add column auth_kind text not null default 'secret'
    check (auth_kind in ('secret', 'federated'));

comment on column public.azure_connections.auth_kind is
  'How Talvext signs in for this subscription. secret: a client secret, AES encrypted in encrypted_secret. federated: no stored secret; Azure trusts a short lived platform identity token whose audience names this organization.';

alter table public.azure_connections
  alter column encrypted_secret drop not null;

-- The kind and the secret can never disagree. A secret row always has
-- ciphertext; a federated row never has any, and has no expiry to warn
-- about. Enforced here, not only in the app, so no session and no future
-- code path can leave a secret behind on a row that claims to have none.
alter table public.azure_connections
  add constraint azure_connections_secret_matches_kind check (
    (auth_kind = 'secret' and encrypted_secret is not null)
    or (
      auth_kind = 'federated'
      and encrypted_secret is null
      and credential_expires_at is null
    )
  );

comment on column public.azure_connections.encrypted_secret is
  'AES-256-GCM ciphertext of the client secret, for auth_kind secret; NULL for federated. Withheld from the authenticated SELECT grant (migration 007 posture): only the service role reads it, in the sweep.';

-- Readable, and settable when the row is created. Deliberately absent from
-- the UPDATE grant: changing how a connection signs in replaces the row,
-- exactly as changing its service principal does, so the audit log records
-- a disconnect and a connect and the two can never be confused.
grant select (auth_kind) on table public.azure_connections to authenticated;
grant insert (auth_kind) on table public.azure_connections to authenticated;
