// Product Routing: the plan for making one product (what to buy, which process / machine and for how many hours,
// outside work, inspection, delivery), one routing per product per company. The Product Roadmap shows it on the
// left of the road and what really happened on the right, and marks each planned step done / late / overdue.

import { supabase } from '@/lib/supabase';
import type { JourneyEvent } from './journeyData';
import { cleanProduct, productKey } from './productData';

export type PlanKind = 'purchase' | 'process' | 'outsource' | 'inspection' | 'delivery' | 'other';

export interface PlanStep {
  id: string;
  kind: PlanKind;
  title: string;
  item?: string;        // material / part to buy, or the process name
  qty?: number | null;
  unit?: string;
  supplier?: string;    // supplier or outside vendor
  machine?: string;
  setup_hrs?: number | null;
  run_hrs?: number | null;   // total running hours for the batch
  cost?: number | null;
  day: number;          // starts on this day, counted from the sales order (day 0)
  days: number;         // takes this many days
  owner?: string;
  notes?: string;
}

export interface ProductPlan {
  id?: string;
  product_key: string;
  product_name: string;
  target_days?: number | null;
  notes?: string;
  steps: PlanStep[];
  updated_at?: string;
}

export const KIND_LABEL: Record<PlanKind, string> = {
  purchase: 'Purchase', process: 'Machining / process', outsource: 'Outside work', inspection: 'Inspection', delivery: 'Delivery', other: 'Other',
};

export const newStep = (kind: PlanKind, after?: PlanStep): PlanStep => ({
  id: crypto.randomUUID(), kind, title: '', item: '', qty: null, unit: kind === 'purchase' ? 'Nos' : '', supplier: '', machine: '',
  setup_hrs: null, run_hrs: null, cost: null, day: after ? Math.max(0, (after.day || 0) + (after.days || 0)) : 0, days: 1, owner: '', notes: '',
});

/** "Table not there yet": the SQL for the product routings has not been run. */
export const isMissingTable = (e: any) => /product_plans|schema cache|does not exist|PGRST205|42P01/i.test(`${e?.code ?? ''} ${e?.message ?? ''}`);

export async function listPlans(): Promise<{ plans: ProductPlan[]; missing: boolean }> {
  const { data, error } = await supabase.from('product_plans').select('id,product_key,product_name,target_days,notes,steps,updated_at').order('product_name');
  if (error) return { plans: [], missing: isMissingTable(error) };
  return { plans: (data ?? []) as ProductPlan[], missing: false };
}

export async function loadPlan(product: string): Promise<ProductPlan | null> {
  const key = productKey(product);
  if (!key) return null;
  const { data, error } = await supabase.from('product_plans').select('id,product_key,product_name,target_days,notes,steps,updated_at').eq('product_key', key).limit(1).maybeSingle();
  if (error || !data) return null;
  return { ...(data as ProductPlan), steps: Array.isArray((data as any).steps) ? (data as any).steps : [] };
}

export async function savePlan(plan: ProductPlan, userName?: string): Promise<ProductPlan> {
  const row = {
    product_key: productKey(plan.product_name), product_name: cleanProduct(plan.product_name),
    target_days: plan.target_days ?? null, notes: plan.notes ?? '', steps: plan.steps,
    updated_by: userName ?? null, updated_at: new Date().toISOString(),
  };
  const q = plan.id
    ? supabase.from('product_plans').update(row).eq('id', plan.id).select().single()
    : supabase.from('product_plans').insert(row).select().single();
  const { data, error } = await q;
  if (error) throw new Error(isMissingTable(error) ? 'The Product Routing table is not in the database yet. Run the SQL 20261219000000_product_plans.sql in Supabase first.' : error.message);
  return data as ProductPlan;
}

export async function deletePlan(id: string): Promise<void> {
  const { error } = await supabase.from('product_plans').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export const planHours = (s: PlanStep) => (Number(s.setup_hrs) || 0) + (Number(s.run_hrs) || 0);

// ---- plan against what happened ---------------------------------------------------------------------------------------
export type PlanState = 'done' | 'late' | 'overdue' | 'due' | 'upcoming';
export interface PlanMatch {
  state: PlanState;
  plannedAt: string;            // planned start
  plannedEnd: string;           // planned finish
  actual?: JourneyEvent[];      // what happened for this step
  actualAt?: string;            // the last of them
  actualMinutes?: number;       // machine minutes recorded on the process steps
  lateDays?: number;
}

const words = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3);
/** True when the event mentions the words of the step (all of the first three meaningful words). */
function mentions(e: JourneyEvent, text: unknown): boolean {
  const w = words(text).slice(0, 3);
  if (!w.length) return false;
  const hay = `${e.title} ${e.detail ?? ''}`.toLowerCase();
  return w.every((x) => hay.includes(x));
}

/** Which actual events belong to a planned step. */
function actualFor(s: PlanStep, events: JourneyEvent[]): JourneyEvent[] {
  const named = (e: JourneyEvent) => mentions(e, s.item) || mentions(e, s.title) || (!!s.machine && mentions(e, s.machine));
  switch (s.kind) {
    case 'purchase': {
      const buys = events.filter((e) => /^(po|grn|inw)-/.test(e.id) && e.channel === 'purchase');
      const hit = buys.filter(named);
      return hit.length ? hit : (s.item || s.title ? [] : buys);
    }
    case 'process':
      return events.filter((e) => /^(op|jc|pb)-/.test(e.id) && e.channel === 'production' && named(e));
    case 'outsource':
      return events.filter((e) => (/^op-/.test(e.id) && e.channel === 'purchase') || (/^inw-/.test(e.id) && e.channel === 'purchase' && /service|job ?work|outsource/i.test(`${e.title} ${e.detail}`)))
        .filter((e) => !(s.item || s.title || s.supplier) || named(e) || (!!s.supplier && mentions(e, s.supplier)));
    case 'inspection':
      return events.filter((e) => (/inspect|quality|qc\b|cmm/i.test(`${e.title} ${e.detail}`)) || (/^pb-/.test(e.id) && named(e)));
    case 'delivery':
      return events.filter((e) => e.step === 'dc');
    default:
      return events.filter(named);
  }
}

const addDays = (iso: string, d: number) => new Date(new Date(iso).getTime() + d * 86400000).toISOString();
const dayOf = (iso: string) => new Date(iso).setHours(0, 0, 0, 0);

/** Day 0 of the plan: the sales order, else the first thing that happened. */
export function planStart(events: JourneyEvent[]): string | null {
  const so = events.find((e) => e.step === 'order');
  return so?.at || events[0]?.at || null;
}

export function matchPlan(plan: ProductPlan, events: JourneyEvent[]): Map<string, PlanMatch> {
  const out = new Map<string, PlanMatch>();
  const start = planStart(events);
  if (!start) return out;
  const today = new Date().setHours(0, 0, 0, 0);
  for (const s of plan.steps) {
    const plannedAt = addDays(start, Number(s.day) || 0);
    const plannedEnd = addDays(start, (Number(s.day) || 0) + Math.max(0, Number(s.days) || 0));
    const actual = actualFor(s, events);
    const actualAt = actual.map((e) => e.at).sort().pop();
    const actualMinutes = actual.reduce((n, e) => n + (e.minutes ?? 0), 0) || undefined;
    let state: PlanState;
    let lateDays: number | undefined;
    if (actualAt) {
      lateDays = Math.round((dayOf(actualAt) - dayOf(plannedEnd)) / 86400000);
      state = lateDays > 0 ? 'late' : 'done';
    } else if (dayOf(plannedEnd) < today) {
      state = 'overdue';
      lateDays = Math.round((today - dayOf(plannedEnd)) / 86400000);
    } else state = dayOf(plannedAt) <= today ? 'due' : 'upcoming';
    out.set(s.id, { state, plannedAt, plannedEnd, actual, actualAt, actualMinutes, lateDays });
  }
  return out;
}
