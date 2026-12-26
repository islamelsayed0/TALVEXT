/**
 * The menu, as data. Pure and free of server or client imports, so the server
 * layout, the client sidebar, and the test all share one definition of what
 * each role sees.
 *
 * Admins get one item for every section, named in plain words: Systems for
 * the monitors, Outages for the incidents. Settings is the shell's own row,
 * and the AI assistant is the floating pill. Each item lights on its own
 * route and the pages under it, and nowhere else (the ruling of 2026-12-25 in
 * docs/DECISIONS.md, which takes back the four door menu).
 */
export type NavItem = {
  label: string
  href: string
  exact?: boolean
}

// Dashboard is exact: without it, every /dashboard/* path would light it up
// alongside the real section.
export const ADMIN_NAV: readonly NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', exact: true },
  { label: 'Systems', href: '/dashboard/monitors' },
  { label: 'Outages', href: '/dashboard/incidents' },
  { label: 'Tickets', href: '/dashboard/tickets' },
  { label: 'Documents', href: '/dashboard/articles' },
  { label: 'Inventory', href: '/dashboard/inventory' },
  { label: 'Cloud costs', href: '/dashboard/costs' },
  { label: 'Get support', href: '/dashboard/help' },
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

/** Whether a menu item is the one to light for this path. */
export function navItemOwns(item: NavItem, pathname: string): boolean {
  return isNavItemActive(item.href, pathname, item.exact)
}

/**
 * The numbers the admin menu can show beside an item. Each one counts what
 * the page behind that item would call the same thing, so the menu and the
 * page can never disagree.
 */
export type NavCounts = {
  /** Systems whose last check failed. */
  systemsDown: number
  /** Outages that have not ended. */
  openOutages: number
  /** Tickets nobody has picked up yet. */
  openTickets: number
  /** Inventory items at or below their minimum. */
  lowStock: number
}

export type NavCount = {
  count: number
  /** The count in words, for a screen reader and for the narrow rail, where
   * a bare number beside nothing would mean nothing: "2 down". */
  label: string
}

const COUNT_FOR: Record<
  string,
  { key: keyof NavCounts; words: string } | undefined
> = {
  '/dashboard/monitors': { key: 'systemsDown', words: 'down' },
  '/dashboard/incidents': { key: 'openOutages', words: 'open' },
  '/dashboard/tickets': { key: 'openTickets', words: 'open' },
  '/dashboard/inventory': { key: 'lowStock', words: 'running low' },
}

/**
 * The count to show beside a menu item, or null for none. A zero is not
 * shown: an item with nothing wrong behind it stays quiet. Members get no
 * counts at all, so the layout passes null for them.
 */
export function navCount(
  href: string,
  counts: NavCounts | null,
): NavCount | null {
  if (!counts) return null
  const entry = COUNT_FOR[href]
  if (!entry) return null
  const count = counts[entry.key]
  if (!Number.isFinite(count) || count <= 0) return null
  return { count, label: `${count} ${entry.words}` }
}
