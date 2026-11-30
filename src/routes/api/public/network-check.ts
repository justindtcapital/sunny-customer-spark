import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const networkCheckSchema = z.object({
  email: z.string().trim().email().max(320),
  event_urid: z.string().trim().min(1).max(200).optional(),
  campaign_id: z.string().trim().min(1).max(200).optional(),
});

/**
 * Authenticated network email verification endpoint called by DTC Landscapes.
 * Returns strictly { "allowed": true | false } — never exposes contact details.
 */
export const Route = createFileRoute("/api/public/network-check")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { authenticateLandscapesRequest } = await import("@/utils/landscapes-sync.server");
        const authFailure = await authenticateLandscapesRequest(request);
        if (authFailure) return authFailure;

        let raw: unknown;
        try {
          raw = await request.json();
        } catch {
          return Response.json({ error: "Invalid JSON body." }, { status: 400 });
        }

        const parsed = networkCheckSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json({ error: "Invalid request body." }, { status: 400 });
        }

        try {
          const { checkNetworkEmailAllowed } = await import("@/utils/event-landscape.server");
          const allowed = await checkNetworkEmailAllowed(parsed.data);
          return Response.json(
            { allowed },
            { headers: { "Cache-Control": "no-store" } },
          );
        } catch (err) {
          console.error("[api/public/network-check]", err);
          return Response.json({ error: "Network check failed." }, { status: 502 });
        }
      },
    },
  },
});