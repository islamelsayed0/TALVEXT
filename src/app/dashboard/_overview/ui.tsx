import {
  SPARK_HEIGHT,
  STRIP_MARK,
  STRIP_PITCH,
  STRIP_SLOTS,
  STRIP_WIDTH,
  latencyPath,
  type CheckMark,
} from '../_home/lib'

/**
 * Presentational pieces the dashboard pages share: the card frame and the
 * recent checks strip with its response time line. They were written for the
 * first Overview; what is left is what other pages import. All server
 * rendered, and every value comes from the calling page's real data.
 */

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

// The box both drawings sit in, and the drawing inside it. The narrowest
// phones have room for a box 168px wide, not 198px. The drawing always fills
// its box and is allowed to stretch to it, so there every mark is a little
// thinner and all of them are still on screen. Nothing is ever cut off: the
// words beside the strip count every check, so every check has to be drawn.
const STRIP_BOX = 'block w-[198px] max-[359px]:w-[168px]'
const STRIP_DRAWING = 'block w-full'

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
        preserveAspectRatio="none"
        className={`${STRIP_DRAWING} text-secondary-foreground`}
        aria-hidden="true"
      >
        <path
          d={line}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity="0.8"
        />
      </svg>
    </span>
  )
}

/** The recent checks strip: one mark per check, the oldest against the left
 * edge of its column and the newest to its right. A history shorter than the
 * strip leaves its room on the right. Real checks only.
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
  return (
    <>
      <span className="sr-only">{label}</span>
      <span className={STRIP_BOX}>
        <svg
          width={STRIP_WIDTH}
          height={16}
          viewBox={`0 0 ${STRIP_WIDTH} 16`}
          preserveAspectRatio="none"
          className={STRIP_DRAWING}
          aria-hidden="true"
        >
          {shown.map((mark, i) => {
            const { y, height, rx, inset = 0, className } = MARK_SHAPE[mark]
            return (
              <rect
                key={i}
                x={i * STRIP_PITCH + inset}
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
