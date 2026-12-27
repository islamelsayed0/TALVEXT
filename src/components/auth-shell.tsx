import Link from "next/link";

import { LogoMark } from "@/components/brand/logo-mark";
import { Wordmark } from "@/components/brand/wordmark";

/**
 * Shared chrome for the screens before the app (sign in, sign up, choose an
 * organization).
 *
 * One column on the same lit background as the signed in screens, so signing
 * in does not change rooms. The brand sits small in the top corner and is the
 * way home. The heading, the fields and the legal line share the column's
 * left edge, and `footer` is pinned to the bottom of the screen.
 *
 * Nothing here moves once it has painted. The column hangs from the top
 * instead of being centered, so a taller or shorter form (an error line, a
 * second step) grows downward and the heading stays where it was. Anything
 * that mounts late goes in an AuthSlot, which holds its height from the
 * first frame. Together they took the sign in page's layout shift on a small
 * phone from 0.40 to nothing.
 */
export function AuthShell({
  children,
  footer,
  width = 360,
}: Readonly<{
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: number;
}>) {
  return (
    <div className="auth-shell dash-lit flex min-h-dvh flex-1 flex-col px-6 pt-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-10 sm:pt-8">
      <header>
        <Link
          href="/"
          aria-label="Talvext home"
          className="inline-flex items-center gap-2.5 rounded-[10px]"
        >
          <LogoMark size={28} />
          <Wordmark size="sm" />
        </Link>
      </header>
      <main
        id="main-content"
        className="mx-auto w-full flex-1 pt-[clamp(40px,14vh,136px)] pb-10"
        style={{ maxWidth: width }}
      >
        {children}
      </main>
      {footer ? (
        <footer
          className="mx-auto w-full text-[12px] leading-normal text-quiet"
          style={{ maxWidth: width }}
        >
          {footer}
        </footer>
      ) : null}
    </div>
  );
}

/**
 * Holds the height of something that mounts after the page has painted, so
 * the page below it does not move when it arrives. The slot keeps its height
 * if the content turns out shorter.
 */
export function AuthSlot({
  minHeight,
  children,
}: Readonly<{ minHeight: number; children: React.ReactNode }>) {
  return (
    <div className="flex w-full flex-col" style={{ minHeight }}>
      {children}
    </div>
  );
}

/**
 * What the Clerk widget's place shows until the widget mounts: the page's
 * real heading, then quiet blocks the size of the controls to come. Only one
 * heading is ever exposed: the widget mounts into a container that stays
 * `display: none` until this placeholder is taken away. The blocks are
 * decoration and hidden from assistive technology, which is told the form is
 * loading by the status line alone.
 */
export function AuthFormSkeleton({
  title,
  subtitle,
  fields = 1,
}: Readonly<{ title: string; subtitle?: string; fields?: number }>) {
  return (
    <div className="auth-skeleton">
      <h1 className="auth-title">{title}</h1>
      {subtitle ? <p className="auth-subtitle">{subtitle}</p> : null}
      <p className="sr-only" role="status">
        Loading the form.
      </p>
      <div aria-hidden="true" className="auth-skeleton-blocks">
        <div className="auth-skeleton-block h-[52px] rounded-button" />
        <div className="flex h-[17px] items-center">
          <div className="h-px w-full bg-border" />
        </div>
        {Array.from({ length: fields }, (_, i) => (
          <div key={i} className="flex flex-col gap-2">
            <div className="auth-skeleton-block h-[13px] w-24 rounded-[4px]" />
            <div className="auth-skeleton-block h-12 rounded-field" />
          </div>
        ))}
        <div className="auth-skeleton-block h-12 rounded-field" />
      </div>
    </div>
  );
}
