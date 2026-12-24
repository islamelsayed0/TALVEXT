import type { StatusKind } from '../monitors/ui'
import { barKind, sparklineGeometry } from './lib'

/**
 * Presentational pieces the dashboard pages share: the card frame, the small
 * monitor charts, the ticket count tile. They were written for the Overview,
 * which is now Today; what is left is what other pages import. All server
 * rendered, and every value comes from the calling page's real data.
 */

const DOT: Record<StatusKind, string> = {
  up: 'bg-status-up',
  down: 'bg-status-down',
  pending: 'bg-status-pending',
  paused: 'bg-quiet',
}

export function Card({
  children,
  className = '',
}: {
  children: React.ReactNode
  className?: string
}) {
  return (
    <section
      className={`rounded-card border border-card-border bg-card shadow-card ${className}`}
    >
      {children}
    </section>
  )
}

/** A compact latency line (stroke only, no gradient, so it is safe to repeat
 * on every row). Real response times; renders nothing below two points. */
export function MiniSpark({ points }: { points: number[] }) {
  const geo = sparklineGeometry(points, 200, 24)
  if (!geo) return null
  return (
    <svg
      viewBox="0 0 200 24"
      preserveAspectRatio="none"
      className="block h-[13px] w-full"
      aria-hidden
    >
      <path
        d={geo.line}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
        opacity="0.7"
      />
    </svg>
  )
}

/** The 40 bar recent checks strip. Real checks only; empty until a monitor has
 * been checked. */
export function UptimeStrip({
  checks,
  paused,
}: {
  checks: Array<{ status: string }>
  paused: boolean
}) {
  if (checks.length === 0) {
    return (
      <div className="flex h-[26px] items-center text-[11px] text-quiet">
        No checks yet
      </div>
    )
  }
  return (
    <div className="flex h-[26px] items-end gap-[1.5px] overflow-hidden">
      {checks.map((c, i) => {
        const kind = paused ? 'paused' : barKind(c.status)
        const tone =
          kind === 'up'
            ? 'bg-status-up opacity-[.82]'
            : kind === 'down'
              ? 'bg-status-down'
              : kind === 'pending'
                ? 'bg-status-pending'
                : 'bg-quiet/40'
        const height = kind === 'paused' ? 'h-[38%]' : 'h-full'
        return (
          <span
            key={i}
            className={`min-w-0 flex-1 rounded-[1px] ${height} ${tone}`}
          />
        )
      })}
    </div>
  )
}

/** The status dot: colored by kind, pulsing only when down. Shared across the
 * overview panel and the monitors table. */
export function StatusDot({ status }: { status: StatusKind }) {
  return (
    <span
      aria-hidden
      className={`h-[9px] w-[9px] flex-none rounded-full ${DOT[status]} ${
        status === 'down' ? 'animate-pulse-dot' : ''
      }`}
    />
  )
}

export function TicketTile({
  value,
  label,
  valueClass,
}: {
  value: number
  label: string
  valueClass: string
}) {
  return (
    <div className="rounded-mini border border-card-border bg-tile p-3">
      <div className={`text-[22px] font-semibold leading-none ${valueClass}`}>
        {value}
      </div>
      <div className="mt-1.5 text-[12px] text-quiet">{label}</div>
    </div>
  )
}
