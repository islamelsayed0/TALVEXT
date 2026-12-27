/**
 * The Talvext logo mark: a solid T on the accent tile, its foot cut on a
 * diagonal. The cut leans the stem toward the V that follows in the name and
 * gives a plain initial one thing of its own, and the shape stays a T down to
 * favicon size.
 *
 * It replaced a three quarter ring, which read as a loading spinner on the
 * sign in page, the one place a spinner means "wait". Every screen renders
 * the mark through here, and src/lib/share-image.tsx draws the same path for
 * link previews, so the two cannot drift.
 */

/** The glyph on a 24 unit grid. Shared with the link preview image. */
export const MARK_PATH =
  "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v1A1.5 1.5 0 0 1 18.500 9H14v6.400a1.5 1.5 0 0 1-.440 1.060L11.020 19a.6.6 0 0 1-1.020-.420V9H5.5A1.5 1.5 0 0 1 4 7.500v-1A1.5 1.5 0 0 1 5.5 5z";

export function LogoMark({ size = 48 }: { size?: number }) {
  // Reference geometry at 48px: a 14px tile radius. The glyph takes more of
  // a small tile than of a large one, so it holds its weight at header size.
  const radius = Math.round((size * 14) / 48);
  const glyph = Math.round(size * (size < 36 ? 0.8 : 0.68));

  return (
    <div
      aria-hidden="true"
      className="flex flex-none items-center justify-center shadow-(--shadow-tile)"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: "var(--accent-gradient)",
      }}
    >
      <svg
        width={glyph}
        height={glyph}
        viewBox="0 0 24 24"
        fill="var(--mark-ring)"
        focusable="false"
      >
        <path d={MARK_PATH} />
      </svg>
    </div>
  );
}
