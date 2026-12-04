import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireTeamAuth } from "./team-auth";
import type { DellRow, StatusChange } from "@/lib/dell-leverage";
import {
  RevenueEntrySchema, RevenueNoteSchema,
  type CompanyRevenue, type CompanyTrendNote, type FinancialCompany, type RevenueTrend,
} from "@/lib/dell-financial";
import {
  InvestmentSectionSchema,
  type DellInvestmentFact,
  type InvestmentSection,
} from "@/lib/dell-investment-summary";

export interface DellLeverageData {
  rows: DellRow[];
  changes: StatusChange[];
  /** False when Network people couldn't be read, so stakeholder names show unlinked. */
  stakeholdersLinked: boolean;
  /** Company website per row company name, for logos. */
  websites: Record<string, string>;
  financialCompanies: FinancialCompany[];
  investmentFacts: DellInvestmentFact[];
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
    const { readWorkstreams, readProfiles, CHANGE_LOG_TAB } = await import("./portco-store.server");
    const { buildContacts, buildPortfolioCompanies, fetchSheetTabIfExists } = await import("./sheets.server");
    const { dellRowsFrom, statusChangesFromLog } = await import("@/lib/dell-leverage");
    const { domainCategory } = await import("@/lib/types");
    const { portCoKey } = await import("@/lib/portco-canonical");
    const { financialCompanies } = await import("@/lib/dell-financial");
    const { buildDellInvestmentFacts } = await import("@/lib/dell-investment-summary");
    const { OCTO_FIELD, octoStatuses } = await import("@/lib/dell-octo");
    try {
      const [workstreams, contacts, companies, log, profiles] = await Promise.all([
        readWorkstreams(),
        buildContacts().catch((e) => { console.error("[dell-leverage] contacts read failed", e); return null; }),
        buildPortfolioCompanies().catch(() => []),
        fetchSheetTabIfExists(CHANGE_LOG_TAB).catch((e) => { console.error("[dell-leverage] change log read failed", e); return null; }),
        readProfiles(),
      ]);
      const domains = new Map(companies.map((c) => [portCoKey(c.name || ""), domainCategory(c.domain)]));
      const nameById = new Map(companies.filter((c) => c.urid).map((c) => [c.urid, c.name]));
      const octo = new Map(profiles.map((p) => [portCoKey(nameById.get(p.urid) || p.company), octoStatuses(p.fields[OCTO_FIELD] || "")]));
      const rows = dellRowsFrom(workstreams, { contacts, domainOf: (company) => domains.get(portCoKey(company)) || "Other", octoOf: (company) => octo.get(portCoKey(company)) ?? [] });
      const sites = new Map(companies.map((c) => [portCoKey(c.name || ""), c.website || ""]));
      const websites: Record<string, string> = {};
      for (const r of rows) { const w = sites.get(portCoKey(r.company)); if (w) websites[r.company] = w; }
      return {
        rows,
        websites,
        financialCompanies: financialCompanies(rows, companies),
        investmentFacts: buildDellInvestmentFacts(companies, profiles),
        changes: log ? statusChangesFromLog(log) : [],
        stakeholdersLinked: !!contacts,
        movementAvailable: !!log,
        error: "",
      };
    } catch (e) {
      console.error("[dell-leverage] read failed", e);
      return { rows: [], websites: {}, financialCompanies: [], investmentFacts: [], changes: [], stakeholdersLinked: false, movementAvailable: false, error: e instanceof Error ? e.message : String(e) };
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

const parseTrend = (value: string | null): RevenueTrend => (value === "up" || value === "down" ? value : null);

export const fetchDellRevenuesFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ year: z.number().int().min(2001).max(2100) }).parse(data))
  .handler(async ({ data, context }): Promise<{ entries: CompanyRevenue[]; notes: CompanyTrendNote[]; updatedBy: string; updatedAt: string; error: string }> => {
    const result = await context.supabase.from("dell_company_revenues")
      .select("company_key, calendar_year, revenue, sell_with_revenue, sell_in_trend, sell_in_comment, sell_with_trend, sell_with_comment, updated_by, updated_at")
      .in("calendar_year", [data.year - 1, data.year])
      .order("company_key").limit(1000);
    if (result.error) return { entries: [], notes: [], updatedBy: "", updatedAt: "", error: "Dollar trending couldn't be loaded." };
    const rows = result.data || [];
    let updatedBy = "";
    let updatedAt = "";
    for (const r of rows) {
      const hasValue = r.revenue !== null || r.sell_with_revenue !== null || !!r.sell_in_trend || !!r.sell_in_comment || !!r.sell_with_trend || !!r.sell_with_comment;
      if (hasValue && r.updated_at && r.updated_at > updatedAt) {
        updatedAt = r.updated_at;
        updatedBy = r.updated_by || "";
      }
    }
    return {
      entries: rows.flatMap((r): CompanyRevenue[] => [
        { companyKey: r.company_key, motion: "Sell-In", year: r.calendar_year, revenue: r.revenue },
        { companyKey: r.company_key, motion: "Sell-With", year: r.calendar_year, revenue: r.sell_with_revenue },
      ]),
      notes: rows.filter((r) => r.calendar_year === data.year).flatMap((r): CompanyTrendNote[] => [
        { companyKey: r.company_key, motion: "Sell-In", year: r.calendar_year, trend: parseTrend(r.sell_in_trend), comment: r.sell_in_comment || "" },
        { companyKey: r.company_key, motion: "Sell-With", year: r.calendar_year, trend: parseTrend(r.sell_with_trend), comment: r.sell_with_comment || "" },
      ]),
      updatedBy,
      updatedAt,
      error: "",
    };
  });

export const saveDellRevenuesFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({
    entries: z.array(RevenueEntrySchema).max(500).optional(),
    notes: z.array(RevenueNoteSchema).max(500).optional(),
  }).refine((d) => (d.entries?.length || 0) + (d.notes?.length || 0) > 0, "Nothing to save.").parse(data))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string }> => {
    const { canonicalOwnerName } = await import("@/lib/user-ownership");
    const updatedBy = canonicalOwnerName(context.teamEmail) || context.teamEmail;
    const now = new Date().toISOString();
    const allEntries = data.entries || [];
    const allNotes = data.notes || [];
    // Separate fixed-key batches per motion & field group so untouched columns are never nulled out.
    const tasks: Array<PromiseLike<{ error: unknown } | null>> = [
      ...(["Sell-In", "Sell-With"] as const).map(async (motion) => {
        const batch = allEntries.filter((r) => r.motion === motion);
        if (!batch.length) return null;
        return context.supabase.from("dell_company_revenues").upsert(batch.map((r) => ({
          company_key: r.companyKey, calendar_year: r.year,
          ...(motion === "Sell-In" ? { revenue: r.revenue } : { sell_with_revenue: r.revenue }),
          updated_by: updatedBy, updated_at: now,
        })), { onConflict: "company_key,calendar_year" });
      }),
      ...(["Sell-In", "Sell-With"] as const).map(async (motion) => {
        const batch = allNotes.filter((r) => r.motion === motion);
        if (!batch.length) return null;
        const hasComment = batch.some((r) => r.comment !== undefined);
        return context.supabase.from("dell_company_revenues").upsert(batch.map((r) => ({
          company_key: r.companyKey, calendar_year: r.year,
          ...(motion === "Sell-In"
            ? { sell_in_trend: r.trend, ...(hasComment ? { sell_in_comment: r.comment || null } : {}) }
            : { sell_with_trend: r.trend, ...(hasComment ? { sell_with_comment: r.comment || null } : {}) }),
          updated_by: updatedBy, updated_at: now,
        })), { onConflict: "company_key,calendar_year" });
      }),
    ];
    const results = await Promise.all(tasks);
    const failed = results.find((r) => r?.error);
    if (failed?.error) return { ok: false, error: "Dollar trending couldn't be saved. Please try again." };
    return { ok: true, error: "" };
  });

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

export interface InvestmentSectionBoxData {
  bullets: string[];
  companyNotes: Record<string, string>;
  hiddenCompanies: string[];
  addedCompanies: string[];
  updatedBy: string;
  updatedAt: string;
}

export interface DellInvestmentSummaryData {
  year: number;
  recent: InvestmentSectionBoxData;
  watch: InvestmentSectionBoxData;
  observations: InvestmentSectionBoxData;
  error: string;
}

const emptyInvestmentBox = (): InvestmentSectionBoxData => ({ bullets: [], companyNotes: {}, hiddenCompanies: [], addedCompanies: [], updatedBy: "", updatedAt: "" });

const parseCompanyNotes = (raw: unknown): Record<string, string> => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === "string" && v.trim()) out[k] = v;
  }
  return out;
};

/** Reads the saved Relevant investment summary (recent, watch, observations) for a calendar year. */
export const fetchDellInvestmentSummaryFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({ year: z.number().int().min(2000).max(2100) }).parse(data))
  .handler(async ({ data, context }): Promise<DellInvestmentSummaryData> => {
    try {
      const { data: rows, error } = await context.supabase
        .from("dell_investment_summaries")
        .select("section, bullets, company_notes, hidden_companies, added_companies, updated_by, updated_at")
        .eq("calendar_year", data.year);
      if (error) throw new Error(error.message);
      const recent = emptyInvestmentBox();
      const watch = emptyInvestmentBox();
      const observations = emptyInvestmentBox();
      for (const r of rows || []) {
        const target = r.section === "recent" ? recent : r.section === "watch" ? watch : r.section === "observations" ? observations : null;
        if (!target) continue;
        target.bullets = r.bullets || [];
        target.companyNotes = parseCompanyNotes(r.company_notes);
        target.hiddenCompanies = r.hidden_companies || [];
        target.addedCompanies = r.added_companies || [];
        target.updatedBy = r.updated_by || "";
        target.updatedAt = r.updated_at || "";
      }
      return { year: data.year, recent, watch, observations, error: "" };
    } catch (e) {
      console.error("[dell-leverage] investment summary read failed", e);
      return {
        year: data.year,
        recent: emptyInvestmentBox(),
        watch: emptyInvestmentBox(),
        observations: emptyInvestmentBox(),
        error: e instanceof Error ? e.message : String(e),
      };
    }
  });

/** Saves one Relevant investment summary box (recent, watch, or observations). */
export const saveDellInvestmentSummaryFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .inputValidator((data) => z.object({
    year: z.number().int().min(2000).max(2100),
    section: InvestmentSectionSchema,
    bullets: z.array(z.string().max(400)).max(30),
    companyNotes: z.record(z.string().max(200), z.string().max(300)).optional(),
    hiddenCompanies: z.array(z.string().max(200)).max(200).optional(),
    addedCompanies: z.array(z.string().max(200)).max(200).optional(),
  }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: boolean; box: InvestmentSectionBoxData; error: string }> => {
    const { sanitizeAddedCompanies, sanitizeCompanyNotes, sanitizeHiddenCompanies, sanitizeInvestmentBullets } = await import("@/lib/dell-investment-summary");
    const { canonicalOwnerName } = await import("@/lib/user-ownership");
    const bullets = sanitizeInvestmentBullets(data.bullets, 20);
    const companyNotes = data.section === "recent" ? sanitizeCompanyNotes(data.companyNotes) : {};
    const hiddenCompanies = data.section === "recent" ? sanitizeHiddenCompanies(data.hiddenCompanies) : [];
    const addedCompanies = data.section === "recent" ? sanitizeAddedCompanies(data.addedCompanies) : [];
    const updatedBy = canonicalOwnerName(context.teamEmail) || context.teamEmail;
    const updatedAt = new Date().toISOString();
    const { error } = await context.supabase
      .from("dell_investment_summaries")
      .upsert(
        {
          calendar_year: data.year,
          section: data.section as InvestmentSection,
          bullets,
          company_notes: companyNotes,
          hidden_companies: hiddenCompanies,
          added_companies: addedCompanies,
          updated_by: updatedBy,
          updated_at: updatedAt,
        },
        { onConflict: "calendar_year,section" },
      );
    if (error) {
      console.error("[dell-leverage] investment summary save failed", error);
      return { ok: false, box: emptyInvestmentBox(), error: error.message };
    }
    return { ok: true, box: { bullets, companyNotes, hiddenCompanies, addedCompanies, updatedBy, updatedAt }, error: "" };
  });
