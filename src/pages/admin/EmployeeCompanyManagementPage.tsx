import { useNavigate } from 'react-router-dom';
import { Building2, Users } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { UserAdminPage } from './UserAdminPage';
import { CompaniesPage } from './AdminPages';

type Tab = 'employees' | 'users' | 'companies';

/**
 * Employee and User Management: the former "Employee and Company Management" and "User Management" menus in one place.
 * - Employees & Users: one list of people; each employee with their Argus BI sign-in, role, access and Job Description,
 *   and the sign-ins without an employee entry (/admin/user-admin, and /admin/users for the old link).
 * - Companies (Super Admins): each company, and inside it the same list of its own people, details and partners (/admin/companies).
 * Each tab is the original page, unchanged, at its own address, so links, access rights and every function stay.
 */
export function EmployeeCompanyManagementPage({ tab }: { tab: Tab }) {
  const navigate = useNavigate();
  const { isSuperAdmin, canView } = useAuth();
  const tabs = ([
    { key: 'employees', label: 'Employees & Users', Icon: Users, path: '/admin/user-admin', show: isSuperAdmin || canView('admin-user-admin') || canView('admin-users') },
    { key: 'companies', label: 'Companies', Icon: Building2, path: '/admin/companies', show: !!isSuperAdmin },
  ] as const).filter((t) => t.show);
  const asked: Tab = tab === 'users' ? 'employees' : tab;   // Users and Employees are one list now
  const current: Tab = tabs.some((t) => t.key === asked) ? asked : (tabs[0]?.key ?? asked);

  return (
    <div>
      {tabs.length > 1 && (
        <div className="flex items-center gap-2 px-3 sm:px-4 pt-2" role="tablist" aria-label="Employee and User Management">
          {tabs.map(({ key, label, Icon, path }) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={current === key}
              onClick={() => { if (current !== key) navigate(path); }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                current === key ? 'bg-brand-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      )}
      {current === 'companies' ? <CompaniesPage /> : <UserAdminPage />}
    </div>
  );
}
