/** Only approved, actionable errors may reach contact-save notifications. */
export function contactSaveError(error: unknown, fallback = "Couldn't save this contact. Please try again; if it continues, report it through Admin."): string {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error :
    error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "";
  const text = message.trim().replace(/^Error:\s*/, "");
  if (/^[^\n{}<>]{1,200} is already in (Network|Prospecting)( with this email| with this LinkedIn| at this company) — open that person instead\.$/.test(text)) return text;
  if (/^(Prospect changed while saving; refresh and try again\.|Prospect row could not be identified; no change was saved\.)$/.test(text)) return text;
  if (/429|quota|rate.?limit|too many requests/i.test(text)) return "Google Sheets is busy. Wait a moment, then check whether your change saved before trying again.";
  if (/timeout|timed out|aborted|fetch failed|failed to fetch|ENOTFOUND|network/i.test(text)) return "Couldn't confirm the save with Google Sheets. Check your connection and whether your change saved before trying again.";
  if (/401|403|unauthori[sz]ed|forbidden|permission|token refresh/i.test(text)) return "The save was blocked by an access problem. Refresh and sign in again; if it continues, report it through Admin.";
  return fallback;
}