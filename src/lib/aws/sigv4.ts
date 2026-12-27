import 'server-only'

import { createHash, createHmac } from 'node:crypto'

/**
 * AWS Signature Version 4, written by hand against AWS's own description of
 * it so the product carries no AWS SDK. It signs one request: the method,
 * the path, the query, a set of headers and the body are folded into a
 * canonical request, that is hashed into a string to sign, and the string is
 * signed with a key derived from the secret key, the day, the region and the
 * service. tests/aws-sigv4.test.ts proves it against the signature AWS
 * publishes for a known request.
 *
 * The secret key and the session token exist only in the arguments of one
 * call. Nothing here logs, and nothing here builds an error from them.
 */

export type AwsCredentials = {
  accessKeyId: string
  secretAccessKey: string
  /** Present for temporary credentials. It is sent and signed as a header. */
  sessionToken?: string
}

export type SigV4Request = {
  method: 'GET' | 'POST'
  host: string
  /** The path as sent, starting with a slash. */
  path: string
  query?: Record<string, string>
  /** Headers to send and sign, beyond host and x-amz-date. */
  headers?: Record<string, string>
  body: string
  region: string
  /** The service's signing name, for example ce or iam. */
  service: string
  credentials: AwsCredentials
  /** 'YYYYMMDDTHHMMSSZ', in UTC. */
  amzDate: string
}

export type SignedRequest = {
  /** Every header to send except host, which fetch writes itself. */
  headers: Record<string, string>
  signature: string
  /** Exposed for the tests; holds nothing secret. */
  canonicalRequest: string
}

const sha256Hex = (data: string): string =>
  createHash('sha256').update(data, 'utf8').digest('hex')

const hmac = (key: Buffer | string, data: string): Buffer =>
  createHmac('sha256', key).update(data, 'utf8').digest()

/** RFC 3986 percent encoding: everything but letters, digits, - _ . ~ */
function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

/** 'YYYYMMDDTHHMMSSZ' for an instant. */
export function amzDate(ms: number): string {
  return new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z')
}

export function signRequest(request: SigV4Request): SignedRequest {
  const day = request.amzDate.slice(0, 8)

  // Lower case names, values trimmed with inner runs of spaces collapsed,
  // sorted by name. Host and the date are always signed; so is the session
  // token when the credentials are temporary.
  const headers = new Map<string, string>()
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    headers.set(name.toLowerCase(), value.trim().replace(/\s+/g, ' '))
  }
  headers.set('host', request.host)
  headers.set('x-amz-date', request.amzDate)
  if (request.credentials.sessionToken) {
    headers.set('x-amz-security-token', request.credentials.sessionToken)
  }
  const names = [...headers.keys()].sort()
  const canonicalHeaders = names.map((name) => `${name}:${headers.get(name)}\n`).join('')
  const signedHeaders = names.join(';')

  const canonicalQuery = Object.entries(request.query ?? {})
    .map(([name, value]) => [encodeRfc3986(name), encodeRfc3986(value)] as const)
    .sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1))
    .map(([name, value]) => `${name}=${value}`)
    .join('&')

  const canonicalPath = request.path
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/')

  const canonicalRequest = [
    request.method,
    canonicalPath === '' ? '/' : canonicalPath,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    sha256Hex(request.body),
  ].join('\n')

  const scope = `${day}/${request.region}/${request.service}/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    request.amzDate,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n')

  const dateKey = hmac(`AWS4${request.credentials.secretAccessKey}`, day)
  const regionKey = hmac(dateKey, request.region)
  const serviceKey = hmac(regionKey, request.service)
  const signingKey = hmac(serviceKey, 'aws4_request')
  const signature = hmac(signingKey, stringToSign).toString('hex')

  const out: Record<string, string> = {}
  for (const name of names) {
    if (name !== 'host') out[name] = headers.get(name) ?? ''
  }
  out.authorization =
    `AWS4-HMAC-SHA256 Credential=${request.credentials.accessKeyId}/${scope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`

  return { headers: out, signature, canonicalRequest }
}
