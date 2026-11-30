/** Company-wide OCTO status; independent of workstream motion and DTC status. */
export const OCTO_FIELD = "Dell OCTO Status";
export const OCTO_OPTIONS = ["Evaluating", "Proof of life", "Internal use - AI-4", "ISV ecosystem"] as const;

export function octoStatuses(value: string): string[] {
  const selected = new Set(value.split(",").map((s) => s.trim()));
  return OCTO_OPTIONS.filter((s) => selected.has(s));
}