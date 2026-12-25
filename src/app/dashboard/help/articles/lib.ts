/**
 * The staff reading list, as pure logic. Staff call these "Documents", the
 * word on their menu. Nothing here may hint that other documents exist: the
 * database already decided what this person can read, and the count is of
 * that and nothing else.
 */

export type DocumentsHeadline = {
  title: string
  /** Always a piece of the title, or null. */
  accent: string | null
  subtitle: string
}

export function documentsHeadline(input: {
  count: number
  q: string
}): DocumentsHeadline {
  const q = input.q.trim()
  const count = Math.max(0, input.count)
  if (count === 0 && q) {
    return {
      title: 'Nothing matches',
      accent: null,
      subtitle: `No document has “${q}” in its title. Try other words, or send a request and your IT team will help directly.`,
    }
  }
  if (count === 0) {
    return {
      title: 'No documents yet',
      accent: null,
      subtitle:
        'When your IT team publishes guides for you, they show up here.',
    }
  }
  if (q) {
    return {
      title: 'Documents',
      accent: null,
      subtitle:
        count === 1
          ? `One title has “${q}” in it.`
          : `${count} titles have “${q}” in them.`,
    }
  }
  return {
    title: 'Documents',
    accent: null,
    subtitle: 'Guides from your IT team.',
  }
}
