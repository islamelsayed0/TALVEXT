/**
 * Pure pieces of the secretless Azure connection (migration 029). No I/O:
 * the audience rule, reading a token's claims for display, and the setup
 * commands the connect page shows.
 *
 * How it works, for anyone new to it. Azure calls this workload identity
 * federation. The customer adds a "federated credential" to their app
 * registration that says: trust a token from this issuer, with exactly this
 * subject and this audience. Talvext's hosting platform issues such a token
 * to the running app. Talvext presents it to Azure in place of a password,
 * and Azure answers with an access token. No secret is stored anywhere.
 *
 * The one thing that needs care is that every Talvext customer trusts the
 * SAME issuer and subject: it is one app. Without more, an organization
 * could type another organization's tenant and appId (neither is secret)
 * and Talvext would sign in as itself and read the wrong company's costs.
 * This is the confused deputy problem. The audience closes it: each
 * organization's token carries an audience that names that organization,
 * built on the server from the session's own org, never from the form. A
 * customer's federated credential pins their audience, so a token minted
 * for anyone else is refused by Azure itself.
 */

const AUDIENCE_PREFIX = 'api://talvext/org/'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The audience for one organization's tokens. Always built from the org's
 * own row id on the server. Throws on anything that is not that id, so a
 * malformed value can never widen into a shared audience.
 */
export function federationAudience(orgUuid: string): string {
  const id = orgUuid.trim().toLowerCase()
  if (!UUID.test(id)) throw new Error('federationAudience needs an organization row id.')
  return `${AUDIENCE_PREFIX}${id}`
}

/** What the customer's federated credential must say, exactly. */
export type FederationTrust = { issuer: string; subject: string; audience: string }

/**
 * The issuer, subject and audience of a token, read from its payload so the
 * connect page can show the customer precisely what Azure will see. This is
 * reading our own token for display, NOT verifying one: nothing is ever
 * trusted on the strength of this function.
 */
export function readTokenTrust(jwt: string): FederationTrust | null {
  const parts = jwt.split('.')
  if (parts.length !== 3) return null
  try {
    // atob and TextDecoder, not Buffer: this file is also bundled for the
    // browser (the connect form builds the commands from it).
    const bytes = Uint8Array.from(
      atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')),
      (c) => c.charCodeAt(0),
    )
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (typeof payload !== 'object' || payload === null) return null
    const { iss, sub, aud } = payload as Record<string, unknown>
    const audience = Array.isArray(aud) ? aud[0] : aud
    if (typeof iss !== 'string' || typeof sub !== 'string' || typeof audience !== 'string') {
      return null
    }
    if (iss === '' || sub === '' || audience === '') return null
    return { issuer: iss, subject: sub, audience }
  } catch {
    return null
  }
}

export const FEDERATION_SUBSCRIPTION_PLACEHOLDER = 'YOUR_SUBSCRIPTION_ID'

/**
 * The commands that set up the Azure side, one per line, for Azure Cloud
 * Shell or any bash terminal signed in to the Azure CLI. Four things: an app
 * registration, its service principal, the read only cost role on one
 * subscription, and the federated credential that trusts this organization.
 * It ends by printing the two values the form asks for. No secret is made.
 *
 * The role is assigned by object id with the principal type stated, so the
 * command does not depend on the new principal having reached Azure's
 * directory search yet.
 */
export function federationSetupLines(
  subscriptionId: string,
  trust: FederationTrust,
): string[] {
  const id = UUID.test(subscriptionId.trim().toLowerCase())
    ? subscriptionId.trim().toLowerCase()
    : FEDERATION_SUBSCRIPTION_PLACEHOLDER
  const parameters = JSON.stringify({
    name: 'talvext',
    issuer: trust.issuer,
    subject: trust.subject,
    audiences: [trust.audience],
  })
  return [
    `SUB=${id}`,
    'APP=$(az ad app create --display-name talvext-cost-reader --query appId -o tsv)',
    'SP=$(az ad sp create --id $APP --query id -o tsv)',
    'az role assignment create --assignee-object-id $SP --assignee-principal-type ServicePrincipal --role "Cost Management Reader" --scope /subscriptions/$SUB',
    // Single quotes: the JSON goes to az exactly as written. The values come
    // from a signed platform token and an org row id, and are refused below
    // if they could end the quoting.
    `az ad app federated-credential create --id $APP --parameters '${parameters}'`,
    'echo "appId: $APP"',
    'echo "tenant: $(az account show --query tenantId -o tsv)"',
  ]
}

/** Whether a trust is safe to place inside the single quoted command above
 * and within Azure's 600 character limit for each field. */
export function trustIsPrintable(trust: FederationTrust): boolean {
  return [trust.issuer, trust.subject, trust.audience].every(
    (value) => value.length <= 600 && /^[A-Za-z0-9:/._@-]+$/.test(value),
  )
}
