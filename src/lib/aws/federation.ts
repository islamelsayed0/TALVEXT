import { trustIsPrintable, type FederationTrust } from '@/lib/azure/federation'

/**
 * Pure pieces of the AWS connection: reading a role's name, and the setup
 * commands the connect page shows. No I/O, and nothing server only, because
 * the connect form (a client component) builds the commands from this.
 *
 * How it works, for anyone new to it. AWS calls this web identity
 * federation. The customer tells their account two things. First, that an
 * outside identity provider exists: an IAM OIDC provider for the issuer of
 * Talvext's tokens, listing this organization's audience as its client id.
 * Second, that one role may be assumed by a token from that provider, and
 * only when the token's audience and subject are exactly the ones named.
 * Talvext presents such a token to AWS and gets credentials that last
 * fifteen minutes. No access key is made and nothing secret is stored.
 *
 * The audience is what keeps one organization out of another's account. It
 * is the same rule, and the same function, as the Azure connection
 * (lib/azure/federation.ts): every customer trusts the same issuer and the
 * same subject, because Talvext is one app, so each organization's token
 * carries an audience naming that organization and the role's trust policy
 * pins it. A role's name is not a secret; typing someone else's gets a token
 * their account refuses.
 */

/** The role the setup commands make, and the name the form expects back. */
export const AWS_ROLE_NAME = 'talvext-cost-reader'

/** The same shape the table checks (migration 030). */
const ROLE_ARN = /^arn:aws:iam::(\d{12}):role\/[\w+=,.@-]{1,64}$/

/**
 * A pasted role, checked and split. The account id is read out of the role's
 * own name instead of being asked for, so the two can never disagree.
 */
export function parseRoleArn(raw: string): { accountId: string; roleArn: string } | null {
  const roleArn = raw.trim()
  const match = ROLE_ARN.exec(roleArn)
  return match ? { accountId: match[1], roleArn } : null
}

/**
 * The issuer as AWS names it: host and path, without the scheme. It is the
 * tail of the provider's own name in the account and the prefix of the two
 * condition keys in the trust policy. Null for an issuer AWS would not take
 * as a provider address (it must be https, with no port and no query).
 */
export function awsProviderPath(issuer: string): string | null {
  const match = /^https:\/\/([A-Za-z0-9.-]+(?:\/[A-Za-z0-9._/-]+)?)$/.exec(issuer)
  return match ? match[1].replace(/\/+$/, '') : null
}

/** Stands where the account id goes until the shell fills it in. */
const ACCOUNT_SLOT = '__ACCOUNT__'

/**
 * The role's trust policy. `account` is whatever should stand for the
 * account id: a real one, or a shell variable for the printed commands.
 */
export function awsTrustPolicy(account: string, trust: FederationTrust): string | null {
  const provider = awsProviderPath(trust.issuer)
  if (provider === null) return null
  return JSON.stringify({
    Version: '2012-10-17',
    Statement: [
      {
        Effect: 'Allow',
        Principal: { Federated: `arn:aws:iam::${account}:oidc-provider/${provider}` },
        Action: 'sts:AssumeRoleWithWebIdentity',
        Condition: {
          StringEquals: {
            [`${provider}:aud`]: trust.audience,
            [`${provider}:sub`]: trust.subject,
          },
        },
      },
    ],
  })
}

/** What the role may do: read cost and usage totals, and nothing else. */
export const AWS_COST_POLICY = JSON.stringify({
  Version: '2012-10-17',
  Statement: [{ Effect: 'Allow', Action: 'ce:GetCostAndUsage', Resource: '*' }],
})

/**
 * The commands that set up the AWS side, one per line, for AWS CloudShell or
 * any bash terminal signed in to the AWS CLI. Three things: the identity
 * provider, the role that trusts this organization, and the one permission
 * on it. The last line prints the role the form asks for.
 *
 * Null when the trust cannot be printed safely. The values come from a
 * signed platform token and an org row id. They are checked here against
 * the same small alphabet the Azure commands use (trustIsPrintable), so
 * nothing in them can end the single quotes the two JSON documents sit in
 * or start a substitution. The page that calls this has already applied
 * that rule; it is applied again here so the function is safe on its own.
 */
export function awsSetupLines(trust: FederationTrust): string[] | null {
  if (!trustIsPrintable(trust)) return null
  const provider = awsProviderPath(trust.issuer)
  const policy = awsTrustPolicy(ACCOUNT_SLOT, trust)
  if (provider === null || policy === null) return null
  return [
    'ACCOUNT=$(aws sts get-caller-identity --query Account --output text)',
    `aws iam create-open-id-connect-provider --url https://${provider} --client-id-list ${trust.audience}`,
    // The account id is the one piece only the shell knows. The quote is
    // closed around it and opened again, so the rest is passed as written.
    `aws iam create-role --role-name ${AWS_ROLE_NAME} --assume-role-policy-document '${policy.replace(ACCOUNT_SLOT, "'$ACCOUNT'")}'`,
    `aws iam put-role-policy --role-name ${AWS_ROLE_NAME} --policy-name read-costs --policy-document '${AWS_COST_POLICY}'`,
    `echo "role: arn:aws:iam::$ACCOUNT:role/${AWS_ROLE_NAME}"`,
  ]
}
