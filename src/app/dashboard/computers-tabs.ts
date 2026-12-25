/**
 * The pages behind the Computers menu item, in render order. A plain
 * module apart from the client component that renders them (the
 * settings/tabs.ts pattern), so tests/dashboard-nav.test.ts can pin the set
 * without importing client code.
 */
export const COMPUTERS_TABS = [
  { href: '/dashboard/monitors', label: 'Monitors' },
  { href: '/dashboard/inventory', label: 'Inventory' },
  { href: '/dashboard/costs', label: 'Cloud costs' },
]
