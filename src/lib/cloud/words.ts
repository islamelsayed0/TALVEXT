/**
 * What each cloud is called, in one place, so a screen, an email and an
 * audit line can never name the same thing two ways. Pure and free of server
 * only imports: the screens reach it from client components too.
 *
 * Azure bills a subscription and AWS bills an account. They are the same
 * thing to this product (the unit a daily cost belongs to), so the code
 * calls both a source and lets these words name it for a person.
 */

export type Cloud = 'azure' | 'aws'

export const CLOUD_NAME: Record<Cloud, string> = { azure: 'Azure', aws: 'AWS' }

/** The billing unit, capitalized as a field name: "Subscription", "Account". */
export const SOURCE_NOUN: Record<Cloud, string> = {
  azure: 'Subscription',
  aws: 'Account',
}

/**
 * What a source is called on screen and in an email. The whole id is shown
 * once, in the connection pane; everywhere else its last four characters do.
 * An AWS account says which cloud it is, because "Account" alone could be
 * anything; Azure's label is the one it has always had.
 */
export function sourceLabel(cloud: Cloud, id: string): string {
  return cloud === 'aws'
    ? `AWS account ending ${id.slice(-4)}`
    : `Subscription ending ${id.slice(-4)}`
}
