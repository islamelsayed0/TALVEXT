/**
 * Kept in a file of its own, with no imports, because the text box on the
 * staff home is a client component and uses it: anything this file imported
 * would be pulled into the browser bundle with it. The build fails if server
 * only code arrives there, which is how this split was found.
 */

/** The longest summary made from a message before it is cut at a word. */
const TITLE_LIMIT = 80

/**
 * A request's summary, made from what the person typed in the one text box,
 * so nobody at a front desk has to write a subject line. The first line, then
 * its first sentence; a question keeps its mark. A dot only ends a sentence
 * when a space follows it, so "16.2" survives. Too long is cut at a word and
 * marked as cut. The whole message is kept as the description either way.
 */
export function titleFromMessage(message: string): string {
  const firstLine =
    message
      .split('\n')
      .map((l) => l.trim().replace(/\s+/g, ' '))
      .find((l) => l !== '') ?? ''
  if (firstLine === '') return ''

  const end = firstLine.search(/[.!?](\s|$)/)
  let title = firstLine
  if (end >= 0) {
    const mark = firstLine[end]
    title = firstLine.slice(0, mark === '.' ? end : end + 1)
  }
  if (title.length <= TITLE_LIMIT) return title

  const cut = title.slice(0, TITLE_LIMIT)
  const lastSpace = cut.lastIndexOf(' ')
  return `${(lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`
}
