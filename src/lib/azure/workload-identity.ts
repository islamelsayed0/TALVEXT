import 'server-only'

import { getVercelOidcToken } from '@vercel/oidc'

import { federationAudience, readTokenTrust, trustIsPrintable, type FederationTrust } from './federation'

/**
 * The one place Talvext asks its hosting platform for an identity token
 * (migration 029). The platform signs a short lived token for the running
 * app; with an audience it exchanges that for one carrying the audience.
 * Talvext holds no signing key and stores no token: it is asked for, used
 * for one sign in, and dropped.
 *
 * The audience is ALWAYS federationAudience(org row id). Callers pass the
 * org id from the session or from the connection row, never from a form.
 * That is the whole confused deputy defense, so it lives behind one
 * function with one argument.
 */

const MINT_TIMEOUT_MS = 10_000

/** The platform could not issue a token: local development, a host other
 * than the platform, or the platform's exchange being away. */
export class WorkloadIdentityUnavailableError extends Error {
  constructor() {
    super('This deployment cannot issue a workload identity token.')
    this.name = 'WorkloadIdentityUnavailableError'
  }
}

export async function mintFederationAssertion(orgUuid: string): Promise<string> {
  // Built before the try: a bad org id is a bug to surface, not an outage.
  const audience = federationAudience(orgUuid)
  try {
    const token = await getVercelOidcToken({
      audience,
      signal: AbortSignal.timeout(MINT_TIMEOUT_MS),
    })
    if (typeof token !== 'string' || token === '') throw new Error('empty token')
    return token
  } catch {
    // The library's own message can name the team and project. None of it
    // belongs in an error that might be shown or logged.
    throw new WorkloadIdentityUnavailableError()
  }
}

/**
 * What a customer must put in their federated credential for this
 * organization, read from a real token so it is exactly what Azure will
 * see. Null where the deployment cannot issue one; the connect page then
 * offers only the password way.
 */
export async function describeFederationTrust(orgUuid: string): Promise<FederationTrust | null> {
  try {
    const trust = readTokenTrust(await mintFederationAssertion(orgUuid))
    if (trust === null || trust.audience !== federationAudience(orgUuid)) return null
    return trustIsPrintable(trust) ? trust : null
  } catch (err) {
    if (err instanceof WorkloadIdentityUnavailableError) return null
    throw err
  }
}
