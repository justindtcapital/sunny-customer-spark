import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, ChevronDown, ChevronUp, Pencil, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MOTION_COLOR, RingLogo, StageTrack, StatusBoard, TRACK_LABELS } from "@/components/dashboards/DellStatusVisuals";
import { DELL_MOTIONS, shortPersonName, type DellStage } from "@/lib/dell-leverage";
import { cn } from "@/lib/utils";
import { EXTERNAL_BRAND, EXTERNAL_LABELS as L, EXTERNAL_VIEWER_KEY, TOKEN_PATTERN, externalStageBoard, filterExternalCompanies, type ExternalCompany, type ExternalWorkstream } from "@/lib/external-dashboard";
import { OCTO_FIELD, OCTO_NOTES_FIELD, isCurrentOcto } from "@/lib/dell-octo";
import { fetchExternalDashboardFn, saveExternalFieldFn, type ExternalDashboardView } from "@/utils/external-dashboards.functions";
import { ManageExternalDashboard } from "./ManageExternalDashboard";
import dtcLogo from "@/assets/dtc-logo.jpg";

const NONE = "__none";

/**
 * Who is opening the page on this device: a signed-in teammate's session and/or the work email an
 * outside viewer typed for this link (remembered here so they aren't asked again).
 */
function useViewer(token: string) {
  const [state, setState] = useState<{ ready: boolean; session: string | null; typed: string }>({ ready: false, session: null, typed: "" });
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const { data } = await supabase.auth.getSession();
      const typed = localStorage.getItem(EXTERNAL_VIEWER_KEY + token) || "";
      if (active) setState({ ready: true, session: data.session?.user.email || null, typed });
    };
    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) setTimeout(() => void refresh(), 0);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [token]);
  const setTyped = (email: string) => {
    if (email) localStorage.setItem(EXTERNAL_VIEWER_KEY + token, email); else localStorage.removeItem(EXTERNAL_VIEWER_KEY + token);
    setState((s) => ({ ...s, typed: email }));
  };
  return { ...state, setTyped };
}

function Brand() {
  return <div className="flex items-center gap-2.5">
    <img src={dtcLogo} alt="DTC" className="h-8 w-8 rounded-sm object-contain" />
    <span className="font-display text-base font-semibold tracking-tight text-foreground">{EXTERNAL_BRAND}</span>
  </div>;
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return <div className="min-h-screen w-full bg-background">
    <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 sm:px-6"><Brand />{right}</header>
    <main className="w-full px-4 py-5 sm:px-6">{children}</main>
  </div>;
}

function SignIn({ refused, onEnter }: { refused: boolean; onEnter: (email: string) => void }) {
  const [email, setEmail] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    onEnter(email.trim().toLowerCase());
  }
  return <div className="flex min-h-screen items-center justify-center bg-background px-4">
    <Card className="w-full max-w-sm border-border"><CardContent className="space-y-5 p-6">
      <Brand />
      <div>
        <h1 className="text-lg font-semibold text-foreground">{L.signInTitle}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{L.signInHelp}</p>
      </div>
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2"><Label htmlFor="viewer-email">{L.email}</Label>
          <Input id="viewer-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
        {refused && <p role="alert" className="text-sm text-destructive">{L.refused}</p>}
        <Button type="submit" className="w-full">{L.enter}</Button>
      </form>
    </CardContent></Card>
  </div>;
}

function People({ w }: { w: ExternalWorkstream }) {
  const [expanded, setExpanded] = useState(false);
  if (!w.stakeholders.length) return <span className="text-[11px] text-muted-foreground">{L.noStakeholders}</span>;
  const visible = expanded ? w.stakeholders : w.stakeholders.slice(0, 3);
  const extra = w.stakeholders.length - visible.length;
  const label = (s: { name: string; title: string }) => s.title ? `${s.name} — ${s.title}` : s.name;
  return <span className="flex flex-wrap gap-1">
    {visible.map((s) => <span key={s.name} title={label(s)} className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] text-foreground">{shortPersonName(s.name)}</span>)}
    {extra > 0 && <button type="button" onClick={() => setExpanded(true)} title={w.stakeholders.slice(3).map(label).join("\n")}
      className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">+{extra}</button>}
    {expanded && w.stakeholders.length > 3 && <button type="button" onClick={() => setExpanded(false)} className="rounded-full px-1.5 py-0.5 text-[11px] text-muted-foreground hover:text-foreground">Less</button>}
  </span>;
}

function NoteLines({ w }: { w: ExternalWorkstream }) {
  if (!w.notes.length) return null;
  return <ul className="list-disc space-y-0.5 break-words pl-3.5 text-xs leading-snug text-foreground">{w.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>;
}

type Save = (input: { company: string; field: string; original: string; value: string }) => Promise<{ ok: boolean; error?: string }>;

function OctoEditor({ company, options, editable, notesMax, save }: { company: ExternalCompany; options: string[]; editable: string[]; notesMax: number; save: Save }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const canStatus = editable.includes(OCTO_FIELD), canNotes = editable.includes(OCTO_NOTES_FIELD);
  const legacy = !isCurrentOcto(company.octoStatus);
  async function run(field: string, original: string, value: string) {
    setBusy(true); setError("");
    const result = await save({ company: company.key, field, original, value });
    setBusy(false);
    if (!result.ok) setError(result.error || "That couldn't be saved. Please try again.");
    return result.ok;
  }
  return <div className="space-y-2">
    {canStatus ? <Select value={legacy ? undefined : company.octoStatus || NONE} disabled={busy} onValueChange={(v) => void run(OCTO_FIELD, company.octoStatus, v === NONE ? "" : v)}>
      <SelectTrigger aria-label={`${L.octoStatus} for ${company.company}`} className="h-8 text-xs"><SelectValue placeholder={legacy ? company.octoStatus : L.notSet} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={NONE}>{L.notSet}</SelectItem>
        {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
      </SelectContent>
    </Select> : <span className="inline-flex rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">{company.octoStatus || L.notSet}</span>}
    {draft === null
      ? <div className="relative min-h-8 pb-5">
        {company.octoNotes
          ? <p className="whitespace-pre-wrap break-words text-xs leading-snug text-foreground">{company.octoNotes}</p>
          : canNotes && <p className="text-[11px] text-muted-foreground">{L.octoNotes}</p>}
        {canNotes && <Button variant="ghost" size="icon" className="absolute bottom-0 right-0 h-4 w-4 p-0 text-muted-foreground/60 hover:text-foreground [&_svg]:size-2.5" aria-label={`Edit ${L.octoNotes} for ${company.company}`} onClick={() => setDraft(company.octoNotes)}><Pencil /></Button>}
      </div>
      : <div className="space-y-1.5">
        <Textarea autoFocus aria-label={`${L.octoNotes} for ${company.company}`} value={draft} maxLength={notesMax} rows={4} className="text-xs text-foreground" onChange={(e) => setDraft(e.target.value)} />
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" className="h-6 px-2 text-[11px]" disabled={busy} onClick={async () => { if (await run(OCTO_NOTES_FIELD, company.octoNotes, draft)) setDraft(null); }}>Save</Button>
          <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px] text-muted-foreground" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
          <span className="text-[10px] text-muted-foreground">{draft.length}/{notesMax}</span>
        </div>
      </div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>;
}

type View = Extract<ExternalDashboardView, { ok: true }>;
const motionsOf = (c: ExternalCompany) => DELL_MOTIONS.filter((m) => c.workstreams.some((w) => w.motions.some((x) => x.motion === m)));

/** The workstream list under the board, laid out like the team's status dashboard: one row per workstream, grouped by company. */
function WorkstreamTable({ companies, view, selected, onCompany, save }: { companies: ExternalCompany[]; view: View; selected: string | null; onCompany: (c: string) => void; save: Save }) {
  const widths = view.showNotes ? ["w-[13%]", "w-[16%]", "w-[19%]", "w-[13%]", "w-[19%]", "w-[20%]"] : ["w-[15%]", "w-[20%]", "w-[22%]", "w-[18%]", "w-[25%]"];
  if (!companies.length) return <p className="py-6 text-center text-xs text-muted-foreground">{L.noMatches}</p>;
  return <div className="overflow-x-auto">
    <table className="w-full min-w-[840px] table-fixed text-xs [&_th]:px-2.5 [&_td]:px-2.5 [&_th:first-child]:pl-0 [&_td:first-child]:pl-0 [&_th:last-child]:pr-0 [&_td:last-child]:pr-0">
      <colgroup>{widths.map((w, i) => <col key={i} className={w} />)}</colgroup>
      <thead><tr className="text-left align-top text-[11px] uppercase tracking-wide text-muted-foreground">
        <th className="py-2 font-medium">{L.company}</th>
        <th className="py-2 font-medium">{L.workstream}</th>
        <th className="py-2 font-medium">{L.standing}
          <span className="mt-0.5 flex justify-between text-[9px] normal-case tracking-normal">{TRACK_LABELS.map((l) => <span key={l}>{l}</span>)}</span>
        </th>
        <th className="py-2 font-medium">{L.stakeholders}</th>
        {view.showNotes && <th className="py-2 font-medium">{L.notes}</th>}
        <th className="py-2 font-medium">{L.octoColumn}</th>
      </tr></thead>
      <tbody>{companies.flatMap((c) => c.workstreams.map((w, i) => (
        <tr key={w.id} className={cn("align-top", i === 0 ? "border-t border-border" : "border-t border-dashed border-border/60")}>
          <td className="py-3">{i === 0 && <button type="button" onClick={() => onCompany(c.company)} className={cn("flex w-full min-w-0 items-center gap-2 rounded-md text-left hover:underline", selected === c.company && "font-semibold")}>
            <RingLogo company={c.company} website={c.website} motions={motionsOf(c)} size="sm" />
            <span className="min-w-0 break-words text-sm font-medium text-foreground">{c.company}</span>
          </button>}</td>
          <td className="py-3"><span className="break-words text-sm font-medium text-foreground">{w.name}</span></td>
          <td className="space-y-2 py-3">{w.motions.map((m) => <StageTrack key={m.motion} motion={m.motion} stage={m.stage} statuses={m.statuses} />)}</td>
          <td className="py-3"><People w={w} /></td>
          {view.showNotes && <td className="py-3"><NoteLines w={w} /></td>}
          {i === 0 && <td className="py-3" rowSpan={c.workstreams.length}><OctoEditor company={c} options={view.octoOptions} editable={view.editable} notesMax={view.notesMax} save={save} /></td>}
        </tr>
      )))}</tbody>
    </table>
  </div>;
}

function Dashboard({ view, save }: { view: View; save: Save }) {
  const [filter, setFilter] = useState<{ stage: DellStage | null; company: string | null }>({ stage: null, company: null });
  const [boardOpen, setBoardOpen] = useState(true);
  const board = useMemo(() => externalStageBoard(view.companies), [view.companies]);
  const websites = useMemo(() => Object.fromEntries(view.companies.map((c) => [c.company, c.website])), [view.companies]);
  const shown = useMemo(() => filterExternalCompanies(view.companies, filter), [view.companies, filter]);
  const count = shown.reduce((n, c) => n + c.workstreams.length, 0);
  const active = filter.stage || filter.company;
  return <div className="space-y-5">
    <Card className="border-border"><CardContent className="p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="font-display text-base font-semibold text-foreground">{L.boardTitle}</h2>
        {DELL_MOTIONS.map((m) => <span key={m} className="inline-flex items-center gap-1.5 text-xs text-foreground"><span className="h-2.5 w-2.5 rounded-full" style={{ background: MOTION_COLOR[m] }} />{m}</span>)}
        <span className="text-xs text-muted-foreground">{L.boardHelp}</span>
        <Button variant="ghost" size="sm" className="ml-auto h-8 gap-1.5 text-xs" aria-expanded={boardOpen} aria-controls="external-status-board" onClick={() => setBoardOpen((o) => !o)}>
          {boardOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}{boardOpen ? "Hide" : "Show"}
        </Button>
      </div>
      <div id="external-status-board" hidden={!boardOpen} className="mt-3 overflow-x-auto pb-1">
        <StatusBoard board={board} websites={websites} stage={filter.company ? null : filter.stage} company={filter.company}
          onStage={(s) => setFilter((f) => ({ company: null, stage: f.stage === s && !f.company ? null : s }))}
          onCompany={(c) => setFilter((f) => ({ stage: null, company: f.company === c ? null : c }))} />
      </div>
    </CardContent></Card>
    <Card className="border-border"><CardContent className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-base font-semibold text-foreground">{L.listTitle} · {count}</h2>
        {active && <button type="button" onClick={() => setFilter({ stage: null, company: null })} aria-label={`${L.clear} ${active}`}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-primary bg-primary px-3 text-xs text-primary-foreground"><span className="max-w-[14rem] truncate">{active}</span><X className="h-3 w-3 shrink-0" /></button>}
      </div>
      <WorkstreamTable companies={shown} view={view} selected={filter.company} onCompany={(c) => setFilter((f) => ({ stage: null, company: f.company === c ? null : c }))} save={save} />
    </CardContent></Card>
  </div>;
}

export function ExternalDashboardPage({ token }: { token: string }) {
  const viewer = useViewer(token);
  const queryClient = useQueryClient();
  const fetchView = useServerFn(fetchExternalDashboardFn);
  const saveField = useServerFn(saveExternalFieldFn);
  const [managing, setManaging] = useState(false);
  const [refused, setRefused] = useState(false);
  const valid = TOKEN_PATTERN.test(token);
  const typed = viewer.typed || undefined;
  const key = ["external-dashboard", token, viewer.session, viewer.typed];
  const view = useQuery({ queryKey: key, queryFn: () => fetchView({ data: { token, email: typed } }), enabled: valid && viewer.ready && !!(viewer.session || viewer.typed), staleTime: 60_000, retry: false });
  const data = view.data;
  // A typed address that isn't on this dashboard's list goes back to the entry form with a message.
  const turnedAway = !!viewer.typed && !viewer.session && !!data && !data.ok && data.reason === "unavailable";
  useEffect(() => {
    if (!turnedAway) return;
    setRefused(true);
    viewer.setTyped("");
  }, [turnedAway]); // eslint-disable-line react-hooks/exhaustive-deps

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    setRefused(false);
    viewer.setTyped("");
    if (viewer.session) await supabase.auth.signOut();
  }
  const save: Save = async (input) => {
    try {
      const result = await saveField({ data: { token, email: typed, ...input } });
      await queryClient.invalidateQueries({ queryKey: ["external-dashboard", token] });
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    } catch {
      return { ok: false, error: "That couldn't be saved. Please try again." };
    }
  };

  if (!viewer.ready) return null;
  if (!valid || turnedAway || !(viewer.session || viewer.typed)) return <SignIn refused={refused} onEnter={(email) => { setRefused(false); viewer.setTyped(email); }} />;
  const shownEmail = data?.ok ? data.viewerEmail : viewer.session || viewer.typed;
  const account = <div className="flex items-center gap-3"><span className="max-w-[45vw] truncate text-sm text-muted-foreground">{shownEmail}</span><Button variant="ghost" size="sm" onClick={() => void signOut()}>{L.signOut}</Button></div>;
  if (view.isPending) return <Shell right={account}><p className="text-sm text-muted-foreground">Loading…</p></Shell>;
  if (!data || !data.ok) return <Shell right={account}>
    <p className="text-sm text-foreground">{view.isError || data?.reason === "error" ? "The dashboard couldn't be loaded. Please try again shortly." : L.unavailable}</p>
  </Shell>;
  return <Shell right={account}>
    {data.canManage && <Link to="/dashboards" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" />Dashboards</Link>}
    <div className="mb-4 flex items-center gap-2">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">{data.title}</h1>
      {data.canManage && <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" aria-label="Edit dashboard" onClick={() => setManaging(true)}><Pencil className="h-3.5 w-3.5" /></Button>}
    </div>
    {data.companies.length
      ? <Dashboard view={data} save={save} />
      : <p className="text-sm text-muted-foreground">{L.noCompanies}</p>}
    {data.canManage && managing && <ManageExternalDashboard token={token} onClose={() => setManaging(false)} onSaved={() => void queryClient.invalidateQueries({ queryKey: ["external-dashboard", token] })} />}
  </Shell>;
}
