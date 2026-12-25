import { readFileSync } from 'node:fs'
import path from 'node:path'

import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import {
  ARTICLE_STATUS_LABEL,
  ARTICLE_STATUS_TONE,
  audienceLabel,
  categoryLabel,
  clipTitle,
  deleteAdvice,
  editHeadline,
  libraryHeadline,
  listTitle,
  readersSentence,
  updatedLabel,
} from '@/app/dashboard/articles/lib'
import { documentsHeadline } from '@/app/dashboard/help/articles/lib'
import { MarkdownView } from '@/app/dashboard/help/articles/markdown-view'
import { parseMarkdown } from '@/lib/articles/markdown'

// The Library (what an admin manages) and Documents (what staff read), as
// rebuilt in the glass look. The rules here are what the headlines may
// claim and what a reader is shown; the pages only fetch and pass.

const read = (rel: string) => readFileSync(path.resolve(__dirname, '..', rel), 'utf8')

describe('libraryHeadline', () => {
  it('says the library is empty and what writing in it does', () => {
    const h = libraryHeadline({ total: 0, drafts: 0 })
    expect(h.title).toBe('The library is empty')
    expect(h.subtitle).toContain('Documents')
  })

  it('leads with drafts, because a draft is what waits on the admin', () => {
    expect(libraryHeadline({ total: 7, drafts: 2 })).toEqual({
      title: '2 drafts in the library',
      accent: '2 drafts',
      subtitle:
        'Staff can read 5 of your 7 documents. A draft stays private to admins until you publish it.',
    })
    expect(libraryHeadline({ total: 3, drafts: 1 }).title).toBe('One draft in the library')
  })

  it('says staff can read nothing while nothing is published', () => {
    const h = libraryHeadline({ total: 2, drafts: 2 })
    expect(h.title).toBe('2 drafts in the library')
    expect(h.subtitle).toContain('staff cannot read anything')
    expect(h.subtitle).not.toMatch(/Staff can read \d/)
  })

  it('counts the documents once every one is published', () => {
    expect(libraryHeadline({ total: 7, drafts: 0 })).toEqual({
      title: '7 documents in the library',
      accent: '7 documents',
      subtitle: 'All of them are published. Staff can read them under Documents.',
    })
    const one = libraryHeadline({ total: 1, drafts: 0 })
    expect(one.title).toBe('One document in the library')
    expect(one.subtitle).toBe('It is published. Staff can read it under Documents.')
  })

  it('always says library, the word on the menu', () => {
    for (const input of [
      { total: 0, drafts: 0 },
      { total: 1, drafts: 1 },
      { total: 4, drafts: 1 },
      { total: 9, drafts: 0 },
    ]) {
      expect(libraryHeadline(input).title).toContain('library')
    }
  })

  it('lights only words that are in the title', () => {
    for (const total of [0, 1, 2, 12]) {
      for (const drafts of [0, 1, 2, total]) {
        const h = libraryHeadline({ total, drafts })
        if (h.accent) expect(h.title, `${total}/${drafts}`).toContain(h.accent)
      }
    }
  })

  it('does not trust a draft count larger than the total', () => {
    const h = libraryHeadline({ total: 2, drafts: 5 })
    expect(h.title).toBe('2 drafts in the library')
    expect(h.subtitle).not.toContain('-')
  })
})

describe('listTitle', () => {
  it('names what the rows under it are', () => {
    expect(listTitle({ category: '', q: '' })).toBe('Every document')
    expect(listTitle({ category: 'Printers', q: '' })).toBe('Printers')
    expect(listTitle({ category: '', q: 'vpn' })).toBe('Titles with “vpn”')
    expect(listTitle({ category: 'Network', q: ' vpn ' })).toBe(
      'Network, titles with “vpn”',
    )
  })
})

describe('row labels', () => {
  const NOW = Date.parse('2026-12-17T20:00:00Z')
  const ago = (ms: number) => new Date(NOW - ms).toISOString()
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR

  it('puts a document with no category under General, as readers see it', () => {
    expect(categoryLabel(null)).toBe('General')
    expect(categoryLabel('  ')).toBe('General')
    expect(categoryLabel('Printers')).toBe('Printers')
  })

  it('says who a document is for', () => {
    expect(audienceLabel([])).toBe('For everyone')
    expect(audienceLabel(['onsite', 'printers'])).toBe('For onsite, printers')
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

describe('documentsHeadline', () => {
  it('keeps the word on the staff menu', () => {
    expect(documentsHeadline({ count: 4, q: '' })).toEqual({
      title: 'Documents',
      accent: null,
      subtitle: 'Guides from your IT team.',
    })
  })

  it('says how many titles a search found', () => {
    expect(documentsHeadline({ count: 1, q: 'vpn' }).subtitle).toBe(
      'One title has “vpn” in it.',
    )
    expect(documentsHeadline({ count: 3, q: 'vpn' }).subtitle).toBe(
      '3 titles have “vpn” in them.',
    )
  })

  it('tells an empty search from an empty list', () => {
    expect(documentsHeadline({ count: 0, q: 'vpn' }).title).toBe('Nothing matches')
    expect(documentsHeadline({ count: 0, q: '' }).title).toBe('No documents yet')
  })

  it('never says tags, or hints that other documents exist', () => {
    for (const input of [
      { count: 0, q: '' },
      { count: 0, q: 'x' },
      { count: 1, q: 'x' },
      { count: 5, q: '' },
    ]) {
      const h = documentsHeadline(input)
      expect(`${h.title} ${h.subtitle}`).not.toMatch(/\btags?\b|hidden|locked|other documents/i)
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

  it('are all built from the glass kit, with the one main landmark it owns', () => {
    for (const ui of [adminUi, staffUi]) {
      expect(ui).toContain("from '../_shell/glass'".replace('../', ui === staffUi ? '../../' : '../'))
      expect(ui).not.toContain('id="main-content"')
    }
    for (const [name, source] of pages) {
      expect(source, name).not.toMatch(/<main|_overview\/ui|monitors\/ui|tickets\/ui/)
    }
  })

  it('call the admin side Library and the staff side Documents', () => {
    expect(read('src/app/dashboard/articles/page.tsx')).toContain("title: 'Library — Talvext'")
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
    expect(read('src/app/dashboard/help/articles/page.tsx')).toContain("a.status === 'published'")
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
    expect(adminUi).toContain('htmlFor="library-q"')
    expect(staffUi).toContain('htmlFor="documents-q"')
  })

  it('keep the field names the server action reads', () => {
    for (const name of ['title', 'category', 'audience', 'body', 'id', 'status']) {
      expect(adminUi).toContain(`name="${name}"`)
    }
  })
})
