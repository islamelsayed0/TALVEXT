import {
  STRIP_HEIGHT,
  STRIP_MARK,
  STRIP_PITCH,
  STRIP_SLOTS,
  STRIP_WIDTH,
  type CheckMark,
} from '../_home/lib'

/**
 * Presentational pieces the dashboard pages share: the card frame and the
 * recent checks strip. They were written for the first Overview; what is
 * left is what other pages import. All server rendered, and every value
 * comes from the calling page's real data.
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

// The box the strip sits in, and the drawing inside it. The narrowest phones
// have room for a box 168px wide, not 198px. The drawing always fills its box
// and is allowed to stretch to it, so there every mark is a little thinner
// and all of them are still on screen. Nothing is ever cut off: the words
// beside the strip count every check, so every check has to be drawn.
const STRIP_BOX = 'block w-[198px] max-[359px]:w-[168px]'
const STRIP_DRAWING = 'block w-full'

// A hollow mark is an outline 1.2px thick, and it keeps that thickness when
// the drawing is squeezed into the narrow box. Half of the line lies outside
// its rectangle, so the rectangle is set in from the sides of its place by a
// little more than half a line: 0.72 of a unit is 0.61px in the 168px box and
// 0.72px in the 198px one, and the outline stays inside the drawing in both.
// Top and bottom need exactly half a line, because the height is never
// squeezed.
const HOLLOW_INSET = 0.72

// One shape per kind of mark, so the strip reads with its color taken away.
// Every mark stands in the same height, the way a status page draws it: a
// check that answered is a solid pill, one that did not is a hollow pill, and
// a paused one is a flat line on the floor.
const MARK_SHAPE: Record<
  CheckMark,
  { y: number; height: number; rx: number; inset?: number; className: string }
> = {
  up: { y: 0, height: STRIP_HEIGHT, rx: 1.75, className: 'fill-status-up' },
  down: {
    y: 0.6,
    height: STRIP_HEIGHT - 1.2,
    rx: 1.15,
    inset: HOLLOW_INSET,
    className: 'fill-none stroke-status-down [stroke-width:1.2]',
  },
  paused: { y: STRIP_HEIGHT - 3, height: 3, rx: 1, className: 'fill-quiet' },
}

/** The recent checks strip: one mark per check, the oldest against the left
 * edge of its column and the newest to its right. A history shorter than the
 * strip keeps its full width: the checks that have not happened yet are
 * drawn as faint places, so every strip in a column is the same length.
 * Real checks only.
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
    // The words take the height the strip would, so a row without a
    // drawing is no taller than its neighbours.
    return <span className="block text-[13px] leading-4 text-muted-foreground">{label}</span>
  }
  const shown = marks.slice(-STRIP_SLOTS)
  return (
    <>
      <span className="sr-only">{label}</span>
      <span className={STRIP_BOX}>
        <svg
          width={STRIP_WIDTH}
          height={STRIP_HEIGHT}
          viewBox={`0 0 ${STRIP_WIDTH} ${STRIP_HEIGHT}`}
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
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
          {Array.from({ length: STRIP_SLOTS - shown.length }, (_, i) => (
            <rect
              key={`empty-${i}`}
              data-empty=""
              x={(shown.length + i) * STRIP_PITCH}
              y={0}
              width={STRIP_MARK}
              height={STRIP_HEIGHT}
              rx={1.75}
              className="fill-white/[0.07]"
            />
          ))}
        </svg>
      </span>
    </>
  )
}
