import { useEffect, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../providers/AuthProvider";
import { Sidebar, Topbar } from "./Shell";
import { EmptyState, PageLoader } from "../ui/primitives";
import { Building2 } from "lucide-react";
import { api } from "../../lib/api";
import { can, PERMISSIONS } from "../../lib/permissions";
import { useCompanyLabels } from "../../lib/companyLabels";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { CRM_MENUS, CRM_SHARED_PAGES, subMenuForPath } from "@/config/permissions";

/** Each CRM menu can be given on its own (BI > Access Management, under CRM): a menu not given opens the first one that is. */
function CrmMenuGate({ children }: { children: ReactNode }) {
  const { canView, permissions } = useBiAuth();
  const { pathname } = useLocation();
  if (permissions === null) return <>{children}</>;
  const menu = subMenuForPath(CRM_MENUS, pathname);
  const shared = Object.entries(CRM_SHARED_PAGES).find(([p]) => pathname === p || pathname.startsWith(`${p}/`))?.[1];
  if (shared ? shared.some(canView) : !menu || canView(menu.key)) return <>{children}</>;
  const other = CRM_MENUS.find((m) => canView(m.key));
  if (other) return <Navigate to={other.path} replace />;
  return <EmptyState icon={<Building2 className="size-6" />} title="No CRM menu is given to you" description="Ask your administrator to give you a CRM menu in Access Management." />;
}

const SIDEBAR_KEY = "argus.crm_menu_pinned"; // closed (arrow on the edge) unless pinned, as in BI

function readCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_KEY) !== "1";
  } catch {
    return true;
  }
}

/**
 * Authenticated application chrome.
 *
 * Order of checks matters: configuration first (an unset .env file should be
 * reported as such rather than as "signed out"), then session, then company
 * membership. Each failure renders an actionable screen instead of a blank
 * page or a spinner that never resolves.
 */
export function AppShell() {
  const { status, needsCompany, noAccess, setupNeeded, configProblem, refreshing, role } = useAuth();
  const location = useLocation();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { currentCompany } = useAuth();
  // the company's own stage / source names: pages are drawn again once they are loaded or changed
  const labels = useCompanyLabels(status === "signedIn" ? currentCompany?.id : null);

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_KEY, collapsed ? "0" : "1");
    } catch {
      /* ignore: private mode */
    }
  }, [collapsed]);

  // The "/" shortcut focuses the leads search, matching the hint in the topbar.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        document.getElementById("global-search")?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // Linked Google Sheets: while the CRM is open, bring new sheet rows in every 5 minutes (rows already in are skipped).
  // The Leads page listens for "crm:leads-synced" and reloads when something new came in.
  const canImport = status === "signedIn" && !needsCompany && !!role && can(role, PERMISSIONS.LEAD_IMPORT);
  useEffect(() => {
    if (!canImport) return;
    let busy = false;
    const tick = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const out = await api.post<{ data: { created: number; came_again?: number }[] }>("/google-sheets/sync", null, { query: { auto: 1 } });
        const created = (out?.data ?? []).reduce((n, r) => n + (Number(r.created) || 0) + (Number(r.came_again) || 0), 0);
        if (created > 0) window.dispatchEvent(new CustomEvent("crm:leads-synced", { detail: { created } }));
      } catch {
        /* quiet: the Google Sheets window shows any problem */
      } finally {
        busy = false;
      }
    };
    const first = window.setTimeout(() => void tick(), 15_000);
    const every = window.setInterval(() => void tick(), 5 * 60_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [canImport]);

  if (configProblem) {
    return (
      <div className="flex min-h-full items-center justify-center p-6">
        <EmptyState
          icon={<Building2 className="size-6" />}
          title="Frontend is not configured"
          description={configProblem}
        />
      </div>
    );
  }

  if (status === "loading" || refreshing) {
    return <PageLoader label="Loading your workspace" />;
  }

  if (status === "signedOut") {
    return <Navigate to="/" replace state={{ from: location.pathname + location.search }} />;
  }

  if (needsCompany || noAccess) {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-3 p-6">
        <EmptyState
          icon={<Building2 className="size-6" />}
          title={needsCompany ? "Choose a company first" : setupNeeded ? "CRM is not set up yet" : "No access to the CRM"}
          description={needsCompany
            ? "Pick a company in the BI top bar, then open the CRM again."
            : setupNeeded
              ? "Please ask your administrator to run the SQL file 20261202000000_leads_crm.sql, then refresh this page."
              : "Ask your Company Admin to give you CRM in BI Access Management."}
        />
        <a href="/" className="text-sm font-semibold text-brand-600 hover:underline">Back to BI</a>
      </div>
    );
  }

  return (
    <div className="flex min-h-full">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>

      <Sidebar
        collapsed={collapsed}
        onToggle={() => setCollapsed((v) => !v)}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
      />

      <div
        className={[
          "flex min-w-0 flex-1 flex-col transition-[margin] duration-250 ease-in-out",
          collapsed ? "" : "lg:ml-[22rem]",
        ].join(" ")}
      >
        <Topbar onOpenMobile={() => setMobileOpen(true)} />
        <main id="main-content" className="min-w-0 flex-1 px-3 py-3 sm:px-4">
          {labels.ready ? <CrmMenuGate><Outlet key={labels.version} /></CrmMenuGate> : <PageLoader />}
        </main>
      </div>
    </div>
  );
}

/**
 * Auth gate for routes rendered *outside* the shell (e.g. the redirect target
 * after an OAuth handshake), so a visitor never lands on an unauthenticated
 * page and then gets bounced without explanation.
 */
export function RequireSession({ children }: { children: React.ReactNode }) {
  const { status, configProblem } = useAuth();
  const location = useLocation();

  if (configProblem) return <Navigate to="/" replace />;
  if (status === "loading") return <PageLoader />;
  if (status === "signedOut") {
    return <Navigate to="/" replace state={{ from: location.pathname }} />;
  }
  return <>{children}</>;
}

/** Redirects an already-signed-in visitor away from the auth pages. */
export function RedirectIfSignedIn({ children }: { children: React.ReactNode }) {
  const { status, companies, configProblem } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (status === "signedIn" && !configProblem) {
      navigate(companies.length > 0 ? "/" : "/onboarding", { replace: true });
    }
  }, [status, companies.length, configProblem, navigate]);

  if (status === "loading") return <PageLoader />;
  return <>{children}</>;
}
