// Web forms and landing pages: the shapes the builder, the CRM backend and the public server
// (server/crm/webForms.cjs) share. The server cleans the same way again before it shows or accepts anything.

export const WEB_FIELD_TYPES = ["text", "email", "tel", "textarea", "select", "checkbox", "number", "date"] as const;
export type WebFieldType = (typeof WEB_FIELD_TYPES)[number];

export const WEB_FIELD_TYPE_LABELS: Record<WebFieldType, string> = {
  text: "Short text",
  email: "E-mail",
  tel: "Phone",
  textarea: "Long text",
  select: "Drop-down",
  checkbox: "Tick box",
  number: "Number",
  date: "Date",
};

/** Where an answer goes on the lead (null: a "Label: value" line in the lead's notes). */
export const WEB_FIELD_MAPS = ["full_name", "email", "phone", "organization", "job_title", "website", "interested_in", "city", "notes"] as const;
export type WebFieldMap = (typeof WEB_FIELD_MAPS)[number];

export const WEB_FIELD_MAP_LABELS: Record<WebFieldMap, string> = {
  full_name: "Name",
  email: "E-mail",
  phone: "Phone",
  organization: "Company",
  job_title: "Job title",
  website: "Website",
  interested_in: "Interested in",
  city: "City / location",
  notes: "Message (into the notes)",
};

export interface WebField {
  id: string;
  type: WebFieldType;
  label: string;
  placeholder?: string;
  required: boolean;
  options?: string[];
  maps_to: WebFieldMap | null;
}

export interface WebFormSettings {
  form_title?: string;
  form_intro?: string;
  submit_label?: string;
  thank_you_title?: string;
  thank_you?: string;
  redirect_url?: string;
  assign_to?: string | null;
  campaign?: string;
  tags?: string[];
  priority?: "low" | "medium" | "high" | "urgent";
  consent_text?: string;
  accent?: string;
}

export interface WebFormPage {
  enabled?: boolean;
  headline?: string;
  subheadline?: string;
  body?: string;
  bullets?: string[];
  image_url?: string;
  show_company?: boolean;
  noindex?: boolean;
}

export interface WebForm {
  id: string;
  company_id: string;
  name: string;
  slug: string;
  is_active: boolean;
  fields: WebField[];
  settings: WebFormSettings;
  page: WebFormPage;
  views: number;
  submissions: number;
  last_submission_at: string | null;
  created_at: string;
  updated_at: string;
  /** added by the list: leads that came from this form, and how many were won (needs the SocialHub columns) */
  leads?: number | null;
  won?: number | null;
}

/** The fields a new form starts with. */
export function starterFields(): WebField[] {
  return [
    { id: "full_name", type: "text", label: "Your name", required: true, maps_to: "full_name" },
    { id: "phone", type: "tel", label: "Phone number", required: true, maps_to: "phone" },
    { id: "email", type: "email", label: "E-mail", required: false, maps_to: "email" },
    { id: "message", type: "textarea", label: "How can we help?", required: false, maps_to: "notes" },
  ];
}

/** The field type that suits a lead field best. */
export function typeForMap(map: WebFieldMap): WebFieldType {
  return map === "email" ? "email" : map === "phone" ? "tel" : map === "notes" ? "textarea" : "text";
}

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{3,62}[a-z0-9]$/;

export function slugify(name: string): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  const tail = Math.random().toString(36).slice(2, 7);
  return `${base || "form"}-${tail}`.replace(/^-/, "");
}

/** The public address of a form (base: the site the BI server answers on). */
export function formUrl(base: string, slug: string): string {
  return `${base.replace(/\/+$/, "")}/api/crm/f/${slug}`;
}
