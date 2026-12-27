import { afterEach, describe, expect, it, vi } from 'vitest'

import { AwsApiError } from '@/lib/aws/errors'
import { assumeRoleWithWebIdentity, parseAssumeRoleResponse } from '@/lib/aws/sts'

/**
 * The one sign in to AWS: an identity token goes out, temporary credentials
 * come back. What is pinned here is where the token travels (the body, never
 * the address), how the answer is read, and that nothing secret can ride out
 * on an error.
 */

// Obviously fake material only, in the shape AWS documents.
const KEY_ID = 'ASIAFAKEFAKEFAKEFAKE' // gitleaks:allow
const SECRET_KEY = 'FAKEsecretFAKEsecretFAKEsecret/+FAKE1234' // gitleaks:allow
const SESSION = 'FAKEsessionTOKEN/+FAKEsessionTOKEN==' // gitleaks:allow
const TOKEN = 'fake.identity.token' // gitleaks:allow
const ROLE = 'arn:aws:iam::123456789012:role/talvext-cost-reader'

/** The response AWS documents for AssumeRoleWithWebIdentity, with fakes. */
const ANSWER = `<AssumeRoleWithWebIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">
  <AssumeRoleWithWebIdentityResult>
    <SubjectFromWebIdentityToken>owner:team:project:talvext:environment:production</SubjectFromWebIdentityToken>
    <Audience>api://talvext/org/0f8c1a2b-3c4d-4e6f-8a8b-9c0d1e2f7c41</Audience>
    <AssumedRoleUser>
      <Arn>arn:aws:sts::123456789012:assumed-role/talvext-cost-reader/talvext-cost-reader</Arn>
      <AssumedRoleId>AROAFAKE:talvext-cost-reader</AssumedRoleId>
    </AssumedRoleUser>
    <Credentials>
      <SessionToken>${SESSION}</SessionToken>
      <SecretAccessKey>${SECRET_KEY}</SecretAccessKey>
      <Expiration>2026-12-25T12:15:00Z</Expiration>
      <AccessKeyId>${KEY_ID}</AccessKeyId>
    </Credentials>
    <Provider>oidc.example.com/team</Provider>
  </AssumeRoleWithWebIdentityResult>
  <ResponseMetadata>
    <RequestId>ad4156e9-bce1-11e2-82e6-6b6efEXAMPLE</RequestId>
  </ResponseMetadata>
</AssumeRoleWithWebIdentityResponse>`

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('parseAssumeRoleResponse', () => {
  it('reads the three credentials out of the documented answer', () => {
    expect(parseAssumeRoleResponse(ANSWER)).toEqual({
      accessKeyId: KEY_ID,
      secretAccessKey: SECRET_KEY,
      sessionToken: SESSION,
    })
  })

  it('reads nothing from an answer with no credentials in it', () => {
    expect(parseAssumeRoleResponse('')).toBeNull()
    expect(parseAssumeRoleResponse('<ErrorResponse><Error><Code>AccessDenied</Code></Error></ErrorResponse>')).toBeNull()
    expect(parseAssumeRoleResponse(ANSWER.replace(/<SessionToken>.*<\/SessionToken>/, ''))).toBeNull()
  })

  it('only takes values from inside the Credentials element', () => {
    // An access key id elsewhere in the document is not a credential.
    const moved = ANSWER.replace(`<AccessKeyId>${KEY_ID}</AccessKeyId>`, '').replace(
      '<Provider>',
      `<AccessKeyId>${KEY_ID}</AccessKeyId><Provider>`,
    )
    expect(parseAssumeRoleResponse(moved)).toBeNull()
  })

  it('refuses a value that is not shaped like a credential', () => {
    expect(
      parseAssumeRoleResponse(ANSWER.replace(KEY_ID, 'not a key id')),
    ).toBeNull()
    expect(
      parseAssumeRoleResponse(ANSWER.replace(SESSION, 'has spaces and <tags>')),
    ).toBeNull()
  })
})

describe('assumeRoleWithWebIdentity', () => {
  function stubFetch(response: Response) {
    const fetchMock = vi.fn<typeof fetch>(async () => response)
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  it('posts the token in the body, to the AWS endpoint, and never in the address', async () => {
    const fetchMock = stubFetch(new Response(ANSWER, { status: 200 }))
    const credentials = await assumeRoleWithWebIdentity({ roleArn: ROLE, webIdentityToken: TOKEN })
    expect(credentials.accessKeyId).toBe(KEY_ID)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://sts.amazonaws.com/')
    expect(String(url)).not.toContain(TOKEN)
    expect(init?.method).toBe('POST')
    // Unsigned: the token is the proof, so no authorization header is sent.
    expect(JSON.stringify(init?.headers)).not.toMatch(/authorization/i)

    const body = new URLSearchParams(String(init?.body))
    expect(Object.fromEntries(body)).toEqual({
      Action: 'AssumeRoleWithWebIdentity',
      Version: '2011-06-15',
      RoleArn: ROLE,
      RoleSessionName: 'talvext-cost-reader',
      WebIdentityToken: TOKEN,
      // The shortest session AWS grants.
      DurationSeconds: '900',
    })
  })

  it('builds a refusal from the status alone and never reads the body', async () => {
    for (const status of [400, 403, 500, 503]) {
      const response = new Response(`<Error><Message>quoting ${TOKEN} and ${ROLE}</Message></Error>`, {
        status,
      })
      const text = vi.spyOn(response, 'text')
      stubFetch(response)
      const err = (await assumeRoleWithWebIdentity({
        roleArn: ROLE,
        webIdentityToken: TOKEN,
      }).catch((e: unknown) => e)) as AwsApiError
      expect(err).toBeInstanceOf(AwsApiError)
      expect(err.status).toBe(status)
      expect(err.message).toContain(`HTTP ${status}`)
      expect(err.message).not.toContain(TOKEN)
      expect(err.message).not.toContain(ROLE)
      expect(text).not.toHaveBeenCalled()
    }
  })

  it('fails without quoting anything when the answer holds no credentials', async () => {
    stubFetch(new Response(`<Odd>${SECRET_KEY}</Odd>`, { status: 200 }))
    const err = (await assumeRoleWithWebIdentity({
      roleArn: ROLE,
      webIdentityToken: TOKEN,
    }).catch((e: unknown) => e)) as Error
    expect(err).toBeInstanceOf(AwsApiError)
    expect(err.message).toBe('AWS sign in returned no credentials.')
    expect(err.message).not.toContain(SECRET_KEY)
  })

  it('makes one attempt and does not retry a refusal', async () => {
    const fetchMock = stubFetch(new Response('', { status: 500 }))
    await assumeRoleWithWebIdentity({ roleArn: ROLE, webIdentityToken: TOKEN }).catch(() => null)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
