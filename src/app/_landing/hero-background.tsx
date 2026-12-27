'use client'

import { useEffect, useRef, useState } from 'react'

/**
 * The moving background behind the landing page's hero, the vignette that
 * keeps the words readable over it, and the button that stops it.
 *
 * It sits behind the hero only (.landing-backdrop in globals.css cuts it to
 * the hero and fades it into the page), so the rest of the page is still.
 *
 * What a visitor gets, in order:
 *   1. The poster frame, from the first paint. The video is never the thing
 *      that makes the hero visible, and nothing here is gated on a script:
 *      with no script at all the poster simply stays.
 *   2. The video, fetched only once this component has mounted and only if
 *      it is going to play. `preload="none"` and no `autoPlay` attribute mean
 *      a phone does not download a megabyte before it has drawn the page.
 *
 * It does not play for someone who asked their system for reduced motion or
 * to save data, and it stops while the hero is off screen. Motion that runs
 * longer than five seconds beside other content must be stoppable (WCAG
 * 2.2.2), which is what HeroMotionToggle is for; the same button lets
 * someone who asked for reduced motion start it on purpose.
 *
 * Silence is guaranteed three ways: the `muted` attribute, a reassert on
 * mount, and the volume pinned to 0. The file itself has no sound track, and
 * tests/landing-copy.test.ts reads the file to keep it that way.
 */

const VIDEO_ID = 'landing-hero-video'

/** What the visitor chose with the button, if anything. It outranks the
 * system preference in both directions. */
type Choice = 'play' | 'pause' | undefined

function wantsMotion(video: HTMLVideoElement): boolean {
  const choice = video.dataset.choice as Choice
  if (choice) return choice === 'play'
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  // Not in every browser, so it is read defensively.
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return connection?.saveData !== true
}

export function HeroBackground() {
  const ref = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.muted = true
    v.volume = 0

    // Play while the hero is on screen and stop when it is not. A blocked
    // or failed play leaves the poster showing, which is the fallback anyway.
    let onScreen = true
    const sync = () => {
      if (onScreen && wantsMotion(v)) v.play().catch(() => {})
      else v.pause()
    }
    const seen = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting
      sync()
    })
    seen.observe(v)

    const still = window.matchMedia('(prefers-reduced-motion: reduce)')
    still.addEventListener('change', sync)
    return () => {
      seen.disconnect()
      still.removeEventListener('change', sync)
    }
  }, [])

  return (
    <>
      <video
        ref={ref}
        id={VIDEO_ID}
        className="landing-hero-video"
        poster="/landing/hero-poster.jpg"
        muted
        loop
        playsInline
        preload="none"
        aria-hidden
        tabIndex={-1}
      >
        <source src="/landing/hero.mp4" type="video/mp4" />
      </video>
      <div className="landing-hero-overlay" aria-hidden />
    </>
  )
}

/**
 * Stops and starts the background. It is a separate piece so the page can
 * put it beside the hero's words, in the reading and tab order, while the
 * video itself stays behind them.
 */
export function HeroMotionToggle({
  pause,
  play,
  className = '',
}: {
  /** The label while the background is moving. */
  pause: string
  /** The label while it is still. */
  play: string
  className?: string
}) {
  // Still until the video says otherwise, which is also the truth before
  // any script has run.
  const [moving, setMoving] = useState(false)

  useEffect(() => {
    const v = document.getElementById(VIDEO_ID)
    if (!(v instanceof HTMLVideoElement)) return
    const on = () => setMoving(true)
    const off = () => setMoving(false)
    v.addEventListener('playing', on)
    v.addEventListener('pause', off)
    return () => {
      v.removeEventListener('playing', on)
      v.removeEventListener('pause', off)
    }
  }, [])

  function toggle() {
    const v = document.getElementById(VIDEO_ID)
    if (!(v instanceof HTMLVideoElement)) return
    if (v.paused) {
      v.dataset.choice = 'play' satisfies Choice
      v.play().catch(() => {})
    } else {
      v.dataset.choice = 'pause' satisfies Choice
      v.pause()
    }
  }

  return (
    <button
      type="button"
      onClick={toggle}
      // Its own dark ground, so its label holds its contrast over any frame
      // of what it controls.
      className={`inline-flex min-h-9 items-center gap-2 rounded-full border border-white/[0.14] bg-background/70 px-3.5 text-[13.5px] font-medium whitespace-nowrap text-secondary-foreground transition-colors duration-150 hover:text-foreground max-lg:min-h-11 pointer-coarse:min-h-11 ${className}`}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 14 14"
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
      >
        {moving ? <path d="M3 2h3v10H3zM8 2h3v10H8z" /> : <path d="M3.5 1.8v10.4L12 7z" />}
      </svg>
      {moving ? pause : play}
    </button>
  )
}
