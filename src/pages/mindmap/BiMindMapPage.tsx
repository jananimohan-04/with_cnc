// Mind Map → BI Mind Map: opens the Argus project map (BI, Retail and the separate products) as a normal mind map in the
// Mind Map editor, so it looks and works like every other map (drag, edit, colours, autosave, share, export).
// The first visit creates the map for the company; later visits open the same map (an older version is replaced).

import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Network } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { mindMapApi } from '@/lib/mindmap/api';
import { BI_MIND_MAP_TITLE, biMindMapStamp, buildProjectMapSeeds, type MapScope } from '@/lib/mindmap/projectMap';
import { fetchDisabledModules, RETAIL_LINKED_MODULES } from '@/lib/moduleSwitches';

export function BiMindMapPage() {
  const navigate = useNavigate();
  const { company, profile, isSuperAdmin, isCompanyAdmin, canDo, retailEnabled, attendanceEnabled, platformsReady } = useAuth();
  const [error, setError] = useState('');
  const started = useRef(false);

  const companyId = company?.id ?? profile?.active_company_id ?? profile?.company_id ?? null;

  useEffect(() => {
    if (!profile || !platformsReady || started.current) return;
    started.current = true;
    (async () => {
      try {
        // the company's switches: Full off menus, Retail Store and AI Attendance on or off
        const off = await fetchDisabledModules(companyId);
        if (!retailEnabled) off.push(...RETAIL_LINKED_MODULES);
        const scope: MapScope = { off, retail: retailEnabled, attendance: attendanceEnabled };
        const stamp = biMindMapStamp(scope);
        const maps = await mindMapApi.listMindMaps(companyId, profile.id ?? null, isSuperAdmin || isCompanyAdmin);
        const found = maps.find((m) => m.title === BI_MIND_MAP_TITLE && m.status !== 'archived');
        const current = !!found && (found.description ?? '').includes(stamp);
        const mayCreate = canDo('mind-map', 'create');
        if (found && (current || !mayCreate)) {
          navigate(`/mind-map/editor/${found.id}`, { replace: true });
          return;
        }
        if (!mayCreate) {
          setError('The BI Mind Map has not been created for this company yet, and you do not have permission to create mind maps.');
          return;
        }
        // an older layout of the BI Mind Map is replaced by the current one
        if (found) await mindMapApi.softDeleteMindMap(found.id);
        const res = await mindMapApi.createMindMap({
          companyId,
          title: BI_MIND_MAP_TITLE,
          description: `The whole Argus platform: Business Intelligence, Retail, BI Chat, Tele CRM, SIM Calls, WhatsApp and AI Attendance (menus switched off are left out) · ${stamp}`,
          nodes: buildProjectMapSeeds(scope),
        });
        navigate(`/mind-map/editor/${res.map.id}`, { replace: true });
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not open the BI Mind Map');
      }
    })();
  }, [profile, companyId, isSuperAdmin, isCompanyAdmin, canDo, navigate, retailEnabled, attendanceEnabled, platformsReady]);

  return (
    <div className="flex h-[60vh] flex-col items-center justify-center gap-3 text-center">
      {error ? (
        <>
          <Network className="h-8 w-8 text-slate-400" />
          <p className="max-w-md text-sm text-red-600">{error}</p>
          <button
            type="button"
            onClick={() => navigate('/mind-map')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" /> Back to Mind Maps
          </button>
        </>
      ) : (
        <>
          <Loader2 className="h-7 w-7 animate-spin text-blue-600" />
          <p className="text-sm text-slate-600">Opening BI Mind Map…</p>
        </>
      )}
    </div>
  );
}
