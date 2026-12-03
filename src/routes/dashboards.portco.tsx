import { createFileRoute, redirect, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { domainCategory, type Contact, type PortfolioCompany, type PortfolioEvent } from "@/lib/types";
import { fetchContacts, fetchPortfolioCompanies } from "@/utils/sheets.functions";
import { fetchPortfolioDashboardFn } from "@/utils/portco-store.functions";
import { INVESTMENT_PHASES, investmentYear, matchesInvestmentFilters } from "@/lib/portco-investment";
import { PROFILE_FIELD_DEFS } from "@/lib/portco-fields-schema";
import {
  buildMatrixPoints,
  cleanPriority,
  matrixInvestors,
  matrixPriorities,
  matrixSectors,
} from "@/lib/portco-matrix";
import { PortcoMatrix } from "@/components/dashboard/PortcoMatrix";
import { OwnershipMatrix } from "@/components/dashboard/OwnershipMatrix";
import { MatrixStatsPanel } from "@/components/dashboard/MatrixStatsPanel";
import { ActivityCharts } from "@/components/dashboard/ActivityCharts";
import { WorkstreamSummary, CompanyLogo } from "@/components/dashboard/WorkstreamSummary";
import { ActivityFeed } from "@/components/dashboard/ActivityFeed";
import { KnowledgePanel } from "@/components/knowledge/KnowledgePanel";
import { NotesImports } from "@/components/knowledge/NotesImports";
import { ConnectMailboxButton } from "@/components/knowledge/ConnectMailboxButton";
import { computeScopeActivity } from "@/lib/dashboard-activity";
import { useWorkstreams } from "@/lib/use-workstreams";
import { ACTION_OWNERS, ownerMatches } from "@/lib/action-owners";
import { workstreamBarStatus } from "@/lib/workstream-parse";
import type { NoteInboxItem } from "@/utils/notes-inbox.server";
import type { ReactNode } from "react";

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
      { name: "description", content: "PortCo maturity, ownership and investment" },
      { property: "og:title", content: "PortCo Dashboard — VenturePulse" },
      {
        property: "og:description",
        content: "PortCo maturity, ownership and investment",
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
  const [investor, setInvestor] = useState("");
  const [sector, setSector] = useState("");
  const [priority, setPriority] = useState("");
  const [phase, setPhase] = useState("");
  const [roundYear, setRoundYear] = useState("");
  const [originalYear, setOriginalYear] = useState("");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const owner = ACTION_OWNERS.find((o) => o.name === search.owner)?.name || "";
  const destination = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!owner || !["notes", "workstreams"].includes(search.section || "")) return;
    const element = destination.current;
    if (!element) return;
    // Keep the destination in view while its asynchronously loaded content grows.
    const scroll = () => element.scrollIntoView({ block: "start" });
    const observer = new ResizeObserver(scroll);
    observer.observe(element);
    const timer = window.setTimeout(scroll, 250);
    const stop = () => observer.disconnect();
    window.addEventListener("wheel", stop, { once: true, passive: true });
    window.addEventListener("touchstart", stop, { once: true, passive: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
    };
  }, [owner, search.section]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detailKey, setDetailKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const router = useRouter();
  const queryClient = useQueryClient();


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

  const points = useMemo(
    () =>
      buildMatrixPoints(profileFieldsByPortco, portcoNames, websiteByPortco, sectorByPortco),
    [profileFieldsByPortco, portcoNames, websiteByPortco, sectorByPortco],
  );
  const investors = useMemo(() => matrixInvestors(points), [points]);
  const sectors = useMemo(() => matrixSectors(points), [points]);
  const priorities = useMemo(() => matrixPriorities(points), [points]);
  const { workstreams: allWorkstreams } = useWorkstreams();
  const ownerKeys = useMemo(
    () =>
      owner
        ? new Set(allWorkstreams.filter((w) => ownerMatches(w.owner, owner)).map((w) => w.companyKey))
        : null,
    [owner, allWorkstreams],
  );
  const inFilter = (p: (typeof points)[number]) =>
    (!investor || p.investor === investor) &&
    (!sector || p.sectors.includes(sector)) &&
    (!priority || cleanPriority(p.priority) === priority) &&
    (!ownerKeys || ownerKeys.has(p.key)) &&
    matchesInvestmentFilters(profileFieldsByPortco[p.key] || {}, phase, roundYear, originalYear);

  const selected = selectedKey ? points.find((p) => p.key === selectedKey) : undefined;
  const filtered = points.filter(inFilter);
  const scope = selected ? [selected] : filtered;
  const scopeKind = selected
    ? "company"
    : investor || sector || priority || owner || phase || roundYear || originalYear
      ? "investor"
      : "all";
  const scopeLabel = selected
    ? selected.name
    : [investor, sector, priority, owner, phase, roundYear && `Round: ${roundYear}`, originalYear && `Original: ${originalYear}`].filter(Boolean).join(" · ") || "Entire portfolio";

  const activity = useMemo(
    () => computeScopeActivity(new Set(scope.map((p) => p.key)), contacts, eventsByPortco),
    [scope, contacts, eventsByPortco],
  );
  const scopeKeys = useMemo(() => scope.map((p) => p.key), [scope]);

  return (
    <div className="w-full min-w-0 p-6 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold text-foreground tracking-tight">
            PortCo Dashboard
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Where each portfolio company sits on DTC ownership and investment, or on maturity. Click a company for its own numbers.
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

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] gap-5 items-start">
        <Card className="border-border">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-2">
              <Select value={view} onValueChange={(v) => setView(v as "maturity" | "ownership")}>
                <SelectTrigger className="h-8 w-auto gap-2 border-none px-1 font-display text-sm font-semibold text-foreground shadow-none" aria-label="Chart view">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="maturity">PortCo Maturity</SelectItem>
                  <SelectItem value="ownership">PortCo Ownership & Investment</SelectItem>
                </SelectContent>
              </Select>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={phase || "all"} onValueChange={v => { setPhase(v === "all" ? "" : v); setSelectedKey(null); }}>
                  <SelectTrigger className="h-8 w-40 text-xs bg-card" aria-label="Investment phase"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">All investment phases</SelectItem>{INVESTMENT_PHASES.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                </Select>
                {([ ["Most Recent Round Date", roundYear, setRoundYear, "Latest round year"], ["Original Investment Date", originalYear, setOriginalYear, "Original investment year"] ] as const).map(([field, value, setter, label]) => (
                  <Select key={field} value={value || "all"} onValueChange={v => { setter(v === "all" ? "" : v); setSelectedKey(null); }}>
                    <SelectTrigger className="h-8 w-48 text-xs bg-card" aria-label={label}><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">{label}</SelectItem>{[...new Set(Object.values(profileFieldsByPortco).map(f => investmentYear(f[field] || "")).filter(Boolean))].sort().reverse().map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}</SelectContent>
                  </Select>
                ))}
                <Select
                  value={owner || "all"}
                  onValueChange={(v) => {
                    void navigate({ search: (prev) => ({ ...prev, owner: v === "all" ? undefined : v }) });
                    setSelectedKey(null);
                  }}
                >
                  <SelectTrigger className="h-8 w-36 text-xs bg-card">
                    <SelectValue placeholder="All action owners" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All action owners</SelectItem>
                    {ACTION_OWNERS.map((o) => (
                      <SelectItem key={o.name} value={o.name}>
                        {o.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={investor || "all"}
                  onValueChange={(v) => {
                    setInvestor(v === "all" ? "" : v);
                    setSelectedKey(null);
                  }}
                >
                  <SelectTrigger className="h-8 w-36 text-xs bg-card">
                    <SelectValue placeholder="All investors" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All investors</SelectItem>
                    {investors.map((i) => (
                      <SelectItem key={i} value={i}>
                        {i}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={sector || "all"}
                  onValueChange={(v) => {
                    setSector(v === "all" ? "" : v);
                    setSelectedKey(null);
                  }}
                >
                  <SelectTrigger className="h-8 w-36 text-xs bg-card">
                    <SelectValue placeholder="All domains" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All domains</SelectItem>
                    {sectors.map((sc) => (
                      <SelectItem key={sc} value={sc}>
                        {sc}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={priority || "all"}
                  onValueChange={(v) => {
                    setPriority(v === "all" ? "" : v);
                    setSelectedKey(null);
                  }}
                >
                  <SelectTrigger className="h-8 w-36 text-xs bg-card">
                    <SelectValue placeholder="All priorities" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All priorities</SelectItem>
                    {priorities.map((pr) => (
                      <SelectItem key={pr} value={pr}>
                        {pr}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {points.length === 0 ? (
              <p className="text-sm text-muted-foreground py-16 text-center">
                Portfolio data is unavailable. Try refreshing.
              </p>
            ) : view === "ownership" ? (
              <OwnershipMatrix points={points} visible={inFilter} selectedKey={selectedKey} onSelect={setSelectedKey} />
            ) : (
              <PortcoMatrix
                points={points}
                investor={investor}
                sector={sector}
                priority={priority}
                selectedKey={selectedKey}
                onSelect={setSelectedKey}
                allowedKeys={new Set(filtered.map(p => p.key))}
                hideUnscored
              />
            )}
          </CardContent>
        </Card>

        <MatrixStatsPanel
          scope={scope}
          scopeLabel={scopeLabel}
          scopeKind={scopeKind}
          contacts={contacts}
          eventsByPortco={eventsByPortco}
          onOpenCompany={setDetailKey}
        />
      </div>

      <ActivityCharts monthly={activity.monthly} scopeLabel={scopeLabel} />

      {owner && (
        <>
          <div ref={search.section === "workstreams" ? destination : undefined} className={search.section === "workstreams" ? "scroll-mt-6 min-h-screen" : "scroll-mt-6"}>
          <WorkstreamOverview key={`${owner}:${search.section}`} initiallyOpen={search.section === "workstreams"} keys={scopeKeys} owner={owner} scopeLabel={scopeLabel} points={points}>
            <WorkstreamSummary
              keys={scopeKeys}
              scopeLabel={scopeLabel}
              actionOwner={owner}
              points={points}
            />
          </WorkstreamOverview>
          </div>
        </>
      )}
      {scopeKind === "company" && (
        <>
          <ActivityFeed
            keys={scopeKeys}
            scopeLabel={scopeLabel}
            showCompany={false}
            allScope={false}
          />
          <KnowledgePanel company={scopeLabel} />
        </>
      )}
      {owner && <div ref={search.section === "notes" ? destination : undefined} className={search.section === "notes" ? "scroll-mt-6 min-h-screen" : "scroll-mt-6"}><ReviewInboxes key={`${owner}:${search.section}`} initiallyOpen={search.section === "notes"} owner={owner} points={points} /></div>}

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


function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-[72px]">
      <div className="font-display text-2xl font-semibold leading-none text-foreground tabular-nums">{value}</div>
      <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</div>
    </div>
  );
}

const STATUS_DOT: [RegExp, string][] = [
  [/stalled|blocked/i, "bg-red-500"],
  [/early|not started|on hold/i, "bg-zinc-400"],
  [/working|progress|active/i, "bg-emerald-500"],
  [/^(completed?|done)$/i, "bg-sky-500"],
];
const PRIORITY_DOT: [RegExp, string][] = [
  [/high|needle/i, "bg-red-500"],
  [/medium|nurture/i, "bg-amber-400"],
  [/low|back ?burner/i, "bg-zinc-400"],
];
const TRACK_DOT: Record<string, string> = {
  BD: "bg-sky-500",
  GTM: "bg-emerald-500",
  Workstream: "bg-violet-500",
  News: "bg-amber-400",
};

function dotFor(label: string, map: [RegExp, string][]): string {
  for (const [re, cls] of map) if (re.test(label)) return cls;
  return "bg-muted-foreground/40";
}

function DotChips({ counts, map }: { counts: Record<string, number>; map?: [RegExp, string][] }) {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8);
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {rows.map(([k, n]) => (
        <span key={k} className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={`h-2 w-2 rounded-full ${map ? dotFor(k, map) : (TRACK_DOT[k] ?? "bg-muted-foreground/40")}`} />
          {k} <b className="text-foreground tabular-nums">{n}</b>
        </span>
      ))}
    </div>
  );
}

function LogoCounts({ counts, points }: { counts: Record<string, number>; points: { name: string; website: string }[] }) {
  const byName = useMemo(() => new Map(points.map((p) => [p.name, p])), [points]);
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (rows.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {rows.map(([name, n]) => (
        <span
          key={name}
          title={`${name} · ${n}`}
          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card py-0.5 pl-0.5 pr-2"
        >
          <span className="[&>span]:h-6 [&>span]:w-6 [&_img]:h-full [&_img]:w-full">
            <CompanyLogo name={name} website={byName.get(name)?.website || ""} />
          </span>
          <span className="text-xs font-semibold text-foreground tabular-nums">{n}</span>
        </span>
      ))}
    </div>
  );
}

function tally(xs: string[]): Record<string, number> {
  const o: Record<string, number> = {};
  for (const x of xs) o[x || "None"] = (o[x || "None"] || 0) + 1;
  return o;
}

function SummaryCard({ title, sub, onManage, children }: {
  title: string; sub: string; onManage: () => void; children: ReactNode;
}) {
  return (
    <Card className="border-border">
      <CardContent className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-foreground">{title}</h2>
            <p className="text-xs text-muted-foreground">{sub}</p>
          </div>
          <Button size="sm" variant="outline" onClick={onManage}>
            Manage
          </Button>
        </div>
        <div className="mt-3 space-y-3">{children}</div>
      </CardContent>
    </Card>
  );
}

function WorkstreamOverview({ keys, owner, scopeLabel, points, children, initiallyOpen = false }: {
  keys: string[]; owner: string; scopeLabel: string;
  points: { name: string; website: string }[]; children: ReactNode; initiallyOpen?: boolean;
}) {
  void initiallyOpen; void children;
  const go = useNavigate();
  const { workstreams } = useWorkstreams();
  const ws = useMemo(() => {
    const set = new Set(keys);
    return workstreams.filter((w) => set.has(w.companyKey) && (!owner || ownerMatches(w.owner, owner)));
  }, [workstreams, keys, owner]);
  const statuses = ws.map((w) => workstreamBarStatus(w));
  const done = statuses.filter((s) => s === "Completed").length;
  return (
    <div className="space-y-3">
      <SummaryCard title="Workstreams" sub={scopeLabel} onManage={() => void go({ to: "/my-actions", search: { tab: "actions", owner } })}>
        <div className="flex flex-wrap items-start gap-8">
          <div className="flex flex-wrap gap-8">
            <Stat label="Streams" value={ws.length} />
            <Stat label="Active" value={ws.length - done} />
            <Stat label="Completed" value={done} />
            <Stat label="PortCos" value={new Set(ws.map((w) => w.companyKey)).size} />
          </div>
          <div className="ml-auto flex w-fit max-w-full flex-col items-end gap-2 self-center pr-1">
            <DotChips counts={tally(statuses)} map={STATUS_DOT} />
            <DotChips counts={tally(ws.map((w) => (w.workstreamPriority || "No priority")))} map={PRIORITY_DOT} />
          </div>
        </div>
        <LogoCounts counts={tally(ws.map((w) => w.company))} points={points} />
      </SummaryCard>
    </div>
  );
}

function ReviewInboxes({ owner, points, initiallyOpen = false }: { owner: string; points: { name: string; website: string }[]; initiallyOpen?: boolean }) {
  void initiallyOpen;
  const go = useNavigate();
  const [tab, setTab] = useState<"notes" | "activity">("notes");
  const [counts, setCounts] = useState({ notes: 0, activity: 0 });
  const [reviewed, setReviewed] = useState({ notes: 0, activity: 0 });
  const [acts, setActs] = useState<NoteInboxItem[]>([]);
  const [notes, setNotesItems] = useState<NoteInboxItem[]>([]);
  const setNotesStats = useCallback((s: { pending: number; reviewed: number }) => {
    setCounts((c) => ({ ...c, notes: s.pending }));
    setReviewed((r) => ({ ...r, notes: s.reviewed }));
  }, []);
  const setActivityStats = useCallback((s: { pending: number; reviewed: number }) => {
    setCounts((c) => ({ ...c, activity: s.pending }));
    setReviewed((r) => ({ ...r, activity: s.reviewed }));
  }, []);
  return (
    <div className="space-y-3">
      <SummaryCard title="Notes & Activity" sub={`${owner} · Waiting for Review`} onManage={() => void go({ to: "/my-actions", search: { tab: "notes", owner } })}>
        <div className="flex flex-wrap items-start gap-8">
          <div className="flex flex-wrap gap-8">
            <Stat label="To Review" value={counts.notes + counts.activity} />
            <Stat label="Reviewed" value={reviewed.notes + reviewed.activity} />
            <Stat label="Notes" value={counts.notes} />
            <Stat label="Emails" value={counts.activity} />
          </div>
          <div className="ml-auto flex w-fit max-w-full flex-col items-end gap-2 self-center pr-1">
            <DotChips counts={tally(acts.map((i) => i.track || "Untagged"))} />
          </div>
        </div>
        <LogoCounts counts={tally([...notes, ...acts].map((i) => i.portco).filter(Boolean))} points={points} />
      </SummaryCard>
      {/* Hidden: still mounted to feed the counts above; managing happens on My Actions. */}
      <div className="hidden">
        <div className="inline-flex rounded-md border border-border p-0.5">
          {(["notes", "activity"] as const).map((k) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`rounded px-3 py-1 text-sm ${tab === k ? "bg-secondary text-secondary-foreground" : "text-muted-foreground"}`}
            >
              {k === "notes" ? "Notes Imports" : "Activity Review"}
              <span className="ml-1.5 rounded bg-muted px-1.5 text-xs text-muted-foreground">{counts[k]}</span>
            </button>
          ))}
        </div>
        <div className={tab === "notes" ? "" : "hidden"}><NotesImports actionOwner={owner} onItems={setNotesItems} onStats={setNotesStats} /></div>
        <div className={tab === "activity" ? "" : "hidden"}><NotesImports kind="activity" actionOwner={owner} onItems={setActs} onStats={setActivityStats} /></div>
      </div>
    </div>
  );
}
