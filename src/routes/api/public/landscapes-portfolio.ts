import { createFileRoute } from "@tanstack/react-router";

/**
 * Authenticated read-only feed of strictly sanitized public PortCo records
 * consumed by DTC Landscapes. Excludes all internal CRM fields.
 */
export const Route = createFileRoute("/api/public/landscapes-portfolio")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { authenticateLandscapesRequest, loadLandscapesFeed } = await import(
          "@/utils/landscapes-sync.server"
        );
        const authFailure = await authenticateLandscapesRequest(request);
        if (authFailure) return authFailure;

        try {
          const url = new URL(request.url);
          const fresh = url.searchParams.get("fresh") === "1";
          const { payload } = await loadLandscapesFeed(fresh);
          return Response.json(payload, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch (err) {
          console.error("[api/public/landscapes-portfolio]", err);
          return Response.json(
            { error: "Failed to build sanitized portfolio feed." },
            { status: 502 },
          );
        }
      },
    },
  },
});