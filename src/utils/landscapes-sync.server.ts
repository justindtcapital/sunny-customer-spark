import {
  buildLandscapesPreviewRows,
  buildLandscapesSyncPayload,
  LANDSCAPES_FEED_URL,
  type LandscapesPreviewRow,
  type LandscapesSyncPayload,
} from "@/lib/landscapes-payload";
import { signalCompaniesWithProfiles, signalCompanyKey } from "@/lib/signal-company";
import { buildPortfolioCompanies, logOpsEvent } from "./sheets.server";
import { readProfiles } from "./portco-store.server";
import { runInBackground } from "./background.server";

export interface LandscapesSyncConfigStatus {
  secretConfigured: boolean;
  webhookConfigured: boolean;
  feedUrl: string;
}

export interface LandscapesFeedResult {
  payload: LandscapesSyncPayload;
  rows: LandscapesPreviewRow[];
  portcoListWarning?: string;
  config: LandscapesSyncConfigStatus;
}

export interface LandscapesPushResult {
  ok: boolean;
  activeCount: number;
  exitedCount: number;
  totalCount: number;
  syncedAt: string;
  statusCode?: number;
  remoteSummary?: string;
  error?: string;
}

export function getLandscapesConfig(): LandscapesSyncConfigStatus {
  const secret = (process.env["LANDSCAPES_SYNC_SECRET"] ?? "").trim();
  const webhook = (process.env["LANDSCAPES_WEBHOOK_URL"] ?? "").trim();
  return {
    secretConfigured: secret.length >= 16,
    webhookConfigured: /^https:\/\//i.test(webhook) || /^http:\/\/localhost(?::\d+)?\//i.test(webhook),
    feedUrl: LANDSCAPES_FEED_URL,
  };
}

/** Constant-time authentication for external calls from DTC Landscapes. Fails closed when unset. */
export async function authenticateLandscapesRequest(request: Request): Promise<Response | null> {
  const expected = (process.env["LANDSCAPES_SYNC_SECRET"] ?? "").trim();
  if (!expected) {
    return Response.json(
      { error: "Landscapes sync secret is not configured on the CRM server." },
      { status: 503 },
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const bearer = /^Bearer\s+([^\s,]+)$/i.exec(authHeader)?.[1];
  const headerToken = (request.headers.get("x-landscapes-secret") ?? "").trim();
  const provided = bearer || headerToken;
  if (!provided) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { createHash, timingSafeEqual } = await import("node:crypto");
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  if (!timingSafeEqual(digest(provided), digest(expected))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return null;
}

/**
 * Load fresh or cached sanitized portfolio payload from Sheets + Profiles, with each
 * company's public news signals. Signals are read strictly: an unreadable Signals tab
 * fails the feed, because an empty list tells Landscapes "this company has none".
 * `signals: false` skips them for in-app callers that only need company rows.
 */
export async function loadLandscapesFeed(fresh = false, opts: { signals?: boolean } = {}): Promise<LandscapesFeedResult> {
  const withSignals = opts.signals ?? true;
  const [companies, profiles, stored] = await Promise.all([
    buildPortfolioCompanies(fresh),
    readProfiles(fresh),
    withSignals
      ? import("./signal-store.server").then((m) => m.fetchStoredSignals({ fresh, strict: true }))
      : Promise.resolve([]),
  ]);

  // Only public company news filed under an exact PortCo name is a candidate, and the
  // shared Signals identity gate must confirm it is that company (never a namesake).
  const portfolio = signalCompaniesWithProfiles(companies, profiles);
  const portcoKeys = new Set(portfolio.map((c) => signalCompanyKey(c.name)));
  const candidates = stored.filter(
    (s) => s.type === "awareness" && !s.person && !s.email && portcoKeys.has(signalCompanyKey(s.company)),
  );
  const confirmed = candidates.length
    ? await (await import("./signal-company.server")).confirmedCompanySignals(candidates, portfolio)
    : [];

  const rows = buildLandscapesPreviewRows(
    companies,
    profiles.map((p) => ({ urid: p.urid, company: p.company, fields: p.fields })),
    confirmed,
  );
  const payload = buildLandscapesSyncPayload(rows);
  const out: LandscapesFeedResult = {
    payload,
    rows,
    config: getLandscapesConfig(),
  };
  return out;
}

/** Push the sanitized PortCo batch to the configured DTC Landscapes receiver webhook. */
export async function pushToLandscapes(opts?: {
  fresh?: boolean;
  reason?: string;
  by?: string;
}): Promise<LandscapesPushResult> {
  const syncedAt = new Date().toISOString();
  const webhook = (process.env["LANDSCAPES_WEBHOOK_URL"] ?? "").trim();
  const secret = (process.env["LANDSCAPES_SYNC_SECRET"] ?? "").trim();

  if (!webhook || !secret) {
    return {
      ok: false,
      activeCount: 0,
      exitedCount: 0,
      totalCount: 0,
      syncedAt,
      error: !secret
        ? "LANDSCAPES_SYNC_SECRET is not set yet. Add the shared secret in both DTC CRM and DTC Landscapes."
        : "LANDSCAPES_WEBHOOK_URL is not set yet. Deploy the receiver endpoint in DTC Landscapes and add its URL here.",
    };
  }

  const { payload } = await loadLandscapesFeed(opts?.fresh ?? true);
  let lastError = "Unknown error";
  let lastStatus: number | undefined;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(webhook, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${secret}`,
          "x-landscapes-secret": secret,
        },
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: AbortSignal.timeout(45_000),
      });
      lastStatus = res.status;

      if (res.status >= 300 && res.status < 400) {
        lastError = `Landscapes webhook redirected (${res.status}); use the final direct URL.`;
        break;
      }

      const text = await res.text().catch(() => "");
      if (res.ok) {
        let remoteSummary = `Synced ${payload.active_count} active and ${payload.exited_count} exited companies.`;
        let remoteErrors: string[] = [];
        try {
          const parsed = JSON.parse(text) as {
            summary?: string;
            upserted?: number;
            updated?: number;
            inserted?: number;
            errors?: unknown;
          };
          if (Array.isArray(parsed.errors)) {
            remoteErrors = parsed.errors.filter((e): e is string => typeof e === "string" && e.trim().length > 0);
          }
          if (typeof parsed.summary === "string" && parsed.summary.trim()) {
            remoteSummary = parsed.summary.trim();
          } else if (typeof parsed.upserted === "number") {
            remoteSummary = `Synced ${parsed.upserted} companies (${payload.active_count} active, ${payload.exited_count} exited).`;
          } else if (typeof parsed.updated === "number" || typeof parsed.inserted === "number") {
            const u = parsed.updated ?? 0;
            const ins = parsed.inserted ?? 0;
            remoteSummary = `Updated ${u}${ins ? `, added ${ins}` : ""} companies (${payload.active_count} active, ${payload.exited_count} exited).`;
          }
        } catch {
          // Plain-text 200 response is fine
        }
        if (remoteErrors.length > 0) {
          lastError = `Landscapes reported ${remoteErrors.length} error(s): ${remoteErrors.slice(0, 3).join("; ")}`;
          break;
        }

        await logOpsEvent({
          action: "sync",
          source: "landscapes",
          status: "ok",
          summary: remoteSummary,
          records: payload.companies.length,
          details: {
            reason: opts?.reason ?? "manual",
            by: opts?.by ?? "system",
            active: payload.active_count,
            exited: payload.exited_count,
          },
        });

        return {
          ok: true,
          activeCount: payload.active_count,
          exitedCount: payload.exited_count,
          totalCount: payload.companies.length,
          syncedAt,
          statusCode: res.status,
          remoteSummary,
        };
      }

      lastError = `Landscapes returned HTTP ${res.status}${text ? `: ${text.slice(0, 180)}` : ""}`;
      if (res.status < 500) break;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 600));
  }

  await logOpsEvent({
    action: "sync",
    source: "landscapes",
    status: "error",
    summary: `Landscapes sync failed: ${lastError}`,
    records: payload.companies.length,
    details: { reason: opts?.reason ?? "manual", by: opts?.by ?? "system" },
  });

  const failed: LandscapesPushResult = {
    ok: false,
    activeCount: payload.active_count,
    exitedCount: payload.exited_count,
    totalCount: payload.companies.length,
    syncedAt,
    error: lastError,
  };
  if (lastStatus !== undefined) failed.statusCode = lastStatus;
  return failed;
}

/** Best-effort background push triggered after CRM PortCo writes when webhook + secret are configured. */
export async function notifyLandscapesInBackground(reason: string, by?: string): Promise<void> {
  const cfg = getLandscapesConfig();
  if (!cfg.secretConfigured || !cfg.webhookConfigured) return;
  await runInBackground(
    pushToLandscapes({ fresh: true, reason, ...(by ? { by } : {}) }).then((r) => {
      if (!r.ok) console.error("[landscapes-sync]", r.error);
    }),
  );
}