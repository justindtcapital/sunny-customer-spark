import { createFileRoute } from "@tanstack/react-router";
import { buildLandscapesEventContacts, landscapesEventContactsSchema } from "@/lib/landscapes-event-contacts";

/** Private contact feed for authenticated DTC Landscapes server-to-server callers. */
export const Route = createFileRoute("/api/public/landscapes-event-contacts")({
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
        const parsed = landscapesEventContactsSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json({ error: "Invalid request body." }, { status: 400 });
        }

        try {
          const { buildContacts, buildPortfolioCompanies } = await import("@/utils/sheets.server");
          const [contacts, companies] = await Promise.all([buildContacts(), buildPortfolioCompanies()]);
          return Response.json({ contacts: buildLandscapesEventContacts(contacts, companies, parsed.data) }, {
            headers: { "Cache-Control": "no-store" },
          });
        } catch {
          // Never log contact data, credentials, or upstream error bodies.
          return Response.json({ error: "Failed to load event contacts." }, { status: 502 });
        }
      },
    },
  },
});