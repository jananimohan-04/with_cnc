// Where a demo happens: in person (an address) or online (a meeting link). It is kept as the first line of the demo
// follow-up's description, so no database change is needed, and every screen that shows the description shows it.
//   "In person · Address: 12 MG Road, Chennai"
//   "Online meeting · Link: https://meet.google.com/abc-defg-hij"

export type DemoMode = "in_person" | "online";
export interface DemoWhere { mode: DemoMode; place: string }

const IN_PERSON = "In person · Address: ";
const ONLINE = "Online meeting · Link: ";

/** The description saved on the demo follow-up: where first, then the note. */
export function demoDescription(where: DemoWhere, note: string): string {
  const head = (where.mode === "online" ? ONLINE : IN_PERSON) + where.place.replace(/\s*\n\s*/g, ", ").trim();
  return note.trim() ? `${head}\n${note.trim()}` : head;
}

/** Splits a demo description back into where and the note (where is null for older demos without one). */
export function parseDemo(description: string | null | undefined): { where: DemoWhere | null; note: string } {
  const text = String(description ?? "");
  const [first, ...rest] = text.split("\n");
  if (first.startsWith(IN_PERSON)) return { where: { mode: "in_person", place: first.slice(IN_PERSON.length).trim() }, note: rest.join("\n").trim() };
  if (first.startsWith(ONLINE)) return { where: { mode: "online", place: first.slice(ONLINE.length).trim() }, note: rest.join("\n").trim() };
  return { where: null, note: text.trim() };
}

/** A link that opens: the meeting link as typed (https:// added when missing), or the address on Google Maps. */
export function demoHref(where: DemoWhere): string {
  if (where.mode === "online") return /^https?:\/\//i.test(where.place) ? where.place : `https://${where.place}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(where.place)}`;
}

export const demoLabel = (where: DemoWhere) => (where.mode === "online" ? "Online meeting" : "In person");
