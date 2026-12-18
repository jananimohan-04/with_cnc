// The company's own names for lead stages and sources, and the ones it does not use (Settings → Stages / Sources).
// They are applied to the shared label maps, so every page shows them without passing them around.
import { useEffect, useState } from "react";
import { api } from "./api";
import { HIDDEN_SOURCES, HIDDEN_STATUSES, SOURCE_LABELS, STATUS_LABELS } from "./types";

const ORIGINAL_STATUS = { ...STATUS_LABELS };
const ORIGINAL_SOURCE = { ...SOURCE_LABELS };

/** Fired after the settings are saved, so the app loads them again. */
export const CRM_SETTINGS_CHANGED = "crm:settings-changed";

export interface NamesSetting { labels: Record<string, string>; hidden: string[] }

export function applyCompanyLabels(stages: NamesSetting | null, sources: NamesSetting | null): void {
  Object.assign(STATUS_LABELS, ORIGINAL_STATUS);
  Object.assign(SOURCE_LABELS, ORIGINAL_SOURCE);
  HIDDEN_STATUSES.clear();
  HIDDEN_SOURCES.clear();
  for (const [k, v] of Object.entries(stages?.labels ?? {})) if (k in STATUS_LABELS && v) (STATUS_LABELS as Record<string, string>)[k] = v;
  for (const [k, v] of Object.entries(sources?.labels ?? {})) if (k in SOURCE_LABELS && v) (SOURCE_LABELS as Record<string, string>)[k] = v;
  (stages?.hidden ?? []).forEach((k) => HIDDEN_STATUSES.add(k));
  (sources?.hidden ?? []).forEach((k) => HIDDEN_SOURCES.add(k));
}

/** The original (built-in) names, for the Settings page. */
export const builtInStageName = (k: string) => (ORIGINAL_STATUS as Record<string, string>)[k] ?? k;
export const builtInSourceName = (k: string) => (ORIGINAL_SOURCE as Record<string, string>)[k] ?? k;

/** Loads the company's names once per company (and again after Settings saves). `version` changes each time they
 *  are applied (pages are drawn again with them); `ready` is true once the first load finished or failed. */
export function useCompanyLabels(companyId: string | null | undefined): { version: number; ready: boolean } {
  const [version, setVersion] = useState(0);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!companyId) return;
    let alive = true;
    const load = () => {
      api.get<{ stages: NamesSetting; sources: NamesSetting }>("/crm-settings")
        .then((r) => { if (!alive) return; applyCompanyLabels(r.stages, r.sources); setVersion((v) => v + 1); })
        .catch(() => { if (alive) applyCompanyLabels(null, null); })
        .finally(() => { if (alive) setLoadedFor(companyId); });
    };
    load();
    window.addEventListener(CRM_SETTINGS_CHANGED, load);
    return () => { alive = false; window.removeEventListener(CRM_SETTINGS_CHANGED, load); };
  }, [companyId]);
  return { version, ready: !companyId || loadedFor === companyId };
}
