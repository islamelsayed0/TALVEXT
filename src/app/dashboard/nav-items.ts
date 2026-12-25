/**
 * The menu, as data. Pure and free of server or client imports, so the server
 * layout, the client sidebar, and the test all share one definition of what
 * each role sees.
 *
 * Admins get four doors: Today, Computers, Library, and Settings. The first
 * three are here; Settings is the shell's own row, and the AI assistant is the
 * floating pill. The pages that used to have their own item are still there
 * and still reachable, they just live behind one of the four (the redesign
 * ruling in docs/DECISIONS.md, which also retires Billing's own menu item).
 *
 * `also` lists the other sections an item stands for, so the menu keeps one
 * item lit while an admin is on a page that no longer has an item of its own.
 */
export type NavItem = {
  label: string
  href: string
  exact?: boolean
  also?: readonly string[]
}

// Today is exact: without it, every /dashboard/* path would light Today up
// alongside the real section. Incidents and tickets are what Today lists, so
// it stays lit on them.
export const ADMIN_NAV: readonly NavItem[] = [
  {
    label: 'Today',
    href: '/dashboard',
    exact: true,
    also: ['/dashboard/incidents', '/dashboard/tickets'],
  },
  {
    label: 'Computers',
    href: '/dashboard/monitors',
    also: ['/dashboard/inventory', '/dashboard/costs'],
  },
  { label: 'Library', href: '/dashboard/articles' },
]

// Members never see Monitors, Incidents, Inventory, the admin Tickets queue,
// or org Settings. Home is the Help front door; My requests is their own
// tickets. Documents is the reading list, the same screen the Get Help door
// opens: the F15 rider puts what a member needs one click from anywhere, and
// two paths to the same place is intended. The label says Documents for both
// roles while the routes differ by role: admins land on management, members
// on reading.
// Home is exact so reading a document (a /dashboard/help subpath) lights
// Documents alone, not both.
export const MEMBER_NAV: readonly NavItem[] = [
  { label: 'Home', href: '/dashboard/help', exact: true },
  { label: 'My requests', href: '/dashboard/tickets' },
  { label: 'Documents', href: '/dashboard/help/articles' },
]

export function navFor(isAdmin: boolean): readonly NavItem[] {
  return isAdmin ? ADMIN_NAV : MEMBER_NAV
}

/** Whether a nav item owns the current path. Non exact items also match their
 * subtree, so a monitor detail keeps its section active. */
export function isNavItemActive(
  href: string,
  pathname: string,
  exact = false,
): boolean {
  if (exact) return pathname === href
  return pathname === href || pathname.startsWith(`${href}/`)
}

/** Whether a menu item is the one to light for this path: its own route, or
 * any section it stands for. */
export function navItemOwns(item: NavItem, pathname: string): boolean {
  if (isNavItemActive(item.href, pathname, item.exact)) return true
  return (item.also ?? []).some((href) => isNavItemActive(href, pathname))
}
