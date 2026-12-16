// Notes Imports — one review inbox for every imported note (Granola, uploads,
// Drive, workstream emails). Notes stay here until reviewed; reviewed notes
// move to History. Granola is pulled only when "Sync Granola" is clicked.

import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ConnectGranolaButton } from "./ConnectGranolaButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ExternalLink, HelpCircle, History, Loader2, RefreshCw, Upload, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Progress } from "@/components/ui/progress";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth-context";
import { useWorkstreams } from "@/lib/use-workstreams";
import { isWorkstreamCompleted } from "@/lib/workstream-parse";
import {
  fetchNotesInboxFn,
  fetchReviewCompaniesFn,
  reopenNoteFn,
  reviewNoteFn,
  searchPeopleFn,
  syncGranolaFn,
  syncDriveNotesFn,
  syncMailboxFn,
  uploadNoteFn,
} from "@/utils/knowledge.functions";
import type { NoteInboxItem, PersonMatch } from "@/utils/notes-inbox.server";
import { resolveWho } from "@/lib/meeting-roster";
import { canonicalOwnerName, CORE_TEAM, teamMemberFor, teamProfile } from "@/lib/user-ownership";
import { coreAssignee, normalizeAssignedStep } from "@/lib/team-next-steps";
import { usePartners } from "@/lib/use-partners";
import { detectPartners } from "@/lib/partners";
import { meetingTitleDefaults, reviewCompanyName, reviewCompanyOptions } from "@/lib/review-tagging";
import { MAX_MERGE } from "@/lib/contact-merge";
import { MergeContactsDialog } from "@/components/crm/MergeContactsDialog";
import { PeopleFinder } from "./PeopleFinder";
import { OPERATIONS_FOLDER } from "@/lib/notes-filing";
import { quickCompleteInput } from "@/lib/quick-complete-note";

function Tick({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap text-muted-foreground">
      {ok ? <Check className="h-3 w-3 text-primary" /> : <X className="h-3 w-3 text-destructive" />}
      {label}
    </span>
  );
}

function toBase64(buf: ArrayBuffer): string {
  let s = "";
  const b = new Uint8Array(buf);
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export function NotesImports({ actionOwner = "", kind = "notes", onCount, onItems, onStats, onActionNow, split = false }: {
  actionOwner?: string; kind?: "notes" | "activity"; onCount?: (n: number) => void; onItems?: (items: NoteInboxItem[]) => void;
  onStats?: (stats: { pending: number; reviewed: number }) => void;
  /** My Actions: show an Action Now button per item. */
  /** `complete` registers the item as completed (no toast) once the action is sent or logged. */
  onActionNow?: (item: NoteInboxItem, complete: () => Promise<void>) => void;
  /** My Actions: inbox list on the left, selected item's review pane on the right. */
  split?: boolean;
}) {
  const isActivity = kind === "activity";
  const [trackFilter, setTrackFilter] = useState("all");
  const [q, setQ] = useState("");
  const { email } = useAuth();
  const fetchCompanies = useServerFn(fetchReviewCompaniesFn);
  const companyQuery = useQuery({ queryKey: ["review-company-names"], queryFn: () => fetchCompanies(), staleTime: 60_000 });
  const canonicalCompanies = companyQuery.data || [];
  const [items, setItems] = useState<NoteInboxItem[]>([]);
  const [granolaConnected, setGranolaConnected] = useState(false);
  const importMyGranola = useServerFn(syncGranolaFn);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [history, setHistory] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const uploadTriggerRef = useRef<HTMLButtonElement>(null);

  const cbRef = useRef({ onCount, onItems, onStats });
  cbRef.current = { onCount, onItems, onStats };
  const qc = useQueryClient();
  // First load shares one request with any identical inbox already loading
  // (re-mounts, the other panel); reloads after a review always re-read.
  const load = useCallback(async (fresh = true) => {
    setLoading(true);
    const owner = actionOwner || undefined;
    const read = (h: boolean) => qc.fetchQuery({
      queryKey: ["notes-inbox", kind, owner || "", h],
      queryFn: () => fetchNotesInboxFn({ data: { history: h, owner, kind } }),
      staleTime: fresh ? 0 : 20_000,
    });
    try {
      const [r, h] = await Promise.all([read(history), history ? Promise.resolve(null) : read(true)]);
      setItems(r.items);
      if (!history) {
        cbRef.current.onCount?.(r.items.length);
        cbRef.current.onItems?.(r.items);
        cbRef.current.onStats?.({ pending: r.items.length, reviewed: h ? h.items.length : 0 });
      }

    } catch (e) {
      toast.error(`Couldn't load notes: ${(e as Error).message}`);
    } finally {
      setLoading(false);
    }
  }, [history, actionOwner, kind, qc]);
  useEffect(() => { void load(false); }, [load]);

  const [granolaProgress, setGranolaProgress] = useState<{ done: number; total: number } | null>(null);

  // Runs one small batch at a time, waiting for each to finish, until nothing is left.
  async function syncGranola() {
    setBusy("granola");
    let done = 0;
    let problems = 0;
    setGranolaProgress({ done: 0, total: 0 });
    try {
      for (let round = 0; round < 100; round++) {
        const r = await importMyGranola({ data: {} });
        done += r.granolaNotesAdded;
        problems += r.errors.length;
        const left = r.granolaRemaining ?? 0;
        setGranolaProgress({ done, total: done + left });
        if (round === 0 || r.granolaNotesAdded) await load();
        if (!left || !r.granolaNotesAdded) break;
      }
      toast.success(`${done} new Granola notes imported${problems ? `, ${problems} problems` : ""}.`);
    } catch (e) {
      toast.error(`Granola import stopped after ${done} notes: ${(e as Error).message}`);
    } finally {
      await load();
      setGranolaProgress(null);
      setBusy("");
    }
  }

  async function syncMailbox() {
    setBusy("mail");
    try {
      const r = await syncMailboxFn();
      toast.success(`${r.activitiesAdded} new tracking emails imported${r.errors.length ? `, ${r.errors.length} problems` : ""}.`);
      await load();
    } catch (e) {
      toast.error(`Mailbox sync failed: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  }

  async function syncDrive() {
    setBusy("drive");
    try {
      const r = await syncDriveNotesFn();
      toast.success(`${r.imported} meeting files imported from Drive${r.recordingsFiled ? `, ${r.recordingsFiled} recordings filed` : ""}${r.errors.length ? `, ${r.errors.length} problems` : ""}.`);
      await load();
    } catch (e) {
      toast.error(`Drive import failed: ${(e as Error).message}`);
    } finally {
      setBusy("");
    }
  }

  async function uploadFiles(files: FileList | File[]) {
    setBusy("upload");
    let ok = 0;
    for (const f of Array.from(files)) {
      try {
        const buf = await f.arrayBuffer();
        if (f.size > 6_000_000) throw new Error("Too large to drop here — put recordings in the Venture Pulse KB Drive and click Import from Drive");
        const text = /\.(md|txt|markdown|vtt|srt)$/i.test(f.name) || f.type.startsWith("text/") ? new TextDecoder().decode(buf) : "";
        await uploadNoteFn({ data: { name: f.name, text, base64: toBase64(buf), mimeType: f.type || "text/plain", importedBy: email || "" } });
        ok++;
      } catch (e) {
        toast.error(`${f.name}: ${(e as Error).message}`);
      }
    }
    if (ok) toast.success(`${ok} note${ok > 1 ? "s" : ""} imported.`);
    setBusy("");
    await load();
  }

  // One click: register the item as completed with what is already known; Undo puts it back.
  const { workstreams: allWs } = useWorkstreams();
  const partnerDirectory = usePartners();
  const [completing, setCompleting] = useState("");
  async function quickComplete(item: NoteInboxItem, quiet = false) {
    setCompleting(item.recordId);
    try {
      await reviewNoteFn({ data: quickCompleteInput(item, email || "", kind, {
        workstreamGids: new Set(allWs.map((w) => w.gid)),
        partners: detectPartners(`${item.title} ${item.summary}`, partnerDirectory),
      }) });
      setOpenId(null);
      setItems((xs) => xs.filter((x) => x.recordId !== item.recordId));
      void qc.invalidateQueries({ queryKey: ["my-actions", "done"] });
      if (!quiet) toast.success("Marked complete — it's in Completed.", {
        action: { label: "Undo", onClick: () => { void reopenNoteFn({ data: { recordId: item.recordId } }).then(() => load()).catch(() => toast.error("Couldn't undo — reopen it from History.")); } },
      });
      await load();
    } catch (e) {
      toast.error(`Couldn't mark complete: ${(e as Error).message}`);
    } finally {
      setCompleting("");
    }
  }

  const actionNow = onActionNow ? (i: NoteInboxItem) => onActionNow(i, () => quickComplete(i, true)) : undefined;

  const shown = useMemo(() => items.filter((i) =>
    (trackFilter === "all" || i.track === trackFilter) &&
    (!q.trim() || `${i.title} ${i.portco} ${i.summary}`.toLowerCase().includes(q.trim().toLowerCase())),
  ), [items, trackFilter, q]);

  return (
    <Card className="@container">
      <CardHeader className="flex flex-col gap-1 space-y-0 px-4 py-2 @3xl:flex-row @3xl:items-start @3xl:justify-between">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 pt-1">
          <CardTitle className="shrink-0 text-base">{isActivity ? "Activity Review" : "Notes Imports"}</CardTitle>
          <span className="text-[10px] text-muted-foreground">
            {loading ? "loading…" : history ? `${items.length} reviewed` : `${items.length} to review`}
            {actionOwner ? ` · ${isActivity ? "involving" : "imported by"} ${actionOwner}` : ""}
          </span>
        </div>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-0">
          <div className="flex flex-wrap items-center justify-end gap-1">
            {!isActivity && <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" variant="outline" disabled={!!busy || !granolaConnected} onClick={syncGranola}>
              {busy === "granola" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Sync Granola
            </Button>}
            {!isActivity && <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" variant="outline" disabled={!!busy} onClick={syncDrive}>
              {busy === "drive" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Sync Drive
            </Button>}
            {!isActivity && <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" variant="outline" ref={uploadTriggerRef} disabled={!!busy} onClick={() => setUploadOpen(true)}>
              {busy === "upload" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              Upload notes
            </Button>}
            {isActivity && <Button size="sm" variant="outline" disabled={!!busy} onClick={syncMailbox}>
              {busy === "mail" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Sync Mailbox
            </Button>}
            <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" variant="outline" onClick={() => setHistory((h) => !h)}>
              <History className="h-3.5 w-3.5" /> {history ? "Back to inbox" : "Show history"}
            </Button>
          </div>
          {!isActivity && <ConnectGranolaButton onChange={setGranolaConnected} />}
          {granolaProgress && <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
            <span>Importing {granolaProgress.done}{granolaProgress.total ? ` of ${granolaProgress.total}` : ""}…</span>
            <Progress value={granolaProgress.total ? (granolaProgress.done / granolaProgress.total) * 100 : 5} className="h-1 w-24" />
          </div>}
        </div>
      </CardHeader>
      {!isActivity && <Dialog open={uploadOpen} onOpenChange={(open) => { setUploadOpen(open); setDrag(false); }}>
        <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-lg" onCloseAutoFocus={(event) => { event.preventDefault(); uploadTriggerRef.current?.focus(); }}>
          <DialogHeader>
            <DialogTitle>Upload notes</DialogTitle>
            <DialogDescription>Upload meeting notes or Meet transcripts. They’re filed by PortCo and tagged to you.</DialogDescription>
          </DialogHeader>
          <button type="button" disabled={!!busy}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => { e.preventDefault(); if (!busy) setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy && e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files); }}
            className={cn("flex min-h-36 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground disabled:opacity-50", drag && "border-primary bg-primary/5 text-foreground")}
          >
            {busy === "upload" ? <Loader2 className="h-5 w-5 animate-spin" /> : <Upload className="h-5 w-5" />}
            <span>{busy === "upload" ? "Uploading notes…" : "Drop meeting notes or transcripts here"}</span>
            <span className="text-xs">or click to choose files (.docx, .pdf, .txt, .md, .vtt)</span>
          </button>
          <input ref={fileRef} type="file" multiple accept=".md,.txt,.markdown,.vtt,.srt,.docx,.doc,.pdf,.rtf,text/plain,text/markdown" className="hidden"
            onChange={(e) => { if (e.target.files?.length) void uploadFiles(e.target.files); e.target.value = ""; }} />
        </DialogContent>
      </Dialog>}
      <CardContent className="space-y-3 px-4 pb-4">
        {companyQuery.isError && <p className="text-xs text-destructive">The complete PortCo list could not be loaded. <Button size="sm" variant="link" onClick={() => void companyQuery.refetch()}>Retry</Button></p>}
        {isActivity && (
          <div className="flex flex-wrap items-center gap-2">
            <Select value={trackFilter} onValueChange={setTrackFilter}>
              <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All tracks</SelectItem>
                {TRACKS.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
              </SelectContent>
            </Select>
            <Input className="h-8 w-64 text-xs" placeholder="Search subject, PortCo, summary" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        {!loading && items.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {isActivity
              ? history ? "No reviewed activity yet." : "No new tracked emails to review."
              : history ? "No reviewed notes yet." : "Nothing to review. Sync Granola or upload notes."}
          </p>
        )}
        {split ? (() => {
          const sel = shown.find((i) => i.recordId === openId) || shown[0];
          return shown.length > 0 && (
            <div className="grid gap-3 lg:grid-cols-[minmax(280px,2fr)_3fr]">
              <div className="max-h-[75vh] divide-y divide-border overflow-y-auto rounded-md border border-border">
                {shown.map((i) => (
                  <div key={i.recordId} className={cn("flex items-center hover:bg-muted/40", sel?.recordId === i.recordId && "bg-secondary/60")}>
                    <button onClick={() => setOpenId(i.recordId)} className="block min-w-0 flex-1 px-3 py-2 text-left">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="shrink-0 text-[10px]">{isActivity ? i.track || "Email" : i.source}</Badge>
                        {!isActivity && i.track === "Network" && <Badge variant="secondary" className="shrink-0 text-[10px]">NWK</Badge>}
                        <span className="truncate text-sm font-medium">{i.title}</span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">{i.date} · {i.portco || "No PortCo matched"}{i.author ? ` · From ${canonicalOwnerName(i.author)}` : ""}</div>
                    </button>
                    {!i.review && (
                      <Button size="icon" variant="ghost" className="mr-1 h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground" aria-label={`Mark complete: ${i.title}`} title="Mark complete"
                        disabled={!!completing} onClick={() => void quickComplete(i)}>
                        {completing === i.recordId ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <div className="max-h-[75vh] overflow-y-auto rounded-md border border-border lg:sticky lg:top-4">
                {sel && (
                  <NoteRow kind={kind} canonicalCompanies={canonicalCompanies} key={sel.recordId} item={sel} open onToggle={() => {}} reviewer={email || ""}
                    onActionNow={actionNow} onQuickComplete={() => void quickComplete(sel)} completing={!!completing} onDone={async () => { setOpenId(null); await load(); }} />
                )}
              </div>
            </div>
          );
        })() : (
        <div className="divide-y divide-border rounded-md border border-border">
          {shown.map((i) => (
            <NoteRow
              kind={kind}
              canonicalCompanies={canonicalCompanies}
              key={i.recordId}
              item={i}
              open={openId === i.recordId}
              onToggle={() => setOpenId((o) => (o === i.recordId ? null : i.recordId))}
              reviewer={email || ""}
              onActionNow={actionNow}
              onQuickComplete={() => void quickComplete(i)} completing={!!completing}
              onDone={async () => { setOpenId(null); await load(); }}
            />
          ))}
        </div>
        )}
      </CardContent>
    </Card>
  );
}

const TRACKS = ["BD", "GTM", "Workstream", "Network", "News"];

/** PortCo names that appear as whole words in the text (case-insensitive). */
export function detectPortcos(text: string, names: string[]): string[] {
  const t = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return names.filter((n) => {
    const k = n.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return k.length >= 3 && t.includes(` ${k} `);
  });
}

function NoteRow({ item, open, onToggle, reviewer, onDone, kind, onActionNow, onQuickComplete, completing = false, canonicalCompanies }: {
  canonicalCompanies: string[];
  /** One-click completion with the item's current tags. */
  onQuickComplete?: () => void; completing?: boolean;
  kind: "notes" | "activity"; item: NoteInboxItem; open: boolean; onToggle: () => void; reviewer: string; onDone: () => Promise<void>;
  onActionNow?: (item: NoteInboxItem) => void;
}) {
  const { workstreams } = useWorkstreams();
  const portcos = useMemo(() => {
    return reviewCompanyOptions(canonicalCompanies, [...workstreams.map((w) => w.company), ...(item.portco || "").split(/\s*[,;]\s*/)]);
  }, [canonicalCompanies, workstreams, item.portco]);
  // PortCos named in the subject or summary are pre-selected alongside the matched one.
  const detected = useMemo(() => detectPortcos(`${item.title} ${item.summary}`, portcos), [item.title, item.summary, portcos]);
  const [selected, setSelected] = useState<string[]>(() =>
    [...new Set([...(item.portco ? item.portco.split(/\s*[,;]\s*/) : []), ...detectPortcos(`${item.title} ${item.summary}`, [])].filter(Boolean))]);
  const [touched, setTouched] = useState(false);
  const chosen = [...new Set((touched ? selected : [...selected, ...detected]).map((c) => reviewCompanyName(c, canonicalCompanies)))];
  const portco = chosen.join(", ");
  const primary = chosen[0] || "";
  const companyWs = useMemo(() => {
    const set = new Set(chosen.map((c) => c.toLowerCase()));
    return workstreams.filter((w) => set.has(reviewCompanyName(w.company, canonicalCompanies).toLowerCase()) && !isWorkstreamCompleted(w));
  }, [workstreams, canonicalCompanies, chosen.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  const sugg = item.link && item.link.status !== "ignored" ? item.link : null;
  const suggestedGid = sugg?.workstreamGid && workstreams.some((w) => w.gid === sugg.workstreamGid) ? sugg.workstreamGid : "";
  const [wsChoice, setWsChoice] = useState<string>(suggestedGid || (sugg && !sugg.workstreamGid ? "__suggested_new" : ""));
  const [newName, setNewName] = useState(sugg && !sugg.workstreamGid ? sugg.workstreamName : "");
  const [newSegment, setNewSegment] = useState<"GTM" | "BD">("GTM");
  type RosterRow = { key: string; heard: string; where: string; suggestionId: string; status: "linked" | "add" | "guest" | "skip" | "pending" | "team"; match?: PersonMatch; suggestions: PersonMatch[]; duplicates: PersonMatch[]; edit: { name: string; email: string; company: string }; editing?: boolean };
  const [roster, setRoster] = useState<RosterRow[]>(() => item.people.map((p) => {
    const known = !!p.email && (p.where === "Network" || p.where === "Prospecting");
    return { key: p.key, heard: p.name || p.email, where: p.where, suggestionId: p.suggestionId, suggestions: p.suggestions || [], duplicates: p.duplicates || [],
      status: p.where === "Team" ? "team" : known || p.status.startsWith("approved") ? "linked" : "pending",
      match: known ? { name: p.name, email: p.email, company: p.company, where: p.where as PersonMatch["where"] } : undefined,
      edit: { name: p.name, email: p.email, company: p.company } };
  }));
  const me = teamProfile(reviewer)?.displayName || reviewer;
  const label = (r: RosterRow) => r.match?.name || r.edit.name || r.heard;
  const patch = (key: string, v: Partial<RosterRow>) => setRoster((rs) => rs.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const [linking, setLinking] = useState<string | null>(null);
  const [finderQ, setFinderQ] = useState("");
  const [mergeFor, setMergeFor] = useState<{ key: string; urids: string[] } | null>(null);
  const hints = useMemo(() => [...new Set([item.portco, ...item.people.map((p) => p.company), ...item.people.map((p) => p.email.split("@")[1] || "")]
    .flatMap((h) => (h || "").split(",")).map((h) => h.trim()).filter((h) => h.length >= 2))], [item.portco, item.people]);
  const openFinder = (key: string, q: string) => { setLinking(linking === key ? null : key); setFinderQ(q); };
  const pickFor = (key: string, m: PersonMatch) => {
    if (key === "__new") {
      if (!roster.some((x) => (x.match?.email || x.edit.email) === m.email)) setRoster((rs) => [...rs, { key: `added:${m.email}`, heard: m.name, where: m.where, suggestionId: "", suggestions: [], duplicates: [], status: m.where === "Team" ? "team" : "linked", match: m, edit: { name: m.name, email: m.email, company: m.company } }]);
    } else patch(key, { status: m.where === "Team" ? "team" : "linked", match: m, edit: { name: m.name, email: m.email, company: m.company }, editing: false });
    setLinking(null);
  };
  const partnerList = usePartners();
  const detectedPartners = useMemo(() => detectPartners(`${item.title} ${item.summary}`, partnerList), [item.title, item.summary, partnerList]);
  const [partnerSel, setPartnerSel] = useState<string[] | null>(null);
  const chosenPartners = partnerSel ?? detectedPartners;
  const [actTracks, setActTracks] = useState<string[]>(() => (item.track === "BD" || item.track === "GTM" ? [item.track] : []));
  type Step = { action: string; who: string; other: string; dueDate: string; portco: string; partner: string; whoGuess: boolean };
  const [steps, setSteps] = useState<Step[]>(() => item.nextSteps.map((n) => {
    const i = resolveWho(n.who, item.people.map((p) => ({ name: p.name || p.email })));
    const person = i >= 0 ? item.people[i] : undefined;
    const teammate = coreAssignee(person?.email) || coreAssignee(n.who);
    // Auto-populated owners start as guesses (yellow ?) until the reviewer picks the name.
    return { action: n.action, who: teammate ? `team:${teammate.email}` : person ? person.key : n.who ? "__other" : "", other: person ? "" : n.who, dueDate: n.dueDate, portco: "", partner: "", whoGuess: !!n.who };
  }));
  const setStep = (i: number, v: Partial<Step>) => setSteps((s) => s.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const assignee = (s: Step) => {
    const r = roster.find((x) => x.key === s.who && x.status !== "skip");
    return coreAssignee(s.who.startsWith("team:") ? s.who.slice(5) : s.who === "__me" ? reviewer : r?.match?.email || r?.edit.email) || (r?.status === "team" ? coreAssignee(label(r)) : undefined);
  };
  const [saving, setSaving] = useState(false);
  const isActivity = kind === "activity";
  const [track, setTrack] = useState(item.track || "BD");
  const isNews = isActivity && track === "News";
  const isNetwork = track === "Network" || item.track === "Network";
  const titleDefaults = meetingTitleDefaults(item.title);
  const [folder, setFolder] = useState<"portco" | "operations" | "network" | "investor">(titleDefaults.folder === "investor" ? "investor" : isNetwork ? "network" : titleDefaults.folder);
  const [investor, setInvestor] = useState(titleDefaults.investor);
  const [invQ, setInvQ] = useState("");
  const [invResults, setInvResults] = useState<PersonMatch[]>([]);
  useEffect(() => {
    const q = invQ.trim();
    if (q.length < 2) { setInvResults([]); return; }
    let live = true;
    const t = setTimeout(() => { void searchPeopleFn({ data: { q } }).then((r) => { if (live) setInvResults(r); }).catch(() => {}); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [invQ]);
  const [companySearch, setCompanySearch] = useState("");


  async function save() {
    setSaving(true);
    try {
      let workstream: { action: "confirm" | "ignore" | "create"; gid?: string; name?: string; segment?: "GTM" | "BD" } | undefined;
      if (wsChoice === "__ignore") workstream = { action: "ignore" };
      else if (wsChoice === "__new" || wsChoice === "__suggested_new") {
        if (!newName.trim()) throw new Error("Type a name for the new workstream");
        workstream = { action: "create", name: newName.trim(), segment: newSegment };
      } else if (wsChoice) workstream = { action: "confirm", gid: wsChoice, name: workstreams.find((w) => w.gid === wsChoice)?.name || "" };
      if (folder === "investor" && !investor.trim()) throw new Error("Pick or type the investor this call was with");
      const live = roster.filter((r) => r.status !== "skip");
      const stepOut = steps.filter((s) => s.action.trim()).map((s) => {
        const r = roster.find((x) => x.key === s.who);
        const teammate = assignee(s);
        if (teammate && s.whoGuess) throw new Error(`Confirm ${teammate.name} as the next-step owner`);
        return { ...normalizeAssignedStep({ action: s.action.trim(), who: teammate?.name || (r && r.status !== "skip" ? label(r) : s.who === "__other" ? s.other.trim() : ""), whoEmail: teammate?.email || r?.match?.email || r?.edit.email || "", dueDate: s.dueDate, portco: s.portco, partner: s.partner }), track: !!teammate };
      });
      await reviewNoteFn({
        data: {
          recordId: item.recordId, reviewer, portco, workstream: isNews ? undefined : workstream,
          ...(isActivity ? { status: "confirmed" as const, track } : isNetwork ? { track: "Network" } : {}),
          linkContacts: live.flatMap((r) => r.status === "linked" && r.match?.email && r.match.where !== "Team" ? [r.match] : []),
          ...(!isActivity ? { folder, activityTracks: actTracks, ...(folder === "investor" ? { investor: investor.trim() } : {}) } : {}),
          addPeople: live.filter((r) => r.status === "add").map((r) => ({ ...r.edit, suggestionId: r.suggestionId || undefined })),
          skipContacts: roster.filter((r) => r.status === "skip" && r.suggestionId).map((r) => r.suggestionId),
          nextSteps: stepOut.map(({ track: _t, partner, ...s }) => ({ ...s, ...(partner ? { partner } : {}) })),
          partners: chosenPartners,
          followUps: stepOut.filter((s) => s.track).map((s) => ({ action: s.action, who: s.who, whoEmail: s.whoEmail, dueDate: s.dueDate, portco: s.portco || undefined })),
        },
      });
      toast.success(isActivity ? (isNews ? "Saved as PortCo news." : "Activity registered.") : "Note reviewed.");
      await onDone();
    } catch (e) {
      toast.error(`Save failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function reopen() {
    setSaving(true);
    try { await reopenNoteFn({ data: { recordId: item.recordId } }); await onDone(); } finally { setSaving(false); }
  }

  async function skip() {
    setSaving(true);
    try {
      await reviewNoteFn({
        data: {
          recordId: item.recordId, reviewer, portco: item.portco || "", addPeople: [], skipContacts: [], followUps: [],
          ...(isActivity ? { status: "skipped" as const } : {}),
        },
      });
      toast.success(isActivity ? "Skipped — not counted as activity." : "Note skipped.");
      await onDone();
    } catch (e) {
      toast.error(`Skip failed: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="@container px-3 py-2">
      <div className="grid grid-cols-1 items-start gap-2 @md:grid-cols-[minmax(0,1fr)_auto]">
        <button className="flex min-w-0 items-start gap-1.5 text-left" onClick={onToggle}>
          <ChevronDown className={cn("mt-0.5 h-4 w-4 shrink-0 transition-transform", !open && "-rotate-90")} />
          <span className="flex shrink-0 flex-col items-start gap-0.5">
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">{isActivity ? item.track || "Email" : item.source}</Badge>
            {!isActivity && item.track === "Network" && <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">NWK</Badge>}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium leading-5">{item.title}</span>
            <span className="block text-[11px] text-muted-foreground">{item.date} · {item.portco || "No PortCo matched"}{item.author ? ` · From ${canonicalOwnerName(item.author)}` : ""}</span>
          </span>
        </button>
        <div className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
          <div className="flex flex-col items-end gap-0.5">
            {onActionNow && <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" aria-label="Action with V.I.C." onClick={() => onActionNow(item)}><Sparkles />Action w/ V.I.C.</Button>}
            {onQuickComplete && !item.review && <Button size="sm" variant="outline" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" disabled={completing || saving} onClick={onQuickComplete}>{completing ? <Loader2 className="animate-spin" /> : <Check />}Mark complete</Button>}
          </div>
          <div className="flex flex-col items-end gap-0 text-[9px] leading-3 [&_svg]:size-2.5">
            <div className="flex items-center justify-end gap-1.5">
              {!isActivity && <Tick ok={item.saved} label="Saved" />}
              {!isActivity && <Tick ok={item.copiedToDrive} label="In Drive" />}
              {isActivity && item.review && <span className="text-muted-foreground">{item.review.status === "skipped" ? "Skipped" : "Confirmed"}</span>}
              {item.source === "Granola" && <Tick ok={item.hasTranscript} label="Transcript" />}
            </div>
            <div className="flex items-center justify-end gap-1.5">
              {item.source === "Granola" && <Tick ok={item.safeToDelete} label="Safe to delete" />}
              {item.driveUrl && <a className="inline-flex items-center gap-0.5 text-primary hover:underline" href={item.driveUrl} target="_blank" rel="noreferrer">Drive <ExternalLink /></a>}
              {item.sourceUrl && item.source !== "Upload" && <a className="inline-flex items-center gap-0.5 text-primary hover:underline" href={item.sourceUrl} target="_blank" rel="noreferrer">{item.source} <ExternalLink /></a>}
            </div>
          </div>
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-4 rounded-md bg-muted/30 p-3 text-sm">
          {item.summary && <p className="text-muted-foreground">{item.summary}</p>}

          {item.review ? (
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>Reviewed {item.review.reviewedAt.slice(0, 10)} by {canonicalOwnerName(item.review.reviewedBy) || "—"}</span>
              {item.review.track && <span>Track: {item.review.track}</span>}
              {item.review.filedTo && <span>Filed to: {item.review.filedTo}</span>}
              {item.review.partners?.length ? <span>Partners: {item.review.partners.join(", ")}</span> : null}
              <span>Workstream: {item.review.workstream || "—"}</span>
              <span>Contacts added: {item.review.contactsAdded}</span>
              <span>Follow-ups: {item.review.followUps}</span>
              <Button size="sm" variant="outline" disabled={saving} onClick={reopen}>Reopen</Button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 items-start gap-x-4 gap-y-3 @lg:grid-cols-2" data-testid="note-filing-grid">
              {!isActivity && item.driveUrl && (
                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">File to</h4>
                  <div className="grid grid-cols-2 gap-1">
                    {([["portco", "PortCo folder"], ["operations", OPERATIONS_FOLDER], ["network", "Network Updates"], ["investor", "Investor Call"]] as const).map(([k, l]) => (
                      <Button key={k} size="sm" className="h-7 px-1.5 text-[11px]" variant={folder === k ? "default" : "outline"} onClick={() => setFolder(k)}>{l}</Button>
                    ))}
                  </div>
                  {folder === "investor" && (
                    <div className="relative flex flex-wrap items-center gap-2">
                      <Input className="h-8 w-64 text-xs" placeholder="Investor name — search or type" value={investor || invQ}
                        onChange={(e) => { setInvestor(""); setInvQ(e.target.value); }} />
                      {investor && <Badge variant="secondary" className="text-[10px]">Files to Investor Updates/{investor}</Badge>}
                      {!investor && invResults.length > 0 && (
                        <div className="absolute z-20 top-8 max-h-56 w-64 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-md">
                          {invResults.map((m) => (
                            <button key={`inv:${m.email || m.name}`} type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                              onClick={() => { setInvestor(m.name || m.email); setInvQ(""); setInvResults([]); }}>
                              <span className="flex-1 truncate">{m.name || m.email} <span className="text-muted-foreground">{m.company}</span></span>
                              <Badge variant="outline" className="text-[10px]">{m.where}</Badge>
                            </button>
                          ))}
                        </div>
                      )}
                      {!investor && invQ.trim().length >= 2 && (
                        <Button size="sm" variant="outline" className="h-7" onClick={() => { setInvestor(invQ.trim()); setInvQ(""); setInvResults([]); }}>Use "{invQ.trim()}"</Button>
                      )}
                    </div>
                  )}
                  <p className="text-xs text-muted-foreground">Waits in Unfiled Documents until you confirm. The original author stays on the file.</p>
                </section>
              )}
              {!isActivity && (
                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Activity tracking</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {(["BD", "GTM"] as const).map((t) => (
                      <Button key={t} size="sm" className="h-7 px-2 text-[11px]" variant={actTracks.includes(t) ? "default" : "outline"}
                        onClick={() => setActTracks((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))}>{t}</Button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">Counts this meeting as BD and/or GTM activity for its PortCo. Pick both if it was both.</p>
                </section>
              )}
              {isActivity && (
                <section className="space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Track</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {TRACKS.map((t) => (
                      <Button key={t} size="sm" variant={track === t ? "default" : "outline"} onClick={() => setTrack(t)}>{t}</Button>
                    ))}
                  </div>
                  {isNews && <p className="text-xs text-muted-foreground">News is saved as PortCo knowledge, not activity. Just confirm the PortCo.</p>}
                </section>
              )}
              <section className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Partners</h4>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className="h-7 w-full min-w-0 justify-between text-[11px] font-normal">
                      <span className="truncate">{chosenPartners.length ? chosenPartners.join(", ") : "Tag partners (optional)"}</span>
                      <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-64 p-1" align="start">
                    <div className="max-h-72 overflow-y-auto">
                      {partnerList.length === 0 && <p className="px-2 py-1.5 text-xs text-muted-foreground">No partners yet.</p>}
                      {partnerList.map((p) => {
                        const on = chosenPartners.includes(p.name);
                        return (
                          <button key={p.name} type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                            onClick={() => setPartnerSel(on ? chosenPartners.filter((x) => x !== p.name) : [...chosenPartners, p.name])}>
                            <span className={cn("flex h-3.5 w-3.5 items-center justify-center rounded-sm border border-border", on && "bg-primary text-primary-foreground")}>
                              {on && <Check className="h-3 w-3" />}
                            </span>
                            {p.name}
                            <span className="ml-auto text-[10px] text-muted-foreground">{detectedPartners.includes(p.name) ? "mentioned" : p.category}</span>
                          </button>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
                <p className="text-xs text-muted-foreground">Kept separate from PortCos. Shows on the partner's page once saved.</p>
              </section>
              <section className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{isNews ? "PortCo" : "PortCo & workstream"}</h4>
                <div className="grid min-w-0 gap-1.5">
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" size="sm" className="h-7 w-full min-w-0 justify-between text-[11px] font-normal">
                        <span className="truncate">{chosen.length ? chosen.join(", ") : "Pick PortCos"}</span>
                        <ChevronDown className="h-3.5 w-3.5 opacity-60" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-64 p-1" align="start">
                      <Input aria-label="Search PortCos" className="mb-1 h-8 text-xs" placeholder="Search PortCos" value={companySearch} onChange={(e) => setCompanySearch(e.target.value)} />
                      <div className="max-h-72 overflow-y-auto">
                        {portcos.filter((c) => c.toLowerCase().includes(companySearch.trim().toLowerCase())).map((c) => {
                          const on = chosen.includes(c);
                          return (
                            <button key={c} type="button" className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-muted"
                              onClick={() => { setTouched(true); setSelected(on ? chosen.filter((x) => x !== c) : [...chosen, c]); }}>
                              <span className={cn("flex h-3.5 w-3.5 items-center justify-center rounded-sm border border-border", on && "bg-primary text-primary-foreground")}>
                                {on && <Check className="h-3 w-3" />}
                              </span>
                              {c}
                              {detected.includes(c) && <span className="ml-auto text-[10px] text-muted-foreground">mentioned</span>}
                            </button>
                          );
                        })}
                      </div>
                    </PopoverContent>
                  </Popover>
                  {!isNews && <Select value={wsChoice} onValueChange={setWsChoice} disabled={!primary}>
                    <SelectTrigger className="h-7 w-full min-w-0 text-[11px]"><SelectValue placeholder={primary ? "Pick workstream" : "Pick a PortCo first"} /></SelectTrigger>
                    <SelectContent>
                      {suggestedGid && sugg && (
                        <SelectItem value={suggestedGid}>★ Suggested · {sugg.workstreamName}</SelectItem>
                      )}
                      {sugg && !sugg.workstreamGid && (
                        <SelectItem value="__suggested_new">★ Suggested (new) · {sugg.workstreamName}</SelectItem>
                      )}
                      {companyWs.filter((w) => w.gid !== suggestedGid).map((w) => (
                        <SelectItem key={w.gid} value={w.gid}>{chosen.length > 1 ? `${w.company} · ` : ""}{w.segment} · {w.name}</SelectItem>
                      ))}
                      <SelectItem value="__new">+ New workstream (adds to Asana under {primary || "PortCo"})</SelectItem>
                      <SelectItem value="__ignore">Not workstream-related</SelectItem>
                    </SelectContent>
                  </Select>}
                  {!isNews && (wsChoice === "__new" || wsChoice === "__suggested_new") && (
                    <>
                      <Select value={newSegment} onValueChange={(v) => setNewSegment(v as "GTM" | "BD")}>
                        <SelectTrigger className="h-8 w-20 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="GTM">GTM</SelectItem>
                          <SelectItem value="BD">BD</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input className="h-8 w-60 text-xs" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="New workstream name" />
                    </>
                  )}
                </div>
              </section>

              </div>

              {!isNews && <section className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{isActivity ? "People in this email" : "People in this meeting"}</h4>
                <p className="text-xs text-muted-foreground">Linked people get this {isActivity ? "email" : "note"} on their contact card{isNetwork ? " as a Network conversation" : ""} and can be assigned next steps.</p>
                {roster.length === 0 && <p className="text-xs text-muted-foreground">No people found — search below to add someone.</p>}
                {roster.map((r) => (
                  <div key={r.key} className={`space-y-1 rounded border border-border px-2 py-1.5 text-xs ${r.status === "skip" ? "opacity-50" : ""}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-[12rem] flex-1">
                        <span className="font-medium">{label(r)}</span>
                        {r.match ? <span className="text-muted-foreground"> {r.match.company && `· ${r.match.company}`}</span> : r.edit.email && <span className="text-muted-foreground"> {r.edit.email}</span>}
                        {r.match && r.heard && r.heard.toLowerCase() !== r.match.name.toLowerCase() && <span className="text-muted-foreground"> (heard as "{r.heard}")</span>}
                      </span>
                      {(r.status === "team" || r.status === "linked") && <Check className="h-3.5 w-3.5 text-green-600" aria-label="Confirmed" />}
                      {r.status === "pending" && <HelpCircle className="h-3.5 w-3.5 text-yellow-500" aria-label="Needs matching" />}
                      {r.status === "team" && <Badge variant="secondary" className="text-[10px]">{label(r) === me ? "You" : "Team"}</Badge>}
                      {r.status === "linked" && <Badge variant="secondary" className="text-[10px]">{r.match?.where || "Added"}</Badge>}
                      {r.status === "add" && <Badge variant="secondary" className="text-[10px]">Will add to contacts</Badge>}
                      {r.status === "guest" && <Badge variant="outline" className="text-[10px]">Guest</Badge>}
                      {r.status === "skip" && <Badge variant="outline" className="text-[10px]">Skipped</Badge>}
                      {r.status === "pending" && <Badge variant="outline" className="text-[10px]">Not matched</Badge>}
                      {r.status !== "team" && <><Button size="sm" variant={linking === r.key ? "secondary" : "outline"} aria-expanded={linking === r.key} onClick={() => openFinder(r.key, r.status === "linked" ? label(r) : !/^speaker/i.test(r.heard) ? r.edit.name || r.heard : "")}>{linking === r.key ? <ChevronDown className="mr-1 h-3 w-3" /> : null}{r.status === "linked" ? "Change" : "Find"}</Button>
                      {r.status !== "linked" && <Button size="sm" variant={r.status === "add" ? "secondary" : "outline"} onClick={() => patch(r.key, { status: r.status === "add" ? "pending" : "add", editing: r.status !== "add" })}>Add to contacts</Button>}
                      <Button size="sm" variant={r.editing ? "secondary" : "ghost"} onClick={() => patch(r.key, { editing: !r.editing })}>Edit</Button>
                      {r.status !== "guest" && <Button size="sm" variant="ghost" onClick={() => patch(r.key, { status: "guest", match: undefined, editing: false })}>Guest</Button>}
                      <Button size="sm" variant="ghost" onClick={() => patch(r.key, { status: r.status === "skip" ? "pending" : "skip", editing: false })}>{r.status === "skip" ? "Undo" : "Skip"}</Button></>}
                    </div>
                    {r.status === "pending" && r.duplicates.length >= 2 && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded border border-warning/50 bg-warning/10 px-2 py-1.5">
                        <span className="text-[11px]">{r.duplicates.length} saved records for this person — pick one, or merge them first:</span>
                        {r.duplicates.map((s) => (
                          <Button key={s.urid || s.email || s.name} size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => pickFor(r.key, s)}>
                            {s.name}{s.company && ` · ${s.company}`} <span className="text-muted-foreground">({s.where})</span>
                          </Button>
                        ))}
                        {r.duplicates.filter((s) => s.urid).length >= 2 && (
                          <Button size="sm" className="h-6 text-[11px]" onClick={() => setMergeFor({ key: r.key, urids: r.duplicates.flatMap((s) => (s.urid ? [s.urid] : [])).slice(0, MAX_MERGE) })}>Review &amp; merge</Button>
                        )}
                      </div>
                    )}
                    {r.status === "pending" && r.duplicates.length < 2 && r.suggestions.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pl-2">
                        <span className="text-muted-foreground">Did you mean</span>
                        {r.suggestions.map((s) => (
                          <Button key={s.urid || s.email || s.name} size="sm" variant="outline" className="h-6 text-[11px]" onClick={() => pickFor(r.key, s)}>
                            <HelpCircle className="h-3 w-3 text-yellow-500" /> {s.name}{s.company && ` · ${s.company}`}
                          </Button>
                        ))}
                      </div>
                    )}
                    {r.editing && (
                      <div className="flex flex-wrap items-center gap-2 pl-2">
                        {(["name", "email", "company"] as const).map((f) => (
                          <Input key={f} className="h-7 w-44 text-xs" placeholder={f[0]!.toUpperCase() + f.slice(1)} value={r.edit[f]}
                            onChange={(e) => patch(r.key, { edit: { ...r.edit, [f]: e.target.value } })} />
                        ))}
                        <Button size="sm" variant="outline" className="h-7" disabled={!r.edit.name.trim() && !r.edit.email.trim()}
                          onClick={() => { setLinking(r.key); setFinderQ(r.edit.email.trim() || r.edit.name.trim()); }}>Check if already saved</Button>
                      </div>
                    )}
                    {linking === r.key && (
                      <PeopleFinder key={`${r.key}:${finderQ}`} initialQuery={finderQ} heard={r.heard !== label(r) || r.status !== "linked" ? r.heard : undefined} hints={hints}
                        onPick={(m) => pickFor(r.key, m)} onClose={() => setLinking(null)}
                        onAddNew={r.status === "linked" ? undefined : (q) => { patch(r.key, { status: "add", editing: true, edit: { ...r.edit, name: r.edit.name || q } }); setLinking(null); }} />
                    )}
                  </div>
                ))}
                {linking === "__new" ? (
                  <PeopleFinder key="__new" initialQuery={finderQ} hints={hints} onPick={(m) => pickFor("__new", m)} onClose={() => setLinking(null)}
                    onAddNew={(q) => {
                      const isEmail = q.includes("@");
                      setRoster((rs) => [...rs, { key: `new:${q.toLowerCase()}`, heard: q, where: "New", suggestionId: "", suggestions: [], duplicates: [], status: "add", editing: true, edit: { name: isEmail ? "" : q, email: isEmail ? q : "", company: "" } }]);
                      setLinking(null);
                    }} />
                ) : (
                  <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openFinder("__new", "")}>+ Add someone else</Button>
                )}
                {mergeFor && (
                  <MergeContactsDialog open urids={mergeFor.urids} onOpenChange={(o) => { if (!o) setMergeFor(null); }}
                    onMerged={() => { const key = mergeFor.key; const row = roster.find((x) => x.key === key); patch(key, { duplicates: [], suggestions: [] }); setLinking(key); setFinderQ(row?.edit.email || row?.heard || ""); }} />
                )}
              </section>}

              {!isNews && <section className="space-y-1.5">
                <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Next steps</h4>
                <p className="text-xs text-muted-foreground">Team accountabilities · Contact next steps</p>
                {steps.length === 0 && <p className="text-xs text-muted-foreground">None found.</p>}
                {steps.map((s, i) => {
                  const confirmed = roster.filter((r) => (r.status === "linked" || r.status === "add") && !coreAssignee(r.match?.email || r.edit.email) && !coreAssignee(label(r)));
                  const guessedKey = s.whoGuess && s.who && s.who !== "__me" && s.who !== "__other" ? s.who : "";
                  const guessedRow = guessedKey ? roster.find((r) => r.key === guessedKey) : undefined;
                  const options = guessedRow && !confirmed.some((r) => r.key === guessedRow.key) ? [...confirmed, guessedRow] : confirmed;
                  return (
                  <div key={i} className="flex flex-wrap items-center gap-2 text-xs">
                    <Input className="h-7 min-w-[220px] flex-1 text-xs" title={s.action} value={s.action} onChange={(e) => setStep(i, { action: e.target.value })} />
                    {!isActivity && (folder !== "portco" || chosen.length > 1) && (
                      <Select value={s.portco || "__none"} onValueChange={(v) => setStep(i, { portco: v === "__none" ? "" : v })}>
                        <SelectTrigger className="h-7 w-40 text-xs"><SelectValue placeholder="PortCo" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">No PortCo</SelectItem>
                          {(chosen.length ? chosen : portcos).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                    {chosenPartners.length > 0 && (
                      <Select value={s.partner || "__none"} onValueChange={(v) => setStep(i, { partner: v === "__none" ? "" : v })}>
                        <SelectTrigger className="h-7 w-36 text-xs"><SelectValue placeholder="Partner" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none">No partner</SelectItem>
                          {chosenPartners.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    )}
                    <Select value={assignee(s) ? `team:${assignee(s)?.email}` : s.who || "__none"} onValueChange={(v) => setStep(i, { who: v === "__none" ? "" : v, whoGuess: false, dueDate: v.startsWith("team:") ? s.dueDate : "" })}>
                      <SelectTrigger aria-label={`Assigned next step ${i + 1}`} className="h-7 w-44 text-xs"><SelectValue placeholder="Assigned" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none">Unassigned</SelectItem>
                        {CORE_TEAM.map((t) => <SelectItem key={t.email} value={`team:${t.email}`}>{t.name}{t.email === teamMemberFor(reviewer)?.email ? " (me)" : " · Team"}</SelectItem>)}
                        {options.map((r) => <SelectItem key={r.key} value={r.key}>{label(r)}</SelectItem>)}
                        <SelectItem value="__other">Other…</SelectItem>
                      </SelectContent>
                    </Select>
                    {s.who && s.who !== "__none" && (s.whoGuess ? (
                      <button type="button" title="Guessed from the notes — click to confirm" onClick={() => setStep(i, { whoGuess: false })}>
                        <HelpCircle className="h-3.5 w-3.5 text-yellow-500" />
                      </button>
                    ) : (
                      <Check className="h-3.5 w-3.5 text-green-600" aria-label="Confirmed" />
                    ))}
                    {s.who === "__other" && <Input className="h-7 w-32 text-xs" placeholder="Name" value={s.other} onChange={(e) => setStep(i, { other: e.target.value })} />}
                    {assignee(s) && <Input type="date" required aria-label={`Due date for next step ${i + 1}`} className="h-7 w-36 text-xs" title={`Due date for ${assignee(s)?.name}`} value={s.dueDate} onChange={(e) => setStep(i, { dueDate: e.target.value })} />}
                    <button type="button" aria-label="Remove next step" onClick={() => setSteps((x) => x.filter((_, j) => j !== i))}><X className="h-3.5 w-3.5 text-muted-foreground" /></button>
                  </div>
                  );
                })}
              </section>}

              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {!isNews && <Button size="sm" variant="outline" className="mr-auto h-6 px-1.5 text-[10px]" onClick={() => setSteps((x) => [...x, { action: "", who: "", other: "", dueDate: "", portco: "", partner: "", whoGuess: false }])}>+ Next step</Button>}
                <Button size="sm" variant="ghost" className="h-6 px-1.5 text-[10px]" disabled={saving} onClick={skip}>Skip</Button>
                <Button size="sm" className="h-6 gap-1 px-1.5 text-[10px] [&_svg]:size-3" disabled={saving} onClick={() => void save()}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                  Mark complete
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
