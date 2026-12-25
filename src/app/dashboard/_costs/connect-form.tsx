'use client'

import { Fragment, useActionState, useId, useState } from 'react'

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
import { connectAzureAction, type ConnectFormState } from '../costs/actions'
import { connectCommandParts } from './lib'

/**
 * The connect form. A client component for three reasons: the command
 * rewrites itself as the subscription id is typed, the copy button needs the
 * clipboard, and a refusal comes back as form state so that nothing the
 * admin pasted is ever put in the address bar.
 *
 * The password field is uncontrolled and has no default. After a refusal the
 * server sends back the ids and the reason, never the password, so the field
 * comes back empty and the admin pastes it again.
 */

/** Ids and the password are code, so they are set in the code face. */
const CODE_FIELD = `${FIELD} font-mono`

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

export function ConnectForm({
  initial,
  defaultExpiry,
  replacing,
}: {
  initial: ConnectFormState['values']
  /** 'YYYY-MM-DD', a year from today: what the command's secret gets. */
  defaultExpiry: string
  /** True when this replaces the secret of a subscription already connected. */
  replacing: boolean
}) {
  // The default expiry goes in here, once, as the starting state. After a
  // refusal the field shows what the admin sent, including nothing at all.
  const [state, action, pending] = useActionState(connectAzureAction, {
    error: null,
    values: { ...initial, expiresOn: initial.expiresOn ? initial.expiresOn : defaultExpiry },
  })
  const [subscriptionId, setSubscriptionId] = useState(initial.subscriptionId)
  const [copied, setCopied] = useState(false)
  const parts = connectCommandParts(subscriptionId)
  const command = parts.join(' ')

  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
    } catch {
      // No clipboard access (an older browser, or a refused permission). The
      // command is on screen and can be selected by hand.
      setCopied(false)
    }
  }

  return (
    <form action={action} autoComplete="off" className="flex flex-col gap-[18px]">
      <section aria-labelledby="connect-command" className={PANE}>
        <h2 id="connect-command" className={QUIET_TITLE}>
          First, run one command
        </h2>
        <p className={`${HINT} mt-2 max-w-[38rem]`}>
          It makes a sign in for Talvext that can read costs on one
          subscription and nothing else. You need to be an owner of that
          subscription to run it.
        </p>

        <div className="mt-6">
          <Field
            label="Subscription id"
            hint="In the Azure portal, open Subscriptions. It is the long id next to the name."
          >
            {({ id, hintId }) => (
              <input
                id={id}
                name="subscription_id"
                required
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                value={subscriptionId}
                onChange={(e) => {
                  setSubscriptionId(e.target.value)
                  setCopied(false)
                }}
                aria-describedby={hintId}
                className={CODE_FIELD}
              />
            )}
          </Field>
        </div>

        <div className="mt-6 rounded-[14px] border border-border bg-field p-4">
          {/* One piece per option, so a narrow pane wraps between options
              and never splits one. Selected by hand it still reads as the
              one line the copy button gives. */}
          <code className="block font-mono text-[14px] leading-[1.7] text-field-text">
            {parts.map((part) => (
              <Fragment key={part}>
                <span className="inline-block max-w-full align-top wrap-anywhere">
                  {part}
                </span>{' '}
              </Fragment>
            ))}
          </code>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
          <button type="button" onClick={copy} className={PILL_QUIET}>
            Copy the command
          </button>
          <span role="status" className={HINT}>
            {copied ? 'Copied.' : ''}
          </span>
        </div>
        <p className={`${HINT} mt-4 max-w-[38rem]`}>
          Paste it into Azure Cloud Shell, or any terminal where the Azure CLI
          is signed in. It prints an appId, a password and a tenant.
        </p>
      </section>

      <section aria-labelledby="connect-values" className={PANE}>
        <h2 id="connect-values" className={QUIET_TITLE}>
          Then paste what it printed
        </h2>

        {state.error ? (
          <p
            role="alert"
            className={`mt-4 ${ALERT}`}
          >
            {state.error}
          </p>
        ) : null}

        <div className="mt-6 flex flex-col gap-5">
          <Field label="appId">
            {({ id }) => (
              <input
                id={id}
                name="client_id"
                required
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                defaultValue={state.values.clientId}
                className={CODE_FIELD}
              />
            )}
          </Field>
          <Field label="tenant">
            {({ id }) => (
              <input
                id={id}
                name="tenant_id"
                required
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                defaultValue={state.values.tenantId}
                className={CODE_FIELD}
              />
            )}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="password"
            hint="Encrypted before it is stored. Nobody can read it back, including you."
          >
            {({ id, hintId }) => (
              <input
                id={id}
                name="client_secret"
                type="password"
                required
                autoComplete="off"
                aria-describedby={hintId}
                className={CODE_FIELD}
              />
            )}
          </Field>
          <Field
            label="The password expires on"
            hint="The command makes one that lasts a year. Talvext tells you when the date is close."
          >
            {({ id, hintId }) => (
              <input
                id={id}
                name="expires_on"
                type="date"
                defaultValue={state.values.expiresOn}
                aria-describedby={hintId}
                className={FIELD}
              />
            )}
          </Field>
          </div>
        </div>

        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
          <button type="submit" disabled={pending} className={PILL_GO}>
            {pending
              ? 'Checking with Azure'
              : replacing
                ? 'Save the new password'
                : 'Connect Azure'}
          </button>
          <p className={HINT}>
            Talvext signs in to Azure once to check these. Nothing is saved if
            Azure says no.
          </p>
        </div>
      </section>
    </form>
  )
}
