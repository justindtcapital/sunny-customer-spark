import { createFileRoute } from "@tanstack/react-router";
import { ExternalDashboardPage } from "@/components/external/ExternalDashboardPage";
import { EXTERNAL_BRAND } from "@/lib/external-dashboard";

export const Route = createFileRoute("/d/$token")({
  head: () => ({
    meta: [
      { title: EXTERNAL_BRAND },
      { name: "description", content: "Private dashboard. Sign-in required." },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: EXTERNAL_BRAND },
      { property: "og:description", content: "Private dashboard. Sign-in required." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ExternalRoute,
});

function ExternalRoute() {
  const { token } = Route.useParams();
  return <ExternalDashboardPage token={token} />;
}
