import { existsSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  ADMIN_NAV,
  MEMBER_NAV,
  isNavItemActive,
  navCount,
  navFor,
  navItemOwns,
  type NavCounts,
} from '../src/app/dashboard/nav-items'

// The menu is role aware: admins get one item per section, members get a
// three item Help nav. The redirect that enforces this lives in requireAdmin
// (org-viewer.ts) and runs against Clerk and the database, which CI cannot
// exercise; this suite tests the rule the UI reads, which is the part that
// can silently rot. It mirrors the tests/auth-routes.test.ts approach.

describe('role aware nav', () => {
  it('gives admins every section by name, with Settings as the shell row', () => {
    // The ruling of 2026-12-25 (docs/DECISIONS.md): the four door menu hid
    // where things were. Every section has its own item again, in plain
    // words, and the routes did not move.
    expect(navFor(true)).toBe(ADMIN_NAV)
    expect(ADMIN_NAV.map((i) => [i.label, i.href])).toEqual([
      ['Dashboard', '/dashboard'],
      ['Systems', '/dashboard/monitors'],
      ['Outages', '/dashboard/incidents'],
      ['Tickets', '/dashboard/tickets'],
      ['Documents', '/dashboard/articles'],
      ['Inventory', '/dashboard/inventory'],
      ['Cloud costs', '/dashboard/costs'],
      ['Get support', '/dashboard/help'],
    ])
  })

  it('does not give Billing or Settings a menu item', () => {
    // Settings is the shell's own row and Billing is a tab inside it, which
    // the settings tabs suite below pins.
    expect(ADMIN_NAV.some((i) => i.href.includes('billing'))).toBe(false)
    expect(ADMIN_NAV.some((i) => i.href.includes('settings'))).toBe(false)
  })

  it('writes no hyphens into a menu label', () => {
    for (const item of [...ADMIN_NAV, ...MEMBER_NAV]) {
      expect(item.label).not.toMatch(/-/)
    }
  })

  it('gives members Home, My requests, and Documents', () => {
    expect(navFor(false)).toBe(MEMBER_NAV)
    expect(MEMBER_NAV.map((i) => [i.label, i.href])).toEqual([
      ['Home', '/dashboard/help'],
      ['My requests', '/dashboard/tickets'],
      ['Documents', '/dashboard/help/articles'],
    ])
  })

  it('sends each role to its own documents surface', () => {
    // The F15 rider: admins manage at /dashboard/articles, members read at
    // /dashboard/help/articles, the same screen the Get Help door opens. The
    // label is Documents for both.
    expect(ADMIN_NAV.find((i) => i.label === 'Documents')!.href).toBe(
      '/dashboard/articles',
    )
    expect(MEMBER_NAV.find((i) => i.label === 'Documents')!.href).toBe(
      '/dashboard/help/articles',
    )
  })

  it('never offers a member an admin only route', () => {
    const memberHrefs = MEMBER_NAV.map((i) => i.href)
    for (const adminOnly of [
      '/dashboard',
      '/dashboard/monitors',
      '/dashboard/incidents',
      '/dashboard/articles',
      '/dashboard/inventory',
      '/dashboard/costs',
      '/dashboard/settings/api-keys',
    ]) {
      expect(memberHrefs).not.toContain(adminOnly)
    }
  })
})

describe('active nav item', () => {
  it('matches Dashboard only on the exact dashboard root', () => {
    expect(isNavItemActive('/dashboard', '/dashboard', true)).toBe(true)
    expect(isNavItemActive('/dashboard', '/dashboard/monitors', true)).toBe(false)
  })

  it('keeps a section active across its subtree', () => {
    expect(isNavItemActive('/dashboard/monitors', '/dashboard/monitors')).toBe(
      true,
    )
    expect(
      isNavItemActive('/dashboard/monitors', '/dashboard/monitors/abc123'),
    ).toBe(true)
  })

  it('does not light up on a sibling that merely shares a prefix', () => {
    expect(
      isNavItemActive('/dashboard/monitors', '/dashboard/monitors-archive'),
    ).toBe(false)
  })
})

describe('each admin item lights on its own pages and nowhere else', () => {
  const lit = (path: string) =>
    ADMIN_NAV.filter((i) => navItemOwns(i, path)).map((i) => i.label)

  it('lights exactly its own item on every admin page', () => {
    for (const [path, label] of [
      ['/dashboard', 'Dashboard'],
      ['/dashboard/monitors', 'Systems'],
      ['/dashboard/monitors/abc123', 'Systems'],
      ['/dashboard/monitors/new', 'Systems'],
      ['/dashboard/incidents', 'Outages'],
      ['/dashboard/incidents/abc123', 'Outages'],
      ['/dashboard/tickets', 'Tickets'],
      ['/dashboard/tickets/abc123', 'Tickets'],
      ['/dashboard/articles', 'Documents'],
      ['/dashboard/articles/abc123', 'Documents'],
      ['/dashboard/inventory', 'Inventory'],
      ['/dashboard/inventory/new', 'Inventory'],
      ['/dashboard/costs', 'Cloud costs'],
      ['/dashboard/costs/connect', 'Cloud costs'],
      ['/dashboard/costs/aws/connect', 'Cloud costs'],
      ['/dashboard/help', 'Get support'],
      ['/dashboard/help/ticket', 'Get support'],
      ['/dashboard/help/articles', 'Get support'],
    ] as const) {
      expect(lit(path), path).toEqual([label])
    }
  })

  it('no longer keeps Dashboard lit on the pages it links to', () => {
    // The four door menu kept its first item lit on incidents and tickets.
    // Each of those has its own item now, so the home must let go of them.
    const dashboard = ADMIN_NAV[0]
    expect(navItemOwns(dashboard, '/dashboard/incidents')).toBe(false)
    expect(navItemOwns(dashboard, '/dashboard/tickets/abc123')).toBe(false)
  })

  it('lights nothing on Settings or the chat page', () => {
    // Settings is the shell's own row, and the chat page is the assistant's.
    expect(lit('/dashboard/settings/billing')).toEqual([])
    expect(lit('/dashboard/chat')).toEqual([])
  })

  it('has no item that stands for another section', () => {
    // The `also` list is gone with the four doors. An item that owned more
    // than its own subtree would bring back two things lit at once.
    for (const item of [...ADMIN_NAV, ...MEMBER_NAV]) {
      expect(Object.keys(item).sort()).toEqual(
        item.exact ? ['exact', 'href', 'label'] : ['href', 'label'],
      )
    }
  })
})

describe('the counts beside the admin menu', () => {
  const counts: NavCounts = {
    systemsDown: 2,
    openOutages: 1,
    openTickets: 4,
    lowStock: 3,
  }

  it('says each count in words, not as a bare number', () => {
    expect(navCount('/dashboard/monitors', counts)).toEqual({
      count: 2,
      label: '2 down',
    })
    expect(navCount('/dashboard/incidents', counts)).toEqual({
      count: 1,
      label: '1 open',
    })
    expect(navCount('/dashboard/tickets', counts)).toEqual({
      count: 4,
      label: '4 open',
    })
    expect(navCount('/dashboard/inventory', counts)).toEqual({
      count: 3,
      label: '3 running low',
    })
  })

  it('shows nothing for a zero', () => {
    const quiet: NavCounts = {
      systemsDown: 0,
      openOutages: 0,
      openTickets: 0,
      lowStock: 0,
    }
    for (const item of ADMIN_NAV) {
      expect(navCount(item.href, quiet), item.label).toBeNull()
    }
  })

  it('counts only the four sections that can need somebody', () => {
    const counted = ADMIN_NAV.filter((i) => navCount(i.href, counts)).map(
      (i) => i.label,
    )
    expect(counted).toEqual(['Systems', 'Outages', 'Tickets', 'Inventory'])
  })

  it('gives a member no counts at all', () => {
    // The layout passes null for a member. My requests shares the tickets
    // route with the admin queue, and must not pick up the admin count.
    for (const item of MEMBER_NAV) {
      expect(navCount(item.href, null)).toBeNull()
    }
  })

  it('writes no hyphens into a count label', () => {
    for (const item of ADMIN_NAV) {
      expect(navCount(item.href, counts)?.label ?? '').not.toMatch(/-/)
    }
  })
})

describe('the Computers tab strip is gone', () => {
  // Systems, Inventory and Cloud costs each have a menu item again, so the
  // strip that used to move between them would be a second menu. These read
  // the tree because a leftover import would bring it back without failing
  // anything else.
  it('has no tab strip module left', () => {
    expect(existsSync('src/app/dashboard/computers-nav.tsx')).toBe(false)
    expect(existsSync('src/app/dashboard/computers-tabs.ts')).toBe(false)
  })

  it('is not rendered by the pages that carried it', () => {
    for (const file of [
      'src/app/dashboard/monitors/page.tsx',
      'src/app/dashboard/inventory/page.tsx',
      'src/app/dashboard/_costs/ui.tsx',
    ]) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/ComputersNav/)
    }
  })
})

describe('page names match the menu', () => {
  it('calls the monitors list Systems and the incidents list Outages', () => {
    // The tab title is the page's; the h1 is drawn by the screen beside it,
    // through the shared head, which renders its title as the one h1.
    const monitors = readFileSync('src/app/dashboard/monitors/page.tsx', 'utf8')
    expect(monitors).toContain("title: 'Systems — Talvext'")
    expect(monitors).toContain('<SystemsScreen')
    expect(readFileSync('src/app/dashboard/monitors/ui.tsx', 'utf8')).toMatch(
      /<ScreenHead\s+title="Systems"/,
    )
    const incidents = readFileSync(
      'src/app/dashboard/incidents/page.tsx',
      'utf8',
    )
    expect(incidents).toContain("title: 'Outages — Talvext'")
    expect(incidents).toContain('<OutagesScreen')
    expect(readFileSync('src/app/dashboard/incidents/ui.tsx', 'utf8')).toMatch(
      /<ScreenHead\s+title="Outages"/,
    )
    expect(readFileSync('src/app/dashboard/_shell/table.tsx', 'utf8')).toMatch(
      /<h1[^>]*>\s*\{title\}\s*<\/h1>/,
    )
  })
})

describe('settings tabs', () => {
  it('pins the tab set and order, billing included (F13 PR 2)', async () => {
    const { SETTINGS_TABS } = await import('../src/app/dashboard/settings/tabs')
    expect(SETTINGS_TABS).toEqual([
      { href: '/dashboard/settings/api-keys', label: 'AI providers' },
      { href: '/dashboard/settings/notifications', label: 'Notifications' },
      { href: '/dashboard/settings/status-page', label: 'Status page' },
      { href: '/dashboard/settings/members', label: 'Members' },
      { href: '/dashboard/settings/billing', label: 'Billing' },
      { href: '/dashboard/settings/usage', label: 'Usage' },
      { href: '/dashboard/settings/audit', label: 'Audit' },
    ])
  })
})
