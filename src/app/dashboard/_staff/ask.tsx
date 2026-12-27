'use client'

import { useEffect, useRef, useState } from 'react'

import { FIELD_AREA } from '../_shell/glass'
import { titleFromMessage } from './title'

type Suggestion = { id: string; title: string }

const DEBOUNCE_MS = 400

/**
 * The one text box on Get support, with the same document suggestions the
 * full request form shows: while the person types, guides that might already
 * answer them appear under the box. A client island for that reason only;
 * the form around it is a plain post to the server action, so sending works
 * with no JavaScript at all.
 *
 * Silence is the contract for suggestions, as on the full form: a failed
 * fetch and "nothing to suggest" look the same.
 */
export function AskBox({
  id,
  describedBy,
  defaultMessage,
}: {
  /** The id the visible label points at. */
  id: string
  /** The id of the hint read with the box. */
  describedBy: string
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
        id={id}
        name="message"
        aria-describedby={describedBy}
        required
        rows={4}
        maxLength={10000}
        value={message}
        onChange={(e) => setMessage(e.target.value)}
        className={`${FIELD_AREA} mt-3.5 block resize-y`}
      />

      {suggestions.length > 0 ? (
        <div className="mt-3">
          <p className="text-[13px] text-muted-foreground">
            These guides might already answer it
          </p>
          <ul className="mt-1 flex flex-col lg:gap-1">
            {suggestions.map((s) => (
              <li key={s.id}>
                {/* A list of links, one per line, so each gets its own 44px
                    on a phone instead of a padded box that overlaps the next. */}
                <a
                  href={`/dashboard/help/articles/${s.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="text-[14px] text-foreground underline underline-offset-[3px] max-lg:inline-flex max-lg:min-h-11 max-lg:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                >
                  {s.title}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  )
}
