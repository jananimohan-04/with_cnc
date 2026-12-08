import { supabase } from './supabaseClient';
import { resolveUrl, universalFetch } from '@/retail/api';
import type { AttendanceEmployee } from '../types/employee.types';

async function authHeaders(): Promise<Record<string, string>> {
  let token: string | null = null;
  try {
    const { data: { session } } = await supabase.auth.getSession();
    token = session?.access_token ?? null;
  } catch {
    token = null;
  }
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = await authHeaders();
  const res = await universalFetch(resolveUrl(url), {
    ...init,
    headers: { ...headers, ...(init.headers || {}) },
  });
  const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; detail?: string };
  if (!res.ok || body.ok === false) {
    throw new Error(body.error || body.detail || `Request failed (${res.status})`);
  }
  return body as T;
}

export function normaliseAttendanceEmployee(raw: Record<string, unknown>): AttendanceEmployee {
  const p = (raw.profile && typeof raw.profile === 'object' ? raw.profile : {}) as Record<string, unknown>;
  const first = String(raw.first_name ?? '');
  const last = String(raw.last_name ?? '');
  const code = String(raw.employee_code ?? '');
  const enrolledCount =
    Number(raw.enrolled_samples_count ?? raw.embeddings_count ?? 0) ||
    (Array.isArray(raw.face_embeddings) ? raw.face_embeddings.length : 0);
  const salaryBasisRaw = String(p.salary_type ?? raw.salary_type ?? 'daily').toLowerCase();

  return {
    ...(raw as unknown as AttendanceEmployee),
    profile: p,
    employee_name: String(raw.employee_name ?? (`${first} ${last}`.trim() || code)),
    salary_type: salaryBasisRaw,
    hourly_salary: Number(p.hourly_salary ?? raw.hourly_salary ?? raw.hourly_rate ?? 0),
    day_salary: Number(p.day_salary ?? raw.day_salary ?? 0),
    half_day_salary: Number(p.half_day_salary ?? raw.half_day_salary ?? 0),
    monthly_salary: Number(p.monthly_salary ?? raw.monthly_salary ?? 0),
    enrolled_samples_count: enrolledCount,
    is_enrolled: Boolean(raw.is_enrolled) || enrolledCount > 0,
  };
}

export const employeeService = {
  async getEmployees(companyId: string): Promise<AttendanceEmployee[]> {
    if (!companyId) return [];
    const data = await apiJson<{ employees?: Record<string, unknown>[] }>(
      `/api/attendance/employees?company_id=${encodeURIComponent(companyId)}`,
    );
    return (data.employees ?? []).map(normaliseAttendanceEmployee);
  },

  async getEmployeeById(id: string): Promise<AttendanceEmployee | null> {
    const data = await apiJson<{ employee?: Record<string, unknown> | null }>(
      `/api/attendance/employees/${encodeURIComponent(id)}`,
    );
    return data.employee ? normaliseAttendanceEmployee(data.employee) : null;
  },

  async createEmployee(employee: Partial<AttendanceEmployee>): Promise<AttendanceEmployee> {
    const data = await apiJson<{ employee: Record<string, unknown> }>(
      '/api/attendance/employees',
      {
        method: 'POST',
        body: JSON.stringify(employee),
      },
    );
    return normaliseAttendanceEmployee(data.employee);
  },

  async updateEmployee(id: string, updates: Partial<AttendanceEmployee>): Promise<AttendanceEmployee> {
    const cleanUpdates = Object.fromEntries(
      Object.entries(updates as Record<string, unknown>).filter(
        ([k]) => k !== 'employee_name' && k !== 'created_at' && k !== 'updated_at',
      ),
    );
    const data = await apiJson<{ employee: Record<string, unknown> }>(
      '/api/attendance/employees',
      {
        method: 'POST',
        body: JSON.stringify({ ...cleanUpdates, id }),
      },
    );
    return normaliseAttendanceEmployee(data.employee);
  },

  async deleteEmployee(id: string): Promise<boolean> {
    await apiJson(`/api/attendance/employees/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return true;
  },

  async saveFaceEmbeddings(id: string, embeddings: number[][]): Promise<boolean> {
    await apiJson('/api/attendance/enroll', {
      method: 'POST',
      body: JSON.stringify({
        employee_id: id,
        vectors: embeddings,
        biometric_consent: true,
      }),
    });
    return true;
  },
};
