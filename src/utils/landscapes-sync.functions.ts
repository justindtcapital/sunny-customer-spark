import { createServerFn } from "@tanstack/react-start";
import { requireTeamAuth } from "./team-auth";
import type { LandscapesPreviewRow } from "@/lib/landscapes-payload";
import type { LandscapesPushResult, LandscapesSyncConfigStatus } from "./landscapes-sync.server";

export interface LandscapesPreviewResponse {
  ok: true;
  generatedAt: string;
  activeCount: number;
  exitedCount: number;
  approvedSummaryCount: number;
  rows: LandscapesPreviewRow[];
  config: LandscapesSyncConfigStatus;
  portcoListWarning?: string;
}

export const previewLandscapesSyncFn = createServerFn({ method: "GET" })
  .middleware([requireTeamAuth])
  .handler(async (): Promise<LandscapesPreviewResponse> => {
    const { loadLandscapesFeed } = await import("./landscapes-sync.server");
    const { payload, rows, config, portcoListWarning } = await loadLandscapesFeed(false);
    const out: LandscapesPreviewResponse = {
      ok: true,
      generatedAt: payload.generated_at,
      activeCount: payload.active_count,
      exitedCount: payload.exited_count,
      approvedSummaryCount: rows.filter((r) => r.summary_source === "portco_list").length,
      rows,
      config,
    };
    if (portcoListWarning) out.portcoListWarning = portcoListWarning;
    return out;
  });

export const pushLandscapesSyncFn = createServerFn({ method: "POST" })
  .middleware([requireTeamAuth])
  .handler(async ({ context }): Promise<LandscapesPushResult> => {
    const { pushToLandscapes } = await import("./landscapes-sync.server");
    const { teamMemberFor } = await import("@/lib/user-ownership");
    const by = teamMemberFor(context.teamEmail)?.displayName || context.teamEmail;
    return pushToLandscapes({ fresh: true, reason: "manual", by });
  });