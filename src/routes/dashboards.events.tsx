import { createFileRoute, Link } from "@tanstack/react-router";
import { EventsDashboard } from "@/components/dashboards/EventsDashboard";
import { eventViewOf } from "@/lib/events-dashboard";

export const Route = createFileRoute("/dashboards/events")({
  validateSearch: (search: Record<string, unknown>): { view?: string } =>
    typeof search["view"] === "string" ? { view: search["view"] } : {},
  head: () => ({
    meta: [
      { title: "Events Dashboard — VenturePulse" },
      { name: "description", content: "A rolling view six months back and six months ahead, with attendees, PortCos, domains and cities." },
      { property: "og:title", content: "Events Dashboard — VenturePulse" },
      { property: "og:description", content: "A rolling view six months back and six months ahead, with attendees, PortCos, domains and cities." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: EventsPage,
});

function EventsPage() {
  const { view } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <div className="w-full min-w-0 p-6 space-y-5">
      <div>
        <Link to="/dashboards" className="text-xs text-muted-foreground hover:text-foreground">← Dashboards</Link>
        <h1 className="font-display text-2xl font-semibold text-foreground tracking-tight">Events Dashboard</h1>
      </div>
      <EventsDashboard view={eventViewOf(view)} onView={(next) => navigate({ to: ".", search: { view: next }, replace: true })} />
    </div>
  );
}
