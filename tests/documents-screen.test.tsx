import { readFileSync } from 'node:fs'

import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import {
  buildFolders,
  filterSentence,
  librarySentence,
  OPEN_FOLDERS_UNTIL,
} from '@/app/dashboard/articles/lib'
import { LibraryScreen } from '@/app/dashboard/articles/ui'
import {
  documentsSentence,
  publishedOnly,
  searchSentence,
} from '@/app/dashboard/help/articles/lib'
import { DocumentsScreen } from '@/app/dashboard/help/articles/ui'
import { groupArticlesByCategory } from '@/lib/db/articles'
import type { Article } from '@/lib/db/types'

// Documents as a file organizer: the list an admin manages and the list
// staff read, rendered the way the pages render them, with no Clerk and no
// database. A folder is a category, the one grouping the data has.

const NOW = Date.parse('2026-12-27T15:00:00Z')
const DAY = 24 * 60 * 60 * 1000

const article = (over: Partial<Article> & Pick<Article, 'id' | 'title'>): Article => ({
  org_id: 'org',
  body: 'Words.',
  category: null,
  audience_tags: [],
  status: 'published',
  created_by: 'user_1',
  created_at: '2026-11-01T10:00:00Z',
  updated_at: new Date(NOW - 3 * DAY).toISOString(),
  published_at: '2026-11-02T10:00:00Z',
  ...over,
})

const ARTICLES = [
  article({ id: 'p1', title: 'How to reconnect a printer', category: 'Printers' }),
  article({
    id: 'p2',
    title: 'Restarting the print server',
    category: 'Printers',
    status: 'draft',
    audience_tags: ['onsite'],
    updated_at: new Date(NOW - 5 * 60 * 60 * 1000).toISOString(),
    published_at: null,
  }),
  article({ id: 'n1', title: 'What to do when the WiFi drops', category: 'Network' }),
  article({ id: 'g1', title: 'Who to call after hours' }),
]

const adminScreen = (input: { articles?: Article[]; all?: Article[]; category?: string; q?: string } = {}) => {
  const all = input.all ?? ARTICLES
  const articles = input.articles ?? all
  const category = input.category ?? ''
  const q = input.q ?? ''
  return renderToStaticMarkup(
    <LibraryScreen
      sentence={librarySentence({
        total: all.length,
        drafts: all.filter((a) => a.status === 'draft').length,
      })}
      folders={buildFolders(groupArticlesByCategory(articles), {
        nowMs: NOW,
        narrowed: category !== '' || q !== '',
        manage: true,
      })}
      total={all.length}
      category={category}
      q={q}
      narrowed={filterSentence({ category, q, shown: articles.length })}
    />,
  )
}

const staffScreen = (input: { articles?: Article[]; q?: string } = {}) => {
  // What the page passes: the rows the database let this reader have, put
  // through the page's own published only filter. Nothing here stands in for
  // the database: who may read which row is proved in tests/isolation.
  const articles = publishedOnly(input.articles ?? ARTICLES)
  const q = input.q ?? ''
  return renderToStaticMarkup(
    <DocumentsScreen
      sentence={documentsSentence({ count: articles.length, q })}
      folders={buildFolders(groupArticlesByCategory(articles), {
        nowMs: NOW,
        narrowed: q !== '',
        manage: false,
      })}
      q={q}
      found={searchSentence({ count: articles.length, q })}
    />,
  )
}

const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
/** Each folder's markup, in order. */
const foldersOf = (html: string) => html.match(/<details.*?<\/details>/g) ?? []
const summaryOf = (folder: string) => text(folder.match(/<summary.*?<\/summary>/)?.[0] ?? '').trim()

describe('the admin list of documents', () => {
  const html = adminScreen()
  const folders = foldersOf(html)

  it('has one h1, one main landmark, and says what the documents are for', () => {
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Documents<\/h1>/)
    expect(html.match(/<main id="main-content"/g)).toHaveLength(1)
    expect(html).toContain(
      'Staff can read the published ones, and the assistant answers from them when it is set up. 1 of 4 is a draft.',
    )
  })

  it('makes one folder per category, General last, each a native details element', () => {
    expect(folders.map(summaryOf)).toEqual([
      'Network 1 document Updated 3 days ago',
      'Printers 2 documents, 1 draft Updated 5 hours ago',
      'General 1 document Updated 3 days ago',
    ])
    // Open or closed is said by the element itself, not by the chevron
    // alone, and the icons are decoration.
    for (const folder of folders) {
      expect(folder).toMatch(/^<details[^>]*><summary/)
      for (const svg of folder.match(/<svg[^>]*>/g) ?? []) expect(svg).toContain('aria-hidden="true"')
    }
  })

  it('lists a folder’s documents under it, each name the link to its edit page', () => {
    const printers = folders[1]
    expect(printers).toMatch(
      /<a[^>]*href="\/dashboard\/articles\/p1\/edit"[^>]*>How to reconnect a printer<\/a>/,
    )
    expect(printers).toMatch(
      /<a[^>]*href="\/dashboard\/articles\/p2\/edit"[^>]*>Restarting the print server<\/a>/,
    )
    expect(printers).not.toContain('WiFi')
    expect(html.match(/\/edit"/g)).toHaveLength(4)
  })

  it('says each state as a word with its own shape, and who a document is for', () => {
    const row = (id: string) =>
      html.match(new RegExp(`<li[^>]*>(?:(?!</li>).)*articles/${id}/edit.*?</li>`))?.[0] ?? ''
    expect(text(row('p1'))).toContain('For everyone')
    expect(text(row('p1'))).toContain('Published')
    expect(row('p1')).toContain('bg-status-up')
    expect(text(row('p2'))).toContain('Only for: onsite')
    expect(text(row('p2'))).not.toContain('For onsite')
    expect(text(row('p2'))).toContain('Draft')
    // The ring, where published is the filled circle.
    expect(row('p2')).toContain('border-current')
    expect(row('p1')).not.toContain('border-current')
    expect(text(row('p2'))).toContain('Updated 5 hours ago')
  })

  it('keeps the actions and the notes about drafts', () => {
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/articles\/new"[^>]*>New document<\/a>/)
    expect(html.match(/pill-primary/g)).toHaveLength(1)
    // The one primary action stands alone in the head; the way to the staff
    // list is a link in the line under the folders, underlined.
    const staffLink = html.match(/<a[^>]*href="\/dashboard\/help\/articles"[^>]*>See what staff see<\/a>/)?.[0] ?? ''
    expect(staffLink).toMatch(/class="[^"]*\bunderline\b/)
    expect(text(html)).toContain(
      'A draft is not used in answers until you publish it. Only admins can see it until then.',
    )
  })

  it('searches titles on the same page, with a labelled field that fits its placeholder', () => {
    const form = html.match(/<form.*?<\/form>/)?.[0] ?? ''
    expect(form).toMatch(/<form[^>]*role="search"[^>]*action="\/dashboard\/articles"/)
    expect(form).toContain('<label for="library-q" class="sr-only">Search titles</label>')
    const field = form.match(/<input[^>]*id="library-q"[^>]*>/)?.[0] ?? ''
    expect(field).toContain('type="text"')
    expect(field).toContain('name="q"')
    expect(field).toContain('placeholder="Search titles"')
    expect(form).toMatch(/<span aria-hidden="true" class="[^"]*whitespace-nowrap[^"]*">Search titles<\/span>/)
    expect(form).toMatch(/<button type="submit"[^>]*>Search<\/button>/)
  })

  it('draws nothing the data does not have', () => {
    // No departments or teams, no tabs, no second heading, no global search.
    expect(html).not.toMatch(/<nav|<h2|<table|Department|IT team|Attorneys/)
    expect(html.match(/<form/g)).toHaveLength(1)
  })
})

describe('one name, one folder', () => {
  // A document filed under a category somebody named General, and one with
  // no category at all, which the screen also calls General.
  const both = [
    article({ id: 'x1', title: 'Who to call after hours' }),
    article({ id: 'x2', title: 'Building access', category: 'General' }),
    article({ id: 'x3', title: 'Old phone list', category: 'General', status: 'draft' }),
    article({ id: 'n1', title: 'What to do when the WiFi drops', category: 'Network' }),
  ]

  it('puts both in a single General folder, last, with its documents in order', () => {
    const folders = buildFolders(groupArticlesByCategory(both), {
      nowMs: NOW,
      narrowed: false,
      manage: true,
    })
    expect(folders.map((f) => f.name)).toEqual(['Network', 'General'])
    expect(new Set(folders.map((f) => f.name)).size).toBe(folders.length)
    const general = folders[1]
    expect(general.count).toBe('3 documents, 1 draft')
    expect(general.rows.map((r) => r.title)).toEqual([
      'Building access',
      'Old phone list',
      'Who to call after hours',
    ])
  })

  it('draws that folder once, with no two list items under the same key', () => {
    const complaints = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const html = adminScreen({ all: both })
      expect(foldersOf(html).map(summaryOf)).toEqual([
        'Network 1 document Updated 3 days ago',
        'General 3 documents, 1 draft Updated 3 days ago',
      ])
      expect(html.match(/aria-label="Documents in General"/g)).toHaveLength(1)
      expect(complaints.mock.calls.flat().join(' ')).not.toMatch(/same key/)
      // And for staff, who are given only the published two.
      expect(foldersOf(staffScreen({ articles: both })).map(summaryOf)).toEqual([
        'Network 1 document Updated 3 days ago',
        'General 2 documents Updated 3 days ago',
      ])
    } finally {
      complaints.mockRestore()
    }
  })
})

describe('which folders start open', () => {
  const many = (n: number, category: string, over: Partial<Article> = {}) =>
    Array.from({ length: n }, (_, i) =>
      article({ id: `${category}-${i}`, title: `${category} guide ${i}`, category, ...over }),
    )
  const openNames = (
    articles: Article[],
    options: { narrowed: boolean; manage: boolean },
  ) =>
    buildFolders(groupArticlesByCategory(articles), { nowMs: NOW, ...options })
      .filter((f) => f.open)
      .map((f) => f.name)

  it('opens every folder while there are few documents', () => {
    const few = [...many(OPEN_FOLDERS_UNTIL - 2, 'Network'), ...many(2, 'Printers')]
    expect(openNames(few, { narrowed: false, manage: true })).toEqual(['Network', 'Printers'])
    expect(foldersOf(adminScreen()).every((f) => f.startsWith('<details open=""'))).toBe(true)
  })

  it('starts closed past that, except for an admin where a draft is waiting', () => {
    const lots = [
      ...many(OPEN_FOLDERS_UNTIL, 'Network'),
      ...many(2, 'Printers'),
      article({ id: 'd', title: 'Half written', category: 'Printers', status: 'draft' }),
    ]
    expect(openNames(lots, { narrowed: false, manage: true })).toEqual(['Printers'])
    // Staff are never handed a draft, and nothing opens on its account.
    const published = lots.filter((a) => a.status === 'published')
    expect(openNames(published, { narrowed: false, manage: false })).toEqual([])
    const html = staffScreen({ articles: lots })
    expect(foldersOf(html)).toHaveLength(2)
    expect(html).not.toContain('<details open')
    // Closed, a folder still says what is in it.
    expect(foldersOf(html).map(summaryOf)[0]).toBe(
      `Network ${OPEN_FOLDERS_UNTIL} documents Updated 3 days ago`,
    )
  })

  it('opens everything a search or a single category found', () => {
    const lots = [...many(OPEN_FOLDERS_UNTIL, 'Network'), ...many(3, 'Printers')]
    expect(openNames(lots, { narrowed: true, manage: false })).toEqual(['Network', 'Printers'])
  })
})

describe('the admin list, narrowed and empty', () => {
  it('says what a search found, keeps the whole count above it, and offers the way back', () => {
    const html = adminScreen({ articles: [ARTICLES[0], ARTICLES[1]], category: 'Printers', q: 'print' })
    expect(html).toContain('1 of 4 is a draft.')
    expect(text(html)).toContain('2 titles in Printers have “print” in them. Show every document')
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/articles"[^>]*>Show every document<\/a>/)
    // The category stays in force when the search is sent again.
    expect(html).toContain('<input type="hidden" name="category" value="Printers"/>')
    expect(foldersOf(html)).toHaveLength(1)
  })

  it('shows only the folders a search found something in, every one of them open', () => {
    // The folders are the categories, so a search is already sorted by them:
    // a folder with no match is simply not there.
    const html = adminScreen({ articles: [ARTICLES[0], ARTICLES[1], ARTICLES[3]], q: 'er' })
    const folders = foldersOf(html)
    expect(folders.map(summaryOf)).toEqual([
      'Printers 2 documents, 1 draft Updated 5 hours ago',
      'General 1 document Updated 3 days ago',
    ])
    expect(text(html)).not.toContain('Network')
    expect(folders.every((f) => f.startsWith('<details open=""'))).toBe(true)
    // No second row of category choices beside them.
    expect(html).not.toContain('<nav')
  })

  it('still honors an old link to a single category, and offers the way back', () => {
    const html = adminScreen({ articles: [ARTICLES[0], ARTICLES[1]], category: 'Printers' })
    expect(foldersOf(html).map(summaryOf)).toEqual([
      'Printers 2 documents, 1 draft Updated 5 hours ago',
    ])
    expect(text(html)).toContain('Showing only Printers. Show every document')
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/articles"[^>]*>Show every document<\/a>/)
    // A search from here stays inside the category.
    expect(html).toContain('<input type="hidden" name="category" value="Printers"/>')
    // The page still reads the parameter and narrows by it at the database.
    const page = readFileSync('src/app/dashboard/articles/page.tsx', 'utf8')
    expect(page).toContain('asString(sp.category)')
    expect(page).toContain('category: category || undefined')
  })

  it('says nothing matches without drawing an empty panel', () => {
    const html = adminScreen({ articles: [], q: 'zebra' })
    expect(text(html)).toContain('No document matches. Show every document')
    expect(html).not.toContain('<details')
    expect(html).toContain('<form')
  })

  it('says what the screen is for and offers the one action, with no documents', () => {
    const html = adminScreen({ all: [] })
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('No documents yet.')
    expect(html).toContain('A document starts as a draft')
    // Reading and answers both wait for publishing, and the assistant is
    // promised only where there is one.
    expect(text(html)).toContain(
      'Once you publish it, your staff can read it under Documents, and the assistant answers from it when it is set up.',
    )
    expect(text(html)).not.toContain('The assistant answers from it too.')
    expect(html.match(/href="\/dashboard\/articles\/new"/g)).toHaveLength(1)
    expect(html).toContain('Write a document')
    expect(html).toContain('See what staff see')
    expect(html).not.toMatch(/<form|<details|A draft is not used/)
  })
})

describe('the list staff read', () => {
  const html = staffScreen()
  const folders = foldersOf(html)

  it('is the same organizer under the same page name', () => {
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toMatch(/<h1[^>]*>Documents<\/h1>/)
    expect(html).toContain('Guides from your IT team.')
    expect(folders.map(summaryOf)).toEqual([
      'Network 1 document Updated 3 days ago',
      'Printers 1 document Updated 3 days ago',
      'General 1 document Updated 3 days ago',
    ])
  })

  it('starts on the same left edge as every other screen, with its reading width inside', () => {
    const main = /<main id="main-content" class="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(main.split(' ')).toContain('max-w-[1184px]')
    expect(main).not.toContain('max-w-[980px]')
    expect(html).toMatch(/<main[^>]*><div class="max-w-\[980px\]">/)
    // The admin list uses the whole column.
    expect(adminScreen()).toMatch(/<main id="main-content" class="[^"]*max-w-\[1184px\]/)
  })

  it('leads each title to the reader, never to the edit page', () => {
    expect(html).toMatch(
      /<a[^>]*href="\/dashboard\/help\/articles\/p1"[^>]*>How to reconnect a printer<\/a>/,
    )
    expect(html).not.toContain('/edit')
    expect(html).not.toContain('/dashboard/articles')
  })

  it('draws no state, no audience, no management, and no word about anything left out', () => {
    // What the screen adds of its own to the rows it is given. Which rows
    // those are is not decided here: see publishedOnly below for drafts, and
    // tests/isolation for what the database lets a member read at all.
    const words = text(html)
    expect(words).not.toMatch(/Draft|Published|For everyone|Only for|onsite|New document/)
    expect(words).not.toMatch(/\btags?\b|hidden|locked|other documents/i)
    expect(html).not.toContain('text-status-')
    // A count is only ever of the rows it was given.
    expect(words).toContain('Printers 1 document')
  })

  it('keeps the way to ask for help and the way home', () => {
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/help\/ticket"[^>]*>Send a request<\/a>/)
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/help"[^>]*>Back to home<\/a>/)
    // A link in a sentence is underlined, not just tinted.
    for (const a of html.match(/<a[^>]*href="\/dashboard\/help(\/ticket)?"[^>]*>/g) ?? []) {
      expect(a).toMatch(/class="[^"]*\bunderline\b/)
    }
  })

  it('searches the same page and says what it found', () => {
    const found = staffScreen({ articles: [ARTICLES[0]], q: 'printer' })
    expect(found).toMatch(/<form[^>]*role="search"[^>]*action="\/dashboard\/help\/articles"/)
    expect(found).toContain('<label for="documents-q" class="sr-only">Search documents</label>')
    expect(text(found)).toContain('One title has “printer” in it. Show every document')
    expect(found).toMatch(/<a[^>]*href="\/dashboard\/help\/articles"[^>]*>Show every document<\/a>/)
  })

  it('searches only what is published, and shows only the folders with a match', () => {
    const found = staffScreen({ articles: [ARTICLES[0], ARTICLES[1]], q: 'print' })
    expect(foldersOf(found).map(summaryOf)).toEqual(['Printers 1 document Updated 3 days ago'])
    expect(text(found)).toContain('One title has “print” in it.')
  })

  it('tells an empty search from an empty list', () => {
    const none = staffScreen({ articles: [] })
    expect(none).toContain('No documents yet.')
    expect(none).not.toMatch(/<form|<details/)
    expect(none).toContain('Send a request')

    const missed = staffScreen({ articles: [], q: 'zebra' })
    expect(text(missed)).toContain('No document has “zebra” in its title. Try other words.')
    expect(missed).toContain('<form')
    expect(missed).not.toContain('No documents yet.')
  })
})

describe('publishedOnly, the filter between the database and the reading list', () => {
  // An admin who opens the reading list is sent their drafts by the
  // database, because an admin may read them. This filter is what keeps the
  // reading list to what staff get, so it is tested with a draft in its
  // input. It is not the tenant or audience boundary: that is row level
  // security, proved against a real database in tests/isolation.
  it('drops every draft and keeps every published document, in order', () => {
    expect(ARTICLES.some((a) => a.status === 'draft')).toBe(true)
    expect(publishedOnly(ARTICLES).map((a) => a.id)).toEqual(['p1', 'n1', 'g1'])
    expect(publishedOnly([ARTICLES[1]])).toEqual([])
    expect(publishedOnly([])).toEqual([])
  })

  it('treats any state it does not know as not published', () => {
    const odd = { ...ARTICLES[0], id: 'odd', status: 'archived' } as Article
    expect(publishedOnly([odd, ARTICLES[0]]).map((a) => a.id)).toEqual(['p1'])
  })

  it('keeps a draft handed to the page off the reading list and out of its counts', () => {
    const html = staffScreen({ articles: ARTICLES })
    expect(html).not.toContain('Restarting the print server')
    expect(text(html)).toContain('Printers 1 document')
  })

  it('is what both pages that count or list readable documents use', () => {
    const list = readFileSync('src/app/dashboard/help/articles/page.tsx', 'utf8')
    expect(list).toMatch(/publishedOnly\(\s*await listArticles\(/)
    expect(list).not.toMatch(/status === 'published'/)
    const home = readFileSync('src/app/dashboard/help/page.tsx', 'utf8')
    expect(home).toContain('publishedOnly(articles)')
    expect(home).not.toMatch(/status === 'published'/)
  })
})
