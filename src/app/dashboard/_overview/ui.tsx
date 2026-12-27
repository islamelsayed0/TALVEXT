import {
  SPARK_HEIGHT,
  STRIP_MARK,
  STRIP_PITCH,
  STRIP_SLOTS,
  STRIP_WIDTH,
  latencyPath,
  type CheckMark,
} from '../_home/lib'
import type { StatusKind } from '../monitors/ui'

/**
 * Presentational pieces the dashboard pages share: the card frame, the small
 * monitor charts, the ticket count tile. They were written for the first
 * Overview; what is left is what other pages import. All server rendered,
 * and every value comes from the calling page's real data.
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

// The box both drawings sit in. The narrowest phones have room for the
// newest 34 checks, so there the box is narrower and cuts the oldest off on
// the left; the drawing itself is never squeezed.
const STRIP_BOX = 'flex w-[198px] justify-end overflow-hidden max-[359px]:w-[168px]'

// One shape per kind of mark, so the strip reads with its color taken away:
// up is tall, down is short and sits on the floor, paused is a flat line, and
// any other outcome is hollow.
const MARK_SHAPE: Record<
  CheckMark,
  { y: number; height: number; rx?: number; inset?: number; className: string }
> = {
  up: { y: 2, height: 12, rx: 1, className: 'fill-status-up' },
  down: { y: 9, height: 5, rx: 1, className: 'fill-status-down' },
  paused: { y: 7, height: 2, className: 'fill-quiet' },
  unknown: {
    y: 2.5,
    height: 11,
    inset: 0.5,
    className: 'fill-none stroke-status-pending',
  },
}

/** The response time line that runs under the recent checks strip: one point
 * under each mark, broken where a check has no time to show. Real response
 * times; renders nothing below two of them. Decorative: the strip above it
 * carries the words. */
export function MiniSpark({ values }: { values: Array<number | null> }) {
  const line = latencyPath(values)
  if (!line) return null
  return (
    <span className={`${STRIP_BOX} mt-1`}>
      <svg
        width={STRIP_WIDTH}
        height={SPARK_HEIGHT}
        viewBox={`0 0 ${STRIP_WIDTH} ${SPARK_HEIGHT}`}
        className="block flex-none text-secondary-foreground"
        aria-hidden="true"
      >
        <path
          d={line}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          opacity="0.8"
        />
      </svg>
    </span>
  )
}

/** The recent checks strip: one mark per check, oldest on the left, the
 * newest against the right edge. Real checks only.
 *
 * The drawing is hidden from assistive technology and `label` says the same
 * thing in words, which is why it is not optional. With no checks there is
 * nothing to draw, so the words are shown instead. */
export function UptimeStrip({
  marks,
  label,
}: {
  marks: CheckMark[]
  /** The strip in words, from checksWords. */
  label: string
}) {
  if (marks.length === 0) {
    return <span className="block text-[13px] text-muted-foreground">{label}</span>
  }
  const shown = marks.slice(-STRIP_SLOTS)
  const first = STRIP_SLOTS - shown.length
  return (
    <>
      <span className="sr-only">{label}</span>
      <span className={STRIP_BOX}>
        <svg
          width={STRIP_WIDTH}
          height={16}
          viewBox={`0 0 ${STRIP_WIDTH} 16`}
          className="block flex-none"
          aria-hidden="true"
        >
          {shown.map((mark, i) => {
            const { y, height, rx, inset = 0, className } = MARK_SHAPE[mark]
            return (
              <rect
                key={i}
                x={(first + i) * STRIP_PITCH + inset}
                y={y}
                width={STRIP_MARK - inset * 2}
                height={height}
                rx={rx}
                className={className}
              />
            )
          })}
        </svg>
      </span>
    </>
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
