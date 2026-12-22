import React, { Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { ATTENDANCE_MENUS } from '@/config/permissions';
import { AttendanceLayout } from './components/layout/AttendanceLayout';

// Module Pages
import { DashboardPage } from './pages/DashboardPage';
import { KioskTerminalPage } from './pages/KioskTerminalPage';
import { EmployeeDirectoryPage } from './pages/EmployeeDirectoryPage';
import { LiveReportPage } from './pages/LiveReportPage';
import { AttendanceReportPage } from './pages/AttendanceReportPage';
import { ManualEntryPage } from './pages/ManualEntryPage';
import { PaymentEntryPage } from './pages/PaymentEntryPage';
import { AdvanceManagementPage } from './pages/AdvanceManagementPage';
import { BalanceReportPage } from './pages/BalanceReportPage';
import { MonthlyPayslipPage } from './pages/MonthlyPayslipPage';
import { SalaryReportPage } from './pages/SalaryReportPage';
import { LeaveManagementPage } from './pages/LeaveManagementPage';
import { ShiftSettingsPage } from './pages/ShiftSettingsPage';

const BASE = '/attendance';

export const AIAttendanceRoot: React.FC = () => {
  const { company, canView: canViewMenu, permissions } = useAuth();
  // rights not read yet (or unreadable): the app guard above already decided; do not bounce between pages
  const canView = (key: string) => permissions === null || canViewMenu(key);
  const companyId = company?.id || '';
  const companyName = company?.company_name || 'ARGUS CNC';

  // each menu of AI Attendance can be given on its own (BI > Access Management, under AI Attendance)
  const wrapInLayout = (Component: React.ComponentType<{ companyId: string }>, menu: string) => {
    if (!canView(menu)) {
      const other = ATTENDANCE_MENUS.find((m) => canView(m.key));
      if (other) return <Navigate to={other.path} replace />;
      return (
        <AttendanceLayout companyName={companyName}>
          <div className="p-10 text-center text-sm text-slate-500">No AI Attendance menu is given to you. Ask your administrator.</div>
        </AttendanceLayout>
      );
    }
    return (
    <AttendanceLayout companyName={companyName}>
      <Component companyId={companyId} />
    </AttendanceLayout>
    );
  };

  return (
    <Suspense fallback={<div className="p-12 text-center text-xs text-slate-400 font-mono">Loading Attendance...</div>}>
      <Routes>
        {/* Fullscreen Kiosk Mode Terminal */}
        <Route path={`${BASE}/kiosk`} element={<KioskTerminalPage companyId={companyId} />} />
        <Route path="/kiosk" element={<KioskTerminalPage companyId={companyId} />} />

        {/* Dashboard */}
        <Route path={BASE} element={wrapInLayout(DashboardPage, 'att-dashboard')} />
        <Route path={`${BASE}/dashboard`} element={wrapInLayout(DashboardPage, 'att-dashboard')} />
        <Route path={`${BASE}/admin`} element={wrapInLayout(DashboardPage, 'att-dashboard')} />
        <Route path={`${BASE}/portal`} element={wrapInLayout(DashboardPage, 'att-dashboard')} />

        {/* Core Operations */}
        <Route path={`${BASE}/employees`} element={wrapInLayout(EmployeeDirectoryPage, 'att-employees')} />
        <Route path={`${BASE}/employee-details`} element={wrapInLayout(EmployeeDirectoryPage, 'att-employees')} />
        <Route path={`${BASE}/enroll`} element={wrapInLayout(EmployeeDirectoryPage, 'att-employees')} />
        <Route path={`${BASE}/enrollment`} element={wrapInLayout(EmployeeDirectoryPage, 'att-employees')} />
        <Route path={`${BASE}/live-report`} element={wrapInLayout(LiveReportPage, 'att-live-report')} />

        {/* Timesheets & Logs */}
        <Route path={`${BASE}/reports`} element={wrapInLayout(AttendanceReportPage, 'att-attendance-report')} />
        <Route path={`${BASE}/attendance-report`} element={wrapInLayout(AttendanceReportPage, 'att-attendance-report')} />
        <Route path={`${BASE}/attendance-reports`} element={wrapInLayout(AttendanceReportPage, 'att-attendance-report')} />
        <Route path={`${BASE}/manual-entry`} element={wrapInLayout(ManualEntryPage, 'att-manual-entry')} />
        <Route path={`${BASE}/manual`} element={wrapInLayout(ManualEntryPage, 'att-manual-entry')} />

        {/* Financial & Payroll */}
        <Route path={`${BASE}/payment-entry`} element={wrapInLayout(PaymentEntryPage, 'att-payment-entry')} />
        <Route path={`${BASE}/payments`} element={wrapInLayout(PaymentEntryPage, 'att-payment-entry')} />
        <Route path={`${BASE}/advance-management`} element={wrapInLayout(AdvanceManagementPage, 'att-payment-entry')} />
        <Route path={`${BASE}/advance-money`} element={wrapInLayout(AdvanceManagementPage, 'att-payment-entry')} />
        <Route path={`${BASE}/advance-summary`} element={wrapInLayout(AdvanceManagementPage, 'att-payment-entry')} />
        <Route path={`${BASE}/balance-report`} element={wrapInLayout(BalanceReportPage, 'att-payment-entry')} />
        <Route path={`${BASE}/monthly-payslip`} element={wrapInLayout(MonthlyPayslipPage, 'att-payslip')} />
        <Route path={`${BASE}/payslip`} element={wrapInLayout(MonthlyPayslipPage, 'att-payslip')} />
        <Route path={`${BASE}/salary-report`} element={wrapInLayout(SalaryReportPage, 'att-salary-report')} />
        <Route path={`${BASE}/payroll-report`} element={wrapInLayout(SalaryReportPage, 'att-salary-report')} />

        {/* Leaves & Permissions */}
        <Route path={`${BASE}/leaves`} element={wrapInLayout(LeaveManagementPage, 'att-leaves')} />
        <Route path={`${BASE}/leave-apply`} element={wrapInLayout(LeaveManagementPage, 'att-leaves')} />
        <Route path={`${BASE}/leave-permission`} element={wrapInLayout(LeaveManagementPage, 'att-leaves')} />

        {/* Shift Policies & Geofencing */}
        <Route path={`${BASE}/settings`} element={wrapInLayout(ShiftSettingsPage, 'att-company-profile')} />
        <Route path={`${BASE}/company-profile`} element={wrapInLayout(ShiftSettingsPage, 'att-company-profile')} />
        <Route path={`${BASE}/support`} element={wrapInLayout(ShiftSettingsPage, 'att-support')} />
        <Route path={`${BASE}/geofence`} element={wrapInLayout(ShiftSettingsPage, 'att-company-profile')} />
        <Route path={`${BASE}/branches`} element={wrapInLayout(ShiftSettingsPage, 'att-company-profile')} />

        {/* Fallback to Attendance Dashboard */}
        <Route path="*" element={<Navigate to={BASE} replace />} />
      </Routes>
    </Suspense>
  );
};
