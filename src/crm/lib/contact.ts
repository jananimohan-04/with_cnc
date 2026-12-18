// Shared by the lead page contact bar and the lead timeline.

export const CALL_OUTCOMES = [
  { value: "reached", label: "Reached" },
  { value: "no_answer", label: "No answer" },
  { value: "busy", label: "Busy" },
  { value: "call_back", label: "Asked to call back" },
  { value: "wrong_number", label: "Wrong number" },
  { value: "not_interested", label: "Not interested" },
] as const;

/** Digits for wa.me: a 10-digit Indian mobile gets 91 in front, a leading 0 is dropped. */
export function whatsappNumber(phone: string): string {
  let d = phone.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return d;
}
