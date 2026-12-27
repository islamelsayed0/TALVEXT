import { OrganizationList } from "@clerk/nextjs";

import { AuthShell } from "@/components/auth-shell";

/**
 * Landing spot for signed in sessions with no active organization.
 *
 * Architect ruling (docs/DECISIONS.md): org-less sessions are redirected
 * here, never shown a hard error. The data layer refuses to run queries
 * without an org claim, so this page exists to make sure no signed in user
 * can be in the app without one for longer than it takes to pick or create
 * an organization. hidePersonal matches the switcher: personal workspaces
 * do not exist in this product.
 *
 * Uses the same shell as sign in: the brand in the corner, one left aligned
 * column. The page owns the heading, so the widget's own header is hidden
 * here.
 */
export const metadata = { title: "Choose an organization — Talvext" };

export default function SelectOrgPage() {
  return (
    <AuthShell width={380}>
      <h1 className="auth-title">Choose an organization</h1>
      <p className="auth-subtitle">
        Everything in Talvext belongs to an organization. Pick one or create
        your first.
      </p>
      <div className="org-list-shell mt-[30px] w-full">
        <OrganizationList
          hidePersonal
          afterCreateOrganizationUrl="/dashboard"
          afterSelectOrganizationUrl="/dashboard"
        />
      </div>
    </AuthShell>
  );
}
