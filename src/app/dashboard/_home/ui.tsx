import Link from 'next/link'

import { StatusText } from '@/components/status-mark'

import { MiniSpark, UptimeStrip } from '../_overview/ui'
import {
  H2,
  MORE,
  PILL,
  ROW_NAME,
  TD,
  TD_EMPTY,
  TD_NUM,
  TH,
  TH_NUM,
} from '../_shell/table'

import {
  moreLowSentence,
  moreSystemsSentence,
  type AttentionRow,
  type AttentionTab,
  type CloudOverview,
  type LowStock,
  type StripCell,
  type SystemRow,
  type SystemsOverview,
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
                  <Link href={row.href} className={ROW_NAME}>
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

/**
 * A system's recent checks: the strip, and the response time line under it.
 * The box is the height of both, 16px and 4px and 12px, whether or not there
 * is a line to draw. A system whose checks all failed, or that has none yet,
 * has no line, and without the fixed height its row would be shorter than
 * its neighbours.
 */
function RecentChecks({ row }: { row: SystemRow }) {
  return (
    <div className="h-8">
      <UptimeStrip marks={row.marks} label={row.checks} />
      <MiniSpark values={row.latency} />
    </div>
  )
}

/**
 * The systems, the ones that are down first, each with its recent checks:
 * one mark per check and the response time line under them. The strip is a
 * drawing, so it carries its own words for a reader who cannot see it.
 */
function SystemsTable({ systems }: { systems: SystemsOverview }) {
  const more = moreSystemsSentence(systems.more)
  return (
    <section aria-labelledby="systems-title">
      <SectionHead
        id="systems-title"
        title="Systems"
        href="/dashboard/monitors"
        more="All systems"
      />
      <div className="glass-panel mt-3 overflow-x-auto">
      <table
        aria-labelledby="systems-title"
        className="w-full border-collapse text-[14px]"
      >
        <thead>
          <tr>
            <th scope="col" className={TH}>
              Status
            </th>
            <th scope="col" className={`${TH} w-[44%]`}>
              Name
            </th>
            <th scope="col" className={`${TH} max-sm:hidden`}>
              Recent checks
            </th>
            <th scope="col" className={`${TH_NUM} max-lg:hidden`}>
              Up, last 30 days
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>*]:border-b-0">
          {systems.rows.map((row) => (
            <tr
              key={row.id}
              className="transition-colors duration-150 hover:bg-(--tile-bg)"
            >
              <td className={`${TD} whitespace-nowrap`}>
                <StatusText
                  tone={row.status}
                  label={row.word}
                  size={10}
                  className="text-[13px] font-semibold"
                />
              </td>
              <td className={TD}>
                <Link href={row.href} className={ROW_NAME}>
                  {row.name}
                </Link>
                {/* On a phone the strip sits under the name, where it has
                    room for itself. Only one of the two is ever displayed. */}
                <div className="mt-2 sm:hidden">
                  <RecentChecks row={row} />
                </div>
              </td>
              <td className={`${TD} max-sm:hidden`}>
                <RecentChecks row={row} />
              </td>
              <td className={`${TD_NUM} text-secondary-foreground max-lg:hidden`}>
                {row.uptime}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      {more ? (
        <p className="mt-2.5 px-3 text-[13px] text-muted-foreground">{more}</p>
      ) : null}
    </section>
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
 * no cloud account connected sees four cells and one table at the foot. The
 * systems table exists only when `systems` does: an organization watching
 * none is offered the way to add one, not an empty table.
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
  systems,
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
  /** The first few systems with their recent checks, or null with none. */
  systems: SystemsOverview | null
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
          {/* A first name is as long as its owner made it. One with no space
              in it wraps instead of pushing the page sideways. */}
          <h1 className="text-[26px] leading-[1.15] font-bold tracking-[-0.022em] [overflow-wrap:anywhere] text-foreground">
            {greeting}
          </h1>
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

      {systems ? <SystemsTable systems={systems} /> : null}

      <div className="grid gap-x-7 min-[700px]:grid-cols-2">
        <LowStockTable stock={stock} />
        {cloud ? <CloudTable cloud={cloud} /> : null}
      </div>
    </main>
  )
}
