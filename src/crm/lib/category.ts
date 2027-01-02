// The business category of a lead from a company list (Excel / Google Sheet): the import keeps that column in the lead's
// notes as "Business category: ...".

/** "Precision Components" from the lead's notes, "" when there is none. */
export function categoryOf(notes: string | null | undefined): string {
  const line = (name: string) => (notes ?? "").match(new RegExp(`^${name}[ \\t]*:[ \\t]*(\\S.*)$`, "im"))?.[1].trim() ?? "";
  return (line("Business category") || line("Category")).slice(0, 120);
}
