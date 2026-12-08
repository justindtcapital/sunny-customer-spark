import { useEffect, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PortcoLogo } from "@/components/portfolio/PortcoLogo";
import { EXTERNAL_BRAND, EXTERNAL_LABELS as L, EXTERNAL_RETURN_KEY, TOKEN_PATTERN, type ExternalCompany, type ExternalWorkstream } from "@/lib/external-dashboard";
import { OCTO_FIELD, OCTO_NOTES_FIELD, isCurrentOcto } from "@/lib/dell-octo";
import { fetchExternalDashboardFn, requestExternalLinkFn, saveExternalFieldFn, type ExternalDashboardView } from "@/utils/external-dashboards.functions";
import { ManageExternalDashboard } from "./ManageExternalDashboard";
import dtcLogo from "@/assets/dtc-logo.jpg";

const MOTION_DOT = { "Sell-In": "var(--motion-sell-in)", "Sell-With": "var(--motion-sell-with)" } as const;
const NONE = "__none";

/** The signed-in, confirmed email on this device (teammate or outside viewer); null when signed out. */
function useViewerSession() {
  const [state, setState] = useState<{ ready: boolean; email: string | null }>({ ready: false, email: null });
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const { data } = await supabase.auth.getUser();
      if (active) setState({ ready: true, email: data.user?.email_confirmed_at ? data.user.email || null : null });
    };
    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event) => {
      if (["SIGNED_IN", "SIGNED_OUT", "USER_UPDATED"].includes(event)) setTimeout(() => void refresh(), 0);
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, []);
  return state;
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

function SignIn({ token }: { token: string }) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const request = useServerFn(requestExternalLinkFn);
  const send = useMutation({ mutationFn: (value: string) => request({ data: { token, email: value } }), onSettled: () => setSent(true) });
  function submit(event: FormEvent) {
    event.preventDefault();
    localStorage.setItem(EXTERNAL_RETURN_KEY, token);
    send.mutate(email.trim());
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
          <Input id="viewer-email" type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setSent(false); }} required /></div>
        {sent && <p role="status" className="text-sm text-muted-foreground">{L.linkSent}</p>}
        <Button type="submit" className="w-full" disabled={send.isPending}>{send.isPending ? "Please wait…" : L.sendLink}</Button>
      </form>
    </CardContent></Card>
  </div>;
}

function StatusCell({ w, motion }: { w: ExternalWorkstream; motion: "Sell-In" | "Sell-With" }) {
  const m = w.motions.find((x) => x.motion === motion);
  if (!m) return <span className="text-muted-foreground">—</span>;
  return <span className="inline-flex items-start gap-1.5">
    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ background: MOTION_DOT[motion] }} aria-hidden />
    <span>{m.statuses.join(", ") || L.notSet}</span>
  </span>;
}

function People({ w }: { w: ExternalWorkstream }) {
  if (!w.stakeholders.length) return <span className="text-muted-foreground">—</span>;
  return <ul className="space-y-0.5">{w.stakeholders.map((s) => <li key={s.name}>{s.name}{s.title && <span className="text-muted-foreground">, {s.title}</span>}</li>)}</ul>;
}

function NoteLines({ w }: { w: ExternalWorkstream }) {
  if (!w.notes.length) return <span className="text-muted-foreground">—</span>;
  return <ul className="list-disc space-y-0.5 pl-4">{w.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>;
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
  return <div className="grid gap-3 md:grid-cols-[220px_minmax(0,1fr)]">
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground" htmlFor={`octo-${company.key}`}>{L.octoStatus}</Label>
      {canStatus ? <Select value={legacy ? undefined : company.octoStatus || NONE} disabled={busy} onValueChange={(v) => void run(OCTO_FIELD, company.octoStatus, v === NONE ? "" : v)}>
        <SelectTrigger id={`octo-${company.key}`} aria-label={`${L.octoStatus} for ${company.company}`} className="h-9"><SelectValue placeholder={legacy ? company.octoStatus : L.notSet} /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{L.notSet}</SelectItem>
          {options.map((o) => <SelectItem key={o} value={o}>{o}</SelectItem>)}
        </SelectContent>
      </Select> : <p className="text-sm">{company.octoStatus || L.notSet}</p>}
    </div>
    <div className="space-y-1">
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-muted-foreground">{L.octoNotes}</span>
        {canNotes && draft === null && <Button variant="ghost" size="icon" className="h-5 w-5 text-muted-foreground" aria-label={`Edit ${L.octoNotes} for ${company.company}`} onClick={() => setDraft(company.octoNotes)}><Pencil className="h-3 w-3" /></Button>}
      </div>
      {draft === null
        ? <p className="whitespace-pre-wrap text-sm text-foreground">{company.octoNotes || <span className="text-muted-foreground">—</span>}</p>
        : <div className="space-y-2">
          <Textarea aria-label={`${L.octoNotes} for ${company.company}`} value={draft} maxLength={notesMax} rows={3} onChange={(e) => setDraft(e.target.value)} />
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={busy} onClick={async () => { if (await run(OCTO_NOTES_FIELD, company.octoNotes, draft)) setDraft(null); }}>Save</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setDraft(null); setError(""); }}>Cancel</Button>
            <span className="text-xs text-muted-foreground">{draft.length}/{notesMax}</span>
          </div>
        </div>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive md:col-span-2">{error}</p>}
  </div>;
}

function CompanyCard({ company, view, save }: { company: ExternalCompany; view: Extract<ExternalDashboardView, { ok: true }>; save: Save }) {
  return <Card className="border-border"><CardContent className="space-y-4 p-4 sm:p-5">
    <div className="flex items-center gap-3">
      <PortcoLogo name={company.company} website={company.website} size="md" />
      <h2 className="min-w-0 truncate font-display text-lg font-semibold text-foreground">{company.company}</h2>
    </div>
    <OctoEditor company={company} options={view.octoOptions} editable={view.editable} notesMax={view.notesMax} save={save} />
    <div className="hidden md:block">
      <table className="w-full table-fixed border-collapse text-sm">
        <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">
          <th className="w-[22%] py-1.5 pr-3 font-medium">{L.workstream}</th>
          <th className="w-[15%] py-1.5 pr-3 font-medium">{L.sellIn}</th>
          <th className="w-[15%] py-1.5 pr-3 font-medium">{L.sellWith}</th>
          <th className={`${view.showNotes ? "w-[20%]" : "w-[48%]"} py-1.5 pr-3 font-medium`}>{L.stakeholders}</th>
          {view.showNotes && <th className="py-1.5 font-medium">{L.notes}</th>}
        </tr></thead>
        <tbody>{company.workstreams.map((w) => <tr key={w.id} className="border-b border-border/60 align-top last:border-0">
          <td className="py-2 pr-3 font-medium text-foreground">{w.name}</td>
          <td className="py-2 pr-3"><StatusCell w={w} motion="Sell-In" /></td>
          <td className="py-2 pr-3"><StatusCell w={w} motion="Sell-With" /></td>
          <td className="py-2 pr-3"><People w={w} /></td>
          {view.showNotes && <td className="py-2"><NoteLines w={w} /></td>}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="space-y-3 md:hidden">{company.workstreams.map((w) => <div key={w.id} className="space-y-2 rounded-md border border-border p-3 text-sm">
      <p className="font-medium text-foreground">{w.name}</p>
      <dl className="space-y-1.5">
        <div><dt className="text-xs text-muted-foreground">{L.sellIn}</dt><dd><StatusCell w={w} motion="Sell-In" /></dd></div>
        <div><dt className="text-xs text-muted-foreground">{L.sellWith}</dt><dd><StatusCell w={w} motion="Sell-With" /></dd></div>
        <div><dt className="text-xs text-muted-foreground">{L.stakeholders}</dt><dd><People w={w} /></dd></div>
        {view.showNotes && <div><dt className="text-xs text-muted-foreground">{L.notes}</dt><dd><NoteLines w={w} /></dd></div>}
      </dl>
    </div>)}</div>
  </CardContent></Card>;
}

export function ExternalDashboardPage({ token }: { token: string }) {
  const session = useViewerSession();
  const queryClient = useQueryClient();
  const fetchView = useServerFn(fetchExternalDashboardFn);
  const saveField = useServerFn(saveExternalFieldFn);
  const [managing, setManaging] = useState(false);
  const valid = TOKEN_PATTERN.test(token);
  const key = ["external-dashboard", token, session.email];
  const view = useQuery({ queryKey: key, queryFn: () => fetchView({ data: { token } }), enabled: valid && session.ready && !!session.email, staleTime: 60_000, retry: false });

  async function signOut() {
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut();
  }
  const save: Save = async (input) => {
    try {
      const result = await saveField({ data: { token, ...input } });
      await queryClient.invalidateQueries({ queryKey: ["external-dashboard", token] });
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    } catch {
      return { ok: false, error: "That couldn't be saved. Please try again." };
    }
  };

  if (!session.ready) return null;
  if (!session.email || !valid) return <SignIn token={token} />;
  const account = <div className="flex items-center gap-3"><span className="max-w-[45vw] truncate text-sm text-muted-foreground">{session.email}</span><Button variant="ghost" size="sm" onClick={() => void signOut()}>{L.signOut}</Button></div>;
  if (view.isPending) return <Shell right={account}><p className="text-sm text-muted-foreground">Loading…</p></Shell>;
  const data = view.data;
  if (!data || !data.ok) return <Shell right={account}>
    <p className="text-sm text-foreground">{view.isError || data?.reason === "error" ? "The dashboard couldn't be loaded. Please try again shortly." : L.unavailable}</p>
  </Shell>;
  return <Shell right={account}>
    <div className="mb-4 flex items-center gap-2">
      <h1 className="font-display text-2xl font-semibold tracking-tight text-foreground">{data.title}</h1>
      {data.canManage && <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" aria-label="Edit dashboard" onClick={() => setManaging(true)}><Pencil className="h-3.5 w-3.5" /></Button>}
    </div>
    {data.companies.length
      ? <div className="space-y-4">{data.companies.map((c) => <CompanyCard key={c.key} company={c} view={data} save={save} />)}</div>
      : <p className="text-sm text-muted-foreground">{L.noCompanies}</p>}
    {data.canManage && managing && <ManageExternalDashboard token={token} onClose={() => setManaging(false)} onSaved={() => void queryClient.invalidateQueries({ queryKey: ["external-dashboard", token] })} />}
  </Shell>;
}
