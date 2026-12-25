import { describe, expect, it } from 'vitest'

import {
  ADMIN_NAV,
  MEMBER_NAV,
  isNavItemActive,
  navFor,
  navItemOwns,
} from '../src/app/dashboard/nav-items'

// The redesign makes the header nav role aware: admins get the operations nav,
// members get a two item Help nav. The redirect that enforces this lives in
// requireAdmin (org-viewer.ts) and runs against Clerk and the database, which
// CI cannot exercise; this suite tests the rule the UI reads, which is the part
// that can silently rot. It mirrors the tests/auth-routes.test.ts approach.

describe('role aware nav', () => {
  it('gives admins three doors here, with Settings as the fourth', () => {
    // The redesign: Today, Computers, Library, and the shell's own Settings
    // row. Every page that lost its menu item is still reachable behind one
    // of them (docs/DECISIONS.md).
    expect(navFor(true)).toBe(ADMIN_NAV)
    expect(ADMIN_NAV.map((i) => i.label)).toEqual([
      'Today',
      'Computers',
      'Library',
    ])
    expect(ADMIN_NAV.map((i) => i.href)).toEqual([
      '/dashboard',
      '/dashboard/monitors',
      '/dashboard/articles',
    ])
  })

  it('no longer gives Billing its own menu item', () => {
    // Reverses the F13 follow up ruling. Billing is still a Settings tab,
    // which the settings tabs suite below pins.
    expect(ADMIN_NAV.some((i) => i.href.includes('billing'))).toBe(false)
  })

  it('gives members Home, My requests, and Documents', () => {
    expect(navFor(false)).toBe(MEMBER_NAV)
    expect(MEMBER_NAV.map((i) => i.label)).toEqual([
      'Home',
      'My requests',
      'Documents',
    ])
  })

  it('sends each role to its own documents surface', () => {
    // The F15 rider, relabeled for admins: they manage at /dashboard/articles
    // under Library; members read at /dashboard/help/articles under
    // Documents, the same screen the Get Help door opens.
    expect(ADMIN_NAV.find((i) => i.label === 'Library')!.href).toBe(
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
  it('matches Today only on the exact dashboard root', () => {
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

describe('a menu item stands for the pages behind it', () => {
  const today = ADMIN_NAV.find((i) => i.label === 'Today')!
  const computers = ADMIN_NAV.find((i) => i.label === 'Computers')!
  const library = ADMIN_NAV.find((i) => i.label === 'Library')!

  it('keeps Today lit on incidents and tickets, which Today lists', () => {
    expect(navItemOwns(today, '/dashboard')).toBe(true)
    expect(navItemOwns(today, '/dashboard/incidents')).toBe(true)
    expect(navItemOwns(today, '/dashboard/incidents/abc123')).toBe(true)
    expect(navItemOwns(today, '/dashboard/tickets/abc123')).toBe(true)
  })

  it('keeps Computers lit on monitors, inventory and cloud costs', () => {
    expect(navItemOwns(computers, '/dashboard/monitors/abc123')).toBe(true)
    expect(navItemOwns(computers, '/dashboard/inventory')).toBe(true)
    expect(navItemOwns(computers, '/dashboard/inventory/new')).toBe(true)
    expect(navItemOwns(computers, '/dashboard/costs')).toBe(true)
    expect(navItemOwns(computers, '/dashboard/costs/connect')).toBe(true)
  })

  it('lights exactly one item on every admin page', () => {
    for (const path of [
      '/dashboard',
      '/dashboard/incidents',
      '/dashboard/tickets',
      '/dashboard/monitors',
      '/dashboard/inventory',
      '/dashboard/costs',
      '/dashboard/costs/connect',
      '/dashboard/articles',
      '/dashboard/articles/abc123',
    ]) {
      const lit = ADMIN_NAV.filter((i) => navItemOwns(i, path))
      expect(lit, path).toHaveLength(1)
    }
    // Settings is the shell's own row, so no menu item claims it.
    expect(
      ADMIN_NAV.filter((i) => navItemOwns(i, '/dashboard/settings/billing')),
    ).toHaveLength(0)
    expect(navItemOwns(library, '/dashboard/help/articles')).toBe(false)
  })

  it('leaves the member menu to its own routes', () => {
    for (const item of MEMBER_NAV) {
      expect(item.also).toBeUndefined()
    }
  })
})

describe('computers tabs', () => {
  it('pins the three pages behind Computers, in order', async () => {
    const { COMPUTERS_TABS } = await import(
      '../src/app/dashboard/computers-tabs'
    )
    expect(COMPUTERS_TABS).toEqual([
      { href: '/dashboard/monitors', label: 'Monitors' },
      { href: '/dashboard/inventory', label: 'Inventory' },
      { href: '/dashboard/costs', label: 'Cloud costs' },
    ])
    // Every tab is a page the Computers item stays lit on.
    const computers = ADMIN_NAV.find((i) => i.label === 'Computers')!
    for (const tab of COMPUTERS_TABS) {
      expect(navItemOwns(computers, tab.href)).toBe(true)
    }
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
