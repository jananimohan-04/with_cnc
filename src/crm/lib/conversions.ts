// Conversion tracking: shared types and labels (backend/conversions.ts, pages/Conversions.tsx).

export const CONVERSION_PROVIDERS = ['facebook', 'google_ads'] as const;
export type ConversionProvider = (typeof CONVERSION_PROVIDERS)[number];

/** The stages that can be reported (the database also allows the older Proposal / Negotiation, not offered now). */
export const CONVERSION_STAGES = ['contacted', 'interested', 'qualified', 'demo', 'quotation', 'proforma', 'paid', 'converted'] as const;
export const OLD_CONVERSION_STAGES = ['proposal', 'negotiation'] as const;
export type ConversionStage = (typeof CONVERSION_STAGES)[number];

export const STAGE_LABEL: Record<string, string> = {
  contacted: 'Contacted', interested: 'Interested', qualified: 'Qualified', demo: 'Demo Scheduled', quotation: 'Quotation',
  proforma: 'Proforma Invoice', proposal: 'Proposal sent', negotiation: 'Negotiation', paid: 'Payment Done', converted: 'Won',
};

/** The event name Meta shows for each stage (must match server/crm/conversions.cjs). */
export const META_EVENT_NAME: Record<string, string> = {
  contacted: 'Contacted', interested: 'Interested', qualified: 'Qualified', demo: 'Demo Scheduled', quotation: 'Quotation',
  proforma: 'Proforma Invoice', proposal: 'Proposal Sent', negotiation: 'Negotiation', paid: 'Payment Done', converted: 'Won',
};

export const PROVIDER_LABEL: Record<ConversionProvider, string> = { facebook: 'Meta (Facebook / Instagram)', google_ads: 'Google Ads' };

export interface ConversionSettingValues {
  dataset_id?: string;
  dataset_name?: string | null;
  test_event_code?: string;
  country_code?: string;
  currency?: string;
  actions?: Record<string, { id: string; name: string | null }>;
}

export interface ConversionSetting {
  provider: ConversionProvider;
  is_enabled: boolean;
  stages: string[];
  settings: ConversionSettingValues;
  updated_at?: string;
}

export type ConversionStatus = 'queued' | 'sent' | 'failed' | 'skipped';

export interface ConversionEvent {
  id: string;
  lead_id: string;
  lead_name: string | null;
  provider: ConversionProvider;
  stage: string;
  status: ConversionStatus;
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
  response: { test?: boolean } | null;
}

export interface ConversionOverview {
  ready: boolean;
  can_manage: boolean;
  connected: Partial<Record<ConversionProvider, boolean>>;
  settings: Partial<Record<ConversionProvider, ConversionSetting>>;
  events: ConversionEvent[];
  counts: Partial<Record<ConversionStatus, number>>;
}

export const STATUS_STYLE: Record<ConversionStatus, string> = {
  queued: 'bg-amber-100 text-amber-800',
  sent: 'bg-emerald-100 text-emerald-800',
  failed: 'bg-red-100 text-red-700',
  skipped: 'bg-slate-100 text-slate-600',
};
