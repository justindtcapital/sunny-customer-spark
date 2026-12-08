/** Company-wide OCTO status; independent of workstream motion and DTC status. */
export const OCTO_FIELD = "Dell OCTO Status";
/** Free-text OCTO review notes per company (single paragraph, like other profile text fields). */
export const OCTO_NOTES_FIELD = "Dell OCTO Notes";
/** One choice per company, in the OCTO team's own order. */
export const OCTO_OPTIONS = [
  "New (logged)", "New (tracking)",
  "Exploratory (questionnaire)", "Exploratory (defining fit)", "Exploratory (investment)", "Exploratory (negotiation)",
  "Active (recommended)", "Active (solution)", "Active (GTM)", "Active (DTC)", "Active (AI for)", "Active (other)",
  "Passed (no fit)", "Passed (check back)",
] as const;
/** The earlier choices: still shown where saved, no longer selectable, until a human remaps them. */
export const LEGACY_OCTO_OPTIONS = ["Evaluating", "Proof of life", "Internal use - AI-4", "ISV ecosystem"] as const;

const KNOWN: readonly string[] = [...OCTO_OPTIONS, ...LEGACY_OCTO_OPTIONS];

/** Saved value → the statuses to show (current choice, or legacy values kept readable). */
export function octoStatuses(value: string): string[] {
  const selected = new Set((value || "").split(",").map((s) => s.trim()).filter(Boolean));
  return KNOWN.filter((s) => selected.has(s));
}

/** True when the saved value is one of the current choices (or empty). */
export function isCurrentOcto(value: string): boolean {
  const v = (value || "").trim();
  return !v || (OCTO_OPTIONS as readonly string[]).includes(v);
}
