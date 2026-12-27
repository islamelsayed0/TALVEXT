import 'server-only'

import {
  acquireAzureToken,
  acquireAzureTokenWithAssertion,
} from './cost-client'
import { readConnectionSecret } from './credential-vault'
import { mintFederationAssertion } from './workload-identity'

/**
 * An Azure access token for one connection, by whichever way it signs in
 * (migration 029). The daily cost collection calls this and does not care
 * which.
 *
 * Null means the row vanished between the list and this call (a disconnect
 * mid run): nothing to pull and nothing to stamp. Every other failure
 * throws and is the pull's failure.
 *
 * The side effects are injectable so the choice between the two ways is
 * tested without a database, a platform or Azure.
 */

export type TokenConnection = {
  id: string
  org_id: string
  tenant_id: string
  client_id: string
  auth_kind: string
}

export type ConnectionTokenDeps = {
  readSecret: (connectionId: string) => Promise<string | null>
  mintAssertion: (orgUuid: string) => Promise<string>
  signInWithSecret: typeof acquireAzureToken
  signInWithAssertion: typeof acquireAzureTokenWithAssertion
}

const REAL: ConnectionTokenDeps = {
  readSecret: readConnectionSecret,
  mintAssertion: mintFederationAssertion,
  signInWithSecret: acquireAzureToken,
  signInWithAssertion: acquireAzureTokenWithAssertion,
}

export async function acquireConnectionToken(
  connection: TokenConnection,
  deps: ConnectionTokenDeps = REAL,
): Promise<string | null> {
  if (connection.auth_kind === 'federated') {
    // The audience comes from the row's own organization. A federated row
    // never reads the vault: there is nothing in it.
    const assertion = await deps.mintAssertion(connection.org_id)
    return deps.signInWithAssertion({
      tenantId: connection.tenant_id,
      clientId: connection.client_id,
      assertion,
    })
  }
  const secret = await deps.readSecret(connection.id)
  if (secret === null) return null
  return deps.signInWithSecret({
    tenantId: connection.tenant_id,
    clientId: connection.client_id,
    clientSecret: secret,
  })
}
