import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Users, User, Camera, Edit2, Trash2, UserCog, KeyRound, Briefcase, Eye, ShieldCheck, IdCard } from 'lucide-react';
import { loginOf, type PeopleLink, type PeopleUser } from '@/lib/peopleLink';
import { employeeService } from '../services/employeeService';
import type { AttendanceEmployee } from '../types/employee.types';
import { EmployeeModal } from '../components/modals/EmployeeModal';
import { FaceEnrollModal } from '../components/modals/FaceEnrollModal';
import { printPageCopies } from '@/lib/printCopies';
import { escapeHtml, exportCsv } from '@/lib/reportExport';

interface Props {
  companyId: string;
  companyName?: string;
  quotaLimit?: number;
  headerExtra?: React.ReactNode;
  /** Employees and Argus BI users in one list: each employee with their sign-in, and the sign-ins with no employee entry. */
  people?: PeopleLink;
}

/** One row: an employee (with their sign-in, if any), or a sign-in that has no employee entry yet. */
type Row = AttendanceEmployee & { _login?: PeopleUser; _loginOnly?: boolean };
const LOGIN_ONLY = 'login:';

type SortKey =
  | 'employee_code'
  | 'enrolled'
  | 'employee_name'
  | 'designation'
  | 'is_active'
  | 'salary_type'
  | 'hourly_salary'
  | 'day_salary'
  | 'half_day_salary'
  | 'monthly_salary';

const SALARY_LABELS: Record<string, string> = {
  daily: 'Day-Based',
  day: 'Day-Based',
  hourly: 'Hourly',
  half_day: 'Half-Day',
  monthly: 'Monthly',
};

function salaryBasisLabel(raw?: string): string {
  return SALARY_LABELS[String(raw || 'daily').toLowerCase()] || 'Day-Based';
}

export const EmployeeDirectoryPage: React.FC<Props> = ({
  companyId,
  companyName,
  quotaLimit = 25,
  headerExtra,
  people,
}) => {
  const [employees, setEmployees] = useState<AttendanceEmployee[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Inactive'>('All');
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');
  const [sortBy, setSortBy] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [entriesLimit, setEntriesLimit] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);

  // Modals state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<AttendanceEmployee | null>(null);
  // a sign-in made into an employee: the new employee form starts with their name, e-mail and mobile
  const [prefill, setPrefill] = useState<{ name: string; email: string; phone: string } | undefined>(undefined);
  const [enrollingEmployee, setEnrollingEmployee] = useState<AttendanceEmployee | null>(null);

  const fetchEmployees = useCallback(async () => {
    if (!companyId) {
      setEmployees([]);
      setLoadError('');
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      setLoadError('');
      const data = await employeeService.getEmployees(companyId);
      setEmployees(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('Error fetching employees:', err);
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    setSelectedIds([]);
    setCurrentPage(1);
    void fetchEmployees();
  }, [fetchEmployees]);

  const handleDelete = async (id: string, name: string) => {
    const row = rows.find((r) => r.id === id);
    if (row?._loginOnly && row._login) { people?.remove(row._login); return; }   // only a sign-in: the Users delete dialog
    if (!window.confirm(`Are you sure you want to delete employee "${name}"?`)) return;
    if (row?._login && people?.canEdit(row._login) && window.confirm(`Also remove the Argus BI sign-in of "${name}" (${row._login.email})?`)) people.remove(row._login);
    try {
      await employeeService.deleteEmployee(id);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      await fetchEmployees();
    } catch (err) {
      alert('Failed to delete employee: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  const handleBulkDelete = async () => {
    const ids = selectedIds.filter((id) => !id.startsWith(LOGIN_ONLY));   // sign-ins are removed one by one
    if (!ids.length) return;
    if (!window.confirm(`Delete ${ids.length} selected employee(s)?`)) return;
    try {
      await Promise.all(ids.map((id) => employeeService.deleteEmployee(id)));
      setSelectedIds([]);
      await fetchEmployees();
    } catch (err) {
      alert('Failed to delete selected employees: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  // each person once: employees with their sign-in, then the sign-ins without an employee entry
  const rows = useMemo<Row[]>(() => {
    if (!people) return employees;
    const used = new Set<string>();
    const list: Row[] = employees.map((e) => {
      const u = loginOf(people.users, e);
      if (u) used.add(u.id);
      return { ...e, _login: u };
    });
    for (const u of people.users) {
      if (used.has(u.id)) continue;
      const name = u.full_name || u.email.split('@')[0];
      list.push({
        id: LOGIN_ONLY + u.id, company_id: companyId, user_id: u.id, employee_code: '', first_name: name, last_name: '', employee_name: name,
        email: u.email, phone: u.mobile ?? null, department: '', designation: people.roleLabel(u), employment_type: 'FULL_TIME', shift_type: 'FIXED',
        shift_start: '', shift_end: '', hourly_rate: 0, face_embeddings: [], enrolled_samples_count: 0, biometric_consent: false,
        is_active: u.status === 'Active', created_at: '', updated_at: '', _login: u, _loginOnly: true,
      } as Row);
    }
    return list;
  }, [employees, people, companyId]);

  /** Give or change the sign-in; an employee's name and mobile go with it. */
  const loginAction = (r: Row) => {
    if (!people) return;
    const from = r._loginOnly ? undefined : { full_name: r.employee_name || `${r.first_name} ${r.last_name}`.trim(), mobile: r.phone || '', email: r.email || '' };
    if (r._login) people.edit(r._login, from); else people.create(from);
  };
  /** A sign-in becomes an employee: the employee form, filled with what the sign-in already has (matched by e-mail). */
  const makeEmployee = (r: Row) => {
    setPrefill({ name: r.employee_name || '', email: r.email || '', phone: r.phone || '' });
    setEditingEmployee(null);
    setIsModalOpen(true);
  };
  const editRow = (r: Row) => {
    if (r._loginOnly) { makeEmployee(r); return; }
    setPrefill(undefined);
    setEditingEmployee(r);
    setIsModalOpen(true);
  };

  const activeCount = useMemo(() => employees.filter((e) => e.is_active !== false).length, [employees]);
  const inactiveCount = useMemo(() => employees.filter((e) => e.is_active === false).length, [employees]);
  const rowsActive = useMemo(() => rows.filter((e) => e.is_active !== false).length, [rows]);
  const rowsInactive = rows.length - rowsActive;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = rows.filter((emp) => {
      const matchesSearch =
        !q ||
        emp.employee_name?.toLowerCase().includes(q) ||
        emp.email?.toLowerCase().includes(q) ||
        emp._login?.role.toLowerCase().includes(q) ||
        emp.employee_code?.toLowerCase().includes(q) ||
        emp.designation?.toLowerCase().includes(q) ||
        emp.department?.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Active' && emp.is_active !== false) ||
        (statusFilter === 'Inactive' && emp.is_active === false);

      return matchesSearch && matchesStatus;
    });

    if (!sortBy) return list;
    const { key, dir } = sortBy;
    const mul = dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (key === 'enrolled') {
        const av = a.is_enrolled || a.face_embeddings?.length ? 1 : 0;
        const bv = b.is_enrolled || b.face_embeddings?.length ? 1 : 0;
        return (av - bv) * mul;
      }
      if (key === 'is_active') {
        return ((a.is_active !== false ? 1 : 0) - (b.is_active !== false ? 1 : 0)) * mul;
      }
      if (key === 'hourly_salary' || key === 'day_salary' || key === 'half_day_salary' || key === 'monthly_salary') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * mul;
      }
      const sa = String(a[key] ?? '');
      const sb = String(b[key] ?? '');
      return sa.localeCompare(sb) * mul;
    });
  }, [rows, search, statusFilter, sortBy]);

  const totalPages = Math.ceil(filtered.length / entriesLimit) || 1;
  const safePage = Math.min(currentPage, totalPages);
  const paginated = filtered.slice((safePage - 1) * entriesLimit, safePage * entriesLimit);

  const toggleSort = (key: SortKey) => {
    setSortBy((prev) =>
      prev && prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' },
    );
    setCurrentPage(1);
  };

  const allPageChecked =
    paginated.length > 0 && paginated.every((p) => selectedIds.includes(p.id));

  const toggleSelectAll = (e: React.ChangeEvent<HTMLInputElement>) => {
    const pageIds = paginated.map((p) => p.id);
    if (e.target.checked) {
      setSelectedIds((prev) => [...new Set([...prev, ...pageIds])]);
    } else {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleExport = async (type: 'copy' | 'csv' | 'excel' | 'pdf' | 'print') => {
    const slug = (companyName || companyId || 'company').replace(/[^a-z0-9_-]+/gi, '_');
    const headers = [
      'ID',
      'Employee Name',
      'Designation',
      'Status',
      'Salary Basis',
      'Hourly Salary',
      'Day Salary',
      'Half Day Salary',
      'Monthly Salary',
      ...(people ? ['Email', 'Sign-in role', 'Sign-in status'] : []),
    ];
    const lines = filtered.map((e) => [
      e.employee_code || e.id.slice(0, 8),
      e.employee_name || '',
      e.designation || 'Staff',
      e.is_active !== false ? 'Active' : 'Inactive',
      salaryBasisLabel(e.salary_type),
      Number(e.hourly_salary || 0).toFixed(2),
      Number(e.day_salary || 0),
      Number(e.half_day_salary || 0),
      Number(e.monthly_salary || 0),
      ...(people ? [e.email || '', e._login ? people.roleLabel(e._login) : 'No sign-in', e._login?.status || ''] : []),
    ]);

    if (type === 'copy') {
      try {
        const text = [headers.join('\t'), ...lines.map((r) => r.join('\t'))].join('\n');
        await navigator.clipboard.writeText(text);
        alert('Copied employee records to clipboard!');
      } catch {
        alert('Clipboard permission denied in this browser.');
      }
      return;
    }

    if (type === 'csv') {
      exportCsv(`Employees_${slug}`, [headers, ...lines]);
      return;
    }

    if (type === 'excel') {
      const th = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
      const tr = lines
        .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`)
        .join('');
      const html = `<html><head><meta charset="utf-8"></head><body><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></body></html>`;
      const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Employees_${slug}.xls`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      return;
    }

    if (type === 'pdf') {
      const [{ jsPDF }, { default: autoTable }] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      doc.setFontSize(14);
      doc.text(`${companyName || 'Employee Details'} — Directory`, 14, 15);
      doc.setFontSize(9);
      doc.text(`Active Quota: ${activeCount} / ${quotaLimit} Active · ${filtered.length} employee(s)`, 14, 21);
      autoTable(doc, {
        startY: 26,
        head: [headers],
        body: lines.map((r) => r.map(String)),
        styles: { fontSize: 8 },
        headStyles: { fillColor: [15, 23, 42] },
      });
      doc.save(`Employees_${slug}.pdf`);
      return;
    }

    if (type === 'print') {
      void printPageCopies();
    }
  };

  const renderAvatar = (emp: AttendanceEmployee) => {
    const enrolled = Boolean(emp.is_enrolled || emp.face_embeddings?.length || emp.enrolled_samples_count > 0);
    if (emp.avatar_url) {
      return (
        <img
          src={emp.avatar_url}
          alt={emp.employee_name || 'Employee'}
          className="w-full h-full object-cover"
        />
      );
    }
    if (enrolled) {
      return (
        <span className="w-full h-full bg-gradient-to-tr from-sky-400 to-indigo-500 flex items-center justify-center text-white">
          {emp.employee_name?.slice(0, 1).toUpperCase()}
        </span>
      );
    }
    return <User className="w-4 h-4 text-slate-400" />;
  };

  /** The sign-in cell: role and JD, or a button to give one. */
  const signIn = (emp: Row) => {
    if (!people) return null;
    const u = emp._login;
    if (!u) {
      return (
        <button type="button" onClick={() => loginAction(emp)} className="inline-flex items-center gap-1 px-2 py-0.5 text-[10.5px] font-semibold rounded-md border border-dashed border-indigo-300 text-indigo-600 hover:bg-indigo-50" title="Give an Argus BI sign-in (Google account)">
          <Plus className="w-3 h-3" /> Give sign-in
        </button>
      );
    }
    const jd = people.jdTitle(u);
    return (
      <div className="flex flex-col items-start gap-0.5">
        <span className={`inline-block px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${u.role === 'USER' ? 'bg-slate-100 text-slate-700 border-slate-200' : 'bg-indigo-50 text-indigo-700 border-indigo-200'}`}>
          {people.roleLabel(u)}{u.status !== 'Active' ? ' · Inactive' : ''}
        </span>
        {jd && <button type="button" onClick={() => people.jd(u)} className="text-[10.5px] font-semibold text-orange-700 hover:underline truncate max-w-[140px]" title="Job Description">{jd}</button>}
      </div>
    );
  };

  const sortArrow = (key: SortKey) =>
    sortBy?.key === key ? (sortBy.dir === 'asc' ? '↑' : '↓') : '⇅';

  return (
    <div className="space-y-4">
      {/* 1. Top Employee Details Banner */}
      <div className="content-banner-card">
        <div className="banner-left">
          <div className="banner-icon-badge">
            <Users className="w-5 h-5 text-[#0284c7]" />
          </div>
          <div className="banner-text-group">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="banner-title">{people ? 'EMPLOYEES & USERS' : 'EMPLOYEE DETAILS'}</h2>
              <div className="quota-badge" title="Active employees vs Allocated restriction limit">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 inline-block" />
                <span>Active Quota:</span>
                <span className="font-extrabold text-emerald-800">
                  {activeCount} / {quotaLimit} Active
                </span>
              </div>
            </div>
            <p className="banner-subtitle">
              {people ? 'Employee details, salary, attendance, Argus BI sign-in, role and access, for each person in one place' : 'Manage employee information, salary details and attendance settings'}
            </p>
          </div>
        </div>

        <div className="banner-actions flex items-center gap-2 flex-wrap">
          {headerExtra}
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => void handleBulkDelete()}
              className="px-3 py-1.5 rounded-md text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100"
            >
              Delete Selected ({selectedIds.length})
            </button>
          )}
          {people?.retailRoles && (
            <button type="button" onClick={people.retailRoles} className="px-3 py-1.5 rounded-md text-xs font-bold bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" /> Retail roles
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              className="btn-primary-action"
              disabled={!companyId}
              aria-haspopup={people ? 'menu' : undefined}
              onClick={() => {
                if (people) { setAddOpen((v) => !v); return; }
                setEditingEmployee(null);
                setIsModalOpen(true);
              }}
            >
              <Plus className="w-4 h-4" />
              <span>New Entry</span>
            </button>
            {people && addOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setAddOpen(false)} />
                <div role="menu" className="absolute right-0 top-full mt-1 z-40 w-64 rounded-lg border border-slate-200 bg-white p-1 shadow-xl text-left">
                  <button type="button" role="menuitem" onClick={() => { setAddOpen(false); setPrefill(undefined); setEditingEmployee(null); setIsModalOpen(true); }} className="w-full rounded-md px-3 py-2 text-left hover:bg-slate-50">
                    <span className="block text-xs font-bold text-slate-800">Employee</span>
                    <span className="block text-[11px] text-slate-500">Details, salary, attendance · give a sign-in after</span>
                  </button>
                  <button type="button" role="menuitem" onClick={() => { setAddOpen(false); people.create(); }} className="w-full rounded-md px-3 py-2 text-left hover:bg-slate-50">
                    <span className="block text-xs font-bold text-slate-800">Sign-in only</span>
                    <span className="block text-[11px] text-slate-500">Google account and role, no employee details</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {loadError && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
          Could not load employees: {loadError}
        </div>
      )}

      {/* 2. Employee Data Table Card */}
      <div className="table-card">
        {/* Toolbar */}
        <div className="table-toolbar">
          <div className="table-toolbar-left">
            <div className="flex items-center gap-2">
              <label htmlFor="tableSearch" className="text-xs font-semibold text-slate-600">
                Search:
              </label>
              <input
                id="tableSearch"
                type="text"
                placeholder={people ? 'Search name, e-mail, role…' : 'Search employees...'}
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
                className="filter-input w-44"
              />
            </div>

            <div className="flex items-center gap-1.5 text-xs text-slate-600 ml-2">
              <span>Show</span>
              <select
                value={entriesLimit}
                onChange={(e) => {
                  setEntriesLimit(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="filter-input text-xs"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
              <span>entries</span>
            </div>

            {/* List / Grid Switcher */}
            <div className="flex items-center border border-slate-200 rounded-md p-0.5 ml-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`px-2 py-1 text-xs rounded ${
                  viewMode === 'list'
                    ? 'bg-white font-bold text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="List View"
              >
                ≡
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`px-2 py-1 text-xs rounded ${
                  viewMode === 'grid'
                    ? 'bg-white font-bold text-slate-800 shadow-sm'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
                title="Grid View"
              >
                ⊞
              </button>
            </div>
          </div>

          <div className="table-toolbar-right">
            {/* Status Filter Tabs */}
            <div className="inline-flex items-center gap-1 bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('All');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'All'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                All ({rows.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Active');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'Active'
                    ? 'bg-white text-emerald-700 shadow-sm'
                    : 'text-emerald-700 hover:text-emerald-900'
                }`}
              >
                Active ({people ? rowsActive : activeCount})
              </button>
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('Inactive');
                  setCurrentPage(1);
                }}
                className={`px-2.5 py-1 rounded-md font-bold transition-all ${
                  statusFilter === 'Inactive'
                    ? 'bg-white text-rose-700 shadow-sm'
                    : 'text-rose-600 hover:text-rose-900'
                }`}
              >
                Inactive ({people ? rowsInactive : inactiveCount})
              </button>
            </div>

            {/* Export Buttons */}
            <div className="export-btn-group">
              <button
                type="button"
                onClick={() => void handleExport('copy')}
                className="btn-export"
                title="Copy to clipboard"
              >
                Copy
              </button>
              <button
                type="button"
                onClick={() => void handleExport('csv')}
                className="btn-export"
                title="Download CSV"
              >
                CSV
              </button>
              <button
                type="button"
                onClick={() => void handleExport('excel')}
                className="btn-export text-emerald-700"
                title="Download Excel"
              >
                Excel
              </button>
              <button
                type="button"
                onClick={() => void handleExport('pdf')}
                className="btn-export text-rose-700"
                title="Download PDF"
              >
                PDF
              </button>
              <button
                type="button"
                onClick={() => void handleExport('print')}
                className="btn-export"
                title="Print table"
              >
                Print
              </button>
            </div>
          </div>
        </div>

        {/* 3. Data View (12-Column Table or Card Grid) */}
        {viewMode === 'list' ? (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="att-data-table">
              <thead>
                <tr>
                  <th style={{ width: '38px', textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      onChange={toggleSelectAll}
                      checked={allPageChecked}
                      className="accent-blue-600 cursor-pointer"
                    />
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('employee_code')}>
                    ID {sortArrow('employee_code')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('enrolled')}>
                    PHOTO {sortArrow('enrolled')}
                  </th>
                  <th style={{ minWidth: '140px' }} className="cursor-pointer select-none" onClick={() => toggleSort('employee_name')}>
                    EMPLOYEE NAME {sortArrow('employee_name')}
                  </th>
                  {people && <th>SIGN-IN</th>}
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('designation')}>
                    DESIGNATION {sortArrow('designation')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('is_active')}>
                    STATUS {sortArrow('is_active')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('salary_type')}>
                    SALARY BASIS {sortArrow('salary_type')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('hourly_salary')}>
                    HOURLY SALARY {sortArrow('hourly_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('day_salary')}>
                    DAY SALARY {sortArrow('day_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('half_day_salary')}>
                    HALF DAY SALARY {sortArrow('half_day_salary')}
                  </th>
                  <th className="cursor-pointer select-none" onClick={() => toggleSort('monthly_salary')}>
                    MONTHLY SALARY {sortArrow('monthly_salary')}
                  </th>
                  <th style={{ textAlign: 'center', minWidth: '110px' }}>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={people ? 13 : 12} className="text-center py-8 text-slate-400 font-mono">
                      Loading employee directory...
                    </td>
                  </tr>
                ) : paginated.length === 0 ? (
                  <tr>
                    <td colSpan={people ? 13 : 12} className="text-center py-8 text-slate-400">
                      No employees matching filter criteria
                    </td>
                  </tr>
                ) : (
                  paginated.map((emp) => {
                    const isChecked = selectedIds.includes(emp.id);
                    return (
                      <tr key={emp.id} className={isChecked ? 'bg-sky-50/50' : ''}>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelectOne(emp.id)}
                            className="accent-blue-600 cursor-pointer"
                          />
                        </td>
                        <td className="font-mono text-[11px] text-slate-500 font-semibold">
                          {emp._loginOnly ? (
                            <button type="button" onClick={() => makeEmployee(emp)} className="inline-flex items-center gap-1 px-2 py-0.5 font-sans text-[10.5px] font-semibold rounded-md border border-dashed border-sky-300 text-sky-700 hover:bg-sky-50" title="Add employee details (salary, attendance, face) for this sign-in">
                              <Plus className="w-3 h-3" /> Make employee
                            </button>
                          ) : emp.employee_code || emp.id.slice(0, 8)}
                        </td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="w-8 h-8 rounded-full overflow-hidden bg-slate-100 border border-slate-300 mx-auto flex items-center justify-center text-slate-500 font-bold text-xs">
                            {renderAvatar(emp)}
                          </div>
                        </td>
                        <td className="font-bold text-slate-900">
                          {emp.employee_name}
                          {people && emp.email && <div className="text-[10.5px] font-normal text-slate-500">{emp.email}</div>}
                        </td>
                        {people && <td>{signIn(emp)}</td>}
                        <td className="text-slate-600">{emp.designation || 'Staff'}</td>
                        <td>
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                              emp.is_active !== false
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                : 'bg-rose-100 text-rose-800 border border-rose-200'
                            }`}
                          >
                            {emp.is_active !== false ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td>
                          {emp._loginOnly ? <span className="text-slate-400">—</span> : <span className="inline-block px-2 py-0.5 rounded text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            {salaryBasisLabel(emp.salary_type)}
                          </span>}
                        </td>
                        <td className="text-slate-700">{emp._loginOnly ? '—' : `₹${Number(emp.hourly_salary || 0).toFixed(2)}`}</td>
                        <td className="font-semibold text-slate-900">{emp._loginOnly ? '—' : `₹${Number(emp.day_salary || 0)}`}</td>
                        <td className="text-slate-700">{emp._loginOnly ? '—' : `₹${Number(emp.half_day_salary || 0)}`}</td>
                        <td className="font-semibold text-slate-900">{emp._loginOnly ? '—' : `₹${Number(emp.monthly_salary || 0)}`}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div className="inline-flex items-center gap-1.5">
                            {!emp._loginOnly && <button
                              type="button"
                              onClick={() => setEnrollingEmployee(emp)}
                              className="p-1.5 rounded-md hover:bg-sky-50 text-[#0284c7] transition-colors"
                              title="Enroll Face Biometrics"
                            >
                              <Camera className="w-3.5 h-3.5" />
                            </button>}
                            <button
                              type="button"
                              onClick={() => editRow(emp)}
                              className={`p-1.5 rounded-md transition-colors ${emp._loginOnly ? 'hover:bg-sky-50 text-sky-600' : 'hover:bg-amber-50 text-amber-600'}`}
                              title={emp._loginOnly ? 'Make employee (add salary, attendance, face)' : 'Edit Employee'}
                            >
                              {emp._loginOnly ? <IdCard className="w-3.5 h-3.5" /> : <Edit2 className="w-3.5 h-3.5" />}
                            </button>
                            {people && emp._loginOnly && (
                              <button type="button" onClick={() => loginAction(emp)} className="p-1.5 rounded-md hover:bg-amber-50 text-amber-600 transition-colors" title="Edit user (name, e-mail, role, status)">
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDelete(emp.id, emp.employee_name || 'Employee')}
                              className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600 transition-colors"
                              title={emp._loginOnly ? 'Delete sign-in' : 'Delete Employee'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                            {people && (
                              <>
                                {!emp._loginOnly && <button
                                  type="button"
                                  onClick={() => loginAction(emp)}
                                  className="p-1.5 rounded-md hover:bg-indigo-50 text-indigo-600 transition-colors"
                                  title={emp._login ? 'Sign-in and role' : 'Give an Argus BI sign-in'}
                                >
                                  <UserCog className="w-3.5 h-3.5" />
                                </button>}
                                {emp._login && (
                                  <>
                                    {people.canEdit(emp._login) && (
                                      <button type="button" onClick={() => people.access(emp._login!)} className="p-1.5 rounded-md hover:bg-emerald-50 text-emerald-600 transition-colors" title="Manage access">
                                        <KeyRound className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button type="button" onClick={() => people.jd(emp._login!)} className="p-1.5 rounded-md hover:bg-orange-50 text-orange-600 transition-colors" title="Job Description">
                                      <Briefcase className="w-3.5 h-3.5" />
                                    </button>
                                    <button type="button" onClick={() => people.view(emp._login!)} className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 transition-colors" title="Sign-in details (last login)">
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {loading ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-400 font-mono">
                Loading employee directory...
              </div>
            ) : paginated.length === 0 ? (
              <div className="col-span-full text-center py-8 text-xs text-slate-400 border border-slate-200 rounded-lg">
                No employees matching filter criteria
              </div>
            ) : (
              paginated.map((emp) => (
                <div key={emp.id} className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-10 h-10 rounded-full overflow-hidden bg-slate-100 border border-slate-300 flex items-center justify-center text-slate-500 font-bold text-xs shrink-0">
                      {renderAvatar(emp)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-slate-900 truncate">{emp.employee_name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {emp._loginOnly ? emp.email : `${emp.employee_code} · ${emp.designation || 'Staff'}`}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        emp.is_active !== false
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-rose-100 text-rose-800'
                      }`}
                    >
                      {emp.is_active !== false ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  {!emp._loginOnly && <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-600 bg-slate-50 rounded p-2">
                    <div>Basis: <strong>{salaryBasisLabel(emp.salary_type)}</strong></div>
                    <div>Hourly: <strong>₹{Number(emp.hourly_salary || 0).toFixed(2)}</strong></div>
                    <div>Day: <strong>₹{Number(emp.day_salary || 0)}</strong></div>
                    <div>Monthly: <strong>₹{Number(emp.monthly_salary || 0)}</strong></div>
                  </div>}
                  {people && <div className="text-[11px]">{signIn(emp)}</div>}
                  <div className="flex items-center justify-end gap-1.5 pt-1 border-t border-slate-100">
                    {!emp._loginOnly && <button
                      type="button"
                      onClick={() => setEnrollingEmployee(emp)}
                      className="p-1.5 rounded-md hover:bg-sky-50 text-[#0284c7]"
                      title="Enroll Face Biometrics"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>}
                    <button
                      type="button"
                      onClick={() => editRow(emp)}
                      className={`p-1.5 rounded-md ${emp._loginOnly ? 'hover:bg-sky-50 text-sky-600' : 'hover:bg-amber-50 text-amber-600'}`}
                      title={emp._loginOnly ? 'Make employee (add salary, attendance, face)' : 'Edit Employee'}
                    >
                      {emp._loginOnly ? <IdCard className="w-3.5 h-3.5" /> : <Edit2 className="w-3.5 h-3.5" />}
                    </button>
                    {people && emp._loginOnly && (
                      <button type="button" onClick={() => loginAction(emp)} className="p-1.5 rounded-md hover:bg-amber-50 text-amber-600 transition-colors" title="Edit user (name, e-mail, role, status)">
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleDelete(emp.id, emp.employee_name || 'Employee')}
                      className="p-1.5 rounded-md hover:bg-rose-50 text-rose-600"
                      title={emp._loginOnly ? 'Delete sign-in' : 'Delete Employee'}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    {people && (
                              <>
                                {!emp._loginOnly && <button
                                  type="button"
                                  onClick={() => loginAction(emp)}
                                  className="p-1.5 rounded-md hover:bg-indigo-50 text-indigo-600 transition-colors"
                                  title={emp._login ? 'Sign-in and role' : 'Give an Argus BI sign-in'}
                                >
                                  <UserCog className="w-3.5 h-3.5" />
                                </button>}
                                {emp._login && (
                                  <>
                                    {people.canEdit(emp._login) && (
                                      <button type="button" onClick={() => people.access(emp._login!)} className="p-1.5 rounded-md hover:bg-emerald-50 text-emerald-600 transition-colors" title="Manage access">
                                        <KeyRound className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button type="button" onClick={() => people.jd(emp._login!)} className="p-1.5 rounded-md hover:bg-orange-50 text-orange-600 transition-colors" title="Job Description">
                                      <Briefcase className="w-3.5 h-3.5" />
                                    </button>
                                    <button type="button" onClick={() => people.view(emp._login!)} className="p-1.5 rounded-md hover:bg-slate-100 text-slate-500 transition-colors" title="Sign-in details (last login)">
                                      <Eye className="w-3.5 h-3.5" />
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* 4. Pagination */}
        <div className="flex items-center justify-between mt-3 text-xs text-slate-600">
          <div>
            Showing {(safePage - 1) * entriesLimit + (filtered.length ? 1 : 0)} to{' '}
            {Math.min(safePage * entriesLimit, filtered.length)} of {filtered.length} entries
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-50 text-slate-700 font-semibold"
            >
              Previous
            </button>
            {Array.from({ length: totalPages }).map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrentPage(idx + 1)}
                className={`w-7 h-7 rounded text-xs font-bold ${
                  safePage === idx + 1
                    ? 'bg-blue-600 text-white'
                    : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {idx + 1}
              </button>
            ))}
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-slate-200 bg-white disabled:opacity-50 text-slate-700 font-semibold"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Modals */}
      {isModalOpen && (
        <EmployeeModal
          companyId={companyId}
          employee={editingEmployee}
          prefill={editingEmployee ? undefined : prefill}
          onClose={() => {
            setIsModalOpen(false);
            setEditingEmployee(null);
          }}
          onSaved={() => {
            setIsModalOpen(false);
            setEditingEmployee(null);
            void fetchEmployees();
          }}
        />
      )}

      {enrollingEmployee && (
        <FaceEnrollModal
          employee={enrollingEmployee}
          onClose={() => setEnrollingEmployee(null)}
          onSuccess={() => {
            setEnrollingEmployee(null);
            void fetchEmployees();
          }}
        />
      )}
    </div>
  );
};
