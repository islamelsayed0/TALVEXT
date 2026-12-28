import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

import { getActiveOrgViewer } from "@/lib/auth/org-viewer";
import { chatEntryMode } from "@/lib/billing/managed-ai";
import { checkOrgAccess } from "@/lib/billing/org-access";
import { listKeyProviders } from "@/lib/db/api-keys";
import { readSweepHeartbeat } from "@/lib/db/heartbeat";
import { countOpenIncidents } from "@/lib/db/incidents";
import { countLowStockItems } from "@/lib/db/inventory";
import { countMonitorsDown } from "@/lib/db/monitors";
import { countOpenTickets } from "@/lib/db/tickets";
import { sweepBannerCopy } from "@/lib/monitoring/heartbeat";

import { DashboardShell } from "./_shell/dashboard-shell";
import { OrgLimitGate } from "./_shell/org-limit-gate";
import { OrgLimitScreen } from "./_shell/org-limit-screen";
import { toProviderOptions } from "./chat/ui";
import { navFor, type NavCounts } from "./nav-items";

// Server component: fetches role and provider presence, then hands them to the
// client shell (the sidebar carries collapse and overlay state, so it is the
// client boundary). CLAUDE.md: server components by default.
export default async function DashboardLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Architect ruling (docs/DECISIONS.md): a signed in session with no active
  // organization is redirected to org selection, never shown an error. This
  // runs before any child page, so nothing under /dashboard reaches the data
  // layer org-less; the MissingActiveOrgError in client.ts stays a backstop.
  const { userId, orgId } = await auth();
  if (!userId || !orgId) {
    redirect("/select-org");
  }

  // The org count gate (F13 PR 3, docs/DECISIONS.md 2026-08-07): Clerk's
  // hosted widgets create orgs with no server side hook before the fact, so
  // the plan's organization allowance is enforced here, with a clear screen
  // rendered in place of the page. Per person, oldest memberships first; see
  // org-access.ts for the reasoning. This is PACKAGING enforcement, not a
  // security boundary: the viewer is a legitimate member of the org and the
  // page's own server render may still execute alongside this layout; RLS
  // remains the boundary for what any session can read. The screen gates
  // use of the product, which is what a plan limit is.
  //
  // One page stays open to an ADMIN of an organization over the limit:
  // Billing (docs/DECISIONS.md 2026-12-28). Without it a subscription that
  // organization pays for could not be canceled by the one person able to.
  const orgAccess = await checkOrgAccess(userId, orgId);

  // Role drives which nav a person sees. isAdmin reads org_members.role (the
  // column RLS reads), never the token claim; see org-viewer.ts. This is a UI
  // affordance, not the boundary: RLS enforces the same answer on every query,
  // and admin pages call requireAdmin() to redirect a member who deep links in.
  const { isAdmin } = await getActiveOrgViewer();

  // The floating assistant is for everyone. It needs to know whether the org
  // has a provider key connected, and failing that whether the plan's managed
  // answers are open, spent for the month, or absent (F13 PR 3), so it can
  // take input, degrade to the ticket door, or explain. Presence only; no
  // key material.
  const keyProviders = await listKeyProviders();
  const chatEntry = await chatEntryMode(orgId, keyProviders.length > 0);

  // The stale sweep banner lives in the layout, not on the home page, and
  // that placement is the point: when monitoring dies, a Monitors table full of
  // green "Up" rows is exactly as misleading as the home page claiming all is
  // well. Whichever page an admin is on should say the data is stale.
  //
  // Admins only. A member cannot enable a scheduler or check an environment
  // variable, so for them this is alarm without a remedy.
  //
  // The menu counts ride along: how many systems are down, outages open,
  // tickets nobody has picked up, and items running low. Admins only, because
  // a member's menu has none of those sections and RLS refuses a member the
  // inventory table outright. Each is a count the page behind the item would
  // give too, read through the org scoped layer, all at once. An organization
  // over its plan sees the limit screen, not the product, so it gets none.
  const [sweep, navCounts] = isAdmin
    ? await Promise.all([
        readSweepHeartbeat(),
        orgAccess.allowed ? readNavCounts() : null,
      ])
    : [null, null];
  const sweepBanner = sweep ? sweepBannerCopy(sweep) : null;

  return (
    <DashboardShell
      isAdmin={isAdmin}
      navItems={navFor(isAdmin)}
      navCounts={navCounts}
      chatEntry={orgAccess.allowed ? chatEntry : "none"}
      providers={toProviderOptions(keyProviders)}
      sweepBanner={sweepBanner}
    >
      {orgAccess.allowed ? (
        children
      ) : isAdmin ? (
        // An admin keeps Billing, and only Billing: the subscription this
        // organization pays for has to stay reachable to manage or cancel.
        // The gate shows the limit screen on every other page.
        <OrgLimitGate
          limitScreen={
            <OrgLimitScreen
              allowance={orgAccess.allowance}
              position={orgAccess.position}
              total={orgAccess.total}
              isAdmin
            />
          }
        >
          {children}
        </OrgLimitGate>
      ) : (
        <OrgLimitScreen
          allowance={orgAccess.allowance}
          position={orgAccess.position}
          total={orgAccess.total}
        />
      )}
    </DashboardShell>
  );
}

async function readNavCounts(): Promise<NavCounts> {
  const [systemsDown, openOutages, openTickets, lowStock] = await Promise.all([
    countMonitorsDown(),
    countOpenIncidents(),
    countOpenTickets(),
    countLowStockItems(),
  ]);
  return { systemsDown, openOutages, openTickets, lowStock };
}
