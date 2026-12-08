import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Camera,
  ChevronRight,
  Inbox,
  LifeBuoy,
  MapPin,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  UploadCloud,
  User,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { CameraCaptureButton } from '@/components/ui/CameraModal';
import { supabase } from '@/lib/supabase';
import {
  moduleLabel,
  supportApi,
  supportFileUrl,
  uploadPending,
  type SupportTicket,
  type SupportType,
  type TicketStatus,
} from '@/lib/support';
import { PriorityBadge, SupportStatusBadge, SupportTypeBadge } from './supportBadges';
import { TicketDetail } from './TicketDetail';

export function SupportReceiverView() {
  const { profile, company, isSuperAdmin, isCompanyAdmin, isSupport, canView, canDo } = useAuth();
  const navigate = useNavigate();

  const canHandle =
    isSuperAdmin ||
    isCompanyAdmin ||
    (isSupport && !profile?.support_read_only) ||
    canDo('onsite-support', 'edit') ||
    canDo('onsite-support', 'approve');
  const isSupervisor = isSuperAdmin || isCompanyAdmin || profile?.role === 'SUPER_ADMIN' || profile?.role === 'COMPANY_ADMIN';
  const canOpenRaiser = isSuperAdmin || isCompanyAdmin || canView('support');

  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [companyNames, setCompanyNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  // Filters
  const [typeFilter, setTypeFilter] = useState<'all' | SupportType>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [companyFilter, setCompanyFilter] = useState('all');
  const [technicianFilter, setTechnicianFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Drawer state
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(null);
  const [assignedTo, setAssignedTo] = useState('');
  const [workNotes, setWorkNotes] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [actualStartTime, setActualStartTime] = useState('');
  const [actualEndTime, setActualEndTime] = useState('');
  const [newStatus, setNewStatus] = useState<TicketStatus>('In Progress');
  const [completionPhotoPreview, setCompletionPhotoPreview] = useState<string | null>(null);
  const [completionPhotoFile, setCompletionPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [supervisorNotes, setSupervisorNotes] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadTickets = useCallback(async () => {
    setLoading(true);
    try {
      const data = await supportApi.listTickets();
      setTickets(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    if (!isSuperAdmin && !isSupport) return;
    let active = true;
    supabase
      .from('companies')
      .select('id, company_name')
      .then(({ data }) => {
        if (!active || !data) return;
        const map: Record<string, string> = {};
        for (const c of data as { id: string; company_name: string }[]) {
          map[c.id] = c.company_name;
        }
        setCompanyNames(map);
      });
    return () => {
      active = false;
    };
  }, [isSuperAdmin, isSupport]);

  const companyLabelOf = useCallback(
    (t: SupportTicket) => {
      if (t.company_id && companyNames[t.company_id]) return companyNames[t.company_id];
      if (t.company_id && company?.id === t.company_id && company.company_name) return company.company_name;
      return t.customer_name || (t.company_id ? `Company ${t.company_id.slice(0, 8)}` : 'Organization');
    },
    [companyNames, company?.id, company?.company_name],
  );

  // Sync drawer form fields when opening a query
  useEffect(() => {
    if (!selectedTicket) return;
    setAssignedTo(selectedTicket.assigned_to_name || '');
    setWorkNotes(selectedTicket.work_performed || '');
    setResolutionNotes(selectedTicket.resolution || '');
    setActualStartTime(selectedTicket.actual_start_time ? selectedTicket.actual_start_time.slice(11, 16) : '10:15');
    setActualEndTime(selectedTicket.actual_end_time ? selectedTicket.actual_end_time.slice(11, 16) : '15:30');
    setNewStatus(selectedTicket.status);
    setCompletionPhotoFile(null);
    setSupervisorNotes(selectedTicket.supervisor_notes || '');
    setActionError('');

    const rawPhoto = selectedTicket.completion_photo_path || selectedTicket.completion_photo_url;
    if (!rawPhoto) {
      setCompletionPhotoPreview(null);
      return;
    }
    let alive = true;
    void supportFileUrl(rawPhoto).then((u) => {
      if (alive) setCompletionPhotoPreview(u);
    });
    return () => {
      alive = false;
    };
  }, [selectedTicket]);

  // KPIs
  const totalCount = tickets.length;
  const openCount = tickets.filter((t) => t.status === 'Open').length;
  const assignedCount = tickets.filter((t) => t.status === 'Assigned' || t.status === 'Scheduled').length;
  const inProgressCount = tickets.filter((t) => t.status === 'In Progress' || t.status === 'In Review').length;
  const completedCount = tickets.filter((t) => t.status === 'Completed' || t.status === 'Resolved' || t.status === 'Closed').length;
  const revisitCount = tickets.filter((t) => t.status === 'Revisit Required' || t.status === 'Need Information' || t.status === 'Pending').length;

  const technicianList = useMemo(
    () =>
      [...new Set(tickets.map((t) => t.assigned_to_name).filter((v): v is string => Boolean(v)))].sort(),
    [tickets],
  );

  const companyFilterList = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tickets) {
      if (t.company_id && t.company_id !== 'default') {
        map.set(t.company_id, companyLabelOf(t));
      }
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [tickets, companyLabelOf]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (typeFilter !== 'all' && t.support_type !== typeFilter) return false;
      if (statusFilter === 'Assigned' && t.status !== 'Assigned' && t.status !== 'Scheduled') return false;
      if (statusFilter === 'Completed' && t.status !== 'Completed' && t.status !== 'Resolved' && t.status !== 'Closed') return false;
      if (statusFilter === 'Revisit Required' && t.status !== 'Revisit Required' && t.status !== 'Need Information' && t.status !== 'Pending') return false;
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'Assigned' &&
        statusFilter !== 'Completed' &&
        statusFilter !== 'Revisit Required' &&
        t.status !== statusFilter
      ) {
        return false;
      }
      if (companyFilter !== 'all' && t.company_id !== companyFilter) return false;
      if (technicianFilter !== 'all' && t.assigned_to_name !== technicianFilter) return false;
      if (!q) return true;
      return `${t.ticket_no} ${t.subject} ${t.description} ${t.created_by_name ?? ''} ${companyLabelOf(t)} ${t.customer_name ?? ''} ${t.site_address ?? ''} ${t.assigned_to_name ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [tickets, searchQuery, typeFilter, statusFilter, companyFilter, technicianFilter, companyLabelOf]);

  const handlePhotoSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setActionError('Only image files (JPG, PNG, WebP) are accepted as completion evidence.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setActionError('Photograph must be 5 MB or smaller.');
      return;
    }
    setActionError('');
    setCompletionPhotoFile(file);
    setCompletionPhotoPreview(URL.createObjectURL(file));
  };

  const handleUpdateRecord = async () => {
    if (!selectedTicket || !canHandle) return;
    setActionError('');

    if (selectedTicket.support_type === 'onsite' && newStatus === 'Completed') {
      if (!completionPhotoPreview && !completionPhotoFile) {
        setActionError('On-site Completed status requires a completion photograph.');
        return;
      }
      if (!workNotes.trim() || workNotes.trim().length < 5) {
        setActionError('Please enter work performed details before marking Completed.');
        return;
      }
    }

    if (selectedTicket.support_type === 'technical' && (newStatus === 'Resolved' || newStatus === 'Closed')) {
      if (!resolutionNotes.trim()) {
        setActionError('Please enter technical resolution details before resolving or closing.');
        return;
      }
    }

    setSaving(true);
    try {
      let photoPath = selectedTicket.completion_photo_path || selectedTicket.completion_photo_url || null;
      if (completionPhotoFile) {
        const uploaded = await uploadPending(completionPhotoFile);
        photoPath = uploaded.path;
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const updated = await supportApi.updateTicket(selectedTicket.id, {
        status: newStatus,
        assigned_to_name: assignedTo.trim() || null,
        work_performed: workNotes,
        resolution: resolutionNotes,
        actual_start_time:
          selectedTicket.support_type === 'onsite' && actualStartTime
            ? `${todayIso}T${actualStartTime}:00Z`
            : undefined,
        actual_end_time:
          selectedTicket.support_type === 'onsite' && actualEndTime
            ? `${todayIso}T${actualEndTime}:00Z`
            : undefined,
        completion_photo_url: photoPath,
        completion_photo_path: photoPath,
        completed_at:
          newStatus === 'Completed' || newStatus === 'Resolved'
            ? new Date().toISOString()
            : selectedTicket.completed_at,
        completed_by_name: assignedTo.trim() || profile?.full_name || 'Support Receiver',
      });

      setSelectedTicket(updated);
      await loadTickets();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update raised query.');
    } finally {
      setSaving(false);
    }
  };

  const handleSupervisorReview = async () => {
    if (!selectedTicket || !isSupervisor) return;
    if (!supervisorNotes.trim()) {
      setActionError('Enter supervisor remarks before approving.');
      return;
    }
    setActionError('');
    setSaving(true);
    try {
      const reviewed = await supportApi.reviewTicket(
        selectedTicket.id,
        profile?.full_name || 'Service Head',
        supervisorNotes.trim(),
      );
      setSelectedTicket(reviewed);
      await loadTickets();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Review failed.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 lg:p-8 space-y-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Inbox size={22} className="text-emerald-600" />
              Support Receiver
            </h1>
            <span className="px-2.5 py-0.5 text-xs font-semibold rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
              All Raised Queries Inbox
            </span>
          </div>
          <p className="text-sm text-slate-500 mt-1">
            View all raised Technical Support and On-site Support queries, assign engineers, log work & resolution, and reply to the raiser.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadTickets()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg"
          >
            <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          {canOpenRaiser && (
            <button
              type="button"
              onClick={() => navigate('/support/raise')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-cyan-700 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 rounded-lg"
            >
              <Send size={14} />
              Open Support Raiser
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>

      {/* 6 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        {[
          { key: 'all', label: 'Total Raised', count: totalCount, tone: 'text-slate-900', ring: 'border-brand-500 ring-brand-500/10', sub: 'All incoming queries' },
          { key: 'Open', label: 'Open Queries', count: openCount, tone: 'text-cyan-600', ring: 'border-cyan-500 ring-cyan-500/10', sub: 'Awaiting response' },
          { key: 'Assigned', label: 'Assigned / Sched.', count: assignedCount, tone: 'text-blue-600', ring: 'border-blue-500 ring-blue-500/10', sub: 'Allocated to engineer' },
          { key: 'In Progress', label: 'In Progress', count: inProgressCount, tone: 'text-amber-600', ring: 'border-amber-500 ring-amber-500/10', sub: 'Active work' },
          { key: 'Completed', label: 'Resolved / Closed', count: completedCount, tone: 'text-emerald-600', ring: 'border-emerald-500 ring-emerald-500/10', sub: 'Completed queries' },
          { key: 'Revisit Required', label: 'Need Info / Revisit', count: revisitCount, tone: 'text-rose-600', ring: 'border-rose-500 ring-rose-500/10', sub: 'Pending follow-up' },
        ].map((k) => (
          <div
            key={k.key}
            onClick={() => setStatusFilter(k.key)}
            className={`cursor-pointer bg-white p-3.5 rounded-xl border transition-all ${
              statusFilter === k.key ? `${k.ring} ring-2 shadow-sm` : 'border-slate-200 hover:border-slate-300'
            }`}
          >
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">{k.label}</div>
            <div className={`text-2xl font-bold mt-1 ${k.tone}`}>{k.count}</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{k.sub}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="bg-white p-3 sm:p-4 rounded-xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="inline-flex p-1 rounded-xl bg-slate-100 border border-slate-200 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setTypeFilter('all')}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                typeFilter === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All Raised ({totalCount})
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('technical')}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                typeFilter === 'technical' ? 'bg-white text-indigo-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Technical ({tickets.filter((t) => t.support_type === 'technical').length})
            </button>
            <button
              type="button"
              onClick={() => setTypeFilter('onsite')}
              className={`px-3 py-1.5 rounded-lg transition-all ${
                typeFilter === 'onsite' ? 'bg-white text-emerald-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              On-site ({tickets.filter((t) => t.support_type === 'onsite').length})
            </button>
          </div>
          <div className="text-xs text-slate-400">
            Showing {filteredTickets.length} of {tickets.length} raised queries
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-2.5 items-stretch md:items-center">
          <div className="relative flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Search query #, raiser, company, subject, site or technician..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {companyFilterList.length > 1 && (
              <select
                value={companyFilter}
                onChange={(e) => setCompanyFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white text-slate-700 max-w-[180px]"
              >
                <option value="all">All Companies</option>
                {companyFilterList.map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            )}

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white text-slate-700"
            >
              <option value="all">All Statuses</option>
              <option value="Open">Open</option>
              <option value="Assigned">Assigned / Scheduled</option>
              <option value="In Progress">In Progress</option>
              <option value="Need Information">Need Information</option>
              <option value="Resolved">Resolved</option>
              <option value="Completed">Completed</option>
              <option value="Revisit Required">Revisit Required</option>
              <option value="Closed">Closed</option>
            </select>

            <select
              value={technicianFilter}
              onChange={(e) => setTechnicianFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white text-slate-700 max-w-[180px]"
            >
              <option value="all">All Assignees</option>
              {technicianList.map((tech) => (
                <option key={tech} value={tech}>
                  {tech}
                </option>
              ))}
            </select>

            {(searchQuery || statusFilter !== 'all' || companyFilter !== 'all' || technicianFilter !== 'all' || typeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setTypeFilter('all');
                  setStatusFilter('all');
                  setCompanyFilter('all');
                  setTechnicianFilter('all');
                }}
                className="text-xs text-slate-500 hover:text-slate-800 px-2 underline"
              >
                Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Queries Inbox Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs uppercase font-semibold text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-4 py-3">Query #</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Raised By & Company</th>
                <th className="px-4 py-3">Query Subject & Module</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Assigned To</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="text-center py-12 text-slate-400">
                    Loading all raised queries...
                  </td>
                </tr>
              ) : filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="text-center py-12 text-slate-400">
                    <LifeBuoy size={32} className="mx-auto mb-2 text-slate-300" />
                    {tickets.length === 0
                      ? 'No queries have been raised yet. Queries sent from Support Raiser will appear here.'
                      : 'No raised queries match your current filters.'}
                  </td>
                </tr>
              ) : (
                filteredTickets.map((ticket) => (
                  <tr
                    key={ticket.id}
                    onClick={() => setSelectedTicket(ticket)}
                    className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-3 whitespace-nowrap font-semibold text-slate-900">
                      {ticket.ticket_no}
                      <span className="block text-[11px] font-normal text-slate-400">
                        {ticket.created_at ? new Date(ticket.created_at).toLocaleDateString() : '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <SupportTypeBadge type={ticket.support_type} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-800 flex items-center gap-1">
                        <User size={12} className="text-slate-400 shrink-0" />
                        <span>{ticket.created_by_name || 'Raiser'}</span>
                      </div>
                      <div className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                        <Building2 size={11} className="text-slate-400 shrink-0" />
                        <span className="truncate max-w-[200px]">{companyLabelOf(ticket)}</span>
                      </div>
                      {ticket.site_address && (
                        <div className="text-[11px] text-slate-400 flex items-center gap-1 truncate max-w-[200px]">
                          <MapPin size={10} className="shrink-0" />
                          <span className="truncate">{ticket.site_address}</span>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      <div className="font-medium text-slate-800 truncate">{ticket.subject}</div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {moduleLabel(ticket.module)} · {ticket.issue_type}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <PriorityBadge priority={ticket.priority} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-xs text-slate-700">
                      {ticket.assigned_to_name ? (
                        <span className="font-medium">{ticket.assigned_to_name}</span>
                      ) : (
                        <span className="text-slate-400 italic">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <SupportStatusBadge status={ticket.status} />
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedTicket(ticket);
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700 hover:underline"
                      >
                        Open & Handle <ChevronRight size={14} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Receiver Detail & Response Drawer */}
      {selectedTicket && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-end bg-slate-900/40 backdrop-blur-xs"
          onClick={() => setSelectedTicket(null)}
        >
          <div
            className="w-full max-w-2xl bg-white h-full shadow-2xl p-6 overflow-y-auto space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold text-brand-600 uppercase tracking-wider">
                    {selectedTicket.ticket_no}
                  </span>
                  <SupportTypeBadge type={selectedTicket.support_type} />
                  <SupportStatusBadge status={selectedTicket.status} />
                </div>
                <h3 className="text-lg font-bold text-slate-900 mt-1">{selectedTicket.subject}</h3>
                <div className="text-xs text-slate-500 mt-0.5">
                  Raised by <strong>{selectedTicket.created_by_name || 'Raiser'}</strong> · {companyLabelOf(selectedTicket)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTicket(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-lg"
              >
                <X size={18} />
              </button>
            </div>

            {actionError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 text-xs rounded-xl flex items-start gap-2">
                <AlertCircle size={16} className="text-rose-600 shrink-0 mt-0.5" />
                <div>{actionError}</div>
              </div>
            )}

            {selectedTicket.support_type === 'onsite' && selectedTicket.site_address && (
              <div className="bg-emerald-50/50 p-3.5 rounded-xl border border-emerald-200 text-xs space-y-1">
                <span className="text-emerald-800 font-bold uppercase tracking-wide block">
                  On-site Visit Details
                </span>
                <div className="font-semibold text-slate-800 flex items-center gap-1">
                  <MapPin size={12} className="text-emerald-600 shrink-0" />
                  {selectedTicket.site_address}
                </div>
                {(selectedTicket.contact_person || selectedTicket.contact_phone) && (
                  <div className="text-slate-600">
                    Contact: {selectedTicket.contact_person || '—'} {selectedTicket.contact_phone ? `(${selectedTicket.contact_phone})` : ''}
                  </div>
                )}
                {selectedTicket.scheduled_visit_date && (
                  <div className="text-indigo-700 font-semibold">
                    Preferred Visit: {selectedTicket.scheduled_visit_date} at {selectedTicket.scheduled_visit_time || '10:00 AM'}
                  </div>
                )}
              </div>
            )}

            {/* Attachments & Conversation Thread */}
            <TicketDetail
              ticket={selectedTicket}
              isAdmin={canHandle}
              isCreator={selectedTicket.created_by_user_id === profile?.id}
              companyName={companyLabelOf(selectedTicket)}
              onChanged={() => void loadTickets()}
              showStatusControls={false}
            />

            {/* Receiver Work & Resolution Controls */}
            {canHandle && (
              <div className="border-t border-slate-200 pt-4 space-y-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Receiver Assignment, Work & Resolution
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Assign Engineer / Handler
                    </label>
                    <input
                      type="text"
                      value={assignedTo}
                      onChange={(e) => setAssignedTo(e.target.value)}
                      placeholder="Engineer name..."
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Update Status</label>
                    <select
                      value={newStatus}
                      onChange={(e) => setNewStatus(e.target.value as TicketStatus)}
                      className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white font-semibold text-slate-800"
                    >
                      <option value="Open">Open</option>
                      <option value="Assigned">Assigned</option>
                      <option value="Scheduled">Scheduled</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Need Information">Need Information</option>
                      <option value="Resolved">Resolved</option>
                      <option value="Completed">Completed (Requires Photo & Work Notes)</option>
                      <option value="Revisit Required">Revisit Required</option>
                      <option value="Closed">Closed</option>
                    </select>
                  </div>
                </div>

                {selectedTicket.support_type === 'onsite' && (
                  <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Actual Visit Start Time
                      </label>
                      <input
                        type="time"
                        value={actualStartTime}
                        onChange={(e) => setActualStartTime(e.target.value)}
                        className="w-full text-xs border border-slate-200 rounded-lg p-2 bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        Actual Visit End Time
                      </label>
                      <input
                        type="time"
                        value={actualEndTime}
                        onChange={(e) => setActualEndTime(e.target.value)}
                        className="w-full text-xs border border-slate-200 rounded-lg p-2 bg-white"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Work Performed & Observations
                  </label>
                  <textarea
                    rows={2}
                    value={workNotes}
                    onChange={(e) => setWorkNotes(e.target.value)}
                    placeholder="Record diagnostics, parts replaced, or root cause..."
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Resolution Summary (shown to Raiser)
                  </label>
                  <textarea
                    rows={2}
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Final resolution message..."
                    className="w-full text-xs border border-slate-200 rounded-xl p-2.5"
                  />
                </div>

                <div className="border border-slate-200 rounded-xl p-3 bg-slate-50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                        <Camera size={14} className="text-brand-600" />
                        Completion Photograph Evidence
                      </span>
                      <p className="text-[11px] text-slate-500">
                        {selectedTicket.support_type === 'onsite'
                          ? 'Required before marking On-site query Completed.'
                          : 'Optional screenshot or verification image.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="px-2.5 py-1.5 text-xs font-semibold text-brand-700 bg-brand-50 border border-brand-200 rounded-lg flex items-center gap-1"
                      >
                        <UploadCloud size={13} /> Upload
                      </button>
                      <CameraCaptureButton
                        size="sm"
                        iconSize={13}
                        onCapture={(captured) => {
                          if (captured[0]) {
                            setCompletionPhotoFile(captured[0]);
                            setCompletionPhotoPreview(URL.createObjectURL(captured[0]));
                          }
                        }}
                      />
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handlePhotoSelect}
                      className="hidden"
                    />
                  </div>
                  {completionPhotoPreview && (
                    <img
                      src={completionPhotoPreview}
                      alt="Completion evidence"
                      className="max-h-40 rounded-lg border border-slate-200 object-cover"
                    />
                  )}
                </div>

                <div className="border border-indigo-100 rounded-xl p-3 bg-indigo-50/40 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-900 uppercase tracking-wide flex items-center gap-1.5">
                      <ShieldCheck size={15} className="text-indigo-600" />
                      Supervisor Review
                    </span>
                    {selectedTicket.supervisor_reviewed && (
                      <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded">
                        Approved by {selectedTicket.supervisor_name || 'Supervisor'}
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    value={supervisorNotes}
                    onChange={(e) => setSupervisorNotes(e.target.value)}
                    placeholder="Supervisor sign-off remarks..."
                    className="w-full text-xs border border-indigo-200 rounded-lg p-2 bg-white"
                    disabled={!isSupervisor}
                  />
                  {isSupervisor && !selectedTicket.supervisor_reviewed && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSupervisorReview()}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg disabled:opacity-50"
                    >
                      Approve as Supervisor
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTicket(null)}
                    className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleUpdateRecord()}
                    disabled={saving}
                    className="px-4 py-2 text-xs font-bold text-white bg-brand-600 hover:bg-brand-700 rounded-lg shadow-sm disabled:opacity-50"
                  >
                    {saving ? 'Saving...' : 'Save Query Update'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
