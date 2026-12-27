import { readFileSync } from 'node:fs'
import path from 'node:path'

import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import {
  ARTICLE_STATUS_LABEL,
  ARTICLE_STATUS_TONE,
  audienceLabel,
  clipTitle,
  deleteAdvice,
  editHeadline,
  filterSentence,
  librarySentence,
  readersSentence,
  updatedLabel,
} from '@/app/dashboard/articles/lib'
import { documentsSentence, searchSentence } from '@/app/dashboard/help/articles/lib'
import { MarkdownView } from '@/app/dashboard/help/articles/markdown-view'
import { parseMarkdown } from '@/lib/articles/markdown'

// Documents as an admin manages them and as staff read them. The two lists
// are a file organizer on the plain screen kit; the form, the delete page and
// the reader of one document are still in the glass look. The rules here are
// what the sentences may claim and what a reader is shown; the pages only
// fetch and pass. What the two lists render is in documents-screen.test.tsx.

const read = (rel: string) => readFileSync(path.resolve(__dirname, '..', rel), 'utf8')

describe('librarySentence', () => {
  it('says there is nothing yet', () => {
    expect(librarySentence({ total: 0, drafts: 0 })).toBe('No documents yet.')
  })

  it('says what the documents are for, then leads with drafts', () => {
    expect(librarySentence({ total: 7, drafts: 2 })).toBe(
      'Staff can read the published ones, and the assistant answers from them when it is set up. 2 of 7 are drafts.',
    )
    expect(librarySentence({ total: 3, drafts: 1 })).toBe(
      'Staff can read the published ones, and the assistant answers from them when it is set up. 1 of 3 is a draft.',
    )
  })

  it('promises the assistant only when it is set up, and only the published documents', () => {
    // An office may have no assistant at all, and a draft is never answered
    // from. The sentence has to be true in both cases.
    for (const [total, drafts] of [[7, 2], [3, 1], [7, 0], [1, 0]]) {
      const s = librarySentence({ total, drafts })
      expect(s, s).toContain('when it is set up')
      expect(s, s).not.toMatch(/The assistant answers from (these|this document)\./)
    }
    expect(librarySentence({ total: 7, drafts: 2 })).toContain('the published ones')
  })

  it('says staff can read nothing while nothing is published', () => {
    const none = librarySentence({ total: 2, drafts: 2 })
    expect(none).toBe('All 2 documents are drafts, so staff cannot read anything yet.')
    // Nothing is published, so the assistant has nothing to answer from.
    expect(none).not.toContain('assistant')
    expect(librarySentence({ total: 1, drafts: 1 })).toBe(
      'Your one document is a draft, so staff cannot read it yet.',
    )
  })

  it('counts the documents once every one is published', () => {
    expect(librarySentence({ total: 7, drafts: 0 })).toBe(
      'Staff can read these, and the assistant answers from them when it is set up. All 7 are published.',
    )
    expect(librarySentence({ total: 1, drafts: 0 })).toBe(
      'Staff can read this document, and the assistant answers from it when it is set up. It is published.',
    )
  })

  it('does not trust a draft count larger than the total', () => {
    const s = librarySentence({ total: 2, drafts: 5 })
    expect(s).toBe('All 2 documents are drafts, so staff cannot read anything yet.')
    expect(s).not.toContain('-')
  })

  it('never writes a hyphen', () => {
    for (const total of [0, 1, 2, 12]) {
      for (const drafts of [0, 1, 2, total]) {
        expect(librarySentence({ total, drafts }), `${total}/${drafts}`).not.toContain('-')
      }
    }
  })
})

describe('filterSentence', () => {
  it('says nothing when nothing narrows the list', () => {
    expect(filterSentence({ category: '', q: '', shown: 9 })).toBeNull()
  })

  it('says what the rows on the screen are', () => {
    expect(filterSentence({ category: 'Printers', q: '', shown: 2 })).toBe(
      'Showing only Printers.',
    )
    expect(filterSentence({ category: '', q: 'vpn', shown: 1 })).toBe(
      'One title has “vpn” in it.',
    )
    expect(filterSentence({ category: '', q: ' vpn ', shown: 3 })).toBe(
      '3 titles have “vpn” in them.',
    )
    expect(filterSentence({ category: 'Network', q: 'vpn', shown: 2 })).toBe(
      '2 titles in Network have “vpn” in them.',
    )
  })

  it('says so when nothing matches', () => {
    expect(filterSentence({ category: '', q: 'vpn', shown: 0 })).toBe('No document matches.')
    expect(filterSentence({ category: 'Network', q: '', shown: 0 })).toBe(
      'No document matches.',
    )
  })
})

describe('row labels', () => {
  const NOW = Date.parse('2026-12-17T20:00:00Z')
  const ago = (ms: number) => new Date(NOW - ms).toISOString()
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR

  it('says who a document is for', () => {
    expect(audienceLabel([])).toBe('For everyone')
    // Tags are whatever an admin typed, so they are shown as a list of
    // labels and never dropped into a sentence as if they were words.
    expect(audienceLabel(['onsite', 'printers'])).toBe('Only for: onsite, printers')
    expect(audienceLabel(['it'])).toBe('Only for: it')
  })

  it('says how long ago a document changed, as a duration', () => {
    expect(updatedLabel(ago(20_000), NOW)).toBe('Updated just now')
    expect(updatedLabel(ago(MIN), NOW)).toBe('Updated 1 minute ago')
    expect(updatedLabel(ago(45 * MIN), NOW)).toBe('Updated 45 minutes ago')
    expect(updatedLabel(ago(HOUR), NOW)).toBe('Updated 1 hour ago')
    expect(updatedLabel(ago(23 * HOUR), NOW)).toBe('Updated 23 hours ago')
    expect(updatedLabel(ago(DAY), NOW)).toBe('Updated 1 day ago')
    expect(updatedLabel(ago(29 * DAY), NOW)).toBe('Updated 29 days ago')
    expect(updatedLabel(ago(30 * DAY), NOW)).toBe('Updated 1 month ago')
    expect(updatedLabel(ago(200 * DAY), NOW)).toBe('Updated 6 months ago')
    expect(updatedLabel(ago(500 * DAY), NOW)).toBe('Updated over a year ago')
  })

  it('never shows a negative age or a broken date', () => {
    expect(updatedLabel(new Date(NOW + HOUR).toISOString(), NOW)).toBe('Updated just now')
    expect(updatedLabel('not a date', NOW)).toBe('Updated')
  })

  it('gives each state a word and a shape of its own', () => {
    expect(ARTICLE_STATUS_LABEL).toEqual({ draft: 'Draft', published: 'Published' })
    expect(ARTICLE_STATUS_TONE.draft).not.toBe(ARTICLE_STATUS_TONE.published)
  })
})

describe('the edit screen', () => {
  it('leads with the state of the document', () => {
    const draft = editHeadline({ status: 'draft', title: 'Printer setup' })
    expect(draft.title).toBe('This one is a draft')
    expect(draft.accent).toBe('draft')
    expect(draft.subtitle).toBe(
      'Only admins can see “Printer setup”. Publish it when it is ready.',
    )
    const live = editHeadline({ status: 'published', title: 'Printer setup' })
    expect(live.title).toBe('This one is published')
    expect(live.title).toContain(live.accent!)
    expect(live.subtitle).toContain('Staff can read “Printer setup” now.')
  })

  it('clips a very long title inside the sentence', () => {
    const long = 'How to '.padEnd(200, 'x')
    expect(clipTitle(long).length).toBe(72)
    expect(clipTitle(long).endsWith('…')).toBe(true)
    expect(clipTitle('  Short  ')).toBe('Short')
    expect(editHeadline({ status: 'draft', title: long }).subtitle.length).toBeLessThan(140)
  })

  it('says who reads it, and that one tag is enough', () => {
    expect(readersSentence('published', [])).toBe(
      'Everyone in your organization can read it.',
    )
    expect(readersSentence('published', ['onsite'])).toBe('People tagged onsite can read it.')
    expect(readersSentence('draft', ['onsite', 'printers'])).toBe(
      'Publishing shows it to people tagged onsite or printers.',
    )
    expect(readersSentence('draft', ['a', 'b', 'c'])).toBe(
      'Publishing shows it to people tagged a, b or c.',
    )
    expect(readersSentence('draft', [])).toBe(
      'Publishing shows it to everyone in your organization.',
    )
  })

  it('offers unpublishing before deleting something staff can read', () => {
    expect(deleteAdvice('published')).toContain('unpublish it instead')
    expect(deleteAdvice('draft')).toContain('only admins can see it')
  })
})

describe('the staff list, in words', () => {
  it('says whose guides these are', () => {
    expect(documentsSentence({ count: 4, q: '' })).toBe('Guides from your IT team.')
  })

  it('says how many titles a search found', () => {
    expect(searchSentence({ count: 1, q: 'vpn' })).toBe('One title has “vpn” in it.')
    expect(searchSentence({ count: 3, q: 'vpn' })).toBe('3 titles have “vpn” in them.')
    expect(searchSentence({ count: 3, q: '' })).toBeNull()
  })

  it('tells an empty search from an empty list', () => {
    expect(searchSentence({ count: 0, q: 'vpn' })).toBe(
      'No document has “vpn” in its title. Try other words.',
    )
    // A search that finds nothing does not mean there are no documents.
    expect(documentsSentence({ count: 0, q: 'vpn' })).toBe('Guides from your IT team.')
    expect(documentsSentence({ count: 0, q: '' })).toContain('No documents yet.')
    expect(searchSentence({ count: 0, q: '' })).toBeNull()
  })

  it('never says tags, or hints that other documents exist', () => {
    for (const input of [
      { count: 0, q: '' },
      { count: 0, q: 'x' },
      { count: 1, q: 'x' },
      { count: 5, q: '' },
    ]) {
      const words = `${documentsSentence(input)} ${searchSentence(input) ?? ''}`
      expect(words).not.toMatch(/\btags?\b|hidden|locked|other documents/i)
    }
  })
})

describe('a document, rendered', () => {
  const html = renderToStaticMarkup(
    createElement(MarkdownView, {
      blocks: parseMarkdown(
        [
          '# Before you start',
          'Read [the policy](/dashboard/help/articles/abc) and [the vendor page](https://example.com/help).',
          '## Steps',
          '1. Turn it off',
          '2. Run `ipconfig /renew`',
          '### Still stuck',
          '> Ask at the front desk.',
          '```',
          'net use Z: \\\\files\\shared',
          '```',
          '<script>alert(1)</script>',
        ].join('\n'),
      ),
    }),
  )

  it('starts its headings at h2, under the page title', () => {
    expect(html).not.toMatch(/<h1/)
    expect(html).toMatch(/<h2[^>]*><span>Before you start<\/span><\/h2>/)
    expect(html).toMatch(/<h3[^>]*><span>Steps<\/span><\/h3>/)
    expect(html).toMatch(/<h4[^>]*><span>Still stuck<\/span><\/h4>/)
  })

  it('underlines every link, so none is marked by color alone', () => {
    const links = html.match(/<a [^>]*>/g) ?? []
    expect(links).toHaveLength(2)
    for (const a of links) expect(a).toMatch(/class="[^"]*\bunderline\b/)
  })

  it('opens an outside link in a new tab and says so', () => {
    const outside = html.match(/<a [^>]*href="https:\/\/example\.com\/help"[^>]*>.*?<\/a>/)?.[0] ?? ''
    expect(outside).toContain('target="_blank"')
    expect(outside).toContain('rel="noreferrer"')
    expect(outside).toContain('(opens in a new tab)')
    const inside = html.match(/<a [^>]*href="\/dashboard\/help\/articles\/abc"[^>]*>.*?<\/a>/)?.[0] ?? ''
    expect(inside).not.toContain('target=')
    expect(inside).not.toContain('new tab')
  })

  it('keeps numbered steps as a real list and code as code', () => {
    expect(html).toMatch(/<ol[^>]*list-decimal/)
    expect(html).toContain('<code')
    expect(html).toMatch(/<pre[^>]*whitespace-pre-wrap/)
    // A code block wraps, so it is never a scrolling box that needs a
    // keyboard stop of its own.
    expect(html).not.toMatch(/<pre[^>]*overflow-x-auto/)
  })

  it('never passes markup through', () => {
    expect(html).not.toContain('<script')
  })
})

describe('the pages, by their source', () => {
  const adminUi = read('src/app/dashboard/articles/ui.tsx')
  const staffUi = read('src/app/dashboard/help/articles/ui.tsx')
  const pages = [
    'src/app/dashboard/articles/page.tsx',
    'src/app/dashboard/articles/new/page.tsx',
    'src/app/dashboard/articles/[id]/edit/page.tsx',
    'src/app/dashboard/articles/[id]/delete/page.tsx',
    'src/app/dashboard/help/articles/page.tsx',
    'src/app/dashboard/help/articles/[id]/page.tsx',
  ].map((p) => [p, read(p)] as const)

  it('are all built from the shared kits, with the one main landmark they own', () => {
    for (const ui of [adminUi, staffUi]) {
      const up = ui === staffUi ? '../../' : '../'
      // The two lists, on the plain screen kit.
      expect(ui).toContain(`from '${up}_shell/table'`)
      expect(ui).toMatch(/<ScreenPage[\s>]/)
      // The form, the delete page and the reader of one document.
      expect(ui).toContain(`from '${up}_shell/glass'`)
      expect(ui).not.toContain('id="main-content"')
    }
    for (const [name, source] of pages) {
      expect(source, name).not.toMatch(/<main|_overview\/ui|monitors\/ui|tickets\/ui/)
    }
  })

  it('give each list a tab title of its own, since no two pages may share one', () => {
    expect(read('src/app/dashboard/articles/page.tsx')).toContain(
      "title: 'Manage documents — Talvext'",
    )
    expect(read('src/app/dashboard/help/articles/page.tsx')).toContain(
      "title: 'Documents — Talvext'",
    )
  })

  it('keep the admin gate on every Library page and off the reading pages', () => {
    for (const [name, source] of pages) {
      if (name.includes('/help/')) expect(source, name).not.toContain('requireAdmin')
      else expect(source, name).toContain('await requireAdmin()')
    }
  })

  it('still show a reader only what is published', () => {
    // The list puts every row it is sent through publishedOnly, the one
    // filter, which documents-screen.test.tsx runs with a draft in its input.
    expect(read('src/app/dashboard/help/articles/page.tsx')).toMatch(
      /publishedOnly\(\s*await listArticles\(/,
    )
    expect(read('src/app/dashboard/help/articles/lib.ts')).toContain(
      "a.status === 'published'",
    )
    expect(read('src/app/dashboard/help/articles/[id]/page.tsx')).toContain(
      "article.status !== 'published'",
    )
  })

  it('never say tags on the staff side', () => {
    const words = staffUi.replace(/\/\*\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
    expect(words).not.toMatch(/\btags?\b/i)
  })

  it('carry a state as a shape and a word, never a colored dot', () => {
    expect(adminUi).toContain('<StatusText')
    expect(adminUi).not.toMatch(/rounded-full bg-status|bg-status-(up|down)/)
  })

  it('label every field, and tie its hint to it', () => {
    for (const id of ['article-title', 'article-category', 'article-audience', 'article-body']) {
      expect(adminUi).toContain(`id="${id}"`)
    }
    expect(adminUi.match(/aria-describedby=\{describedBy\}/g)).toHaveLength(3)
    // Both search boxes are the one SearchForm, which ties its label to
    // the id it is given.
    expect(adminUi).toContain('<label htmlFor={id} className="sr-only">')
    expect(adminUi).toContain('id="library-q"')
    expect(staffUi).toContain('id="documents-q"')
  })

  it('keep the field names the server action reads', () => {
    for (const name of ['title', 'category', 'audience', 'body', 'id', 'status']) {
      expect(adminUi).toContain(`name="${name}"`)
    }
  })
})
