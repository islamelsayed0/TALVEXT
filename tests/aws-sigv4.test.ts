import { describe, expect, it } from 'vitest'

import { amzDate, signRequest } from '@/lib/aws/sigv4'

/**
 * The signer is written by hand, so it is proven against the request AWS
 * itself publishes with its expected signature: the IAM ListUsers example
 * from the Signature Version 4 documentation. If one byte of the canonical
 * request, the string to sign or the key derivation were wrong, the
 * signature below would not come out.
 */

// AWS's own documented example credentials. Not a real key.
const EXAMPLE = {
  accessKeyId: 'AKIDEXAMPLE', // gitleaks:allow
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', // gitleaks:allow
}

const LIST_USERS = {
  method: 'GET' as const,
  host: 'iam.amazonaws.com',
  path: '/',
  query: { Version: '2010-05-08', Action: 'ListUsers' },
  headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
  body: '',
  region: 'us-east-1',
  service: 'iam',
  credentials: EXAMPLE,
  amzDate: '20150830T123600Z',
}

describe('signRequest', () => {
  it('produces the signature AWS publishes for its ListUsers example', () => {
    const signed = signRequest(LIST_USERS)
    expect(signed.signature).toBe(
      '5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    )
    expect(signed.headers.authorization).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, ' +
        'SignedHeaders=content-type;host;x-amz-date, ' +
        'Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7',
    )
  })

  it('builds the canonical request AWS documents, query sorted and headers lower case', () => {
    expect(signRequest(LIST_USERS).canonicalRequest).toBe(
      [
        'GET',
        '/',
        'Action=ListUsers&Version=2010-05-08',
        'content-type:application/x-www-form-urlencoded; charset=utf-8',
        'host:iam.amazonaws.com',
        'x-amz-date:20150830T123600Z',
        '',
        'content-type;host;x-amz-date',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ].join('\n'),
    )
  })

  it('signs the session token as a header when the credentials are temporary', () => {
    const signed = signRequest({
      ...LIST_USERS,
      credentials: { ...EXAMPLE, sessionToken: 'FAKE-SESSION-TOKEN' }, // gitleaks:allow
    })
    expect(signed.headers['x-amz-security-token']).toBe('FAKE-SESSION-TOKEN')
    expect(signed.headers.authorization).toContain(
      'SignedHeaders=content-type;host;x-amz-date;x-amz-security-token',
    )
    expect(signed.signature).not.toBe(signRequest(LIST_USERS).signature)
  })

  it('leaves host to the transport and never returns the secret key', () => {
    const signed = signRequest(LIST_USERS)
    expect(signed.headers).not.toHaveProperty('host')
    expect(JSON.stringify(signed)).not.toContain(EXAMPLE.secretAccessKey)
  })

  it('changes the signature when the body changes', () => {
    const a = signRequest({ ...LIST_USERS, method: 'POST', body: '{"a":1}' })
    const b = signRequest({ ...LIST_USERS, method: 'POST', body: '{"a":2}' })
    expect(a.signature).not.toBe(b.signature)
  })
})

describe('amzDate', () => {
  it('writes an instant the way AWS expects it', () => {
    expect(amzDate(Date.parse('2015-08-30T12:36:00.123Z'))).toBe('20150830T123600Z')
  })
})
