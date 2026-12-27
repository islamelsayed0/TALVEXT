import type { ComponentProps } from "react";
import type { ClerkProvider } from "@clerk/nextjs";

type Localization = ComponentProps<typeof ClerkProvider>["localization"];

/**
 * Talvext copy inside Clerk components. Calm and human, no jargon, and no
 * hyphens anywhere (CLAUDE.md writing style). The start screen title is a
 * sentence that says what the page is for; the brand sits in the corner of
 * the shell. AUTH_COPY is the one source for those two lines, because the
 * placeholder shown before the widget mounts has to say exactly the same
 * words in exactly the same place (src/components/auth-shell.tsx).
 */
export const AUTH_COPY = {
  // Sign in has no second line: the heading says all there is to say to
  // someone who came here to get in. globals.css hides the widget's own, so
  // its stock sentence cannot come back if an empty string is ignored.
  signIn: {
    title: "Sign in to Talvext",
    subtitle: "",
  },
  signUp: {
    title: "Create your Talvext account",
    subtitle: "Free while in early access.",
  },
} as const;

export const clerkLocalization = {
  dividerText: "or use email",
  // Fields carry a visible label, so the placeholder is an example and not
  // the field's name. The password field keeps the widget's own hint.
  formFieldInputPlaceholder__emailAddress: "name@company.com",
  signIn: {
    start: AUTH_COPY.signIn,
  },
  signUp: {
    start: AUTH_COPY.signUp,
  },
} satisfies Localization;
