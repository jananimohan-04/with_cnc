import { simCallClick } from "@/lib/simcalls/placeCall";
import { claimOnCall } from "../lib/claim";
import { BulkSendModal, type BulkChannel } from "@/components/BulkSendModal";
import { useAuth as useBiAuth } from "@/contexts/AuthContext";
import { leadPeople, logBulkOnLeads } from "../lib/bulkSend";
import { LibraryPicker } from "@/components/LibraryPicker";
import { prepareShareFiles, type ShareFile } from "@/lib/shareMedia";
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  Download,
  Filter,
  Inbox,
  Plus,
  Search,
  Sheet,
  Trash2,
  Upload,
  X,
  GitMerge,
  Mail,
  MessageCircle,
  Phone,
  Share2,
  UserCheck,
} from "lucide-react";
import { api, listOf } from "../lib/api";
import { useAsync, useDebounced } from "../lib/hooks";
import { ScoreChip, type LeadScore } from "../components/LeadInsights";
import { describeError } from "../lib/hooks";
import { useToast } from "../providers/ToastProvider";
import { useAuth } from "../providers/AuthProvider";
import { can, canAny, mayTouchLead, PERMISSIONS } from "../lib/permissions";
import {
  LEAD_PRIORITIES,
  LEAD_SOURCES,
  sourceOptions,
  LEAD_STATUSES,
  statusOptions,
  PRIORITY_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  type Lead,
  type LeadPriority,
  type LeadStatus,
} from "../lib/types";
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  Input,
  PriorityBadge,
  Select,
  StatusBadge,
  TableSkeleton,
  Textarea,
} from "../components/ui/primitives";
import { Avatar } from "../components/layout/Shell";
import { Pagination, TableWrap, Td, Th } from "../components/ui/pagebits";
import { Modal } from "../components/ui/Modal";
import { GoogleSheetsModal } from "../components/GoogleSheetsModal";
import { DuplicatesModal } from "../components/DuplicatesModal";
import { MultiSelect } from "../components/ui/MultiSelect";
import { ANY_SHEET, sheetLabel, type SheetFile } from "../lib/sheetFiles";
import { CREATED_PRESETS, createdLabel, createdRange } from "../lib/dateRange";
import { displayName, formatRelative, fromLocalInputValue, toLocalInputValue } from "../lib/format";
import { whatsappNumber } from "../lib/contact";

const VIEW_TABS = [
  { key: "active", label: "Active" },
  { key: "archived", label: "Archived" },
  { key: "all", label: "All" },
] as const;

type ViewTab = (typeof VIEW_TABS)[number]["key"];
type SortField =
  | "created_at"
  | "updated_at"
  | "full_name"
  | "status"
  | "priority"
  | "next_follow_up_at"
  | "organization";

interface ListPayload {
  data: Lead[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    pages: number;
    has_next: boolean;
    has_prev: boolean;
  };
}

/** Every field `POST /leads` accepts for a new lead, as a form string. */
interface NewLeadDraft {
  full_name: string;
  email: string;
  phone: string;
  organization: string;
  interested_in: string;
  job_title: string;
  website: string;
  source: string;
  campaign: string;
  status: LeadStatus;
  priority: LeadPriority;
  assigned_to: string;
  tags: string;
  notes: string;
  next_follow_up_at: string;
}

const EMPTY_NEW_LEAD: NewLeadDraft = {
  full_name: "",
  email: "",
  phone: "",
  organization: "",
  interested_in: "",
  job_title: "",
  website: "",
  source: "manual",
  campaign: "",
  status: "new",
  priority: "medium",
  assigned_to: "",
  tags: "",
  notes: "",
  next_follow_up_at: "",
};

/**
 * Leads list.
 *
 * Filters, search, sort, paging and the view tab all live in the URL query
 * string, so a filtered view is shareable and survives a refresh. Bulk actions
 * are permission-gated twice — once here to hide the control, and again on the
 * server where a salesperson's rows are narrowed to their own.
 */
export default function Leads() {
  const { role, user } = useAuth();
  const isAssigner = role === "owner" || role === "admin";
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  // bulk WhatsApp / e-mail to the ticked leads
  const [bulkSend, setBulkSend] = useState<BulkChannel | null>(null);
  const [topbarSlot, setTopbarSlot] = useState<HTMLElement | null>(null);
  useEffect(() => { setTopbarSlot(document.getElementById("crm-topbar-slot")); }, []);
  // Share: Library images / videos to the ticked leads
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [shareFiles, setShareFiles] = useState<ShareFile[]>([]);
  const bi = useBiAuth();
  const [bulkModal, setBulkModal] = useState<null | "assign" | "status" | "tag">(null);
  const [bulkAssignee, setBulkAssignee] = useState("");
  const [bulkTag, setBulkTag] = useState("");
  const [bulkStatus, setBulkStatus] = useState<LeadStatus>("contacted");
  const [exporting, setExporting] = useState(false);

  // ---- URL-backed filter state -------------------------------------------
  const view = (searchParams.get("view") ?? "active") as ViewTab;
  const search = searchParams.get("q") ?? "";
  const sort = (searchParams.get("sort") ?? "created_at") as SortField;
  const order = (searchParams.get("order") ?? "desc") as "asc" | "desc";
  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(10, Number(searchParams.get("size") ?? 25) || 25));
  const statusFilter = searchParams.getAll("status");
  const priorityFilter = searchParams.getAll("priority");
  const sourceFilter = searchParams.getAll("source");
  const assignedFilter = searchParams.getAll("assigned_to");
  const followUpWindow = searchParams.get("follow_up") ?? "";
  const campaignFilter = searchParams.getAll("campaign");
  const sheetFilter = searchParams.getAll("sheet");
  const createdPreset = searchParams.get("created") ?? "";
  const createdFrom = searchParams.get("from");
  const createdTo = searchParams.get("to");

  const [searchDraft, setSearchDraft] = useState(search);
  const debouncedSearch = useDebounced(searchDraft, 350);

  const patchParams = useCallback(
    (patch: Record<string, string | string[] | null>, resetPage = true) => {
      setSearchParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries(patch)) {
            next.delete(key);
            if (value === null || value === "") continue;
            if (Array.isArray(value)) value.forEach((v) => v && next.append(key, v));
            else next.set(key, value);
          }
          if (resetPage && !("page" in patch)) next.delete("page");
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Push the debounced search term into the URL as the user types.
  useEffect(() => {
    if (debouncedSearch !== search) patchParams({ q: debouncedSearch || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const query = useMemo(() => {
    const params: Record<string, unknown> = {
      page,
      page_size: pageSize,
      sort,
      order,
      view,
    };
    if (search) params.search = search;
    if (statusFilter.length) params.status = statusFilter;
    if (priorityFilter.length) params.priority = priorityFilter;
    if (sourceFilter.length) params.source = sourceFilter;
    // The assignee dropdown carries two UI-only sentinels. Translate them into
    // what the API really understands — a concrete user id, or the dedicated
    // `unassigned` flag — instead of sending "__me" as if it were a user id
    // (which would quietly match no rows).
    const realAssignees = assignedFilter.filter((v) => v !== "__me" && v !== "__none");
    if (assignedFilter.includes("__me") && user?.id) realAssignees.push(user.id);
    if (realAssignees.length) params.assigned_to = realAssignees;
    if (assignedFilter.includes("__none")) params.unassigned = true;
    if (followUpWindow) params.follow_up = followUpWindow;
    if (campaignFilter.length) params.campaign = campaignFilter;
    if (sheetFilter.length) params.sheet = sheetFilter;
    const range = createdRange(createdPreset, createdFrom, createdTo);
    if (range.from) params.created_from = range.from;
    if (range.to) params.created_to = range.to;
    return params;
  }, [
    page, pageSize, sort, order, view, search,
    statusFilter, priorityFilter, sourceFilter, assignedFilter, followUpWindow, user?.id,
    campaignFilter, sheetFilter, createdPreset, createdFrom, createdTo,
  ]);

  // campaign names on this company's leads, for the campaign filter
  const campaignList = useAsync<{ campaigns: { name: string; count: number }[]; without_campaign: number }>(
    (signal) => api.get("/leads/campaign-names", undefined, { signal }),
    [],
  );

  // the Excel / CSV files and Google Sheets leads came from, for the sheet filter
  const sheetList = useAsync<{ files: SheetFile[] }>((signal) => api.get("/leads/sheets", undefined, { signal }), []);
  const sheetName = (key: string) => (key === ANY_SHEET ? "All sheets" : sheetList.data?.files.find((f) => f.key === key)?.label ?? sheetLabel(key));

  const leads = useAsync<ListPayload>(
    (signal) => api.get<ListPayload>("/leads", query, { signal }),
    [JSON.stringify(query)],
  );
  // Google Sheets: the window, and a reload when the automatic sync (AppShell) brought new leads in
  const [sheetsOpen, setSheetsOpen] = useState(false);
  const [dupOpen, setDupOpen] = useState(false);
  // leads that share an e-mail / phone with another lead (shown in rose); refreshed with the list
  const dupIds = useAsync<{ ids: string[] }>((signal) => api.get<{ ids: string[] }>("/leads/duplicate-ids", undefined, { signal }), [JSON.stringify(query)]);
  const duplicateSet = useMemo(() => new Set(dupIds.data?.ids ?? []), [dupIds.data]);
  const refetchLeads = leads.refetch;
  const refetchDup = dupIds.refetch;
  useEffect(() => {
    const onSynced = () => { void refetchLeads(); void refetchDup(); };
    window.addEventListener("crm:leads-synced", onSynced);
    return () => window.removeEventListener("crm:leads-synced", onSynced);
  }, [refetchLeads, refetchDup]);

  const members = useAsync<{ data: { user_id: string; profile?: { full_name?: string | null; email?: string | null } | null; role: string | null }[] }>(
    (signal) =>
      api.get("/members", { all: "1" }, { signal }) as Promise<
        { data: { user_id: string; profile?: { full_name?: string | null; email?: string | null } | null; role: string | null }[] }
      >,
    [],
    { enabled: canAny(role, PERMISSIONS.LEAD_BULK, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN) },
  );

  // ---- change status / priority / assignee / follow-up right in the table row ----------------
  const [savingCell, setSavingCell] = useState<string | null>(null);
  async function patchRow(lead: Lead, field: string, payload: Record<string, unknown>) {
    const key = `${lead.id}:${field}`;
    setSavingCell(key);
    try {
      const updated = await api.patch<Lead>(`/leads/${lead.id}`, payload);
      leads.setData((current) =>
        current ? { ...current, data: current.data.map((row) => (row.id === lead.id ? { ...row, ...updated } : row)) } : current,
      );
    } catch (error) {
      toast.fromError(error, "Could not save the change.");
    } finally {
      setSavingCell((k) => (k === key ? null : k));
    }
  }

  // ---- create lead (opened by ?new=1 from the Dashboard, Pipeline and here) --
  const navigate = useNavigate();
  const newParam = searchParams.get("new");
  const [createOpen, setCreateOpen] = useState(false);
  const [createBusy, setCreateBusy] = useState(false);
  const [createErrors, setCreateErrors] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState<NewLeadDraft>(EMPTY_NEW_LEAD);
  const [moreOpen, setMoreOpen] = useState(false);

  useEffect(() => {
    if (newParam === "1" && can(role, PERMISSIONS.LEAD_CREATE)) {
      setCreateErrors({});
      setDraft(EMPTY_NEW_LEAD);
      setMoreOpen(false);
      setCreateOpen(true);
    }
  }, [newParam, role]);

  function closeCreate() {
    setCreateOpen(false);
    setCreateErrors({});
    if (newParam !== null) patchParams({ new: null });
  }

  function setField<K extends keyof NewLeadDraft>(key: K, value: NewLeadDraft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setCreateErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }

  async function createLead() {
    const errors: Record<string, string> = {};
    if (!draft.full_name.trim()) errors.full_name = "A name is required.";
    if (!draft.phone.trim()) errors.phone = "A phone number is required.";
    else if (draft.phone.replace(/\D/g, "").length < 6) errors.phone = "That doesn't look like a phone number.";
    if (draft.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim()))
      errors.email = "That doesn't look like an e-mail address.";
    if (draft.website.trim() && !/^https?:\/\/.+\..+/i.test(draft.website.trim()))
      errors.website = "Include https://";
    setCreateErrors(errors);
    // an error in a hidden field opens "More details" so it can be seen
    if (errors.website) setMoreOpen(true);
    if (Object.keys(errors).length > 0) return;

    setCreateBusy(true);
    try {
      const created = await api.post<Lead>("/leads", {
        full_name: draft.full_name.trim(),
        email: draft.email.trim() || null,
        phone: draft.phone.trim() || null,
        organization: draft.organization.trim() || null,
        interested_in: draft.interested_in.trim() || null,
        job_title: draft.job_title.trim() || null,
        website: draft.website.trim() || null,
        source: draft.source,
        campaign: draft.campaign.trim() || null,
        status: draft.status,
        priority: draft.priority,
        assigned_to: draft.assigned_to || null,
        tags: draft.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        notes: draft.notes.trim() || null,
        next_follow_up_at: draft.next_follow_up_at
          ? fromLocalInputValue(draft.next_follow_up_at)
          : null,
      });

      closeCreate();
      toast.push({
        kind: "success",
        title: "Lead created",
        description: `${created.full_name} · ${STATUS_LABELS[created.status]}`,
        action: { label: "Open", onClick: () => navigate(`/crm/leads/${created.id}`) },
      });
      await leads.refetch();
    } catch (error) {
      const fieldErrors = (error as { fieldErrors?: Record<string, string> }).fieldErrors;
      if (fieldErrors) setCreateErrors(fieldErrors);
      toast.fromError(error, "Could not create the lead.");
    } finally {
      setCreateBusy(false);
    }
  }

  const rows = leads.data?.data ?? [];
  const pagination = leads.data?.pagination;
  const activeFilterCount =
    statusFilter.length +
    priorityFilter.length +
    sourceFilter.length +
    assignedFilter.length +
    campaignFilter.length +
    sheetFilter.length +
    (createdPreset ? 1 : 0) +
    (followUpWindow ? 1 : 0);

  // ---- selection ----------------------------------------------------------
  const allIds = useMemo(() => rows.map((r) => r.id), [rows]);
  const scores = useAsync<{ scores: Record<string, LeadScore> }>(
    (signal) => api.post("/leads/scores", { ids: allIds }, { signal }),
    [allIds.join(",")],
    { enabled: allIds.length > 0 },
  );
  // only Hot and Warm are shown in the list: a fresh sheet of leads is all Cold, which says nothing
  const warmScore = (id: string) => { const s = scores.data?.scores?.[id]; return s && s.grade !== "cold" ? s : undefined; };
  const allSelected = allIds.length > 0 && allIds.every((id) => selected.has(id));
  const someSelected = allIds.some((id) => selected.has(id));

  function toggleSelect(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(allIds));
  }

  // ---- sort ---------------------------------------------------------------
  function onSortClick(field: SortField) {
    if (sort === field) patchParams({ order: order === "asc" ? "desc" : "asc" });
    else patchParams({ sort: field, order: field === "full_name" || field === "organization" ? "asc" : "desc" });
  }

  function clearFilters() {
    setSearchDraft("");
    setSearchParams(
      (current) => {
        const next = new URLSearchParams();
        const v = current.get("view");
        if (v) next.set("view", v);
        return next;
      },
      { replace: true },
    );
  }

  // ---- bulk actions -------------------------------------------------------
  // only the CRM owner / admin (BI Super Admin, Company Admin) give leads to others; everyone else takes leads for themselves
  const bulkActions = [
    {
      key: "status",
      label: "Change status",
      allowed: canAny(role, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN),
    },
    { key: "assign", label: "Assign to…", allowed: isAssigner },
    { key: "take", label: "Take for me", allowed: !isAssigner && canAny(role, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN) },
    { key: "archive", label: "Archive", allowed: can(role, PERMISSIONS.LEAD_ARCHIVE) },
    { key: "unarchive", label: "Restore", allowed: can(role, PERMISSIONS.LEAD_ARCHIVE) },
    { key: "tag", label: "Add tag", allowed: can(role, PERMISSIONS.LEAD_BULK) },
    { key: "delete", label: "Delete", allowed: can(role, PERMISSIONS.LEAD_DELETE) },
  ] as const;

  async function runBulk(action: string, extra: Record<string, unknown> = {}) {
    if (selected.size === 0) return;
    setBulkBusy(true);
    try {
      const result = await api.post<{ requested: number; updated: number; skipped: string[] }>(
        "/leads/bulk",
        { action, lead_ids: [...selected], ...extra },
      );
      toast.success(
        `${result.updated} lead${result.updated === 1 ? "" : "s"} updated`,
        result.skipped.length
          ? `${result.skipped.length} skipped — you can only change leads assigned to you or you created.`
          : undefined,
      );
      setSelected(new Set());
      setBulkModal(null);
      await leads.refetch();
    } catch (error) {
      toast.fromError(error, "Bulk update failed.");
    } finally {
      setBulkBusy(false);
    }
  }

  // ---- CSV export ---------------------------------------------------------
  async function exportCsv() {
    setExporting(true);
    try {
      const query2: Record<string, unknown> = { ...query };
      delete query2.page;
      delete query2.page_size;
      delete query2.sort;
      delete query2.order;
      const csv = await api.get<string>("/leads/export", query2);
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `leads-${view}-${stamp}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Export downloaded", "The file reflects the current filters.");
    } catch (error) {
      toast.fromError(error, "Export failed.");
    } finally {
      setExporting(false);
    }
  }

  const memberOptions = listOf(members.data);
  const memberLabel = (m: (typeof memberOptions)[number]) =>
    `${displayName(m.profile ?? null)}${m.user_id === user?.id ? " (me)" : ""} — ${m.role ?? "no CRM access yet (becomes tele-caller)"}`;

  return (
    <div className="w-full space-y-2">
      {(() => {
        // title, count and buttons on one line in the top bar, before the bell (like the Sales Pipeline)
        const titleLine = (
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <h1 className="shrink-0 whitespace-nowrap font-display text-lg font-extrabold text-ink">Leads</h1>
            <span className="shrink-0 whitespace-nowrap text-xs text-ink-3">
              {pagination ? `${pagination.total} in this view` : "Loading…"}
            </span>
            <div className="ml-auto flex min-w-0 items-center gap-1.5 overflow-x-auto">
            {duplicateSet.size > 0 ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setDupOpen(true)}
                icon={<GitMerge className="size-4 text-rose-600" aria-hidden />}
                title="Leads that share an e-mail or phone"
              >
                Duplicates ({duplicateSet.size})
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void exportCsv()}
              loading={exporting}
              icon={<Download className="size-4" aria-hidden />}
            >
              Export CSV
            </Button>
            {can(role, PERMISSIONS.LEAD_IMPORT) ? (
              <Button size="sm" variant="secondary" onClick={() => setSheetsOpen(true)} icon={<Sheet className="size-4" aria-hidden />}>
                Google Sheets
              </Button>
            ) : null}
            {can(role, PERMISSIONS.LEAD_IMPORT) ? (
              <Link to="/crm/leads/import">
                <Button size="sm" variant="secondary" icon={<Upload className="size-4" aria-hidden />}>
                  Import CSV
                </Button>
              </Link>
            ) : null}
            {can(role, PERMISSIONS.LEAD_CREATE) ? (
              <Link to="/crm/leads?new=1">
                <Button size="sm" variant="primary" icon={<Plus className="size-4" aria-hidden />}>
                  New lead
                </Button>
              </Link>
            ) : null}
            </div>
          </div>
        );
        return topbarSlot ? createPortal(titleLine, topbarSlot) : titleLine;
      })()}

      <DuplicatesModal open={dupOpen} onClose={() => setDupOpen(false)} />
      <GoogleSheetsModal open={sheetsOpen} onClose={() => setSheetsOpen(false)} onSynced={() => { void leads.refetch(); void dupIds.refetch(); void sheetList.refetch(); }} />

      {/* ------------------------------------------------------------ view tabs */}
      {/* ------------------------------------------------------------ view tabs & search/filters */}
      <div className="lead-bar">
      <div className="lead-bar-row flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="lead-bar-tabs inline-flex shrink-0 self-start rounded-xl border border-line bg-surface-2/70 p-1 shadow-xs lg:self-auto">
          {VIEW_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => patchParams({ view: tab.key })}
              aria-pressed={view === tab.key}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all duration-150 ${
                view === tab.key
                  ? "bg-surface text-ink shadow-xs ring-1 ring-black/5"
                  : "text-ink-3 hover:text-ink hover:bg-surface/50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* crm.css keeps these in one line where there is room (not while two dates are being typed) */}
        <div className={`lead-filters flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:justify-end ${createdPreset === "custom" ? "" : "lead-filters-line"}`}>
          <div className="lead-search relative min-w-44 flex-1 sm:max-w-xs">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-4"
              aria-hidden
            />
            <Input
              id="global-search"
              value={searchDraft}
              onChange={(event) => setSearchDraft(event.target.value)}
              placeholder="Search leads, emails, companies…"
              className="pl-9 pr-8 text-xs h-9 bg-surface"
              aria-label="Search leads"
            />
            {searchDraft ? (
              <button
                type="button"
                onClick={() => setSearchDraft("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-ink-3 hover:text-ink"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            ) : null}
          </div>

          <MultiSelect
            label="Status"
            value={statusFilter}
            onChange={(next) => patchParams({ status: next })}
            options={LEAD_STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] }))}
          />

          <MultiSelect
            label="Source"
            value={sourceFilter}
            onChange={(next) => patchParams({ source: next })}
            options={LEAD_SOURCES.map((source) => ({ value: source, label: SOURCE_LABELS[source] ?? source }))}
          />

          <MultiSelect
            label="Campaign"
            width="w-72"
            value={campaignFilter}
            onChange={(next) => patchParams({ campaign: next })}
            options={[
              ...(campaignList.data?.campaigns ?? []).map((c) => ({ value: c.name, label: c.name, hint: String(c.count) })),
              ...(campaignList.data?.without_campaign
                ? [{ value: "__none", label: "No campaign", hint: String(campaignList.data.without_campaign) }]
                : []),
              // a campaign chosen through the URL that no lead carries any more still shows, so it can be cleared
              ...campaignFilter
                .filter((c) => c !== "__none" && !(campaignList.data?.campaigns ?? []).some((x) => x.name === c))
                .map((c) => ({ value: c, label: c, hint: "0" })),
            ]}
          />

          <MultiSelect
            label="Sheet"
            width="w-72"
            value={sheetFilter}
            onChange={(next) => patchParams({ sheet: next })}
            options={[
              { value: ANY_SHEET, label: "All Excel / Google Sheets", hint: String((sheetList.data?.files ?? []).reduce((n, f) => n + f.count, 0)) },
              ...(sheetList.data?.files ?? []).map((f) => ({ value: f.key, label: f.label, hint: String(f.count) })),
              // a sheet chosen through the URL that has no lead any more still shows, so it can be cleared
              ...sheetFilter
                .filter((k) => k !== ANY_SHEET && !(sheetList.data?.files ?? []).some((f) => f.key === k))
                .map((k) => ({ value: k, label: sheetName(k), hint: "0" })),
            ]}
          />

          <MultiSelect
            label="Employee"
            value={assignedFilter}
            onChange={(next) => patchParams({ assigned_to: next })}
            options={[
              { value: "__me", label: "Assigned to me" },
              { value: "__none", label: "Unassigned" },
              ...memberOptions.map((member) => ({ value: member.user_id, label: displayName(member.profile ?? null) })),
            ]}
          />

          <MultiSelect
            label="Priority"
            width="w-44"
            value={priorityFilter}
            onChange={(next) => patchParams({ priority: next })}
            options={LEAD_PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABELS[priority] }))}
          />

          <Select
            aria-label="Filter by follow-up"
            value={followUpWindow}
            onChange={(event) => patchParams({ follow_up: event.target.value || null })}
            className={`h-9 w-auto shrink-0 min-w-32 text-xs ${followUpWindow ? "!border-brand-300 !bg-brand-50 font-semibold text-brand-800" : ""}`}
          >
            <option value="">Follow-up: All</option>
            <option value="overdue">Overdue</option>
            <option value="today">Due today</option>
            <option value="upcoming">Upcoming</option>
            <option value="none">No follow-up</option>
          </Select>

          <Select
            aria-label="Filter by date added"
            value={createdPreset}
            onChange={(event) => {
              const next = event.target.value;
              patchParams(next === "custom" ? { created: next } : { created: next || null, from: null, to: null });
            }}
            className={`h-9 w-auto shrink-0 min-w-32 text-xs ${createdPreset ? "!border-brand-300 !bg-brand-50 font-semibold text-brand-800" : ""}`}
          >
            <option value="">Added: All</option>
            {CREATED_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </Select>
          {createdPreset === "custom" ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-xs text-ink-3">
              <Input
                type="date"
                aria-label="Added from"
                value={createdFrom ?? ""}
                max={createdTo ?? undefined}
                onChange={(event) => patchParams({ from: event.target.value || null })}
                className="h-9 w-36 text-xs"
              />
              to
              <Input
                type="date"
                aria-label="Added until"
                value={createdTo ?? ""}
                min={createdFrom ?? undefined}
                onChange={(event) => patchParams({ to: event.target.value || null })}
                className="h-9 w-36 text-xs"
              />
            </span>
          ) : null}

          {activeFilterCount > 0 || search ? (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="text-xs text-brand-600 hover:text-brand-700">
              <Filter className="size-3.5" aria-hidden />
              Reset {activeFilterCount > 0 ? `(${activeFilterCount})` : ""}
            </Button>
          ) : null}
        </div>
      </div>
      </div>

      {/* -------------------------------------------------------- the filters in use, each removable */}
      {activeFilterCount > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ...statusFilter.map((v) => ({ key: "status", v, text: `Status: ${STATUS_LABELS[v as keyof typeof STATUS_LABELS] ?? v}` })),
            ...sourceFilter.map((v) => ({ key: "source", v, text: `Source: ${SOURCE_LABELS[v as keyof typeof SOURCE_LABELS] ?? v}` })),
            ...campaignFilter.map((v) => ({ key: "campaign", v, text: `Campaign: ${v === "__none" ? "No campaign" : v}` })),
            ...sheetFilter.map((v) => ({ key: "sheet", v, text: `Sheet: ${sheetName(v)}` })),
            ...assignedFilter.map((v) => ({
              key: "assigned_to",
              v,
              text: `Employee: ${
                v === "__me"
                  ? "Me"
                  : v === "__none"
                    ? "Unassigned"
                    : displayName(memberOptions.find((m) => m.user_id === v)?.profile ?? null)
              }`,
            })),
            ...priorityFilter.map((v) => ({ key: "priority", v, text: `Priority: ${PRIORITY_LABELS[v as keyof typeof PRIORITY_LABELS] ?? v}` })),
          ].map((chip) => (
            <button
              key={`${chip.key}:${chip.v}`}
              type="button"
              onClick={() =>
                patchParams({ [chip.key]: searchParams.getAll(chip.key).filter((x) => x !== chip.v) })
              }
              className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100"
              title="Remove this filter"
            >
              {chip.text}
              <X className="size-3" aria-hidden />
            </button>
          ))}
          {followUpWindow ? (
            <button
              type="button"
              onClick={() => patchParams({ follow_up: null })}
              className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100"
            >
              Follow-up: {{ overdue: "Overdue", today: "Due today", upcoming: "Upcoming", none: "No follow-up" }[followUpWindow] ?? followUpWindow}
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
          {createdPreset ? (
            <button
              type="button"
              onClick={() => patchParams({ created: null, from: null, to: null })}
              className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-0.5 text-[11px] font-semibold text-brand-800 ring-1 ring-brand-200 hover:bg-brand-100"
            >
              Added: {createdLabel(createdPreset, createdFrom, createdTo)}
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* -------------------------------------------------------- bulk action bar */}
      {selected.size > 0 ? (
        <div
          role="region"
          aria-label="Bulk actions"
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-brand-200/80 bg-brand-50/70 backdrop-blur-xs px-4 py-3 shadow-sm animate-scale-in"
        >
          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white shadow-xs">
            {selected.size} selected
          </span>
          <div className="h-4 w-px bg-brand-200" aria-hidden />
          {bulkActions.map((action) =>
            action.allowed ? (
              <Button
                key={action.key}
                size="sm"
                variant={action.key === "delete" ? "danger" : "secondary"}
                onClick={() => {
                  if (action.key === "status") setBulkModal("status");
                  else if (action.key === "assign") setBulkModal("assign");
                  else if (action.key === "take") { if (user?.id) void runBulk("assign", { assigned_to: user.id }); }
                  else if (action.key === "tag") { setBulkTag(""); setBulkModal("tag"); }
                  else if (action.key === "delete") {
                    if (window.confirm(`Permanently delete ${selected.size} lead(s)? This cannot be undone.`))
                      void runBulk("delete");
                  } else void runBulk(action.key);
                }}
                disabled={bulkBusy}
              >
                {action.key === "archive" ? <Archive className="size-3.5" aria-hidden /> : null}
                {action.key === "unarchive" ? <ArchiveRestore className="size-3.5" aria-hidden /> : null}
                {action.key === "delete" ? <Trash2 className="size-3.5" aria-hidden /> : null}
                {action.label}
              </Button>
            ) : null,
          )}
          <Button size="sm" variant="secondary" onClick={() => setLibraryOpen(true)} disabled={bulkBusy}>
            <Share2 className="size-3.5 text-brand-600" aria-hidden /> Share
          </Button>
          <div className="h-4 w-px bg-brand-200" aria-hidden />
          <Button size="sm" variant="secondary" onClick={() => { setShareFiles([]); setBulkSend("whatsapp"); }} disabled={bulkBusy}>
            <MessageCircle className="size-3.5 text-emerald-600" aria-hidden /> WhatsApp
          </Button>
          <Button size="sm" variant="secondary" onClick={() => { setShareFiles([]); setBulkSend("email"); }} disabled={bulkBusy}>
            <Mail className="size-3.5 text-blue-600" aria-hidden /> E-mail
          </Button>
          <Button variant="ghost" size="sm" className="ml-auto text-ink-3 hover:text-ink text-xs" onClick={() => setSelected(new Set())}>
            Deselect all
          </Button>
        </div>
      ) : null}
      {libraryOpen ? (
        <LibraryPicker
          companyId={bi.company?.id}
          busy={libraryBusy}
          onClose={() => setLibraryOpen(false)}
          onPick={async (items, channel) => {
            setLibraryBusy(true);
            try {
              const files = await prepareShareFiles(items);
              if (!files.length) throw new Error("Could not open the picked files.");
              setShareFiles(files); setLibraryOpen(false); setBulkSend(channel);
            } catch (error) {
              toast.fromError(error, "Could not prepare the files.");
            } finally {
              setLibraryBusy(false);
            }
          }}
        />
      ) : null}
      {bulkSend ? (
        <BulkSendModal
          channel={bulkSend}
          files={shareFiles}
          people={leadPeople(rows.filter((r) => selected.has(r.id)))}
          companyId={bi.company?.id}
          senderName={bi.company?.company_name || "our company"}
          canWhatsApp={shareFiles.length ? bi.canDo("whatsapp", "create") : bi.canDo("whatsapp", "approve")}
          onClose={() => { setBulkSend(null); setShareFiles([]); }}
          onDone={async (sentTo, channel, text) => { await logBulkOnLeads(sentTo, channel, text); void leads.refetch(); }}
        />
      ) : null}

      {/* ---------------------------------------------------------------- table */}
      <Card>
        {leads.loading && !leads.data ? (
          <TableSkeleton rows={8} columns={6} />
        ) : leads.error && !leads.data ? (
          <ErrorState
            title="Couldn't load leads"
            description={describeError(leads.error)}
            onRetry={() => void leads.refetch()}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Inbox className="size-6" />}
            title={search || activeFilterCount ? "No leads match these filters" : "No leads yet"}
            description={
              search || activeFilterCount
                ? "Try widening the search or clearing a filter."
                : "Add a lead manually, import a CSV, or connect a lead form to start filling your pipeline."
            }
            action={
              search || activeFilterCount ? (
                <Button variant="outline" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : can(role, PERMISSIONS.LEAD_CREATE) ? (
                <Link to="/crm/leads?new=1">
                  <Button variant="primary" size="sm">
                    <Plus className="size-4" aria-hidden />
                    Add a lead
                  </Button>
                </Link>
              ) : null
            }
          />
        ) : (
          <>
            {/* phones: one card per lead (name, stage, next follow-up, call / WhatsApp); the table from sm up */}
            <ul className="space-y-2 sm:hidden" aria-label="Leads">
              {rows.map((lead) => {
                const isOverdue = !!lead.next_follow_up_at && new Date(lead.next_follow_up_at) < new Date();
                const isDuplicate = duplicateSet.has(lead.id);
                const cameAgain = (lead.tags ?? []).includes("came again");
                return (
                  <li key={lead.id} className={`rounded-xl border bg-surface p-3 shadow-card ${isDuplicate ? "border-rose-300 bg-rose-50/60" : cameAgain ? "border-amber-300 bg-amber-50/60" : "border-line/90"}`}>
                    <div className="flex items-start gap-2">
                      <Link to={`/crm/leads/${lead.id}`} className="flex min-w-0 flex-1 items-start gap-2">
                        <Avatar name={lead.full_name} email={lead.email} size="sm" />
                        <span className="min-w-0">
                          <span className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-ink">{lead.full_name}</span>
                            <ScoreChip score={warmScore(lead.id)} />
                          </span>
                          <span className="block truncate text-xs text-ink-3">
                            {[lead.organization === lead.full_name ? "" : lead.organization, SOURCE_LABELS[lead.source] ?? lead.source].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                      </Link>
                      {lead.phone ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <a href={`tel:${lead.phone.replace(/[^\d+]/g, "")}`} onClick={(e) => { void claimOnCall(role, lead); simCallClick(lead.phone ?? "")(e); }} aria-label={`Call ${lead.full_name}`}
                            className="grid size-9 place-items-center rounded-lg bg-brand-50 text-brand-700"><Phone className="size-4" /></a>
                          <a href={`https://wa.me/${whatsappNumber(lead.phone)}`} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${lead.full_name}`}
                            className="grid size-9 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><MessageCircle className="size-4" /></a>
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <StatusBadge status={lead.status} />
                      {isDuplicate ? <span className="rounded bg-rose-100 px-1.5 py-px font-bold uppercase text-rose-700">Duplicate</span> : null}
                      {cameAgain ? <span className="rounded bg-amber-100 px-1.5 py-px font-bold uppercase text-amber-800">Came again</span> : null}
                      <span className={`ml-auto ${isOverdue ? "font-semibold text-rose-600" : "text-ink-3"}`}>
                        {lead.next_follow_up_at
                          ? `${isOverdue ? "Overdue: " : "Next: "}${new Date(lead.next_follow_up_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`
                          : `Added ${formatRelative(lead.created_at)}`}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <TableWrap className="crm-leads-table hidden sm:block">
              <thead>
                <tr>
                  <Th className="w-10">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      ref={(el) => {
                        if (el) el.indeterminate = !allSelected && someSelected;
                      }}
                      onChange={toggleAll}
                      aria-label={allSelected ? "Deselect all rows" : "Select all rows"}
                      className="size-4 rounded border-line-strong accent-brand-600"
                    />
                  </Th>
                  <Th className="whitespace-nowrap" sortable active={sort === "full_name"} desc={order === "desc"} onSort={() => onSortClick("full_name")}>
                    Lead
                  </Th>
                  <Th className="w-28 whitespace-nowrap" sortable active={sort === "status"} desc={order === "desc"} onSort={() => onSortClick("status")}>
                    Status
                  </Th>
                  <Th className="w-24 whitespace-nowrap" sortable active={sort === "priority"} desc={order === "desc"} onSort={() => onSortClick("priority")}>
                    Priority
                  </Th>
                  <Th className="w-40 whitespace-nowrap">Source</Th>
                  <Th className="w-40 whitespace-nowrap">Assigned to</Th>
                  <Th className="w-44 whitespace-nowrap" sortable active={sort === "next_follow_up_at"} desc={order === "desc"} onSort={() => onSortClick("next_follow_up_at")}>
                    Follow-up
                  </Th>
                  <Th className="w-24 whitespace-nowrap" sortable active={sort === "created_at"} desc={order === "desc"} onSort={() => onSortClick("created_at")}>
                    Created
                  </Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((lead) => {
                  const selectedRow = selected.has(lead.id);
                  const isOverdue = lead.next_follow_up_at && new Date(lead.next_follow_up_at) < new Date();
                  // the same person again: "came again" (a new form fill, amber) or a second lead for them (rose)
                  const cameAgain = (lead.tags ?? []).includes("came again");
                  const isDuplicate = duplicateSet.has(lead.id);
                  return (
                    <tr
                      key={lead.id}
                      title={isDuplicate ? "Another lead has the same phone or e-mail" : cameAgain ? "This person came in again: see the notes" : undefined}
                      className={`group border-b border-line/75 transition-colors duration-150 hover:bg-surface-2/70 ${
                        selectedRow ? "bg-brand-50/50" : ""
                      } ${isDuplicate ? "crm-row-duplicate" : cameAgain ? "crm-row-came-again" : ""}`}
                    >
                      <Td>
                        <input
                          type="checkbox"
                          checked={selectedRow}
                          onChange={() => toggleSelect(lead.id)}
                          aria-label={`Select ${lead.full_name}`}
                          className="size-4 rounded border-line-strong text-brand-600 focus:ring-brand-500/20"
                        />
                      </Td>
                      <Td>
                        <Link to={`/crm/leads/${lead.id}`} className="flex items-center gap-2 group/link">
                          <Avatar name={lead.full_name} email={lead.email} size="xs" />
                          <span className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
                            <span className="truncate font-semibold text-ink group-hover/link:text-brand-600 transition-colors">
                              {lead.full_name}
                            </span>
                            <ScoreChip score={warmScore(lead.id)} />
                            {isDuplicate ? (
                              <span className="shrink-0 rounded bg-rose-100 px-1.5 py-px text-[10px] font-bold uppercase text-rose-700">Duplicate</span>
                            ) : null}
                            {cameAgain ? (
                              <span className="shrink-0 rounded bg-amber-100 px-1.5 py-px text-[10px] font-bold uppercase text-amber-800">Came again</span>
                            ) : null}
                            <span className="truncate text-[11px] text-ink-2">
                              {(lead.organization === lead.full_name ? "" : lead.organization) || lead.email || lead.phone || "—"}
                            </span>
                          </span>
                        </Link>
                      </Td>
                      <Td>
                        {mayTouchLead(role, lead, user?.id ?? null) ? (
                          <select
                            aria-label={`Status of ${lead.full_name}`}
                            value={lead.status}
                            disabled={savingCell === `${lead.id}:status`}
                            onChange={(e) => void patchRow(lead, "status", { status: e.target.value })}
                            className="crm-cell-select w-full"
                          >
                            {statusOptions(lead.status).map((st) => (
                              <option key={st} value={st}>{STATUS_LABELS[st]}</option>
                            ))}
                          </select>
                        ) : (
                          <StatusBadge status={lead.status} />
                        )}
                      </Td>
                      <Td>
                        {mayTouchLead(role, lead, user?.id ?? null) ? (
                          <select
                            aria-label={`Priority of ${lead.full_name}`}
                            value={lead.priority}
                            disabled={savingCell === `${lead.id}:priority`}
                            onChange={(e) => void patchRow(lead, "priority", { priority: e.target.value })}
                            className="crm-cell-select w-full"
                          >
                            {LEAD_PRIORITIES.map((pr) => (
                              <option key={pr} value={pr}>{PRIORITY_LABELS[pr]}</option>
                            ))}
                          </select>
                        ) : (
                          <PriorityBadge priority={lead.priority as LeadPriority} />
                        )}
                      </Td>
                      <Td>
                        <span className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
                          <span className="inline-flex shrink-0 items-center rounded-full bg-white/70 px-1.5 py-px text-[11px] font-semibold text-ink-2 border border-line">
                            {SOURCE_LABELS[lead.source] ?? lead.source}
                          </span>
                          {lead.campaign ? (
                            <span className="truncate text-[11px] text-ink-2" title={lead.campaign}>{lead.campaign}</span>
                          ) : null}
                        </span>
                      </Td>
                      <Td>
                        {isAssigner && memberOptions.length ? (
                          <select
                            aria-label={`Assignee of ${lead.full_name}`}
                            value={lead.assigned_to ?? ""}
                            disabled={savingCell === `${lead.id}:assigned_to`}
                            onChange={(e) => void patchRow(lead, "assigned_to", { assigned_to: e.target.value || null })}
                            className="crm-cell-select w-full"
                          >
                            <option value="">Unassigned</option>
                            {memberOptions.map((m) => (
                              <option key={m.user_id} value={m.user_id}>
                                {(m.profile?.full_name || m.profile?.email || m.user_id.slice(0, 8)) + (m.user_id === user?.id ? " (me)" : "")}
                              </option>
                            ))}
                          </select>
                        ) : !lead.assigned_to && user?.id && canAny(role, PERMISSIONS.LEAD_UPDATE_ANY, PERMISSIONS.LEAD_UPDATE_OWN) ? (
                          <button
                            type="button"
                            disabled={savingCell === `${lead.id}:assigned_to`}
                            onClick={() => void patchRow(lead, "assigned_to", { assigned_to: user.id })}
                            className="inline-flex items-center gap-1 rounded-md border border-line px-2 py-0.5 text-[11px] font-semibold text-ink-2 hover:bg-surface-2"
                            title="Take this lead: it becomes yours"
                          >
                            <UserCheck className="size-3" aria-hidden /> Take
                          </button>
                        ) : lead.assignee ? (
                          <span className="flex items-center gap-2">
                            <Avatar name={lead.assignee.full_name} email={lead.assignee.email} size="xs" />
                            <span className="truncate text-xs font-medium text-ink-2">{displayName(lead.assignee)}</span>
                          </span>
                        ) : (
                          <span className="text-[11px] text-ink-2">Unassigned</span>
                        )}
                      </Td>
                      <Td>
                        {mayTouchLead(role, lead, user?.id ?? null) ? (
                          <input
                            type="datetime-local"
                            aria-label={`Next follow-up for ${lead.full_name}`}
                            key={`${lead.id}:${lead.next_follow_up_at ?? ""}`}
                            defaultValue={toLocalInputValue(lead.next_follow_up_at)}
                            disabled={savingCell === `${lead.id}:next_follow_up_at`}
                            title={lead.next_follow_up_at ? formatRelative(lead.next_follow_up_at) : "No follow-up yet: pick a date and time"}
                            onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                            onBlur={(e) => {
                              const next = e.target.value ? fromLocalInputValue(e.target.value) : null;
                              const before = lead.next_follow_up_at ? fromLocalInputValue(toLocalInputValue(lead.next_follow_up_at)) : null;
                              if (next !== before) void patchRow(lead, "next_follow_up_at", { next_follow_up_at: next });
                            }}
                            className={`crm-cell-select w-full ${isOverdue ? "!text-rose-600 !font-bold" : ""}`}
                          />
                        ) : lead.next_follow_up_at ? (
                          <span className={`inline-flex items-center text-xs font-medium ${isOverdue ? "text-rose-600 font-semibold" : "text-ink-2"}`}>
                            {formatRelative(lead.next_follow_up_at)}
                          </span>
                        ) : (
                          <span className="text-xs text-ink-2">—</span>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap text-[11px] text-ink-2">{formatRelative(lead.created_at)}</Td>
                    </tr>
                  );
                })}
              </tbody>
            </TableWrap>

            {pagination ? (
              <Pagination
                page={pagination.page}
                pages={pagination.pages}
                total={pagination.total}
                pageSize={pagination.page_size}
                label="leads"
                onPage={(next) => patchParams({ page: String(next) }, false)}
                onPageSize={(size) => patchParams({ size: String(size) })}
              />
            ) : null}
          </>
        )}
      </Card>

      {/* ------------------------------------------------------------- bulk modals */}
      <Modal
        open={bulkModal === "status"}
        onClose={() => setBulkModal(null)}
        title={`Change status for ${selected.size} lead(s)`}
        description="Rows you're not allowed to edit are skipped, and reported back to you."
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkModal(null)} disabled={bulkBusy}>
              Cancel
            </Button>
            <Button variant="primary" loading={bulkBusy} onClick={() => void runBulk("status", { status: bulkStatus })}>
              Apply
            </Button>
          </>
        }
      >
        <label className="block text-sm font-semibold text-ink">
          New status
          <select
            data-autofocus
            value={bulkStatus}
            onChange={(event) => setBulkStatus(event.target.value as LeadStatus)}
            className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/12"
          >
            {statusOptions().map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
      </Modal>

      <Modal
        open={bulkModal === "tag"}
        onClose={() => setBulkModal(null)}
        title={`Add a tag to ${selected.size} lead(s)`}
        description="Rows you're not allowed to edit are skipped, and reported back to you."
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkModal(null)} disabled={bulkBusy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={bulkBusy}
              disabled={!bulkTag.trim()}
              onClick={() => void runBulk("tag", { tag: bulkTag.trim() })}
            >
              Add tag
            </Button>
          </>
        }
      >
        <label className="block text-sm font-semibold text-ink">
          Tag
          <input
            data-autofocus
            value={bulkTag}
            maxLength={60}
            onChange={(event) => setBulkTag(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && bulkTag.trim() && !bulkBusy) void runBulk("tag", { tag: bulkTag.trim() });
            }}
            placeholder="e.g. hot, expo-2026"
            className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/12"
          />
        </label>
      </Modal>

      <Modal
        open={bulkModal === "assign"}
        onClose={() => setBulkModal(null)}
        title={`Assign ${selected.size} lead(s)`}
        description="Every BI user of this company is listed. Someone without CRM access gets the tele-caller role, then sees only their own leads and the unassigned ones."
        footer={
          <>
            <Button variant="secondary" onClick={() => setBulkModal(null)} disabled={bulkBusy}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={bulkBusy}
              disabled={!bulkAssignee}
              onClick={() =>
                void (bulkAssignee === "__clear"
                  ? runBulk("unassign")
                  : runBulk("assign", { assigned_to: bulkAssignee }))
              }
            >
              {bulkAssignee === "__clear" ? "Unassign" : "Assign"}
            </Button>
          </>
        }
      >
        <label className="block text-sm font-semibold text-ink">
          Team member
          <select
            data-autofocus
            value={bulkAssignee}
            onChange={(event) => setBulkAssignee(event.target.value)}
            className="mt-1.5 w-full rounded-lg border border-line bg-surface px-3.5 py-2 text-sm focus:border-brand-500 focus:outline-none focus:ring-4 focus:ring-brand-500/12"
          >
            <option value="">Choose a teammate…</option>
            <option value="__clear">Unassign</option>
            {memberOptions.map((member) => (
              <option key={member.user_id} value={member.user_id}>
                {memberLabel(member)}
              </option>
            ))}
          </select>
        </label>
        {members.error ? (
          <p className="mt-2 text-sm text-danger">Couldn't load the team list.</p>
        ) : null}
      </Modal>

      {/* -------------------------------------------------------- create lead */}
      <Modal
        open={createOpen}
        onClose={closeCreate}
        title="New lead"
        description="Name and phone are needed; the rest is optional."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={closeCreate} disabled={createBusy}>
              Cancel
            </Button>
            <Button variant="primary" loading={createBusy} onClick={() => void createLead()}>
              Create lead
            </Button>
          </>
        }
      >
<form
          className="grid gap-4 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            void createLead();
          }}
        >
          <Field label="Name" htmlFor="new-name" required error={createErrors.full_name} className="sm:col-span-2">
            <Input
              id="new-name"
              data-autofocus
              value={draft.full_name}
              invalid={Boolean(createErrors.full_name)}
              onChange={(event) => setField("full_name", event.target.value)}
              placeholder="Customer name"
              maxLength={200}
            />
          </Field>

          <Field label="Phone" htmlFor="new-phone" required error={createErrors.phone}>
            <Input
              id="new-phone"
              type="tel"
              value={draft.phone}
              onChange={(event) => setField("phone", event.target.value)}
              placeholder="+91 98765 43210"
              invalid={Boolean(createErrors.phone)}
              maxLength={50}
            />
          </Field>

          <Field label="E-mail" hint="Optional." htmlFor="new-email" error={createErrors.email}>
            <Input
              id="new-email"
              type="email"
              value={draft.email}
              invalid={Boolean(createErrors.email)}
              onChange={(event) => setField("email", event.target.value)}
              placeholder="name@company.com"
            />
          </Field>

          <Field label="Company" htmlFor="new-organization" hint="Optional.">
            <Input
              id="new-organization"
              value={draft.organization}
              onChange={(event) => setField("organization", event.target.value)}
              placeholder="Company name"
              maxLength={200}
            />
          </Field>

          <Field label="Interested product / service" htmlFor="new-interest" hint="Optional.">
            <Input
              id="new-interest"
              value={draft.interested_in}
              onChange={(event) => setField("interested_in", event.target.value)}
              placeholder="e.g. CNC machine, AMC service"
              maxLength={200}
            />
          </Field>

          <Field label="Source" htmlFor="new-source" hint="Filled in by itself for leads from connected platforms.">
            <Select
              id="new-source"
              value={draft.source}
              onChange={(event) => setField("source", event.target.value)}
            >
              {sourceOptions(draft.source).map((source) => (
                <option key={source} value={source}>
                  {SOURCE_LABELS[source]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Assigned employee" htmlFor="new-assignee" hint="Left empty, it stays unassigned.">
            <Select
              id="new-assignee"
              value={draft.assigned_to}
              onChange={(event) => setField("assigned_to", event.target.value)}
            >
              <option value="">Unassigned</option>
              {memberOptions.filter((member) => isAssigner || member.user_id === user?.id).map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  {memberLabel(member)}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Status" htmlFor="new-status">
            <Select
              id="new-status"
              value={draft.status}
              onChange={(event) => setField("status", event.target.value as LeadStatus)}
            >
              {statusOptions().map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Notes" htmlFor="new-notes" className="sm:col-span-2">
            <Textarea
              id="new-notes"
              value={draft.notes}
              onChange={(event) => setField("notes", event.target.value)}
              placeholder="Context the team should see on this lead's timeline."
              maxLength={20000}
            />
          </Field>

          {/* the rest of the lead's details stay available, out of the way */}
          <div className="sm:col-span-2">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              className="inline-flex items-center gap-1 text-sm font-semibold text-brand-600 hover:text-brand-700"
            >
              {moreOpen ? "Hide more details" : "More details"}
              <span aria-hidden className={`transition-transform ${moreOpen ? "rotate-180" : ""}`}>▾</span>
            </button>
            <span className="ml-2 text-xs text-ink-3">Job title, website, priority, campaign, next follow-up, tags</span>
          </div>

          {moreOpen ? (
            <>
          <Field label="Job title" htmlFor="new-job-title">
            <Input
              id="new-job-title"
              value={draft.job_title}
              onChange={(event) => setField("job_title", event.target.value)}
              placeholder="CTO"
              maxLength={200}
            />
          </Field>

          <Field label="Website" htmlFor="new-website" error={createErrors.website}>
            <Input
              id="new-website"
              type="url"
              value={draft.website}
              invalid={Boolean(createErrors.website)}
              onChange={(event) => setField("website", event.target.value)}
              placeholder="https://"
            />
          </Field>

          <Field label="Priority" htmlFor="new-priority">
            <Select
              id="new-priority"
              value={draft.priority}
              onChange={(event) => setField("priority", event.target.value as LeadPriority)}
            >
              {LEAD_PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {PRIORITY_LABELS[priority]}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Campaign" htmlFor="new-campaign">
            <Input
              id="new-campaign"
              value={draft.campaign}
              onChange={(event) => setField("campaign", event.target.value)}
              placeholder="spring-sale"
              maxLength={200}
            />
          </Field>

          <Field label="Next follow-up" htmlFor="new-follow-up" hint="Optional — schedules it too.">
            <Input
              id="new-follow-up"
              type="datetime-local"
              value={draft.next_follow_up_at}
              onChange={(event) => setField("next_follow_up_at", event.target.value)}
            />
          </Field>

          <Field label="Tags" htmlFor="new-tags" hint="Comma separated." className="sm:col-span-2">
            <Input
              id="new-tags"
              value={draft.tags}
              onChange={(event) => setField("tags", event.target.value)}
              placeholder="vip, enterprise"
            />
          </Field>
            </>
          ) : null}
        </form>
      </Modal>
    </div>
  );
}
