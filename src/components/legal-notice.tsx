import Link from "next/link";

/**
 * Browsewrap acceptance: notice and links, no checkbox and no stored
 * timestamp. That is deliberate for the free prelaunch period and is recorded
 * in docs/DECISIONS.md. Clickwrap with a recorded timestamp is required before
 * there is anything to pay for.
 *
 * The links are underlined because they sit inside a sentence, where color
 * alone may not mark a link (CLAUDE.md rule 9).
 */
export function LegalNotice() {
  return (
    <p>
      By continuing you agree to the{" "}
      <Link
        href="/terms"
        className="whitespace-nowrap text-link underline underline-offset-2 transition-colors hover:text-foreground"
      >
        Terms of Service
      </Link>{" "}
      and{" "}
      <Link
        href="/privacy"
        className="whitespace-nowrap text-link underline underline-offset-2 transition-colors hover:text-foreground"
      >
        Privacy Policy
      </Link>
      .
    </p>
  );
}
