// Shared destination rules for contact imports (CSV upload & paste).
export type ImportDestination = "network" | "prospecting";
export type ImportDestinationChoice = ImportDestination | "";

export const IMPORT_DESTINATIONS: ReadonlyArray<{
  value: ImportDestination;
  label: string;
  description: string;
}> = [
  {
    value: "network",
    label: "Network",
    description: "Adds new people to Network (starts as Cold).",
  },
  {
    value: "prospecting",
    label: "Prospecting",
    description: "Adds new people to Prospecting — not added to Network.",
  },
];

export function destinationLabel(dest: ImportDestinationChoice): string {
  return dest === "prospecting" ? "Prospecting" : dest === "network" ? "Network" : "";
}

export function isImportDestinationSelected(dest: ImportDestinationChoice): dest is ImportDestination {
  return dest === "network" || dest === "prospecting";
}

export function formatImportCompleteMessage(
  dest: ImportDestination,
  counts: { added: number; duplicates: number; review?: number },
): string {
  const where = destinationLabel(dest);
  const parts = [`Imported ${counts.added} contact${counts.added === 1 ? "" : "s"} to ${where}`];
  if (counts.duplicates) parts.push(`${counts.duplicates} already in contacts`);
  if (counts.review) parts.push(`${counts.review} need review in Admin`);
  return parts.join(" · ");
}