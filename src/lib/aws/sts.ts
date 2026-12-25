import 'server-only'

import { AwsApiError } from './errors'

/**
 * The one sign in Talvext makes to AWS: it hands AWS Security Token Service
 * a short lived identity token from the hosting platform and asks to assume
 * the customer's role. AWS checks the token's issuer, audience and subject
 * against the role's trust policy and answers with temporary credentials.
 * The call itself is unsigned: the token is the proof.
 *
 * ONE attempt, no retry here or in any caller (the cost-client.ts rule).
 *
 * Secrecy discipline: the identity token goes out in the request body, never
 * in a URL, so it cannot land in a log of addresses. The credentials that
 * come back live only in the caller's request scope. They are never stored,
 * never logged and never put in an error; a refusal is described from its
 * HTTP status alone and its body is not read at all.
 */

const STS_ENDPOINT = 'https://sts.amazonaws.com/'
const REQUEST_TIMEOUT_MS = 15_000

/** What the session is called in the customer's own AWS audit trail. */
export const AWS_SESSION_NAME = 'talvext-cost-reader'

/** The shortest session AWS grants, fifteen minutes. The pull that follows
 * takes seconds, so nothing longer is ever asked for. */
const SESSION_SECONDS = 900

export type AwsTemporaryCredentials = {
  accessKeyId: string
  secretAccessKey: string
  sessionToken: string
}

function stsErrorMessage(status: number): string {
  if (status === 400) {
    return (
      'AWS did not accept the identity token (HTTP 400). The identity provider ' +
      'for Talvext may not exist in that account yet, or the role is misnamed.'
    )
  }
  if (status === 403) {
    return (
      'AWS refused the role (HTTP 403). The role does not exist, or its trust ' +
      'policy does not name this organization.'
    )
  }
  return `AWS sign in failed (HTTP ${status}).`
}

function element(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>\\s*([^<\\s]+)\\s*</${name}>`).exec(xml)
  return match ? match[1] : null
}

/**
 * Reads the temporary credentials out of the STS answer. The answer is XML
 * and the three values sit inside a Credentials element; they are plain
 * tokens (letters, digits and a few signs), so they are lifted out by name
 * and checked for shape instead of pulling in an XML parser. Anything that
 * is not exactly that shape reads as no credentials at all.
 */
export function parseAssumeRoleResponse(xml: string): AwsTemporaryCredentials | null {
  const block = /<Credentials>([\s\S]*?)<\/Credentials>/.exec(xml)
  if (!block) return null
  const accessKeyId = element(block[1], 'AccessKeyId')
  const secretAccessKey = element(block[1], 'SecretAccessKey')
  const sessionToken = element(block[1], 'SessionToken')
  if (accessKeyId === null || secretAccessKey === null || sessionToken === null) return null
  if (!/^[A-Z0-9]{16,128}$/.test(accessKeyId)) return null
  if (!/^[A-Za-z0-9/+=]+$/.test(secretAccessKey)) return null
  if (!/^[A-Za-z0-9/+=]+$/.test(sessionToken)) return null
  return { accessKeyId, secretAccessKey, sessionToken }
}

export async function assumeRoleWithWebIdentity(args: {
  roleArn: string
  webIdentityToken: string
}): Promise<AwsTemporaryCredentials> {
  const res = await fetch(STS_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      Action: 'AssumeRoleWithWebIdentity',
      Version: '2011-06-15',
      RoleArn: args.roleArn,
      RoleSessionName: AWS_SESSION_NAME,
      WebIdentityToken: args.webIdentityToken,
      DurationSeconds: String(SESSION_SECONDS),
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) throw new AwsApiError(stsErrorMessage(res.status), res.status)
  const credentials = parseAssumeRoleResponse(await res.text())
  if (credentials === null) {
    throw new AwsApiError('AWS sign in returned no credentials.', res.status)
  }
  return credentials
}
