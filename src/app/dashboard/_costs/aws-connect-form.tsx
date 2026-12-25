'use client'

import { useActionState, useId, useState } from 'react'

import { awsSetupLines } from '@/lib/aws/federation'
import type { FederationTrust } from '@/lib/azure/federation'

import {
  ALERT,
  FIELD,
  FIELD_HINT as HINT,
  FIELD_LABEL as LABEL,
  PANE,
  PILL_GO,
  PILL_QUIET,
  QUIET_TITLE,
} from '../_shell/glass'
import { connectAwsAction, type AwsConnectFormState } from '../costs/aws/actions'
import { ROLE_EXAMPLE } from './lib'

/**
 * The AWS connect form. A client component for two reasons: the copy button
 * needs the clipboard, and a refusal comes back as form state so that what
 * the admin pasted is never put in the address bar.
 *
 * There is one way to connect AWS and it stores nothing secret, so the form
 * asks for one value: the role the commands print. The account id is read
 * out of that role on the server.
 */

function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: (ids: { id: string; hintId: string | undefined }) => React.ReactNode
}) {
  const id = useId()
  const hintId = hint ? `${id}-hint` : undefined
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      {children({ id, hintId })}
      {hint ? (
        <p id={hintId} className={HINT}>
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function AwsConnectForm({ trust }: { trust: FederationTrust }) {
  const [state, action, pending] = useActionState<AwsConnectFormState, FormData>(
    connectAwsAction,
    { error: null, values: { roleArn: '' } },
  )
  const [copied, setCopied] = useState(false)
  // The page only renders this form with a trust it has already checked can
  // be printed, so the list is never empty in practice.
  const lines = awsSetupLines(trust) ?? []

  async function copy() {
    try {
      await navigator.clipboard.writeText(lines.join('\n'))
      setCopied(true)
    } catch {
      // No clipboard access (an older browser, or a refused permission). The
      // commands are on screen and can be selected by hand.
      setCopied(false)
    }
  }

  return (
    <form action={action} autoComplete="off" className="flex flex-col gap-[18px]">
      <section aria-labelledby="aws-commands" className={PANE}>
        <h2 id="aws-commands" className={QUIET_TITLE}>
          First, run these commands
        </h2>
        <p className={`${HINT} mt-2 max-w-[38rem]`}>
          They tell your AWS account to trust this Talvext organization, and
          make a role that can read costs and nothing else. No password or
          access key is made. You need to be allowed to manage IAM in that
          account to run them.
        </p>

        <div className="mt-6 rounded-[14px] border border-border bg-field p-4">
          <code className="block font-mono text-[14px] leading-[1.7] text-field-text">
            {/* One command per line. A long one wraps inside its own line,
                hung in, so where each command starts stays plain. */}
            {lines.map((line) => (
              <span key={line} className="block pl-[2ch] -indent-[2ch] wrap-anywhere">
                {line}
              </span>
            ))}
          </code>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={copy} className={PILL_QUIET}>
            Copy the commands
          </button>
          <span role="status" className={HINT}>
            {copied ? 'Copied.' : ''}
          </span>
        </div>
        <p className={`${HINT} mt-4 max-w-[38rem]`}>
          Paste them into AWS CloudShell, or any terminal where the AWS CLI is
          signed in. The last line prints a role.
        </p>
      </section>

      <section aria-labelledby="aws-before" className={PANE}>
        <h2 id="aws-before" className={QUIET_TITLE}>
          Two things to know
        </h2>
        <p className={`${HINT} mt-2 max-w-[38rem]`}>
          Cost Explorer has to be turned on once, by hand, in the AWS console
          under Billing and Cost Management. AWS takes about a day to prepare
          its numbers after that.
        </p>
        <p className={`${HINT} mt-3 max-w-[38rem]`}>
          AWS charges your account about one cent each time its cost service
          is asked. Talvext asks once a day for each account, so about thirty
          cents a month.
        </p>
      </section>

      <section aria-labelledby="aws-values" className={PANE}>
        <h2 id="aws-values" className={QUIET_TITLE}>
          Then paste the role it printed
        </h2>

        {state.error ? (
          <p role="alert" className={`mt-4 ${ALERT}`}>
            {state.error}
          </p>
        ) : null}

        <div className="mt-6">
          <Field label="role" hint={`It looks like ${ROLE_EXAMPLE}.`}>
            {({ id, hintId }) => (
              <input
                id={id}
                name="role_arn"
                required
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                defaultValue={state.values.roleArn}
                aria-describedby={hintId}
                className={`${FIELD} font-mono`}
              />
            )}
          </Field>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
          <button type="submit" disabled={pending} className={PILL_GO}>
            {pending ? 'Checking with AWS' : 'Connect AWS'}
          </button>
          <p className={`${HINT} max-w-[30rem]`}>
            Talvext asks AWS for the role once to check it. Nothing is saved
            if AWS says no.
          </p>
        </div>
      </section>
    </form>
  )
}
