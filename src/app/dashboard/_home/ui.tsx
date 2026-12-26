import Link from 'next/link'

import { StatusText } from '@/components/status-mark'

import {
  moreLowSentence,
  type AttentionRow,
  type AttentionTab,
  type CloudOverview,
  type LowStock,
  type StripCell,
} from './lib'

/**
 * The dashboard home, as the IT person sees it. Deliberately plain: the page
 * background, small type, one row of counts, and real tables with column
 * headers. No panes, no large numbers in boxes, nothing decorative.
 *
 * Presentation only. Every word and number arrives already decided by
 * ./lib.ts, so this file is layout and the page is data fetching. All server
 * rendered. Every status pairs a shape, a word and a color through
 * StatusText, so no state is carried by color alone.
 */

// Table cells. The alignment and the vertical padding are kept out of the
// shared part, so a variant never sets one property twice.
const HEAD =
  'border-b border-white/8 px-3 py-[9px] first:pl-[18px] last:pr-[18px] max-[359px]:px-2 max-[359px]:first:pl-3 max-[359px]:last:pr-3 text-[12.5px] font-medium whitespace-nowrap text-muted-foreground'
const TH = `${HEAD} text-left`
const TH_NUM = `${HEAD} text-right`
const CELL = 'border-b border-white/8 px-3 align-middle first:pl-[18px] last:pr-[18px] max-[359px]:px-2 max-[359px]:first:pl-3 max-[359px]:last:pr-3'
const TD = `${CELL} py-2.5`
const TD_NUM = `${TD} text-right whitespace-nowrap tabular-nums`
/** The one cell of a table with nothing to list. */
const TD_EMPTY = `${CELL} text-secondary-foreground`
const H2 = 'text-[15px] font-semibold text-foreground'
/** The link to the full page, beside a section's title. Underlined, so it is
 * not a link by color alone. */
// The one primary action. Not the shared primaryButton: that carries a 12px
// radius in the utilities layer, which beat the pill and drew a rectangle.
const PILL =
  'pill-primary inline-flex items-center justify-center px-[18px] py-2.5 text-sm font-semibold text-primary-foreground max-lg:min-h-11'

const MORE =
  // The padding and its negative margin give a thumb 44px without moving a line.
  'text-[13px] text-secondary-foreground underline underline-offset-[3px] hover:text-foreground max-lg:-my-3 max-lg:inline-block max-lg:py-3 max-lg:leading-5'

/**
 * The count strip. One bordered row; the cells are told apart by hairlines.
 * Each cell draws a line above and to its left, and the grid is pulled up and
 * left by that one pixel under a clipping frame, so only the lines between
 * cells show, however the cells wrap on a narrow screen.
 *
 * Four cells wrap two by two. A fifth would leave a hole at the end of the
 * last row, so there the last cell takes the rest of its row.
 */
function Strip({ cells }: { cells: StripCell[] }) {
  const five = cells.length > 4
  const columns = five
    ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-5'
    : 'grid-cols-2 lg:grid-cols-4'
  return (
    <nav
      aria-label="Counts"
      className="glass-panel mt-5"
    >
      <ul className={`-mt-px -ml-px grid ${columns}`}>
        {cells.map((cell) => (
          <li
            key={cell.key}
            className={`border-t border-l border-white/8 ${
              five ? 'last:col-span-2 xl:last:col-span-1' : ''
            }`}
          >
            <Link
              href={cell.href}
              className="block h-full px-4 py-3 -outline-offset-3 transition-colors duration-150 hover:bg-white/5"
            >
              <span className="block text-[12.5px] text-muted-foreground">
                {cell.label}
              </span>
              <span className="text-[20px] leading-[1.35] font-semibold tracking-[-0.01em] text-foreground tabular-nums">
                {cell.value}
              </span>
              {/* The space keeps the link's name readable: "2 of 9", not "2of 9". */}
              {cell.note ? (
                <>
                  {' '}
                  <span className="ml-1 text-[13px] text-secondary-foreground">
                    {cell.note}
                  </span>
                </>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}

function Tabs({ tabs }: { tabs: AttentionTab[] }) {
  return (
    <nav
      aria-label="Filter what needs your attention"
      className="glass-seg mt-3 inline-flex max-w-full gap-0.5 p-[3px]"
    >
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.current ? 'true' : undefined}
          className={`inline-flex items-center gap-1 px-[13px] py-[5px] text-[13.5px] font-medium whitespace-nowrap transition-colors duration-150 max-lg:min-h-11 max-lg:px-4 max-[359px]:px-3 ${
            tab.current
              ? 'text-foreground'
              : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {tab.label} <span className="tabular-nums">{tab.count}</span>
        </Link>
      ))}
    </nav>
  )
}

function AttentionTable({
  rows,
  emptyText,
}: {
  rows: AttentionRow[]
  emptyText: string
}) {
  return (
    <div className="glass-panel mt-3 overflow-x-auto">
      <table
        aria-labelledby="attention-title"
        className="w-full border-collapse text-[14px]"
      >
        <thead>
          <tr>
            <th scope="col" className={TH}>
              Status
            </th>
            <th scope="col" className={`${TH} w-[44%]`}>
              What
            </th>
            <th scope="col" className={`${TH} max-lg:hidden`}>
              Type
            </th>
            <th scope="col" className={`${TH} max-lg:hidden`}>
              From
            </th>
            <th scope="col" className={TH}>
              Since
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>*]:border-b-0">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={5} className={`${TD_EMPTY} py-6`}>
                {emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.key}
                className="transition-colors duration-150 hover:bg-(--tile-bg)"
              >
                <td className={`${TD} whitespace-nowrap`}>
                  <StatusText
                    tone={row.tone}
                    label={row.status}
                    size={10}
                    className="text-[13px] font-semibold"
                  />
                </td>
                <td className={TD}>
                  <Link
                    href={row.href}
                    className="font-semibold text-foreground underline decoration-transparent underline-offset-[3px] transition-colors duration-150 hover:decoration-current"
                  >
                    {row.title}
                  </Link>
                  {row.note ? (
                    <p className="mt-px line-clamp-1 text-[13px] text-muted-foreground">
                      {row.note}
                    </p>
                  ) : null}
                </td>
                <td
                  className={`${TD} whitespace-nowrap text-secondary-foreground max-lg:hidden`}
                >
                  {row.type}
                </td>
                <td
                  className={`${TD} whitespace-nowrap text-secondary-foreground max-lg:hidden`}
                >
                  {row.from}
                </td>
                {/* On a phone the time may wrap, so the name keeps its room. */}
                <td className={`${TD} text-secondary-foreground sm:whitespace-nowrap`}>
                  <time dateTime={row.sinceIso}>{row.since}</time>
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}

/** A section's title with the link to its full page on the right. */
function SectionHead({
  id,
  title,
  href,
  more,
}: {
  id: string
  title: string
  href: string
  more: string
}) {
  return (
    <div className="mt-[34px] flex items-center justify-between gap-3">
      <h2 id={id} className={H2}>
        {title}
      </h2>
      <Link href={href} className={MORE}>
        {more}
      </Link>
    </div>
  )
}

function LowStockTable({ stock }: { stock: LowStock }) {
  const more = moreLowSentence(stock.more)
  return (
    <section aria-labelledby="low-title">
      <SectionHead
        id="low-title"
        title="Running low"
        href="/dashboard/inventory"
        more="All inventory"
      />
      <div className="glass-panel mt-3 overflow-x-auto">
      <table
        aria-labelledby="low-title"
        className="w-full border-collapse text-[14px]"
      >
        <thead>
          <tr>
            <th scope="col" className={TH}>
              Item
            </th>
            <th scope="col" className={TH_NUM}>
              Left
            </th>
            <th scope="col" className={TH_NUM}>
              Minimum
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>*]:border-b-0">
          {stock.rows.length === 0 ? (
            <tr>
              <td colSpan={3} className={`${TD_EMPTY} py-5`}>
                {stock.total === 0
                  ? 'No items in the inventory yet.'
                  : 'Nothing is running low.'}
              </td>
            </tr>
          ) : (
            stock.rows.map((row) => (
              <tr key={row.id}>
                <td className={TD}>{row.name}</td>
                <td className={`${TD_NUM} text-secondary-foreground`}>
                  {row.left}
                </td>
                <td className={`${TD_NUM} text-secondary-foreground`}>
                  {row.minimum}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
      </div>
      {more ? (
        <p className="mt-2.5 px-3 text-[13px] text-muted-foreground">{more}</p>
      ) : null}
    </section>
  )
}

function CloudTable({ cloud }: { cloud: CloudOverview }) {
  return (
    <section aria-labelledby="cloud-title">
      <SectionHead
        id="cloud-title"
        title="Cloud costs this month"
        href="/dashboard/costs"
        more="All cloud costs"
      />
      <div className="glass-panel mt-3 overflow-x-auto">
      <table
        aria-labelledby="cloud-title"
        className="w-full border-collapse text-[14px]"
      >
        <thead>
          <tr>
            <th scope="col" className={TH}>
              Account
            </th>
            <th scope="col" className={TH_NUM}>
              So far
            </th>
            <th scope="col" className={TH_NUM}>
              Budget
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>*]:border-b-0">
          {cloud.rows.map((row) => (
            <tr key={row.key}>
              <td className={TD}>
                {row.name}
                {row.note ? (
                  <p className="mt-px text-[13px] text-muted-foreground">
                    {row.note}
                  </p>
                ) : null}
              </td>
              <td className={`${TD_NUM} text-secondary-foreground`}>
                {row.soFar}
              </td>
              <td className={`${TD_NUM} text-secondary-foreground`}>
                {row.budget}
              </td>
            </tr>
          ))}
          {cloud.total ? (
            <tr>
              <td className={`${TD} font-semibold`}>Total</td>
              <td className={`${TD_NUM} font-semibold`}>{cloud.total.soFar}</td>
              <td className={`${TD_NUM} text-secondary-foreground`}>
                {cloud.total.budget}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      </div>
    </section>
  )
}

/**
 * The whole screen, from values the page has already worked out. The cloud
 * cell and the cloud table exist only when `cloud` does: an organization with
 * no cloud account connected sees four cells and one table at the foot.
 */
export function DashboardHome({
  greeting,
  sentence,
  checked,
  strip,
  tabs,
  rows,
  emptyText,
  addSystem,
  stock,
  cloud,
}: {
  /** The h1. */
  greeting: string
  /** What is wrong, or that nothing is. */
  sentence: string
  /** How fresh that is, or null when it cannot be claimed. */
  checked: string | null
  strip: StripCell[]
  tabs: AttentionTab[]
  rows: AttentionRow[]
  /** What the list says with no rows. */
  emptyText: string
  /** Offer the way to add a system, for an organization that watches none. */
  addSystem: boolean
  stock: LowStock
  cloud: CloudOverview | null
}) {
  return (
    <main
      id="main-content"
      className="mx-auto w-full max-w-[1184px] flex-1 animate-fade-up px-8 pt-[26px] pb-[72px] max-md:px-4 max-md:pt-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3">
        <div className="min-w-0">
          <h1 className="text-[26px] leading-[1.15] font-bold tracking-[-0.022em] text-foreground">{greeting}</h1>
          <p className="mt-1 text-[14px] text-pretty text-muted-foreground">
            {sentence}
            {checked ? ` ${checked}` : null}
          </p>
        </div>
        <Link href="/dashboard/help/ticket" className={`${PILL} flex-none`}>
          New ticket
        </Link>
      </div>

      <Strip cells={strip} />

      <section aria-labelledby="attention-title">
        <h2 id="attention-title" className={`${H2} mt-[30px]`}>
          Needs your attention
        </h2>
        <Tabs tabs={tabs} />
        <AttentionTable rows={rows} emptyText={emptyText} />
        {addSystem ? (
          <p className="mt-3 px-3 text-[13px] text-muted-foreground">
            Talvext is not watching any systems yet.{' '}
            <Link href="/dashboard/monitors/new" className={MORE}>
              Add your first system
            </Link>
            .
          </p>
        ) : null}
      </section>

      <div className="grid gap-x-7 min-[700px]:grid-cols-2">
        <LowStockTable stock={stock} />
        {cloud ? <CloudTable cloud={cloud} /> : null}
      </div>
    </main>
  )
}
