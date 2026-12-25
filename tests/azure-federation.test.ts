import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The secretless Azure connection (migration 029). No secret is stored, so
 * what protects one customer from another is a single rule: every token
 * Talvext presents carries an audience that names the organization it is
 * for, and that organization is never taken from a form. These tests pin
 * that rule, the token request, and the choice between the two ways.
 *
 * Nothing here talks to Azure or to the hosting platform. Every token is an
 * obviously fake string.
 */

const oidc = vi.hoisted(() => ({
  getVercelOidcToken: vi.fn<(options?: { audience?: string }) => Promise<string>>(),
}))
vi.mock('@vercel/oidc', () => oidc)

import { acquireConnectionToken } from '@/lib/azure/connection-token'
import { AzureApiError, acquireAzureTokenWithAssertion } from '@/lib/azure/cost-client'
import {
  FEDERATION_SUBSCRIPTION_PLACEHOLDER,
  federationAudience,
  federationSetupLines,
  readTokenTrust,
  trustIsPrintable,
} from '@/lib/azure/federation'
import {
  describeFederationTrust,
  mintFederationAssertion,
  WorkloadIdentityUnavailableError,
} from '@/lib/azure/workload-identity'
import { parseConnectForm } from '@/app/dashboard/_costs/lib'

const ORG_A = 'aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa'
const ORG_B = 'bbbbbbbb-2222-4222-8222-bbbbbbbbbbbb'
const SUB = '11111111-aaaa-4111-8111-111111111111'
const TENANT = '22222222-aaaa-4222-8222-222222222222'
const CLIENT = '33333333-aaaa-4333-8333-333333333333'

/** An unsigned, obviously fake token with the given claims. */
function fakeJwt(claims: Record<string, unknown>): string {
  const part = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
  return `${part({ alg: 'none' })}.${part(claims)}.FAKE-SIGNATURE` // gitleaks:allow
}

const TRUST = {
  issuer: 'https://oidc.example.test/acme',
  subject: 'owner:acme:project:talvext:environment:production',
  audience: federationAudience(ORG_A),
}

afterEach(() => {
  vi.unstubAllGlobals()
  oidc.getVercelOidcToken.mockReset()
})

describe('federationAudience', () => {
  it('names the organization, in lower case', () => {
    expect(federationAudience(ORG_A)).toBe(`api://talvext/org/${ORG_A}`)
    expect(federationAudience(ORG_A.toUpperCase())).toBe(`api://talvext/org/${ORG_A}`)
  })

  it('is different for every organization', () => {
    expect(federationAudience(ORG_A)).not.toBe(federationAudience(ORG_B))
  })

  it('refuses anything that is not an organization row id', () => {
    for (const bad of ['', '*', 'org_clerk123', `${ORG_A}/../${ORG_B}`, `${ORG_A} `.repeat(2)]) {
      expect(() => federationAudience(bad)).toThrow()
    }
  })
})

describe('readTokenTrust', () => {
  it('reads the issuer, subject and audience', () => {
    expect(readTokenTrust(fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject, aud: TRUST.audience }))).toEqual(
      TRUST,
    )
  })

  it('takes the first audience of a list', () => {
    const jwt = fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject, aud: [TRUST.audience, 'other'] })
    expect(readTokenTrust(jwt)?.audience).toBe(TRUST.audience)
  })

  it('returns null for anything that is not a whole token', () => {
    expect(readTokenTrust('')).toBeNull()
    expect(readTokenTrust('one.two')).toBeNull()
    expect(readTokenTrust('a.%%%.c')).toBeNull()
    expect(readTokenTrust(fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject }))).toBeNull()
    expect(readTokenTrust(fakeJwt({ iss: '', sub: TRUST.subject, aud: TRUST.audience }))).toBeNull()
  })
})

describe('federationSetupLines', () => {
  const lines = federationSetupLines(SUB, TRUST)
  const script = lines.join('\n')

  it('scopes the role to the one subscription, read only', () => {
    expect(lines[0]).toBe(`SUB=${SUB}`)
    expect(script).toContain('--role "Cost Management Reader"')
    expect(script).toContain('--scope /subscriptions/$SUB')
    expect(script).not.toMatch(/Contributor|Owner/)
  })

  it('makes no password', () => {
    expect(script).not.toMatch(/create-for-rbac|credential reset|--password|client-secret/)
  })

  it('tells Azure to trust exactly this issuer, subject and audience', () => {
    const line = lines.find((l) => l.includes('federated-credential create')) ?? ''
    const json = line.slice(line.indexOf("'") + 1, line.lastIndexOf("'"))
    expect(JSON.parse(json)).toEqual({
      name: 'talvext',
      issuer: TRUST.issuer,
      subject: TRUST.subject,
      audiences: [TRUST.audience],
    })
  })

  it('shows a placeholder until the subscription id is whole', () => {
    expect(federationSetupLines('1111', TRUST)[0]).toBe(
      `SUB=${FEDERATION_SUBSCRIPTION_PLACEHOLDER}`,
    )
    // Nothing typed into the field can reach the command unless it is an id.
    expect(federationSetupLines('x; rm -rf ~', TRUST).join('\n')).not.toContain('rm -rf')
  })

  it('refuses a trust that could break out of the quoted command', () => {
    expect(trustIsPrintable(TRUST)).toBe(true)
    expect(trustIsPrintable({ ...TRUST, subject: "owner:a'; curl evil" })).toBe(false)
    expect(trustIsPrintable({ ...TRUST, issuer: 'https://x/$(whoami)' })).toBe(false)
    expect(trustIsPrintable({ ...TRUST, audience: 'a'.repeat(601) })).toBe(false)
  })
})

describe('acquireAzureTokenWithAssertion', () => {
  const ASSERTION = 'FAKE.ASSERTION.TOKEN' // gitleaks:allow

  it('presents the assertion in place of a secret', async () => {
    const fetchMock = vi.fn(async () => Response.json({ access_token: 'FAKE-ACCESS' }))
    vi.stubGlobal('fetch', fetchMock)
    const token = await acquireAzureTokenWithAssertion({
      tenantId: TENANT,
      clientId: CLIENT,
      assertion: ASSERTION,
    })
    expect(token).toBe('FAKE-ACCESS')
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`https://login.microsoftonline.com/${TENANT}/oauth2/v2.0/token`)
    const body = init.body as URLSearchParams
    expect(Object.fromEntries(body)).toEqual({
      grant_type: 'client_credentials',
      scope: 'https://management.azure.com/.default',
      client_id: CLIENT,
      client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
      client_assertion: ASSERTION,
    })
    expect(body.has('client_secret')).toBe(false)
  })

  it('builds its error from the status, never from Azure’s reply or the assertion', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({ error_description: `AADSTS70021 for ${ASSERTION}` }, { status: 401 }),
      ),
    )
    const err = (await acquireAzureTokenWithAssertion({
      tenantId: TENANT,
      clientId: CLIENT,
      assertion: ASSERTION,
    }).catch((e: unknown) => e)) as AzureApiError
    expect(err).toBeInstanceOf(AzureApiError)
    expect(err.status).toBe(401)
    expect(err.message).not.toContain(ASSERTION)
    expect(err.message).not.toContain('AADSTS')
  })
})

describe('acquireConnectionToken', () => {
  const row = { id: 'row-1', org_id: ORG_A, tenant_id: TENANT, client_id: CLIENT }
  const deps = () => ({
    readSecret: vi.fn(async () => 'FAKE-SECRET-VALUE' as string | null), // gitleaks:allow
    mintAssertion: vi.fn(async (org: string) => `assertion-for-${org}`),
    signInWithSecret: vi.fn(async () => 'secret-token'),
    signInWithAssertion: vi.fn(async () => 'federated-token'),
  })

  it('a federated connection mints for its own organization and never opens the vault', async () => {
    const d = deps()
    const token = await acquireConnectionToken({ ...row, auth_kind: 'federated' }, d)
    expect(token).toBe('federated-token')
    expect(d.mintAssertion).toHaveBeenCalledWith(ORG_A)
    expect(d.signInWithAssertion).toHaveBeenCalledWith({
      tenantId: TENANT,
      clientId: CLIENT,
      assertion: `assertion-for-${ORG_A}`,
    })
    expect(d.readSecret).not.toHaveBeenCalled()
    expect(d.signInWithSecret).not.toHaveBeenCalled()
  })

  it('a password connection reads the vault and never mints', async () => {
    const d = deps()
    const token = await acquireConnectionToken({ ...row, auth_kind: 'secret' }, d)
    expect(token).toBe('secret-token')
    expect(d.readSecret).toHaveBeenCalledWith('row-1')
    expect(d.mintAssertion).not.toHaveBeenCalled()
    expect(d.signInWithAssertion).not.toHaveBeenCalled()
  })

  it('answers null when the row is gone, and signs in nowhere', async () => {
    const d = deps()
    d.readSecret.mockResolvedValue(null)
    expect(await acquireConnectionToken({ ...row, auth_kind: 'secret' }, d)).toBeNull()
    expect(d.signInWithSecret).not.toHaveBeenCalled()
  })

  it('lets a refusal through as the pull’s failure', async () => {
    const d = deps()
    d.signInWithAssertion.mockRejectedValue(new AzureApiError('refused', 401))
    await expect(
      acquireConnectionToken({ ...row, auth_kind: 'federated' }, d),
    ).rejects.toBeInstanceOf(AzureApiError)
  })
})

describe('mintFederationAssertion', () => {
  it('asks the platform for a token with this organization’s audience', async () => {
    oidc.getVercelOidcToken.mockResolvedValue('FAKE.PLATFORM.TOKEN') // gitleaks:allow
    expect(await mintFederationAssertion(ORG_A)).toBe('FAKE.PLATFORM.TOKEN') // gitleaks:allow
    expect(oidc.getVercelOidcToken).toHaveBeenCalledTimes(1)
    expect(oidc.getVercelOidcToken.mock.calls[0][0]).toMatchObject({
      audience: `api://talvext/org/${ORG_A}`,
    })
  })

  it('never asks for a token without an audience', async () => {
    oidc.getVercelOidcToken.mockResolvedValue('FAKE.PLATFORM.TOKEN') // gitleaks:allow
    await expect(mintFederationAssertion('not-an-org')).rejects.toThrow()
    expect(oidc.getVercelOidcToken).not.toHaveBeenCalled()
  })

  it('hides the platform’s own error text', async () => {
    oidc.getVercelOidcToken.mockRejectedValue(new Error('team acme project talvext: no token'))
    const err = (await mintFederationAssertion(ORG_A).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(WorkloadIdentityUnavailableError)
    expect(err.message).not.toContain('acme')
  })
})

describe('describeFederationTrust', () => {
  it('reads what Azure will see from a real token', async () => {
    oidc.getVercelOidcToken.mockResolvedValue(
      fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject, aud: TRUST.audience }),
    )
    expect(await describeFederationTrust(ORG_A)).toEqual(TRUST)
  })

  it('offers nothing where the deployment cannot issue a token', async () => {
    oidc.getVercelOidcToken.mockRejectedValue(new Error('not on the platform'))
    expect(await describeFederationTrust(ORG_A)).toBeNull()
  })

  it('offers nothing when the token is not for this organization', async () => {
    // The platform ignoring the audience must never print another audience
    // into a customer's Azure setup.
    oidc.getVercelOidcToken.mockResolvedValue(
      fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject, aud: 'https://vercel.com/acme' }),
    )
    expect(await describeFederationTrust(ORG_A)).toBeNull()
    oidc.getVercelOidcToken.mockResolvedValue(
      fakeJwt({ iss: TRUST.issuer, sub: TRUST.subject, aud: federationAudience(ORG_B) }),
    )
    expect(await describeFederationTrust(ORG_A)).toBeNull()
  })
})

describe('parseConnectForm without a password', () => {
  const NOW = Date.parse('2026-12-25T12:00:00Z')
  const raw = {
    subscriptionId: ` ${SUB.toUpperCase()} `,
    tenantId: TENANT,
    clientId: CLIENT,
    clientSecret: '',
    expiresOn: '',
    way: 'federated' as const,
  }

  it('needs the three ids and nothing else', () => {
    expect(parseConnectForm(raw, NOW)).toEqual({
      ok: true,
      value: { kind: 'federated', subscriptionId: SUB, tenantId: TENANT, clientId: CLIENT },
    })
  })

  it('still checks the ids', () => {
    const r = parseConnectForm({ ...raw, clientId: 'nope' }, NOW)
    expect(r.ok ? '' : r.error).toContain('appId')
  })

  it('drops a password posted alongside it', () => {
    const r = parseConnectForm({ ...raw, clientSecret: 'FAKE-LEFTOVER-VALUE' }, NOW) // gitleaks:allow
    expect(JSON.stringify(r)).not.toContain('FAKE-LEFTOVER-VALUE')
  })

  it('stays the password way when no way is given', () => {
    const r = parseConnectForm({ ...raw, way: undefined }, NOW)
    expect(r.ok ? '' : r.error).toContain('Paste the password')
  })
})
