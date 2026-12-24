import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle, Building2, Camera, CheckCircle2, ChevronDown, ChevronRight, Contact, Copy,
  Package, Plus, Search, ShieldCheck, Smartphone, Store, Trash2,
} from 'lucide-react';
import { Button } from '@/components/ui/Card';
import { FormField, inputClass } from '@/components/ui/Modal';
import { supabase } from '@/lib/supabase';
import { fetchDisabledModules } from '@/lib/moduleSwitches';
import { api as retailApi } from '@/retail/api';
import { COMPANY_MODULES, headingLabel, subModulesOf, withSubMenus } from '@/config/permissions';
import {
  deleteAccessPackage,
  fetchAccessPackages,
  getAvailableBiCategories,
  getAvailableRetailCategories,
  saveAccessPackage,
  type AccessPackage,
} from '@/lib/accessPackages';

export interface PlatformSwitchItem {
  key: string;
  title: string;
  on: boolean;
  set: (v: boolean) => void;
  other: boolean;
  icon: typeof Building2;
  tone: 'brand' | 'emerald' | 'orange';
  hint: string;
}

export interface CompanyMenuSelectorProps {
  biOn: boolean;
  setBiOn: (v: boolean) => void;
  retailOn: boolean;
  setRetailOn: (v: boolean) => void;
  attendanceOn: boolean;
  setAttendanceOn: (v: boolean) => void;
  supportOpen: boolean;
  setSupportOpen: (v: boolean) => void;
  selectedBi: Set<string>;
  setSelectedBi: React.Dispatch<React.SetStateAction<Set<string>>>;
  selectedRetail: Set<string>;
  setSelectedRetail: React.Dispatch<React.SetStateAction<Set<string>>>;
  globalDisabledBi: Set<string>;
  globalDisabledRetail: Set<string>;
  onSwitchError?: (msg: string | null) => void;
  extraSwitches?: PlatformSwitchItem[];
  belowSwitches?: ReactNode;
  toolbarExtra?: ReactNode;
  note?: string | null;
  loading?: boolean;
  maxHeightClass?: string;
}

export function CompanyMenuSelector({
  biOn, setBiOn, retailOn, setRetailOn, attendanceOn, setAttendanceOn, supportOpen, setSupportOpen,
  selectedBi, setSelectedBi, selectedRetail, setSelectedRetail,
  globalDisabledBi, globalDisabledRetail,
  onSwitchError, extraSwitches = [], belowSwitches, toolbarExtra, note, loading = false,
  maxHeightClass = 'max-h-[380px]',
}: CompanyMenuSelectorProps) {
  const [accessTab, setAccessTab] = useState<'bi' | 'retail'>('bi');
  const [search, setSearch] = useState('');
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(new Set());

  const availableBiCategories = useMemo(() => getAvailableBiCategories(globalDisabledBi), [globalDisabledBi]);
  const availableBiModules = useMemo(() => availableBiCategories.flatMap((g) => g.modules), [availableBiCategories]);

  const availableRetailCategories = useMemo(() => getAvailableRetailCategories(globalDisabledRetail), [globalDisabledRetail]);
  const availableRetailItems = useMemo(() => availableRetailCategories.flatMap((g) => g.items), [availableRetailCategories]);

  const filteredBiCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return availableBiCategories;
    return availableBiCategories
      .map((g) => ({
        ...g,
        modules: g.modules.filter((m) =>
          m.label.toLowerCase().includes(q) || m.key.toLowerCase().includes(q) || g.category.toLowerCase().includes(q)),
      }))
      .filter((g) => g.modules.length > 0);
  }, [availableBiCategories, search]);

  const filteredRetailCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return availableRetailCategories;
    return availableRetailCategories
      .map((g) => ({
        ...g,
        items: g.items.filter((item) =>
          item.label.toLowerCase().includes(q) || item.id.toLowerCase().includes(q) ||
          (item.path && item.path.toLowerCase().includes(q)) || g.label.toLowerCase().includes(q)),
      }))
      .filter((g) => g.items.length > 0);
  }, [availableRetailCategories, search]);

  const toggleCollapse = (id: string) => {
    setCollapsedCats((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleBi = (key: string) => {
    setSelectedBi((prev) => {
      const next = new Set(prev);
      const on = !next.has(key);
      if (on) next.add(key); else next.delete(key);
      // a heading takes its inside menus with it (AI Attendance, CRM, Reports)
      subModulesOf(key).forEach((c) => { if (on) next.add(c.key); else next.delete(c.key); });
      return next;
    });
  };

  const toggleCatBi = (keys: string[], check: boolean) => {
    setSelectedBi((prev) => {
      const next = new Set(prev);
      keys.forEach((k) => { if (check) next.add(k); else next.delete(k); });
      return next;
    });
  };

  const toggleRetail = (id: string) => {
    setSelectedRetail((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const toggleCatRetail = (ids: string[], check: boolean) => {
    setSelectedRetail((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => { if (check) next.add(id); else next.delete(id); });
      return next;
    });
  };

  const handleSelectAllTab = () => {
    if (accessTab === 'bi') setSelectedBi(new Set(availableBiModules.map((m) => m.key)));
    else setSelectedRetail(new Set(availableRetailItems.map((i) => i.id)));
  };

  const handleClearAllTab = () => {
    if (accessTab === 'bi') setSelectedBi(new Set());
    else setSelectedRetail(new Set());
  };

  const quickModuleSwitches: PlatformSwitchItem[] = ([
    { key: 'sim-calls', title: 'Calls (CRM Call Reports)', icon: Smartphone, tone: 'brand' as const,
      onHint: 'On: company SIM call history and recordings from the mobile app, in CRM → Call Reports → Calls.', offHint: 'Off: Calls is hidden for everyone in this company.' },
    { key: 'leads-crm', title: 'CRM', icon: Contact, tone: 'emerald' as const,
      onHint: 'On: leads, pipeline, follow-ups and lead capture (Facebook, Instagram, LinkedIn, website form).', offHint: 'Off: the CRM is hidden for everyone in this company.' },
  ]).filter((m) => !globalDisabledBi.has(m.key)).map((m) => {
    const on = selectedBi.has(m.key);
    return {
      key: m.key, title: m.title, on, other: true, icon: m.icon, tone: m.tone,
      hint: on ? m.onHint : m.offHint,
      set: (v: boolean) => setSelectedBi((prev) => { const n = new Set(prev); if (v) n.add(m.key); else n.delete(m.key); return n; }),
    };
  });

  const switches: PlatformSwitchItem[] = [
    { key: 'bi', title: 'Argus Business Intelligence (Argus BI)', on: biOn, set: setBiOn, other: retailOn, icon: Building2, tone: 'brand',
      hint: biOn ? 'On: users of this company can open Argus BI.' : 'Off: users cannot open Argus BI. When they sign in they go straight to the Retail Store.' },
    { key: 'retail', title: 'Retail Store', on: retailOn, set: setRetailOn, other: biOn, icon: Store, tone: 'emerald',
      hint: retailOn ? 'On: users of this company can open the Retail Store.' : 'Off: the Retail Store is hidden, and so are the pages linked to it (Digital Store, Retail Orders, Partner & Online Sales).' },
    { key: 'attendance', title: 'AI Face Attendance', on: attendanceOn, set: setAttendanceOn, other: true, icon: Camera, tone: 'orange',
      hint: attendanceOn ? 'On: AI biometric facial recognition attendance kiosk and roster are active for this company.' : 'Off: the AI Attendance module and tablet kiosk are disabled for this company.' },
    { key: 'support', title: 'Support team access', on: supportOpen, set: setSupportOpen, other: true, icon: ShieldCheck, tone: 'brand',
      hint: supportOpen ? 'On: the support team can open this company to help with technical problems.' : 'Off: Hidden from support. The support team can never see this company or its data.' },
    ...extraSwitches,
    ...quickModuleSwitches,
  ];

  return (
    <div className="border border-slate-200 rounded-xl overflow-hidden shadow-xs bg-white">
      <div className="flex flex-wrap items-center justify-between border-b border-slate-200 bg-slate-50/60 px-3 pt-2 gap-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setAccessTab('bi')}
            className={`flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-t-lg transition-all border-b-2 ${
              accessTab === 'bi'
                ? 'border-brand-600 text-brand-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <Building2 size={13} className="text-brand-500" />
            <span>Argus BI Menus</span>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
              accessTab === 'bi' ? 'bg-brand-100 text-brand-800' : 'bg-slate-200 text-slate-600'
            }`}>
              {selectedBi.size}/{availableBiModules.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setAccessTab('retail')}
            className={`flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-t-lg transition-all border-b-2 ${
              accessTab === 'retail'
                ? 'border-emerald-600 text-emerald-700 bg-white shadow-2xs'
                : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/60'
            }`}
          >
            <Store size={13} className="text-emerald-600" />
            <span>The Retail Menus</span>
            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
              accessTab === 'retail' ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
            }`}>
              {selectedRetail.size}/{availableRetailItems.length}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pb-2">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search menus…"
              className="h-6 w-36 pl-6 pr-2 text-xs rounded-md border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-brand-500/40"
            />
          </div>
          {toolbarExtra}
          <button
            type="button"
            onClick={handleSelectAllTab}
            className="px-2 py-0.5 text-[11px] font-semibold rounded border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shadow-2xs"
          >
            Select All
          </button>
          <button
            type="button"
            onClick={handleClearAllTab}
            className="px-2 py-0.5 text-[11px] font-semibold rounded border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50/50 shadow-2xs"
          >
            Clear All
          </button>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3 px-3 py-2.5 border-b border-slate-200 bg-white">
        {switches.map((p) => (
          <label key={p.key} className={`flex items-start gap-3 rounded-lg border px-3 py-2 cursor-pointer select-none transition-colors ${p.on ? (p.tone === 'brand' ? 'border-brand-200 bg-brand-50/50' : p.tone === 'orange' ? 'border-orange-200 bg-orange-50/50' : 'border-emerald-200 bg-emerald-50/50') : 'border-red-200 bg-red-50/60'}`}>
            <button
              type="button"
              role="switch"
              aria-checked={p.on}
              onClick={() => {
                if (p.on && !p.other) {
                  onSwitchError?.('Keep at least one platform (Argus BI or Retail Store) on for the company.');
                  return;
                }
                onSwitchError?.(null);
                p.set(!p.on);
              }}
              className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${p.on ? (p.tone === 'brand' ? 'bg-brand-600' : p.tone === 'orange' ? 'bg-orange-600' : 'bg-emerald-600') : 'bg-slate-300'}`}
            >
              <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${p.on ? 'left-[18px]' : 'left-0.5'}`} />
            </button>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-xs font-extrabold text-slate-800">
                <p.icon size={13} />{p.title}
                <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${p.on ? 'bg-white text-emerald-700 border border-emerald-200' : 'bg-red-600 text-white'}`}>
                  {p.on ? 'ON' : 'OFF'}
                </span>
              </span>
              <span className={`block text-[11px] leading-snug ${p.on ? 'text-slate-500' : 'text-red-700 font-semibold'}`}>{p.hint}</span>
            </span>
          </label>
        ))}
      </div>

      {belowSwitches}

      <div className="flex items-center justify-between px-3 py-1 bg-amber-50/60 border-b border-amber-100 text-[11px] text-amber-800">
        <span className="flex items-center gap-1.5">
          <ShieldCheck size={12} className="text-amber-600 shrink-0" />
          <span>
            {accessTab === 'bi'
              ? `${globalDisabledBi.size} module(s) turned off for the entire project are automatically omitted.`
              : `${globalDisabledRetail.size} retail menu(s) turned off globally are automatically omitted.`}
          </span>
        </span>
        <span className="text-[10px] text-amber-600/90 font-medium">
          {note ?? 'Only active platform options shown'}
        </span>
      </div>

      <div className={`${maxHeightClass} overflow-y-auto p-3 space-y-3 ${(accessTab === 'bi' ? !biOn : !retailOn) ? 'opacity-40 pointer-events-none' : ''}`}>
        {loading ? (
          <div className="py-12 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
            <div className="w-5 h-5 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" />
            <span>Loading platform menu permissions…</span>
          </div>
        ) : accessTab === 'bi' ? (
          filteredBiCategories.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-8">No Argus BI modules match your search.</p>
          ) : (
            filteredBiCategories.map((catGroup) => {
              const isCollapsed = collapsedCats.has(catGroup.category);
              const catModKeys = catGroup.modules.map((m) => m.key);
              const enabledCount = catModKeys.filter((k) => selectedBi.has(k)).length;
              const allCatOn = catModKeys.length > 0 && enabledCount === catModKeys.length;
              return (
                <div key={catGroup.category} className="border border-slate-200 rounded-lg overflow-hidden bg-white shadow-2xs">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-slate-50/90 border-b border-slate-100">
                    <button
                      type="button"
                      onClick={() => toggleCollapse(catGroup.category)}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-brand-600 transition-colors"
                    >
                      {isCollapsed ? <ChevronRight size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}
                      <span className="uppercase tracking-wider text-[11px]">{catGroup.category}</span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-200/70 text-slate-600 ml-1">
                        {enabledCount}/{catModKeys.length}
                      </span>
                    </button>
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allCatOn}
                        onChange={(e) => toggleCatBi(catModKeys, e.target.checked)}
                        className="w-3.5 h-3.5 rounded text-brand-600 focus:ring-brand-500/40"
                      />
                      <span>Select category</span>
                    </label>
                  </div>
                  {!isCollapsed && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-2 bg-slate-50/30">
                      {catGroup.modules.map((m) => {
                        const checked = selectedBi.has(m.key);
                        const heading = headingLabel(m);
                        return (
                          <div
                            key={m.key}
                            onClick={() => toggleBi(m.key)}
                            className={`flex items-start gap-2 p-2 rounded-md border cursor-pointer select-none transition-all ${heading ? 'border-dashed' : ''} ${
                              checked ? 'border-brand-200 bg-brand-50/40 hover:bg-brand-50/70' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {}}
                              className="mt-0.5 w-3.5 h-3.5 rounded text-brand-600 focus:ring-brand-500/40 pointer-events-none shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <span className={`block text-xs font-semibold truncate ${checked ? 'text-slate-800' : 'text-slate-500'}`}>
                                {m.label}
                              </span>
                              <span className="text-[10px] text-slate-400 line-clamp-1">
                                {heading ? `Inside ${heading}` : m.pages?.[0] ? `/${m.pages[0]}` : m.category}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )
        ) : (
          filteredRetailCategories.length === 0 ? (
            <p className="text-center text-xs text-slate-400 py-8">No Retail menus match your search.</p>
          ) : (
            filteredRetailCategories.map((catGroup) => {
              const isCollapsed = collapsedCats.has(catGroup.id);
              const itemIds = catGroup.items.map((i) => i.id);
              const enabledCount = itemIds.filter((id) => selectedRetail.has(id)).length;
              const allCatOn = itemIds.length > 0 && enabledCount === itemIds.length;
              return (
                <div key={catGroup.id} className="border border-slate-200 rounded-lg overflow-hidden bg-white shadow-2xs">
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-slate-50/90 border-b border-slate-100">
                    <button
                      type="button"
                      onClick={() => toggleCollapse(catGroup.id)}
                      className="flex items-center gap-1.5 text-xs font-bold text-slate-800 hover:text-emerald-600 transition-colors"
                    >
                      {isCollapsed ? <ChevronRight size={13} className="text-slate-400" /> : <ChevronDown size={13} className="text-slate-400" />}
                      <span className="uppercase tracking-wider text-[11px]">{catGroup.label}</span>
                      <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-200/70 text-slate-600 ml-1">
                        {enabledCount}/{itemIds.length}
                      </span>
                    </button>
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={allCatOn}
                        onChange={(e) => toggleCatRetail(itemIds, e.target.checked)}
                        className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500/40"
                      />
                      <span>Select category</span>
                    </label>
                  </div>
                  {!isCollapsed && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 p-2 bg-slate-50/30">
                      {catGroup.items.map((item) => {
                        const checked = selectedRetail.has(item.id);
                        return (
                          <div
                            key={item.id}
                            onClick={() => toggleRetail(item.id)}
                            className={`flex items-start gap-2 p-2 rounded-md border cursor-pointer select-none transition-all ${
                              checked ? 'border-emerald-200 bg-emerald-50/40 hover:bg-emerald-50/70' : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-400'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {}}
                              className="mt-0.5 w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500/40 pointer-events-none shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <span className={`block text-xs font-semibold truncate ${checked ? 'text-slate-800' : 'text-slate-500'}`}>
                                {item.label}
                              </span>
                              <span className="text-[10px] text-slate-400 line-clamp-1">
                                {item.path || item.id}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })
          )
        )}
      </div>
    </div>
  );
}

interface CompanyOption { id: string; company_name: string; code: string | null }

export function AccessPackagesPanel({ companies, onPackagesChanged }: { companies: CompanyOption[]; onPackagesChanged?: () => void }) {
  const navigate = useNavigate();
  const [packages, setPackages] = useState<AccessPackage[]>([]);
  const [loading, setLoading] = useState(true);
  const [pkgSearch, setPkgSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [biOn, setBiOn] = useState(true);
  const [retailOn, setRetailOn] = useState(true);
  const [attendanceOn, setAttendanceOn] = useState(true);
  const [supportOpen, setSupportOpen] = useState(true);
  const [selectedBi, setSelectedBi] = useState<Set<string>>(new Set());
  const [selectedRetail, setSelectedRetail] = useState<Set<string>>(new Set());

  const [globalDisabledBi, setGlobalDisabledBi] = useState<Set<string>>(new Set());
  const [globalDisabledRetail, setGlobalDisabledRetail] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [cloning, setCloning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const startNew = useCallback((gBi = globalDisabledBi, gRetail = globalDisabledRetail) => {
    setSelectedId(null);
    setEditingId(null);
    setName('');
    setDescription('');
    setBiOn(true);
    setRetailOn(true);
    setAttendanceOn(true);
    setSupportOpen(true);
    setSelectedBi(new Set(COMPANY_MODULES.filter((m) => !gBi.has(m.key)).map((m) => m.key)));
    const retailAvail = getAvailableRetailCategories(gRetail).flatMap((c) => c.items.map((i) => i.id));
    setSelectedRetail(new Set(retailAvail));
    setError(null);
    setNotice(null);
  }, [globalDisabledBi, globalDisabledRetail]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pkgs, gBiRes, gRetailRes] = await Promise.all([
        fetchAccessPackages(),
        supabase.from('cnc_disabled_modules').select('module_key').eq('is_global', true),
        retailApi.get('/api/permissions/global-disabled').catch(() => ({ disabled: [] })),
      ]);
      const gBi = new Set<string>(((gBiRes.data as { module_key: string }[]) || []).map((r) => r.module_key));
      const gRetail = new Set<string>(Array.isArray(gRetailRes?.disabled) ? gRetailRes.disabled : []);
      setGlobalDisabledBi(gBi);
      setGlobalDisabledRetail(gRetail);
      setPackages(pkgs);
      if (pkgs.length > 0 && !selectedId) {
        const first = pkgs[0];
        setSelectedId(first.id);
        setEditingId(first.id);
        setName(first.name);
        setDescription(first.description || '');
        setBiOn(first.bi_enabled);
        setRetailOn(first.retail_enabled);
        setAttendanceOn(first.attendance_enabled);
        setSupportOpen(first.support_open);
        setSelectedBi(new Set(withSubMenus(first.bi_modules).filter((k) => !gBi.has(k))));
        setSelectedRetail(new Set(first.retail_menus.filter((k) => !gRetail.has(k))));
      } else if (pkgs.length === 0) {
        startNew(gBi, gRetail);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load packages.');
    } finally {
      setLoading(false);
    }
  }, [selectedId, startNew]);

  useEffect(() => { void loadAll(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pickPackage = (pkg: AccessPackage) => {
    setSelectedId(pkg.id);
    setEditingId(pkg.id);
    setName(pkg.name);
    setDescription(pkg.description || '');
    setBiOn(pkg.bi_enabled);
    setRetailOn(pkg.retail_enabled);
    setAttendanceOn(pkg.attendance_enabled);
    setSupportOpen(pkg.support_open);
    setSelectedBi(new Set(withSubMenus(pkg.bi_modules).filter((k) => !globalDisabledBi.has(k))));
    setSelectedRetail(new Set(pkg.retail_menus.filter((k) => !globalDisabledRetail.has(k))));
    setError(null);
    setNotice(null);
  };

  const cloneCompanyMenus = async (companyId: string) => {
    const co = companies.find((c) => c.id === companyId);
    if (!co) return;
    setCloning(true);
    setError(null);
    try {
      const compOffBi = new Set<string>((await fetchDisabledModules(co.id)) || []);
      setSelectedBi(new Set(COMPANY_MODULES.filter((m) => !globalDisabledBi.has(m.key) && !compOffBi.has(m.key)).map((m) => m.key)));
      let retailPerms: string[] | null = null;
      try {
        const coRes = await retailApi.get('/api/companies/' + encodeURIComponent(co.code || co.id));
        if (coRes && Array.isArray(coRes.menuPermissions)) retailPerms = coRes.menuPermissions;
      } catch { /* fallback below */ }
      if (retailPerms && retailPerms.length > 0) {
        setSelectedRetail(new Set(retailPerms.filter((id) => !globalDisabledRetail.has(id))));
      } else {
        setSelectedRetail(new Set(getAvailableRetailCategories(globalDisabledRetail).flatMap((c) => c.items.map((i) => i.id))));
      }
      setNotice(`Loaded menus from "${co.company_name}". Name your package and press Save Package.`);
    } catch {
      setError('Could not load menus from that company.');
    } finally {
      setCloning(false);
    }
  };

  const handleSave = async () => {
    const cleanName = name.trim();
    if (!cleanName) { setError('Enter a package name first.'); return; }
    if (!biOn && !retailOn) { setError('Keep at least one platform (Argus BI or Retail Store) enabled.'); return; }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveAccessPackage({
        id: editingId,
        name: cleanName,
        description: description.trim(),
        bi_enabled: biOn,
        retail_enabled: retailOn,
        attendance_enabled: attendanceOn,
        support_open: supportOpen,
        bi_modules: Array.from(selectedBi),
        retail_menus: Array.from(selectedRetail),
      });
      setPackages((prev) => {
        const next = prev.filter((x) => x.id !== saved.id);
        next.push(saved);
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      setSelectedId(saved.id);
      setEditingId(saved.id);
      setNotice(`Package "${saved.name}" saved! You can now pick it when creating or editing any company.`);
      onPackagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save package.');
    } finally {
      setSaving(false);
    }
  };

  const handleDuplicate = () => {
    setSelectedId(null);
    setEditingId(null);
    setName((prev) => (prev.trim() ? `${prev.trim()} Copy` : 'New Package Copy'));
    setNotice('Editing a copy — change the name and press Save Package.');
    setError(null);
  };

  const handleDelete = async () => {
    if (!editingId) return;
    if (!window.confirm(`Delete package "${name}"?\n\nExisting companies keep their current menus; this only removes the reusable preset.`)) return;
    setDeleting(true);
    setError(null);
    try {
      await deleteAccessPackage(editingId);
      const remaining = packages.filter((p) => p.id !== editingId);
      setPackages(remaining);
      onPackagesChanged?.();
      if (remaining.length > 0) pickPackage(remaining[0]);
      else startNew();
      setNotice(`Deleted package "${name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete package.');
    } finally {
      setDeleting(false);
    }
  };

  const visiblePackages = useMemo(() => {
    const q = pkgSearch.trim().toLowerCase();
    if (!q) return packages;
    return packages.filter((p) =>
      p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q));
  }, [packages, pkgSearch]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] gap-2.5 items-start">
      {/* Left sidebar: Saved packages list */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-2.5 border-b border-slate-100 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-600">
              <Package size={14} className="text-brand-600" /> Saved Packages ({packages.length})
            </span>
            <Button size="sm" icon={<Plus size={13} />} onClick={() => startNew()} className="h-7 px-2.5 text-xs">
              New
            </Button>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={pkgSearch}
              onChange={(e) => setPkgSearch(e.target.value)}
              placeholder="Search packages…"
              className="w-full pl-8 pr-2.5 py-1.5 text-sm rounded-lg border border-slate-200 focus:outline-none focus:border-brand-500"
            />
          </div>
        </div>
        <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
          {loading ? (
            <p className="text-sm text-slate-400 text-center py-8">Loading packages…</p>
          ) : visiblePackages.length === 0 ? (
            <div className="text-center py-8 px-4 space-y-2">
              <Package size={24} className="mx-auto text-slate-300" />
              <p className="text-xs font-semibold text-slate-600">
                {packages.length === 0 ? 'No packages saved yet' : 'No packages match your search'}
              </p>
              <p className="text-[11px] text-slate-400">
                Create a named package on the right and choose its BI & Retail menus to reuse during Company Creation.
              </p>
            </div>
          ) : (
            visiblePackages.map((p) => {
              const active = p.id === selectedId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => pickPackage(p)}
                  className={`w-full text-left px-3 py-2.5 hover:bg-brand-50/50 transition-colors ${active ? 'bg-brand-50 border-l-3 border-brand-600' : ''}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-800 truncate">{p.name}</span>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">
                      {p.bi_modules.length} BI · {p.retail_menus.length} Retail
                    </span>
                  </div>
                  {p.description ? (
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{p.description}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-1 mt-1">
                    {p.bi_enabled && <span className="text-[10px] px-1.5 py-0.2 rounded bg-brand-100/70 text-brand-800 font-semibold">BI</span>}
                    {p.retail_enabled && <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100/80 text-emerald-800 font-semibold">Retail</span>}
                    {p.attendance_enabled && <span className="text-[10px] px-1.5 py-0.2 rounded bg-orange-100/80 text-orange-800 font-semibold">Attendance</span>}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Right panel: Package Editor */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-bold text-slate-800">
              {editingId ? `Edit Package — ${name || 'Untitled'}` : 'Create New Menu Package'}
            </h3>
            <p className="text-[11px] text-slate-500">
              Select the exact platforms, Argus BI menus, and Retail Store menus needed for this package, then save to reuse when creating companies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {editingId && (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Plus size={13} />}
                  onClick={() => navigate(`/admin/companies?createPackage=${encodeURIComponent(editingId)}`)}
                  title="Open Create Company with this package pre-selected"
                >
                  Create Company with Package
                </Button>
                <Button size="sm" variant="secondary" icon={<Copy size={13} />} onClick={handleDuplicate}>
                  Duplicate
                </Button>
                <Button size="sm" variant="danger" icon={<Trash2 size={13} />} onClick={handleDelete} disabled={deleting || saving}>
                  {deleting ? 'Deleting…' : 'Delete'}
                </Button>
              </>
            )}
            <Button size="sm" onClick={handleSave} disabled={saving || loading}>
              {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Save Package'}
            </Button>
          </div>
        </div>

        {error && (
          <p role="alert" className="flex items-center gap-2 text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 font-medium">
            <AlertCircle size={15} className="shrink-0" /> {error}
          </p>
        )}
        {notice && (
          <p className="flex items-center gap-2 text-xs sm:text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 font-medium">
            <CheckCircle2 size={15} className="shrink-0" /> {notice}
          </p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-slate-50/70 p-3 rounded-xl border border-slate-200">
          <FormField label="Package Name" required>
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Starter Pack, CNC Complete, Retail Only"
              maxLength={80}
            />
          </FormField>
          <FormField label="Description (optional)">
            <input
              className={inputClass}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary shown when creating companies"
              maxLength={400}
            />
          </FormField>
          <FormField label="Quick-fill from existing company">
            <select
              value=""
              disabled={cloning || loading}
              onChange={(e) => { if (e.target.value) void cloneCompanyMenus(e.target.value); }}
              className={inputClass}
            >
              <option value="">{cloning ? 'Loading company menus…' : 'Copy menus from company…'}</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>{c.company_name}</option>
              ))}
            </select>
          </FormField>
        </div>

        <CompanyMenuSelector
          biOn={biOn}
          setBiOn={setBiOn}
          retailOn={retailOn}
          setRetailOn={setRetailOn}
          attendanceOn={attendanceOn}
          setAttendanceOn={setAttendanceOn}
          supportOpen={supportOpen}
          setSupportOpen={setSupportOpen}
          selectedBi={selectedBi}
          setSelectedBi={setSelectedBi}
          selectedRetail={selectedRetail}
          setSelectedRetail={setSelectedRetail}
          globalDisabledBi={globalDisabledBi}
          globalDisabledRetail={globalDisabledRetail}
          onSwitchError={setError}
          loading={loading}
          maxHeightClass="max-h-[440px]"
        />
      </div>
    </div>
  );
}
