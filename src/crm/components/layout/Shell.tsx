import { useEffect, useRef, useState } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  BarChart3,
  FileAudio,
  Bell,
  Sun,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Contact,
  History,
  Megaphone,
  MessagesSquare,
  Workflow,
  GitBranch,
  LayoutDashboard,
  LogOut,
  PanelLeft,
  Plug,
  Settings,
  ShieldCheck,
  SquarePen,
  FileText,
  Globe,
  Target,
  Package,
  ReceiptText,
} from "lucide-react";
import { useAuth } from "../../providers/AuthProvider";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { CRM_MENUS, CRM_SHARED_PAGES } from "@/config/permissions";
import { initials, hueFor } from "../../lib/format";
import { ROLE_LABELS } from "../../lib/types";
import { can, PERMISSIONS } from "../../lib/permissions";
import { NotificationBell } from "../NotificationBell";

export function Avatar({
  name,
  email,
  size = "md",
}: {
  name?: string | null;
  email?: string | null;
  size?: "xs" | "sm" | "md" | "lg";
}) {
  const sizes = {
    xs: "size-6 text-[10px]",
    sm: "size-7.5 text-[11px]",
    md: "size-9 text-xs",
    lg: "size-11 text-sm font-extrabold",
  } as const;
  const hue = hueFor(email || name || "unknown");
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-xl font-bold text-white shadow-2xs ring-1 ring-black/5 select-none ${sizes[size]}`}
      style={{
        background: `linear-gradient(135deg, hsl(${hue} 65% 50%), hsl(${(hue + 30) % 360} 70% 40%))`,
      }}
      aria-hidden
    >
      {initials(name, email)}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Company switcher                                                            */
/* -------------------------------------------------------------------------- */

export function CompanySwitcher() {
  const { companies, currentCompany, selectCompany, role } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!currentCompany) return null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex items-center gap-2.5 rounded-xl border border-line bg-surface/90 hover:bg-slate-50 px-3 py-1.5 text-left transition-all hover:border-line-strong shadow-2xs cursor-pointer"
      >
        <Avatar name={currentCompany.name} email={currentCompany.slug} size="xs" />
        <span className="min-w-0 max-w-[130px] sm:max-w-[180px]">
          <span className="block truncate text-xs font-bold text-ink">{currentCompany.name}</span>
          <span className="block text-[10px] font-semibold uppercase tracking-wider text-brand-600">
            {role ? ROLE_LABELS[role] : ""}
          </span>
        </span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-ink-3" aria-hidden />
      </button>

      {open ? (
        <div
          role="menu"
          className="animate-scale-in absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-line bg-white shadow-pop"
        >
          <div className="border-b border-line px-4 py-2.5 bg-slate-50">
            <p className="text-[10px] font-bold uppercase tracking-wider text-ink-3">
              Your Workspaces
            </p>
          </div>
          <ul className="max-h-64 overflow-y-auto py-1.5 scroll-thin">
            {companies.map((company) => {
              const active = company.id === currentCompany.id;
              return (
                <li key={company.id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      selectCompany(company.id);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm transition cursor-pointer ${
                      active
                        ? "bg-brand-50/80 font-bold text-brand-700"
                        : "text-ink hover:bg-slate-50"
                    }`}
                  >
                    <Avatar name={company.name} email={company.slug} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate" title={company.name}>{company.name}</span>
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-ink-3">{ROLE_LABELS[company.role]}</span>
                    </span>
                    {active && <Check className="size-3.5 text-brand-600 shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
          <a
            href="/"
            role="menuitem"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2 border-t border-line px-4 py-3 text-sm font-bold text-brand-600 hover:bg-brand-50 transition cursor-pointer"
          >
            <ArrowLeft className="size-4" aria-hidden />
            Back to Business Intelligence
          </a>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Sidebar                                                                     */
/* -------------------------------------------------------------------------- */

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

export function Sidebar({
  collapsed: unpinned,
  onToggle,
  mobileOpen,
  onMobileClose,
}: {
  collapsed: boolean;
  onToggle: () => void;
  mobileOpen: boolean;
  onMobileClose: () => void;
}) {
  const { profile, user, role, signOut } = useAuth();
  const bi = useBiAuth();
  const navigate = useNavigate();
  // As in BI: when it is not pinned the menu is hidden, with only a small arrow on the edge. The mouse on the arrow
  // (or a tap) opens it over the page; it closes again when the mouse leaves.
  const [hovered, setHovered] = useState(false);
  const closed = unpinned && !hovered && !mobileOpen;

  const items: NavItem[] = [
    { to: "/crm", label: "Dashboard", icon: LayoutDashboard, end: true },
    { to: "/crm/my-day", label: "My Day", icon: Sun },
    { to: "/crm/leads", label: "Leads", icon: Contact },
    { to: "/crm/pipeline", label: "Sales Pipeline", icon: GitBranch },
    { to: "/crm/products", label: "Products", icon: Package },
    { to: "/crm/quotations", label: "Quotations", icon: ReceiptText },
    { to: "/crm/campaigns", label: "Campaign Manager", icon: Megaphone },
    { to: "/crm/posts", label: "Create Post", icon: SquarePen },
    { to: "/crm/web-forms", label: "Web Forms", icon: FileText },
    { to: "/crm/inbox", label: "Inbox", icon: MessagesSquare },
    { to: "/crm/customer-portal", label: "Customer Portal", icon: Globe },
    { to: "/crm/automations", label: "Automations", icon: Workflow },
    { to: "/crm/follow-ups", label: "Follow-ups", icon: CalendarClock },
    { to: "/crm/calendar", label: "Calendar", icon: CalendarDays },
    { to: "/crm/analytics", label: "Analytics & Reports", icon: BarChart3 },
    { to: "/crm/call-reports", label: "Call Reports", icon: FileAudio },
    { to: "/crm/team", label: "Team Management", icon: ShieldCheck },
    { to: "/crm/integrations", label: "Integrations", icon: Plug },
    { to: "/crm/conversions", label: "Conversion Tracking", icon: Target },
    { to: "/crm/notifications", label: "Notifications", icon: Bell },
    { to: "/crm/settings", label: "Settings", icon: Settings },
    { to: "/crm/audit-log", label: "Audit Log", icon: History },
  ];

  // A viewer has no integration permissions at all — hide the entry rather
  // than show a page the role cannot read. (The route still guards itself.)
  // the menus given in BI (Access Management, under CRM) and allowed by the CRM role
  const menuKey = new Map(CRM_MENUS.map((m) => [m.path, m.key]));
  const visible = items.filter(
    (item) => (!["/crm/integrations", "/crm/web-forms", "/crm/conversions"].includes(item.to) || can(role, PERMISSIONS.INTEGRATION_READ))
      && (item.to !== "/crm/audit-log" || can(role, PERMISSIONS.AUDIT_READ))
      && (bi.permissions === null || !menuKey.has(item.to) || bi.canView(menuKey.get(item.to)!))
      && (bi.permissions === null || !CRM_SHARED_PAGES[item.to] || CRM_SHARED_PAGES[item.to].some((k) => bi.canView(k))),
  );

  const name = profile?.full_name || user?.email || "Account";
  const half = Math.ceil(visible.length / 2);
  const columns = [visible.slice(0, half), visible.slice(half)];
  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const label = <span className="truncate">{item.label}</span>;
    return (
      <li key={item.to}>
        <NavLink
          to={item.to}
          end={item.end}
          onClick={onMobileClose}
          className={({ isActive }) =>
            [
              "group relative flex items-center gap-2 rounded-lg px-2.5 py-[7px] text-xs font-semibold transition-all duration-150",
              isActive
                ? "bg-gradient-to-r from-brand-50 to-indigo-50/50 text-brand-700 shadow-2xs"
                : "text-ink-2 hover:bg-slate-50 hover:text-ink",
            ].join(" ")
          }
        >
          {({ isActive }) => (
            <>
              {isActive && (
                <span className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-r-full bg-brand-600" />
              )}
              <Icon
                className={`size-4 shrink-0 transition-colors ${
                  isActive ? "text-brand-600" : "text-ink-3 group-hover:text-ink"
                }`}
                aria-hidden
              />
              {label}
            </>
          )}
        </NavLink>
      </li>
    );
  };

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          aria-label="Close navigation"
          onClick={onMobileClose}
          className="fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm lg:hidden transition-opacity"
        />
      ) : null}

      {closed ? (
        <button
          type="button"
          onMouseEnter={() => setHovered(true)}
          onClick={() => setHovered(true)}
          aria-label="Open menu"
          className="fixed left-0 top-1/2 z-50 hidden h-14 w-4 -translate-y-1/2 items-center justify-center rounded-r-lg bg-brand-600 text-white shadow-lg transition-all hover:w-5 lg:flex"
        >
          <ChevronRight className="size-3.5" aria-hidden />
        </button>
      ) : null}
      {unpinned && hovered ? (
        // a tap outside closes it on a touch screen (there is no mouse to leave)
        <div className="fixed inset-0 z-40 hidden lg:block" onClick={() => setHovered(false)} aria-hidden />
      ) : null}

      <aside
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className={[
          "crm-sidebar fixed inset-y-0 left-0 z-50 flex flex-col border-r border-line bg-surface transition-[transform,visibility] duration-300 ease-out",
          "w-64 lg:w-[22rem]",
          mobileOpen ? "translate-x-0" : closed ? "invisible -translate-x-full" : "invisible -translate-x-full lg:visible lg:translate-x-0",
          unpinned && !mobileOpen ? "lg:shadow-pop" : "",
        ].join(" ")}
        aria-label="Main navigation"
      >
        {/* Brand header */}
        <div className="flex h-14 shrink-0 items-center gap-2.5 border-b border-line/80 px-4">
          <img src="/argus-mark.svg" alt="Argus" className="h-9 w-auto shrink-0 rounded-lg shadow-sm ring-1 ring-line/70" />
          <div className="min-w-0">
            <span className="font-display text-base font-extrabold tracking-tight text-ink block leading-none">
              Argus Leads
            </span>
            <span className="text-[10px] font-bold text-brand-600 tracking-wider uppercase block mt-1">
              CRM Suite
            </span>
          </div>
          <button
            type="button"
            onClick={onMobileClose}
            aria-label="Close navigation"
            className="ml-auto rounded-lg p-1.5 text-ink-3 hover:bg-slate-100 lg:hidden cursor-pointer"
          >
            <PanelLeft className="size-4" aria-hidden />
          </button>
        </div>

        {/* Navigation links: one column on a phone; on a wide screen two columns in menu order, like BI, so the whole
            menu fits without scrolling */}
        <nav className="flex-1 overflow-y-auto px-2 py-2 scroll-thin">
          <ul className="space-y-px lg:hidden">{visible.map(renderItem)}</ul>
          <div className="hidden items-start gap-1.5 lg:flex">
            {columns.map((col, i) => (
              <ul key={i} className="min-w-0 flex-1 space-y-px">{col.map(renderItem)}</ul>
            ))}
          </div>
        </nav>

        {/* Back to the rest of BI */}
        <div className="shrink-0 px-2.5 pb-2">
          <a
            href="/"
            title="Back to Business Intelligence"
            className="flex items-center gap-2.5 rounded-lg bg-brand-600 px-3 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-brand-700"
          >
            <ArrowLeft className="size-4 shrink-0" aria-hidden />
            <span className="truncate">Back to BI</span>
          </a>
        </div>

        {/* User profile & sidebar toggle */}
        <div className="shrink-0 border-t border-line/80 bg-slate-50/40 px-3 py-2">
          <div className="flex items-center gap-3">
            <Avatar name={profile?.full_name} email={user?.email} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-ink leading-tight">{name}</p>
              <p className="truncate text-[10px] text-ink-3 font-medium">{user?.email}</p>
            </div>
            <button
              type="button"
              onClick={() => void signOut().then(() => navigate("/"))}
              aria-label="Sign out"
              title="Sign out"
              className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
            >
              <LogOut className="size-4" aria-hidden />
            </button>
          </div>

          <button
            type="button"
            onClick={() => { setHovered(false); onToggle(); }}
            aria-pressed={!unpinned}
            className="mt-2 hidden w-full items-center justify-center gap-2 rounded-lg border border-line bg-surface py-1 text-xs font-semibold text-ink-3 transition hover:border-line-strong hover:text-ink shadow-2xs lg:flex cursor-pointer"
          >
            <ChevronRight className={`size-3.5 transition-transform duration-300 ${unpinned ? "" : "rotate-180"}`} aria-hidden />
            {unpinned ? "Pin Menu Open" : "Collapse Menu"}
          </button>
        </div>
      </aside>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Topbar                                                                      */
/* -------------------------------------------------------------------------- */

export function Topbar({ onOpenMobile }: { onOpenMobile: () => void }) {
  const { profile, user } = useAuth();
  const navigate = useNavigate();

  return (
    <header className="glass-header sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 px-4 sm:px-6">
      <button
        type="button"
        onClick={onOpenMobile}
        aria-label="Open navigation"
        className="rounded-xl p-2 text-ink-2 hover:bg-slate-100 transition lg:hidden cursor-pointer"
      >
        <PanelLeft className="size-5" aria-hidden />
      </button>

      {/* A page can put its own items here, just before the bell (the Sales Pipeline shows its stage counts) */}
      <div id="crm-topbar-slot" className="flex min-w-0 flex-1 items-center justify-end" />

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-3">
        <NotificationBell />

        <CompanySwitcher />

        <button
          type="button"
          onClick={() => navigate("/crm/settings")}
          aria-label="Your profile"
          title="Profile settings"
          className="rounded-xl transition ring-2 ring-transparent hover:ring-brand-500/20 cursor-pointer"
        >
          <Avatar name={profile?.full_name} email={user?.email} size="sm" />
        </button>
      </div>
    </header>
  );
}
