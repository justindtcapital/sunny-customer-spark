import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import type { DellRow, StatusChange } from "@/lib/dell-leverage";

export interface DellLeverageData {
  rows: DellRow[];
  changes: StatusChange[];
  /** False when Network people couldn't be read, so stakeholder names show unlinked. */
  stakeholdersLinked: boolean;
  /** Company website per row company name, for logos. */
  websites: Record<string, string>;
  /** False when the PortCo Change Log couldn't be read. */
  movementAvailable: boolean;
  error: string;
}

/**
 * Dell Leverage Dashboard data: only the Dell-facing fields of each Dell workstream (built by the
 * pure dellRowsFrom), so DTC priorities, ROI ratings, owners and notes never leave the server.
 */
export const fetchDellLeverageFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async (): Promise<DellLeverageData> => {
    const { readWorkstreams, CHANGE_LOG_TAB } = await import("./portco-store.server");
    const { buildContacts, buildPortfolioCompanies, fetchSheetTabIfExists } = await import("./sheets.server");
    const { dellRowsFrom, statusChangesFromLog } = await import("@/lib/dell-leverage");
    const { domainCategory } = await import("@/lib/types");
    const { portCoKey } = await import("@/lib/portco-canonical");
    try {
      const [workstreams, contacts, companies, log] = await Promise.all([
        readWorkstreams(),
        buildContacts().catch((e) => { console.error("[dell-leverage] contacts read failed", e); return null; }),
        buildPortfolioCompanies().catch(() => []),
        fetchSheetTabIfExists(CHANGE_LOG_TAB).catch((e) => { console.error("[dell-leverage] change log read failed", e); return null; }),
      ]);
      const domains = new Map(companies.map((c) => [portCoKey(c.name || ""), domainCategory(c.domain)]));
      const rows = dellRowsFrom(workstreams, { contacts, domainOf: (company) => domains.get(portCoKey(company)) || "Other" });
      const sites = new Map(companies.map((c) => [portCoKey(c.name || ""), c.website || ""]));
      const websites: Record<string, string> = {};
      for (const r of rows) { const w = sites.get(portCoKey(r.company)); if (w) websites[r.company] = w; }
      return { rows, websites, changes: log ? statusChangesFromLog(log) : [], stakeholdersLinked: !!contacts, movementAvailable: !!log, error: "" };
    } catch (e) {
      console.error("[dell-leverage] read failed", e);
      return { rows: [], websites: {}, changes: [], stakeholdersLinked: false, movementAvailable: false, error: e instanceof Error ? e.message : String(e) };
    }
  });

/**
 * V.I.C. drafts Dell-facing engagement notes and suggested asks of Dell for the given workstreams. It reads the workstream's
 * internal notes, statuses and recent Dell status changes as background only; the output is
 * sanitized (sanitizeDellNote) and returned as a draft — nothing is saved until a person approves it.
 */
export const draftDellNotesFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ gids: z.array(z.string().min(1).max(80)).min(1).max(40) }).parse(data))
  .handler(async ({ data }): Promise<{ drafts: Record<string, string>; asks: Record<string, string[]>; error: string }> => {
    const { draftDellEngagementNotes } = await import("./dell-notes.server");
    try {
      const r = await draftDellEngagementNotes(data.gids);
      return { drafts: r.notes, asks: r.asks, error: "" };
    } catch (e) {
      console.error("[dell-leverage] note drafts failed", e);
      return { drafts: {}, asks: {}, error: e instanceof Error ? e.message : String(e) };
    }
  });

const QuarterKeySchema = z.string().regex(/^\d{4}-Q[1-4]$/);
const QuarterKindSchema = z.enum(["past", "next"]);

export interface QuarterBoxData {
  positive: string[];
  watch: string[];
  concerning: string[];
  updatedBy: string;
  updatedAt: string;
}

export interface DellQuarterSummaryData {
  quarter: string;
  past: QuarterBoxData;
  next: QuarterBoxData;
  savedQuarters: string[];
  error: string;
}

const emptyBox = (): QuarterBoxData => ({ positive: [], watch: [], concerning: [], updatedBy: "", updatedAt: "" });

/** Reads the saved quarterly summary (looking back + looking forward) for a given quarter. */
export const fetchDellQuarterSummaryFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ quarter: QuarterKeySchema }).parse(data))
  .handler(async ({ data, context }): Promise<DellQuarterSummaryData> => {
    try {
      const [rowsRes, quartersRes] = await Promise.all([
        context.supabase
          .from("dell_quarter_summaries")
          .select("kind, positive, watch, concerning, updated_by, updated_at")
          .eq("quarter", data.quarter),
        context.supabase
          .from("dell_quarter_summaries")
          .select("quarter"),
      ]);
      if (rowsRes.error) throw new Error(rowsRes.error.message);
      const past = emptyBox();
      const next = emptyBox();
      for (const r of rowsRes.data || []) {
        const target = r.kind === "past" ? past : r.kind === "next" ? next : null;
        if (!target) continue;
        target.positive = r.positive || [];
        target.watch = r.watch || [];
        target.concerning = r.concerning || [];
        target.updatedBy = r.updated_by || "";
        target.updatedAt = r.updated_at || "";
      }
      const savedQuarters = [...new Set((quartersRes.data || []).map((r) => r.quarter))].sort().reverse();
      return { quarter: data.quarter, past, next, savedQuarters, error: "" };
    } catch (e) {
      console.error("[dell-leverage] quarter summary read failed", e);
      return { quarter: data.quarter, past: emptyBox(), next: emptyBox(), savedQuarters: [], error: e instanceof Error ? e.message : String(e) };
    }
  });

/** Saves one quarterly summary box (past or next) after Dell-safe sanitization. */
export const saveDellQuarterSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({
    quarter: QuarterKeySchema,
    kind: QuarterKindSchema,
    positive: z.array(z.string().max(400)).max(20).optional(),
    watch: z.array(z.string().max(400)).max(20).optional(),
    concerning: z.array(z.string().max(400)).max(20),
  }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: boolean; box: QuarterBoxData; error: string }> => {
    const { sanitizeQuarterBullets } = await import("@/lib/dell-leverage");
    const { canonicalOwnerName } = await import("@/lib/user-ownership");
    const positive = data.kind === "past" ? sanitizeQuarterBullets(data.positive || [], 12) : [];
    const watch = data.kind === "next" ? sanitizeQuarterBullets(data.watch || [], 12) : [];
    const concerning = sanitizeQuarterBullets(data.concerning || [], 12);
    const updatedBy = canonicalOwnerName(context.teamEmail) || context.teamEmail;
    const updatedAt = new Date().toISOString();
    const { error } = await context.supabase
      .from("dell_quarter_summaries")
      .upsert(
        { quarter: data.quarter, kind: data.kind, positive, watch, concerning, updated_by: updatedBy, updated_at: updatedAt },
        { onConflict: "quarter,kind" },
      );
    if (error) {
      console.error("[dell-leverage] quarter summary save failed", error);
      return { ok: false, box: emptyBox(), error: error.message };
    }
    return { ok: true, box: { positive, watch, concerning, updatedBy, updatedAt }, error: "" };
  });

/** V.I.C. drafts Dell-safe bullets for either the Last Quarter or Next Quarter box (never auto-saved). */
export const draftDellQuarterSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ quarter: QuarterKeySchema, kind: QuarterKindSchema }).parse(data))
  .handler(async ({ data }): Promise<{ positive: string[]; watch: string[]; concerning: string[]; error: string }> => {
    const { draftDellQuarterSummary } = await import("./dell-notes.server");
    try {
      const r = await draftDellQuarterSummary(data.quarter, data.kind);
      return { ...r, error: "" };
    } catch (e) {
      console.error("[dell-leverage] quarter summary draft failed", e);
      return { positive: [], watch: [], concerning: [], error: e instanceof Error ? e.message : String(e) };
    }
  });
