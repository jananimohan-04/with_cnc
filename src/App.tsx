import React, { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { useStickyTableHeads } from './lib/useStickyTableHeads';
import { TableAutoFilter } from './components/ui/TableAutoFilter';
import { useAiAccess } from './lib/aiAccess';
import { BrowserRouter, Routes, Route, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { PortalApp } from './pages/portal/PortalApp';
import { LoginScreen } from './components/LoginScreen';
import { OAuthConsentPage } from './pages/oauth/OAuthConsent';
import { pendingConsentUrl } from './pages/oauth/pendingConsent';
import { syncAiAppLinksOnce } from './lib/aiAppLinks';
import { AccessDenied } from './components/AccessDenied';
import { AuthProvider, useAuth, type ErpRole } from './contexts/AuthContext';
import { SavedProductsDatalist } from './lib/savedProducts';
import { Time24Normalizer } from './components/Time24Normalizer';
import { EscBack } from './components/EscBack';
import { HelpAssistant } from './components/HelpAssistant';
import { AiAutomationOverlay } from './components/adviser/AiAutomationOverlay';
import { Sidebar } from './components/layout/Sidebar';
import { Topbar } from './components/layout/Topbar';
import { TopNav } from './components/layout/TopNav';
import { BottomNav } from './components/layout/BottomNav';
import { NavPositionProvider, useNavPosition } from './contexts/NavPositionContext';
import { HeaderKpiProvider } from './contexts/HeaderKpiContext';
import { Dashboard } from './pages/Dashboard';
import BiChatPage from './pages/chat/BiChatPage';
import { ArchivedPage } from './pages/sales/ArchivedPage';

import {
  PartsPage,
  DrawingsPage,
  BOMPage,
  WorkInstructionsPage,
  RevisionsPage,
  CNCVaultPage
} from './pages/engineering/EngineeringPages';

import {
  ProductionPlanningPage,
  WorkOrdersPage,
  JobCardsPage,
  CNCOperationsPage,
  ShopFloorPage,
  ProductionTrackingPage
} from './pages/production/ProductionPages';
import { FinishedGoodsPage } from './pages/production/unified/FinishedGoodsPage';
import { SchedulingPage } from './pages/production/unified/SchedulingPage';
import { ProcessMasterPage } from './pages/production/unified/ProcessMasterPage';

import {
  SalesPipelinePage,
  LeadsPage,
  CustomersPage,
  QuotationsPage,
  SalesOrdersPage,
} from './pages/sales/SalesPages';
import { SiteVisitSalesPage } from './pages/sales/SiteVisitSalesPage';
import { PartnerOrdersPage } from './pages/sales/PartnerOrdersPage';

import { DeliveriesPage } from './pages/operations/OperationsPages';
import { BalanceSheetPage } from './pages/accounts/BalanceSheetPage';
import { OpeningBalancesPage } from './pages/accounts/OpeningBalancesPage';
import { GuideCoach } from './components/GuideCoach';
import { TeachingTour } from './components/TeachingTour';
import { Copilot } from './components/Copilot';
import { InventoryPage } from './pages/inventory/InventoryPage';
import { StockAdjustmentPage } from './pages/inventory/StockAdjustmentPage';
import { DigitalStorePage } from './pages/inventory/DigitalStorePage';
import { RetailOrdersPage } from './pages/inventory/RetailOrdersPage';
import { LedgerPage } from './pages/accounts/LedgerPage';
import type { LegalArea } from './lib/legalDates';
import {
  MetalCalculatorPage, CreateQuotationPage, ClientLibraryPage, ProductLibraryPage,
  TermsLibraryPage, QuotationLibraryPage, CompanyProfilePage,
} from './pages/quotation/QuotationToolPages';
import { TrialBalancePage } from './pages/accounts/TrialBalancePage';
import { ProfitLossPage } from './pages/accounts/ProfitLossPage';
import { MoneyFlowPage } from './pages/accounts/MoneyFlowPage';
import { InvoicesPage } from './pages/finance/InvoicesPage';
import { BankCashPage } from './pages/finance/BankCashPage';
import { BankEntryPage } from './pages/finance/BankEntryPage';
import { PettyCashPage } from './pages/finance/PettyCashPage';
import { PettyCashMainPage } from './pages/finance/PettyCashMainPage';
import { LedgerDashboardPage } from './pages/finance/LedgerDashboardPage';

import {
  RawMaterialsPage, ComponentsPage, StockMovementsPage, WarehousesPage, MaterialRequestsPage, LowStockPage
} from './pages/inventory/InventoryPages';

import {
  SuppliersPage, PurchaseRequisitionsPage, PurchaseOrdersPage, GoodsReceiptPage, SupplierPerformancePage
} from './pages/purchasing/PurchasingPages';

import {
  InspectionPlansPage, IncomingInspectionPage, InProcessInspectionPage, FinalInspectionPage, NCRPage, CorrectiveActionsPage
} from './pages/quality/QualityPages';

import {
  MachinesPage, PreventiveMaintenancePage, BreakdownMaintenancePage, MaintenanceHistoryPage, MachineDowntimePage
} from './pages/maintenance/MaintenancePages';

import {
  MaterialCostPage, MachineCostPage, LabourCostPage, ToolingCostPage, OverheadCostPage, JobCostingPage, QuoteCostingPage
} from './pages/costing/CostingPages';

import {
  ProductionReportsPage, SalesReportsPage, InventoryReportsPage, QualityReportsPage, MachineUtilizationReportsPage, CostAnalysisReportsPage
} from './pages/reports/ReportsPages';
import { QuantityTrackingPage } from './pages/reports/QuantityTrackingPage';
import { PipelineReportPage } from './pages/reports/PipelineReportPage';

import {
  SettingsPage, AuditLogsPage, AccessPage, EmailIntegrationPage
} from './pages/admin/AdminPages';
import { EmployeeCompanyManagementPage } from './pages/admin/EmployeeCompanyManagementPage';
import { JdBuildPage } from '@/pages/admin/JdBuildPage';
import { SupportCenterPage } from './pages/support/SupportCenterPage';
import { ClarityPage } from './pages/clarity/ClarityPage';
import { CustomerJourneyPage, ProductRoadmapPage } from './pages/journey/CustomerJourneyPage';
import { ProductBlueprintPage } from './pages/journey/ProductBlueprintPage';
import { TeleCrmPage } from './pages/telecrm/TeleCrmPage';
import { TelePhoneProvider } from './lib/telecrm/phone';
import { WhatsAppPage } from './pages/whatsapp/WhatsAppPage';
import { SimCallsGate } from './pages/simcalls/SimSetup';
import { MindMapWorkspacePage } from './pages/mindmap/MindMapWorkspacePage';
const LibraryPage = React.lazy(() => import('./pages/library/LibraryPage').then((m) => ({ default: m.LibraryPage })));
import { BiMindMapPage } from './pages/mindmap/BiMindMapPage';
import { MindMapEditorPage } from './pages/mindmap/MindMapEditorPage';
import { AssistantDock } from '@/components/AssistantDock';
import { RequireModule, moduleForPage } from '@/components/auth/RequireModule';
import { displayScale as scaleOf, useDisplaySize, useDisplaySizeShortcuts } from '@/lib/displaySize';
import { useFitPage } from '@/lib/fitPage';
import { MODULE_CATALOG } from '@/config/permissions';
import { getPageTheme } from './lib/pageThemes';
import { isTauri } from './lib/desktop/isTauri';
import { UpdateCenter } from './components/desktop/UpdateCenter';
import { UpdatesSettingsPage } from './components/desktop/UpdatesSettingsPage';
import { DesktopToasts } from './lib/desktop/toast';
// @ts-ignore
import { RetailApp } from './retail/app';
// Leads CRM (/crm): its own screens, loaded only when opened
const CrmApp = React.lazy(() => import('./crm/CrmApp').then((m) => ({ default: m.CrmApp })));
const LegalPage = React.lazy(() => import('./pages/legal/LegalPage').then((m) => ({ default: m.LegalPage })));
import { AttendanceApp } from './modules/ai-attendance';
import { CallHost } from './pages/chat/components/CallHost';

// Placeholder Component for unbuilt pages
function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="flex items-center justify-center h-full bg-slate-50">
      <div className="text-center">
        <h2 className="text-2xl font-bold text-slate-800 mb-2">{title}</h2>
        <p className="text-slate-500">This module is currently under development.</p>
      </div>
    </div>
  );
}

// Calls comes only in CRM > Call Reports now; old /sim-calls links (shared call links included) go there.
function SimCallsRedirect() {
  const location = useLocation();
  return <Navigate to={{ pathname: '/crm/call-reports', search: location.search }} replace />;
}

// UI convenience only: the database refuses these operations for other roles anyway.
function RequireRole({ roles, children }: { roles: ErpRole[]; children: ReactElement }) {
  const { profile } = useAuth();
  if (!profile || !roles.includes(profile.role)) return <PlaceholderPage title="Not Authorized" />;
  return children;
}

function MainLayout() {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const mainRef = useRef<HTMLElement>(null);
  const [displaySize] = useDisplaySize();   // Display size (50% – 145%): scales every page (the Kanban board has its own)
  useDisplaySizeShortcuts();                  // Ctrl + / Ctrl - / Ctrl 0
  const displayScale = scaleOf(displaySize);   // the real factor (the Kanban board's 100% is its compact look)
  // The real window height (the desktop app's web view reports CSS screen-height units wrongly), used for the height
  // limit of scrolling tables (index.css --table-max-h); divided by the page zoom because it applies inside the zoomed page.
  const [winH, setWinH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 900));
  useEffect(() => { const f = () => setWinH(window.innerHeight); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  useStickyTableHeads(mainRef, location.pathname);
  const pageRef = useRef<HTMLDivElement>(null);
  // User-chosen menu position (Left / Right / Top / Bottom) — persisted per user.
  const { position: chosenPosition } = useNavPosition();
  // On a phone (the Android app too) the menu is always the bottom bar (thumb-reachable) with its All Modules panel, whatever position was chosen.
  const [narrow, setNarrow] = useState(() => window.matchMedia('(max-width: 1023px)').matches);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const position = narrow ? 'bottom' : chosenPosition;

  // Remove leading slash for matching with Lovable's navigation config
  const currentPage = location.pathname.substring(1) || 'sales/in-house';


  const handleNavigate = (page: string) => {
    navigate(page.startsWith('/') ? page : `/${page}`);
  };

  const { signOut, company, refreshPermissions, isSuperAdmin, isSupport, profile, setActiveCompany, biEnabled, retailEnabled, attendanceEnabled, demo, setDemoMode } = useAuth();
  const offPlatforms = [!biEnabled && 'Argus BI', !retailEnabled && 'Retail Store', !attendanceEnabled && 'AI Attendance'].filter(Boolean) as string[];
  const ai = useAiAccess();
  // every page fills the screen at every display size (re-attached when <main> is rebuilt for another company)
  useFitPage(mainRef, pageRef, displayScale, `${location.pathname}|${company?.id ?? ''}`);

  // Re-read effective permissions on every navigation so an admin's change
  // applies without forcing the affected user to log in again.
  useEffect(() => { void refreshPermissions(); }, [location.pathname, refreshPermissions]);

  const handleLogout = async () => {
    await signOut();
    navigate('/', { replace: true });
  };

  return (
    <HeaderKpiProvider>
    <TelePhoneProvider>
    <SimCallsGate />
    <div className="app-shell flex h-screen overflow-hidden bg-slate-50">
      {/* Left menu position: the classic sidebar (default). */}
      {position === 'left' && (
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          currentPage={currentPage}
          onNavigate={handleNavigate}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          side="left"
        />
      )}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top menu position: logo + category bar above the page header. */}
        {position === 'top' && (
          <TopNav
            currentPage={currentPage}
            onNavigate={handleNavigate}
            onMenuClick={() => setMobileMenuOpen(true)}
          />
        )}
        <Topbar 
          currentPage={currentPage}
          onNavigate={handleNavigate}
          onLogout={handleLogout}
          onMenuClick={() => setMobileMenuOpen(true)}
          hideMobileMenu={position === 'top' || position === 'bottom'}
        />
        {/* Excel-style funnel + column menu on every table heading */}
        <TableAutoFilter />
        {/* Super Admin with one company picked: the menus are that company's (its switches and its menu access) */}
        {/* Support team: always show whose data is open, and View only */}
        {isSupport && (
          <div className="flex-shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-[11px] bg-amber-50 border-b border-amber-200 text-amber-900 print:hidden">
            <span>Support access: <b>{company ? company.company_name : 'all companies open to support'}</b>{profile?.support_read_only ? ' · View only (you cannot change anything)' : ''}. Pick the company in your profile menu at the top right.</span>
            {company && <button type="button" onClick={() => void setActiveCompany(null)} className="ml-auto font-bold text-amber-800 hover:underline">Back to all companies</button>}
          </div>
        )}
        {demo?.active && (
          <div className="flex-shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-[11px] bg-violet-50 border-b border-violet-200 text-violet-900 print:hidden">
            <span>You are in the demo company <b>{demo.company_name}</b>, for reference, with your own menus.{demo.read_only ? ' View only: nothing can be changed here.' : ''}</span>
            <button type="button" onClick={() => void setDemoMode(false)} className="ml-auto font-bold text-violet-700 hover:underline">Back to my company</button>
          </div>
        )}
        {isSuperAdmin && company && (
          <div className="flex-shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1 text-[11px] bg-indigo-50 border-b border-indigo-200 text-indigo-900 print:hidden">
            <span>Viewing as <b>{company.company_name}</b>: you see only the menus this company has.{offPlatforms.length ? ` Switched off for it: ${offPlatforms.join(', ')}.` : ''}</span>
            <button type="button" onClick={() => void setActiveCompany(null)} className="ml-auto font-bold text-indigo-700 hover:underline">Back to all companies</button>
          </div>
        )}
        {/* Keyed by company so every page refetches when the Super Admin switches company */}
        <main ref={mainRef} key={company?.id ?? 'all-companies'} className="flex-1 overflow-y-auto scrollbar-dark transition-[background] duration-500" style={{ background: getPageTheme(location.pathname).gradient }}>
          {/* Display size: the page content is scaled. useFitPage keeps this box exactly as tall as the screen, and the grid
              stretches the page inside it, so every page reaches the bottom at every size. */}
          <div ref={pageRef} style={{ ...(displayScale !== 1 ? { zoom: displayScale } : {}), display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', ['--table-max-h' as string]: `${Math.max(320, Math.round((winH - 210) / (displayScale || 1)))}px` }}>
          <RequireModule module={moduleForPage(currentPage)}>
          <Routes>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/dashboard" element={<Dashboard onNavigate={handleNavigate} />} />
            <Route path="/bi-chat" element={<BiChatPage />} />
            <Route path="/sales/archived" element={<ArchivedPage />} />
            <Route path="/clarity" element={<ClarityPage />} />
            <Route path="/customer-journey" element={<CustomerJourneyPage />} />
            <Route path="/product-roadmap" element={<ProductRoadmapPage />} />
            <Route path="/product-blueprint" element={<ProductBlueprintPage />} />
            <Route path="/telecrm" element={<TeleCrmPage />} />
            <Route path="/sim-calls" element={<SimCallsRedirect />} />
            <Route path="/whatsapp" element={<WhatsAppPage />} />
            {/* Mind Map opens straight on the create / my mind maps page (the project map was removed) */}
            <Route path="/mind-map" element={<Navigate to="/mind-map/workspace" replace />} />
            <Route path="/mind-map/workspace" element={<MindMapWorkspacePage />} />
            <Route path="/library" element={<React.Suspense fallback={null}><LibraryPage /></React.Suspense>} />
            <Route path="/mind-map/bi" element={<BiMindMapPage />} />
            <Route path="/mind-map/create" element={<Navigate to="/mind-map/workspace" replace />} />
            <Route path="/mind-map/editor/:id" element={<MindMapEditorPage />} />
            <Route path="/mindmap" element={<Navigate to="/mind-map" replace />} />
            
            {/* Sales */}
            <Route path="/sales/pipeline" element={<SalesPipelinePage />} />
            <Route path="/sales/in-house" element={<SalesPipelinePage />} />
            <Route path="/sales/site-visits" element={<SiteVisitSalesPage />} />
            <Route path="/sales/partner-orders" element={<PartnerOrdersPage />} />
            <Route path="/sales/leads" element={<LeadsPage />} />
            <Route path="/sales/customers" element={<CustomersPage />} />
            <Route path="/sales/quotations" element={<QuotationsPage />} />
            <Route path="/sales/orders" element={<SalesOrdersPage />} />
            
            {/* Operations */}
            <Route path="/operations/delivery" element={<DeliveriesPage />} />
            <Route path="/operations/challan" element={<Navigate to="/operations/delivery" replace />} />
            <Route path="/finance/invoices" element={<InvoicesPage />} />
            <Route path="/finance/bank-entries" element={<BankCashPage />} />
            <Route path="/finance/bank-entry" element={<BankEntryPage />} />
            <Route path="/finance/petty-cash" element={<PettyCashMainPage />} />
            <Route path="/finance/ledger-dashboard" element={<LedgerDashboardPage />} />
            
            {/* Engineering */}
            <Route path="/engineering/parts" element={<PartsPage />} />
            <Route path="/engineering/drawings" element={<DrawingsPage />} />
            <Route path="/engineering/bom" element={<BOMPage />} />
            <Route path="/engineering/work-instructions" element={<WorkInstructionsPage />} />
            <Route path="/engineering/cnc-vault/*" element={<CNCVaultPage />} />

            {/* Production */}
            <Route path="/production/planning" element={<ProductionPlanningPage />} />
            <Route path="/production/work-orders" element={<WorkOrdersPage />} />
            <Route path="/production/job-cards" element={<JobCardsPage />} />
            <Route path="/production/scheduling" element={<SchedulingPage />} />
            <Route path="/production/cnc-operations" element={<CNCOperationsPage />} />
            <Route path="/production/shop-floor" element={<ShopFloorPage />} />
            <Route path="/production/tracking" element={<ProductionTrackingPage />} />
            <Route path="/production/process-master" element={<ProcessMasterPage />} />
            <Route path="/production/finished-goods" element={<FinishedGoodsPage />} />

            {/* Inventory */}
            <Route path="/inventory/raw-materials" element={<RawMaterialsPage />} />
            <Route path="/inventory/components" element={<ComponentsPage />} />
            <Route path="/inventory/stock" element={<InventoryPage />} />
            <Route path="/inventory/stock-adjustment" element={<StockAdjustmentPage />} />
            <Route path="/inventory/digital-store" element={<DigitalStorePage />} />
            <Route path="/inventory/retail-orders" element={<RetailOrdersPage />} />
            <Route path="/inventory/movements" element={<StockMovementsPage />} />
            <Route path="/inventory/requests" element={<MaterialRequestsPage />} />
            <Route path="/inventory/warehouse" element={<WarehousesPage />} />
            <Route path="/inventory/alerts" element={<LowStockPage />} />

            {/* Purchasing */}
            <Route path="/purchasing/suppliers" element={<SuppliersPage />} />
            <Route path="/purchasing/requisitions" element={<PurchaseRequisitionsPage />} />
            <Route path="/purchasing/orders" element={<PurchaseOrdersPage />} />
            <Route path="/purchasing/goods-receipt" element={<GoodsReceiptPage />} />
            <Route path="/purchasing/supplier-performance" element={<SupplierPerformancePage />} />

            {/* Quality */}
            <Route path="/quality/inspection-plans" element={<InspectionPlansPage />} />
            <Route path="/quality/incoming" element={<IncomingInspectionPage />} />
            <Route path="/quality/in-process" element={<InProcessInspectionPage />} />
            <Route path="/quality/final" element={<FinalInspectionPage />} />
            <Route path="/quality/ncr" element={<NCRPage />} />
            <Route path="/quality/corrective-actions" element={<CorrectiveActionsPage />} />

            {/* Maintenance */}
            <Route path="/maintenance/machines" element={<MachinesPage />} />
            <Route path="/maintenance/preventive" element={<PreventiveMaintenancePage />} />
            <Route path="/maintenance/breakdown" element={<BreakdownMaintenancePage />} />
            <Route path="/maintenance/history" element={<MaintenanceHistoryPage />} />
            <Route path="/maintenance/downtime" element={<MachineDowntimePage />} />

            {/* Costing */}
            <Route path="/costing/material" element={<MaterialCostPage />} />
            <Route path="/costing/machine" element={<MachineCostPage />} />
            <Route path="/costing/labour" element={<LabourCostPage />} />
            <Route path="/costing/tooling" element={<ToolingCostPage />} />
            <Route path="/costing/overhead" element={<OverheadCostPage />} />
            <Route path="/costing/job-costing" element={<JobCostingPage />} />
            <Route path="/costing/job_costing" element={<JobCostingPage />} />
            <Route path="/costing/quote-costing" element={<QuoteCostingPage />} />

            {/* Create Quotation */}
            <Route path="/quotation/metal-calculator" element={<MetalCalculatorPage />} />
            <Route path="/quotation/create" element={<CreateQuotationPage />} />
            <Route path="/quotation/client-library" element={<ClientLibraryPage />} />
            <Route path="/quotation/product-library" element={<ProductLibraryPage />} />
            <Route path="/quotation/terms-library" element={<TermsLibraryPage />} />
            <Route path="/quotation/library" element={<QuotationLibraryPage />} />
            <Route path="/quotation/company-profile" element={<CompanyProfilePage />} />

            {/* Legal */}
            {(['agreements', 'documents', 'due-dates', 'cases'] as LegalArea[]).map((a) => (
              <Route key={a} path={`/legal/${a}`} element={<React.Suspense fallback={null}><LegalPage key={a} area={a} /></React.Suspense>} />
            ))}

            {/* Accounts */}
            <Route path="/accounts/ledger" element={<LedgerPage />} />
            <Route path="/accounts/trial-balance" element={<TrialBalancePage />} />
            <Route path="/accounts/profit-loss" element={<ProfitLossPage />} />
            <Route path="/accounts/money-flow" element={<MoneyFlowPage />} />
            <Route path="/accounts/balance-sheet" element={<BalanceSheetPage />} />
            <Route path="/accounts/opening-balances" element={<OpeningBalancesPage />} />

            {/* Reports */}
            <Route path="/reports/production" element={<ProductionReportsPage />} />
            <Route path="/reports/order-tracking" element={<QuantityTrackingPage />} />
            <Route path="/reports/pipeline-report" element={<PipelineReportPage />} />
            <Route path="/reports/sales" element={<SalesReportsPage />} />
            <Route path="/reports/inventory" element={<InventoryReportsPage />} />
            <Route path="/reports/quality" element={<QualityReportsPage />} />
            <Route path="/reports/machine-utilization" element={<MachineUtilizationReportsPage />} />
            <Route path="/reports/cost-analysis" element={<CostAnalysisReportsPage />} />

            {/* Administration */}
            <Route path="/admin/user-admin" element={<RequireRole roles={['SUPER_ADMIN', 'COMPANY_ADMIN']}><EmployeeCompanyManagementPage tab="employees" /></RequireRole>} />
            <Route path="/admin/users" element={<RequireRole roles={['SUPER_ADMIN', 'COMPANY_ADMIN']}><EmployeeCompanyManagementPage tab="users" /></RequireRole>} />
            <Route path="/admin/jd-build" element={<JdBuildPage />} />
            <Route path="/admin/companies" element={<RequireRole roles={['SUPER_ADMIN']}><EmployeeCompanyManagementPage tab="companies" /></RequireRole>} />
            <Route path="/admin/access" element={<RequireRole roles={['SUPER_ADMIN', 'COMPANY_ADMIN']}><AccessPage /></RequireRole>} />
            <Route path="/admin/roles" element={<Navigate to="/admin/access" replace />} />
            <Route path="/admin/permissions" element={<Navigate to="/admin/access" replace />} />
            <Route path="/admin/settings" element={<SettingsPage />} />
            <Route path="/updates" element={<UpdatesSettingsPage />} />
            <Route path="/admin/audit-logs" element={<AuditLogsPage />} />
            <Route path="/admin/email-integration" element={<EmailIntegrationPage />} />
            <Route path="/support/center" element={<SupportCenterPage mode="raiser" />} />
            <Route path="/support/raise" element={<SupportCenterPage mode="raiser" />} />
            <Route path="/support/receive" element={<SupportCenterPage mode="receiver" />} />
            <Route path="/support/technical" element={<SupportCenterPage mode="raiser" defaultType="technical" />} />
            <Route path="/support/onsite" element={<SupportCenterPage mode="receiver" />} />

            {/* Fallback */}
            <Route path="*" element={<PlaceholderPage title="Page Not Found" />} />
          </Routes>
          </RequireModule>
          </div>
        </main>
        {/* Brand signature on every page */}
        <div className="brand-footer flex-shrink-0 py-1.5 px-3 text-center bg-white/95 border-t border-slate-100 print:hidden">
          <div className="flex items-center justify-center gap-1.5 select-none">
            <span className="font-normal text-xs text-slate-500">Powered by</span>
            <img
              src="/argus-logo.png"
              alt="ARGUS CNC"
              className="inline-block object-contain opacity-75 hover:opacity-100 transition-opacity"
              style={{ height: '22px', maxHeight: '22px', width: 'auto' }}
            />
          </div>
        </div>
        {/* Bottom menu position: compact bar docked to the bottom edge (reserves its own space). */}
        {position === 'bottom' && (
          <BottomNav currentPage={currentPage} onNavigate={handleNavigate} />
        )}
      </div>
      {/* Right menu position: the same sidebar docked to the right edge. */}
      {position === 'right' && (
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          currentPage={currentPage}
          onNavigate={handleNavigate}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          side="right"
        />
      )}
      {/* Top/bottom positions: mobile navigation is a slide-in drawer of the same sidebar. */}
      {(position === 'top' || position === 'bottom') && (
        <Sidebar
          mobileOnly
          collapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          currentPage={currentPage}
          onNavigate={handleNavigate}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
        />
      )}
      {/* BI Chat calls ring on every page */}
      <CallHost />
      {/* AI assistants: each one can be switched off in Access Management (for a company or a user) */}
      {(ai.teaching || ai.guide || ai.coworker || ai.adviser) && <AssistantDock />}
      {(ai.teaching || ai.coworker || ai.adviser) && <HelpAssistant allowed={ai} />}
      {ai.guide && <GuideCoach />}
      {ai.teaching && <TeachingTour />}
      {ai.coworker && <Copilot />}
      <AiAutomationOverlay />
      <SavedProductsDatalist />
      <Time24Normalizer />
      <EscBack />
    </div>
    </TelePhoneProvider>
    </HeaderKpiProvider>
  );
}

function ErpGate() {
  const { status, biEnabled, platformsReady, isSuperAdmin } = useAuth();
  // AI apps (ChatGPT, Claude) this person approved keep working: recorded from this Google sign-in, once per session
  useEffect(() => { if (status === 'authorized') syncAiAppLinksOnce(); }, [status]);

  if (status === 'loading' || (status === 'authorized' && !platformsReady)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-10 h-10 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (status === 'signed_out') return <LoginScreen />;
  if (status !== 'authorized') return <AccessDenied />;
  // Business Intelligence switched off for this company: its users go straight to the Retail Store
  if (!biEnabled && !isSuperAdmin) return <Navigate to="/store/home" replace />;
  return <MainLayout />;
}

function ErpApp() {
  return (
    <AuthProvider>
      <NavPositionProvider>
        <ErpGate />
      </NavPositionProvider>
    </AuthProvider>
  );
}

// BI finance pages that share the /finance prefix with the Retail Store's Finance Review (/finance, /finance/<product id>).
const ERP_FINANCE_PAGES = ['/finance/invoices', '/finance/bank-entries', '/finance/bank-entry', '/finance/petty-cash', '/finance/ledger-dashboard'];

const isRetailRoute = (path: string) =>
  path === '/finance' ||
  (path.startsWith('/finance/') && !ERP_FINANCE_PAGES.some((p) => path === p || path.startsWith(p + '/'))) ||
  path.startsWith('/admin/dashboard') ||
  path.startsWith('/admin/invoices') ||
  path.startsWith('/store') ||
  path.startsWith('/retail') ||
  path.startsWith('/super') ||
  path.startsWith('/content') ||
  path.startsWith('/admin/products') ||
  path.startsWith('/admin/media') ||
  path.startsWith('/admin/categories') ||
  path.startsWith('/admin/orders') ||
  path.startsWith('/admin/quotes') ||
  path.startsWith('/admin/invoice-profile') ||
  path.startsWith('/admin/settings-retail');

const isAttendanceRoute = (path: string) =>
  path.startsWith('/attendance') ||
  path.startsWith('/kiosk');

// "/" opens the first page this user can actually see (Sales Pipelines when allowed, as before), not a lock screen.
function HomeRedirect() {
  const { canView, permissions } = useAuth();
  if (permissions === null) return null;
  if (canView('sales-pipeline')) return <Navigate to="/sales/in-house" replace />;
  const first = MODULE_CATALOG.find((m) => m.pages.length > 0 && !m.platform && canView(m.key));   // never straight into the Retail Store or AI Attendance
  return <Navigate to={first ? `/${first.pages[0]}` : '/dashboard'} replace />;
}

function AttendanceOff({ company }: { company: boolean }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-6 text-center shadow-sm">
        <h2 className="text-lg font-bold text-slate-800">AI Attendance is turned off</h2>
        <p className="mt-2 text-sm text-slate-600">
          {company ? 'AI Attendance is not enabled for your company.' : 'Your account does not have access to AI Attendance.'} Please contact your administrator.
        </p>
        <button className="mt-4 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-semibold" onClick={() => window.location.assign('/')}>Go to Argus Business Intelligence</button>
      </div>
    </div>
  );
}

function AttendanceGate() {
  const { status, platformsReady, permissions, permsLoading, attendanceEnabled, canView } = useAuth();

  if (status === 'loading' || (status === 'authorized' && (!platformsReady || (permissions === null && permsLoading)))) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="w-10 h-10 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (status === 'signed_out') return <LoginScreen />;
  if (status !== 'authorized') return <AccessDenied />;
  // switched off for this person (Access Management) or for the whole company (Company Management).
  // Rights that could not be read do not lock anybody out: the attendance server checks them again.
  if (!attendanceEnabled || (permissions !== null && !canView('ai-attendance'))) return <AttendanceOff company={!attendanceEnabled} />;
  return <AttendanceApp />;
}

// Leads CRM (/crm/*): own layout like the Retail Store; BI sign-in, companies and Access Management
const isCrmRoute = (path: string) => path === '/crm' || path.startsWith('/crm/');

function CrmGate() {
  const { status, platformsReady } = useAuth();
  const spinner = (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="w-10 h-10 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
  if (status === 'loading' || (status === 'authorized' && !platformsReady)) return spinner;
  if (status === 'signed_out') return <LoginScreen />;
  if (status !== 'authorized') return <AccessDenied />;
  return (
    <React.Suspense fallback={spinner}>
      <Routes>
        <Route path="/crm/*" element={<CrmApp />} />
      </Routes>
    </React.Suspense>
  );
}

function AttendanceSubsystem() {
  useLayoutEffect(() => {
    document.documentElement.classList.add('ai-attendance-active');
    document.body.classList.add('ai-attendance-active');
    return () => {
      document.documentElement.classList.remove('ai-attendance-active');
      document.body.classList.remove('ai-attendance-active');
    };
  }, []);

  return (
    <AuthProvider>
      <AttendanceGate />
    </AuthProvider>
  );
}

function RootRoutes() {
  const location = useLocation();
  // an AI app (ChatGPT, Claude) asking to connect to BI: the person's own consent page
  if (location.pathname === '/oauth/consent') {
    return <AuthProvider><OAuthConsentPage /></AuthProvider>;
  }
  // signed in through Google while an AI app was waiting: back to its consent page
  const waiting = pendingConsentUrl();
  if (waiting) return <Navigate to={waiting} replace />;
  if (isAttendanceRoute(location.pathname)) {
    return <AttendanceSubsystem />;
  }
  if (isRetailRoute(location.pathname)) {
    return <RetailApp />;
  }
  if (isCrmRoute(location.pathname)) {
    return <AuthProvider><CrmGate /></AuthProvider>;
  }
  return <ErpApp />;
}

function App() {
  // Desktop-only overlays (update card + shell toasts). Rendered as null in the
  // web build path at runtime — isTauri() is false in a browser — so the deployed
  // web app keeps rendering exactly what it rendered before.
  const desktop = isTauri();
  return (
    <BrowserRouter>
      {desktop && <UpdateCenter />}
      {desktop && <DesktopToasts />}
      <Routes>
        <Route path="/portal/*" element={<PortalApp />} />
        <Route path="/*" element={<RootRoutes />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
