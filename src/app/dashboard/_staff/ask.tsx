'use client'

import { useEffect, useRef, useState } from 'react'

import { PILL_GO, ROW_LINK } from '../_shell/glass'
import { titleFromMessage } from './title'

type Suggestion = { id: string; title: string }

const DEBOUNCE_MS = 400

/**
 * The one text box on the staff home, with the same document suggestions the
 * full request form shows: while the person types, guides that might already
 * answer them appear under the box. A client island for that reason only;
 * the submit is a plain form post to the server action, so it works with no
 * JavaScript at all.
 *
 * Silence is the contract for suggestions, as on the full form: a failed
 * fetch and "nothing to suggest" look the same.
 */
export function AskBox({
  labelledBy,
  defaultMessage,
}: {
  /** The id of the visible heading that names this box. */
  labelledBy: string
  defaultMessage: string
}) {
  const [message, setMessage] = useState(defaultMessage)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    const timer = setTimeout(async () => {
      const draft = message.trim()
      if (draft === '') {
        setSuggestions([])
        return
      }
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      try {
        const res = await fetch('/api/help/suggestions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            title: titleFromMessage(draft),
            description: draft,
          }),
          signal: controller.signal,
        })
        if (!res.ok) return
        const data = (await res.json()) as { suggestions?: Suggestion[] }
        if (!controller.signal.aborted) {
          setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
        }
      } catch {
        // See the contract above.
      }
    }, DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [message])

  return (
    <>
      <textarea
        name="message"
        aria-labelledby={labelledBy}
        required
        rows={4}
        maxLength={10000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        placeholder="Plain words are perfect. For example: the front desk printer will not print."
        className="w-full resize-y rounded-[18px] border border-input bg-field px-5 py-4 text-[16px] leading-relaxed text-field-text transition-colors placeholder:text-placeholder focus:border-(--ring) focus:bg-field-focus"
      />

      {suggestions.length > 0 ? (
        <div className="w-full">
          <p className="text-[14.5px] text-muted-foreground">
            These guides might already answer it
          </p>
          <ul className="mt-2 flex flex-col gap-1.5">
            {suggestions.map((s) => (
              <li key={s.id}>
                <a
                  href={`/dashboard/help/articles/${s.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className={`text-[15.5px] text-foreground ${ROW_LINK}`}
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <button type="submit" className={PILL_GO}>
        Send to IT
      </button>
    </>
  )
}
