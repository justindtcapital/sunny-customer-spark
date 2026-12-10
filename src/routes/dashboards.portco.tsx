import { createFileRoute, redirect, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Maximize2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { domainCategory, type Contact, type PortfolioCompany, type PortfolioEvent } from "@/lib/types";
import { fetchContacts, fetchPortfolioCompanies } from "@/utils/sheets.functions";
import { fetchPortfolioDashboardFn } from "@/utils/portco-store.functions";
import { PROFILE_FIELD_DEFS } from "@/lib/portco-fields-schema";
import { buildMatrixPoints, type MatrixPoint } from "@/lib/portco-matrix";
import { PortcoMatrix } from "@/components/dashboard/PortcoMatrix";
import { OwnershipMatrix } from "@/components/dashboard/OwnershipMatrix";
import type { AxisKind } from "@/lib/portco-ownership";
import { MatrixStatsPanel } from "@/components/dashboard/MatrixStatsPanel";
import { ActivityCharts } from "@/components/dashboard/ActivityCharts";
import { ActivityDetailPane, type ActivitySelection } from "@/components/dashboard/ActivityDetailPane";
import { PortcoFilterNav, type FilterGroup } from "@/components/dashboard/PortcoFilterNav";
import { PortcoKpis, WorkstreamInventory } from "@/components/dashboard/PortcoKpis";
import { ConnectMailboxButton } from "@/components/knowledge/ConnectMailboxButton";
import { computeScopeActivity } from "@/lib/dashboard-activity";
import { useWorkstreams } from "@/lib/use-workstreams";
import { workstreamBarStatus } from "@/lib/workstream-parse";
import { canonicalOwnerName } from "@/lib/user-ownership";
import { ACTION_OWNERS, ownerMatches } from "@/lib/action-owners";
import { DEFAULT_EXCLUSIONS, sameFacets, EMPTY_FACETS, facetOptions, hasActiveFacets, matchesFacets, portcoKpis, portdevCoverage, type PortcoFacets } from "@/lib/portco-dashboard";
import { usePortdevActivities } from "@/lib/use-activities";
import { touchCompanies } from "@/lib/portdev-touches";
import { isSharedEmailDomain } from "@/lib/company-domains";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

import { portCoKey } from "@/lib/portco-canonical";
import { PortfolioDetail } from "@/components/portfolio/PortfolioDetail";
import { extractDomain } from "@/lib/domain-utils";
import { normalizeFocusArea } from "@/lib/focus-area-utils";
import { matchSheetToAsanaKeys } from "@/lib/portco-names";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";

const EMPTY_FIELDS: Record<string, Record<string, string>> = {};
const EMPTY_NAMES: Record<string, string> = {};
const EMPTY_EVENTS: Record<string, PortfolioEvent[]> = {};

export const Route = createFileRoute("/dashboards/portco")({
  validateSearch: (search: Record<string, unknown>): { owner?: string; section?: string } => ({
    owner: typeof search.owner === "string" ? search.owner : undefined,
    section: typeof search.section === "string" ? search.section : undefined,
  }),
  beforeLoad: ({ search }) => {
    // Managing workstreams and notes moved to My Actions; keep old deep links working.
    if (search.section === "notes" || search.section === "workstreams")
      throw redirect({ to: "/my-actions", search: { tab: search.section === "workstreams" ? "actions" : "notes", owner: search.owner } });
  },
  head: () => ({
    meta: [
      { title: "PortCo Dashboard — VenturePulse" },
      { name: "description", content: "PortCo coverage, workstreams, ownership and maturity" },
      { property: "og:title", content: "PortCo Dashboard — VenturePulse" },
      {
        property: "og:description",
        content: "PortCo coverage, workstreams, ownership and maturity",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: async () => {
    const withTimeout = <T,>(p: Promise<T>, fallback: T, ms = 5000): Promise<T> =>
      Promise.race([
        p.catch(() => fallback),
        new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms)),
      ]);

    // Profile reads run on the client so they cannot hold up the initial page render.
    const [contacts, portfolio] = await Promise.all([
      withTimeout<Contact[]>(fetchContacts(), []),
      withTimeout<PortfolioCompany[]>(fetchPortfolioCompanies(), []),
    ]);

    return { contacts, companies: portfolio || [] };
  },
  component: DashboardPage,
});


// The first three open expanded at the top of the filter list; the rest sit collapsed underneath.
const FACET_LABELS: [keyof PortcoFacets, string, boolean][] = [
  ["priorities", "DTC PortDev priority", true],
  ["investors", "Lead investor", true],
  ["domains", "Domain", true],
  ["phases", "Investment phase", false],
  ["roundYears", "Latest round year", false],
  ["originalYears", "Original investment year", false],
];

function DashboardPage() {
  const { contacts, companies } = Route.useLoaderData();
  const fetchPortfolio = useServerFn(fetchPortfolioDashboardFn);
  const { data: portfolioData } = useQuery({
    queryKey: ["portfolio-dashboard-data"],
    queryFn: () => fetchPortfolio({ data: { fresh: false } }),
    staleTime: 60_000,
  });

  const profileFieldsByPortco = portfolioData?.fieldsByCompanyName ?? EMPTY_FIELDS;
  const portcoNames = portfolioData?.namesByCompanyName ?? EMPTY_NAMES;
  const eventsByPortco = (portfolioData?.eventsByCompanyName ?? EMPTY_EVENTS) as Record<
    string,
    PortfolioEvent[]
  >;

  // Resolve legacy company name aliases when attaching websites and domains.
  const { websiteByPortco, sectorByPortco } = useMemo(() => {
    const sheetList = (companies || []).filter((p) => (p.name || "").trim());
    const sheetToAsana = matchSheetToAsanaKeys(
      sheetList.map((p) => p.name),
      Object.keys(profileFieldsByPortco),
      (k) => portcoNames[k] || k,
    );
    const websites: Record<string, string> = {};
    const sectors: Record<string, string> = {};
    for (const p of sheetList) {
      const dom = domainCategory(p.domain || normalizeFocusArea(p.sector));
      for (const key of [portCoKey(p.name || ""), sheetToAsana.get(p.name) || ""]) {
        if (!key) continue;
        if (p.website && !websites[key]) websites[key] = p.website;
        if (dom && dom !== "Other" && !sectors[key]) sectors[key] = dom;
      }
    }
    return { websiteByPortco: websites, sectorByPortco: sectors };
  }, [companies, profileFieldsByPortco, portcoNames]);

  const [view, setView] = useState<"maturity" | "ownership">("ownership");
  const [facets, setFacets] = useState<PortcoFacets>(EMPTY_FACETS);
  const [exclusions, setExclusions] = useState<PortcoFacets>(EMPTY_FACETS);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const [axisScale, setAxisScale] = useState<AxisKind>("log");
  const [activitySelection, setActivitySelection] = useState<ActivitySelection>({ series: "introductions", period: null });
  const [refreshing, setRefreshing] = useState(false);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const router = useRouter();
  const queryClient = useQueryClient();

  // Action owners stay in the link (comma-separated) so homepage deep links keep working.
  const owners = useMemo(
    () => (search.owner || "").split(",").map((n) => n.trim()).filter((n) => ACTION_OWNERS.some((o) => o.name === n)),
    [search.owner],
  );
  const setOwners = (next: string[]) => {
    setSelectedKey(null);
    void navigate({ to: ".", search: (prev) => ({ ...prev, owner: next.length ? next.join(",") : undefined }), replace: true });
  };

  const detailCompany = useMemo(() => {
    const company = detailKey ? companies.find((c) => portCoKey(c.name || "") === detailKey) : undefined;
    if (!company) return undefined;
    const profileFields = profileFieldsByPortco[portCoKey(company.name || "")];
    return profileFields
      ? { ...company, asanaFields: { ...company.asanaFields, ...profileFields } }
      : company;
  }, [detailKey, companies, profileFieldsByPortco]);
  const detailContacts = useMemo(() => {
    const d = detailCompany ? extractDomain(detailCompany.website) : "";
    if (!d) return [];
    return contacts.filter((c) => extractDomain(c.email) === d);
  }, [detailCompany, contacts]);
  const detailIntros = useMemo(() => {
    const name = (detailCompany?.name || "").trim().toLowerCase();
    if (!name) return [];
    return contacts.filter((c) =>
      (c.portCoIntros || []).some((p) => p.trim().toLowerCase() === name),
    );
  }, [detailCompany, contacts]);

  const allPoints = useMemo(
    () =>
      buildMatrixPoints(profileFieldsByPortco, portcoNames, websiteByPortco, sectorByPortco),
    [profileFieldsByPortco, portcoNames, websiteByPortco, sectorByPortco],
  );
  // Exited companies are not reported on this page: they never reach the chart, the numbers, the lists or the filters.
  const livePoints = useMemo(
    () => allPoints.filter((p) => matchesFacets(p, profileFieldsByPortco[p.key] || {}, EMPTY_FACETS, DEFAULT_EXCLUSIONS)),
    [allPoints, profileFieldsByPortco],
  );
  // Choices someone X-ed out leave the page the same way.
  const points = useMemo(
    () => livePoints.filter((p) => matchesFacets(p, profileFieldsByPortco[p.key] || {}, EMPTY_FACETS, exclusions)),
    [livePoints, profileFieldsByPortco, exclusions],
  );
  const options = useMemo(() => facetOptions(livePoints, profileFieldsByPortco), [livePoints, profileFieldsByPortco]);
  const { workstreams: allWorkstreams, loading: workstreamsLoading } = useWorkstreams();
  const ownedWorkstreams = useMemo(
    () => (owners.length ? allWorkstreams.filter((w) => owners.some((o) => ownerMatches(w.owner, o))) : allWorkstreams),
    [owners, allWorkstreams],
  );
  const filtered = useMemo(() => {
    const ownerKeys = owners.length ? new Set(ownedWorkstreams.map((w) => w.companyKey)) : null;
    return points.filter(
      (p) => (!ownerKeys || ownerKeys.has(p.key)) && matchesFacets(p, profileFieldsByPortco[p.key] || {}, facets),
    );
  }, [points, owners, ownedWorkstreams, facets, profileFieldsByPortco]);
  const filteredKeys = useMemo(() => new Set(filtered.map((p) => p.key)), [filtered]);
  const inFilter = (p: MatrixPoint) => filteredKeys.has(p.key);

  const selected = selectedKey ? points.find((p) => p.key === selectedKey) : undefined;
  const scope = useMemo(() => (selected ? [selected] : filtered), [selected, filtered]);
  const isFiltered = hasActiveFacets(facets) || owners.length > 0;
  const scopeKind = selected ? "company" : isFiltered ? "investor" : "all";
  const scopeLabel = selected
    ? selected.name
    : isFiltered
      ? `${filtered.length} of ${points.length} companies`
      : points.length === livePoints.length
        ? "Active portfolio"
        : `${points.length} of ${livePoints.length} companies`;

  const scopeKeys = useMemo(() => new Set(scope.map((p) => p.key)), [scope]);
  const scopeWorkstreams = useMemo(
    () => ownedWorkstreams.filter((w) => scopeKeys.has(w.companyKey)),
    [ownedWorkstreams, scopeKeys],
  );
  const kpis = useMemo(() => portcoKpis(scope, scopeWorkstreams), [scope, scopeWorkstreams]);
  const { activities: portdevActivities, introductions: recordedIntros, loading: activitiesLoading } = usePortdevActivities();
  const contactsByName = useMemo(() => {
    const map = new Map<string, Contact[]>();
    for (const c of contacts) {
      const k = (c.name || "").trim().toLowerCase();
      if (k) map.set(k, [...(map.get(k) || []), c]);
    }
    return map;
  }, [contacts]);
  // A company's logo address, taken from the work email of someone we know there.
  const domainByCompany = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of contacts) {
      const k = (c.company || "").trim().toLowerCase();
      const mail = (c.email || "").split("@")[1]?.trim().toLowerCase() || "";
      if (k && mail && !isSharedEmailDomain(mail) && !map.has(k)) map.set(k, mail);
    }
    return map;
  }, [contacts]);
  const activity = useMemo(
    () =>
      computeScopeActivity(scopeKeys, contacts, eventsByPortco, new Date(), {
        workstreams: scopeWorkstreams.map((w) => ({
          companyKey: w.companyKey,
          name: w.name || w.rawName,
          segment: w.segment,
          status: workstreamBarStatus(w),
          priority: w.workstreamPriority,
          owner: canonicalOwnerName(w.owner) || w.owner,
          lastActivity: w.lastActivity,
        })),
        introductions: recordedIntros.flatMap((i) => {
          // The company the record states wins; otherwise the CRM's, only when exactly one contact carries that full name.
          const known = i.person.includes(" ") ? contactsByName.get(i.person.trim().toLowerCase()) : undefined;
          const who = known?.length === 1 ? known[0] : undefined;
          const company = i.company || who?.company || "";
          const mail = (who?.email || "").split("@")[1]?.trim().toLowerCase() || "";
          const website = mail && !isSharedEmailDomain(mail) ? mail : domainByCompany.get(company.trim().toLowerCase()) || "";
          const party = {
            ...(i.person ? { person: i.person } : {}),
            ...(company ? { company } : {}),
            ...(website ? { website } : {}),
            ...(i.note ? { note: i.note } : {}),
          };
          return [...new Set(i.companies.map(portCoKey))].map((companyKey) => ({ companyKey, title: i.title, date: i.date, ...party }));
        }),
        touches: portdevActivities.map((a) => {
          const owner = canonicalOwnerName(a.owner || "") || a.owner;
          // An activity tagged with several companies counts once, under the first one in view.
          const keys = touchCompanies(a.company).map(portCoKey);
          const companyKey = keys.find((k) => scopeKeys.has(k)) ?? keys[0] ?? "";
          return { track: a.track, companyKey, name: a.name, ...(a.date ? { date: a.date } : {}), ...(owner ? { owner } : {}) };
        }),
      }),
    [scopeKeys, contacts, contactsByName, domainByCompany, eventsByPortco, scopeWorkstreams, portdevActivities, recordedIntros],
  );
  const coverage = useMemo(
    () =>
      portdevCoverage(
        scopeKeys,
        portdevActivities.flatMap((a) =>
          touchCompanies(a.company).map((c) => ({ track: a.track, companyKey: portCoKey(c), ...(a.date ? { date: a.date } : {}) })),
        ),
        eventsByPortco,
      ),
    [scopeKeys, portdevActivities, eventsByPortco],
  );

  const groups: FilterGroup[] = [
    ...FACET_LABELS.map(([key, label, defaultOpen]) => ({
      id: key,
      label,
      defaultOpen,
      options: options[key],
      selected: facets[key],
      onChange: (next: string[]) => {
        setFacets((f) => ({ ...f, [key]: next }));
        setSelectedKey(null);
      },
      excluded: exclusions[key],
      onExclude: (next: string[]) => {
        setExclusions((f) => ({ ...f, [key]: next }));
        setSelectedKey(null);
      },
    })),
    { id: "owners", label: "Action owner", options: ACTION_OWNERS.map((o) => ({ value: o.name })), selected: owners, onChange: setOwners },
  ];

  const chart = (fontScale: number) =>
    points.length === 0 ? (
      <p className="text-sm text-muted-foreground py-16 text-center">Portfolio data is unavailable. Try refreshing.</p>
    ) : view === "ownership" ? (
      <OwnershipMatrix points={points} visible={inFilter} selectedKey={selectedKey} onSelect={setSelectedKey} fontScale={fontScale} axisScale={axisScale} onAxisScaleChange={setAxisScale} hideScaleControls={fontScale !== 1} />
    ) : (
      <PortcoMatrix points={points} investor="" sector="" priority="" selectedKey={selectedKey} onSelect={setSelectedKey} allowedKeys={filteredKeys} hideUnscored />
    );
  const viewTitle = view === "ownership" ? "PortCo Ownership & Investment" : "PortCo Maturity";

  return (
    <div className="w-full min-w-0 p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-foreground tracking-tight">
            PortCo Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Filter on the left, click a company in the chart, and the numbers on the right and the activity below follow.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <ConnectMailboxButton />
        <Button variant="outline" size="sm" aria-label="Download investment data" title="Download investment data" disabled={!portfolioData} onClick={() => {
          const headers = ["Company", ...new Set([...PROFILE_FIELD_DEFS.map(f => f.name), ...Object.values(profileFieldsByPortco).flatMap(f => Object.keys(f))])];
          const csv = [headers, ...Object.entries(profileFieldsByPortco).map(([key, fields]) => headers.map(h => h === "Company" ? portcoNames[key] || key : fields[h] || ""))].map(row => row.map(v => `"${String(v).replace(/"/g, '\"\"')}"`).join(",")).join("\r\n");
          const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
          const a = document.createElement("a"); a.href = url; a.download = "venture-pulse-investment-data.csv"; a.click(); URL.revokeObjectURL(url);
        }}><Download className="h-4 w-4" /></Button>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true);
            try {
              const fresh = await fetchPortfolio({ data: { fresh: true } });
              queryClient.setQueryData(["portfolio-dashboard-data"], fresh);
              await router.invalidate();
            } finally {
              setRefreshing(false);
            }
          }}
        >
          <RefreshCw className={`h-4 w-4 mr-2 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Refreshing…" : "Refresh data"}
        </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[230px_minmax(0,1fr)] xl:grid-cols-[230px_minmax(0,1fr)_330px] xl:items-stretch">
        <div className="xl:row-span-2 xl:self-start">
        <PortcoFilterNav
          groups={groups}
          canClear={hasActiveFacets(facets) || owners.length > 0 || !sameFacets(exclusions, EMPTY_FACETS)}
          onClear={() => {
            setFacets(EMPTY_FACETS);
            setExclusions(EMPTY_FACETS);
            if (owners.length) setOwners([]);
            setSelectedKey(null);
          }}
        />

        </div>

        <Card className="min-w-0 border-border xl:min-h-[440px]">
          <CardContent className="px-4 py-3">
            <div className="mb-1 flex items-start justify-between gap-2">
              <Select value={view} onValueChange={(v) => setView(v as "maturity" | "ownership")}>
                <SelectTrigger className="h-8 w-auto gap-2 border-none px-1 font-display text-sm font-semibold text-foreground shadow-none" aria-label="Chart view">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="maturity">PortCo Maturity</SelectItem>
                  <SelectItem value="ownership">PortCo Ownership & Investment</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex shrink-0 flex-col items-end">
                <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-[11px] text-muted-foreground" onClick={() => setEnlarged(true)}>
                  <Maximize2 className="h-3 w-3" /> Enlarge
                </Button>
                {view === "ownership" && (
                  <div role="group" aria-label="Axis scale" className="flex items-center text-[11px] text-muted-foreground">
                    {(["log", "linear"] as const).map((value, i) => (
                      <span key={value} className="flex items-center">
                        {i > 0 && <span aria-hidden>/</span>}
                        <button type="button" aria-pressed={axisScale === value} onClick={() => setAxisScale(value)} className={`px-1.5 py-1 hover:text-foreground ${axisScale === value ? "font-semibold text-primary" : ""}`}>
                          {value === "log" ? "Log" : "Linear"}
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {!enlarged && <div className="mx-auto w-full max-w-[86%]">{chart(1.7)}</div>}
            {selected && (
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Showing <b className="font-semibold text-foreground">{selected.name}</b> ·{" "}
                <button type="button" className="font-medium text-primary hover:underline" onClick={() => setSelectedKey(null)}>
                  back to {isFiltered ? "filtered companies" : "all companies"}
                </button>
              </p>
            )}
          </CardContent>
        </Card>
        {/* Natural content height keeps all top-right measures visible without an inner scroll. */}
        <div className="min-w-0 lg:col-span-2 xl:col-span-1">
          <MatrixStatsPanel
            scope={scope}
            scopeLabel={scopeLabel}
            scopeKind={scopeKind}
            contacts={contacts}
            eventsByPortco={eventsByPortco}
            onOpenCompany={setDetailKey}
            hideActivity
            below={<WorkstreamInventory kpis={kpis} loading={workstreamsLoading} />}
          >
            <PortcoKpis kpis={kpis} coverage={coverage} coverageLoading={activitiesLoading} single={!!selected} loading={workstreamsLoading} onSelectCompany={setSelectedKey} />
          </MatrixStatsPanel>
        </div>

        {/* Activity: the four charts stacked on the left, the numbers and records behind the clicked one on the right. */}
        <div className="grid min-w-0 grid-cols-1 gap-5 lg:col-span-2 xl:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <div className="min-w-0">
            <ActivityCharts activity={activity} scopeLabel={scopeLabel} selected={activitySelection} onSelect={setActivitySelection} />
          </div>
          <div className="relative min-w-0">
            <div className="xl:absolute xl:inset-x-0 xl:bottom-0 xl:top-7">
              <ActivityDetailPane
                activity={activity}
                selection={activitySelection}
                onSelect={setActivitySelection}
                loading={activitySelection.series === "workstreams" ? workstreamsLoading : activitySelection.series === "activity" ? activitiesLoading : false}
                nameOf={(key) => portcoNames[key] || key}
                websiteOf={(key) => websiteByPortco[key] || ""}
                onOpenCompany={setDetailKey}
              />
            </div>
          </div>
        </div>
      </div>

      <Dialog open={enlarged} onOpenChange={setEnlarged}>
        <DialogContent className="max-h-[92vh] w-[95vw] max-w-[1400px] overflow-y-auto sm:max-w-[1400px]">
          <DialogHeader>
            <DialogTitle>{viewTitle}</DialogTitle>
          </DialogHeader>
          {enlarged && chart(1)}
        </DialogContent>
      </Dialog>

      <PortfolioDetail
        company={detailCompany ?? null}
        open={!!detailCompany}
        onOpenChange={(o) => {
          if (!o) setDetailKey(null);
        }}
        crmContacts={detailContacts}
        crmIntros={detailIntros}
      />
    </div>
  );
}
