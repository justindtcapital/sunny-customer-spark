import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  buildLumaDescription,
  COMMON_TIMEZONES,
  defaultLocalDateRange,
  isOnlineMeetingUrl,
  localDateTimeToIso,
  type LandscapeCategoryDraft,
  type LandscapeSource,
  type LandscapeStatusEntry,
} from "@/lib/event-landscape";
import {
  createEventLandscapeFn,
  createLumaEventFn,
  draftLandscapePurposeFn,
  getLandscapeWizardContextFn,
  suggestLandscapeCategoriesFn,
} from "@/utils/event-landscape.functions";
import { LandscapeQrCode } from "./LandscapeQrCode";

export interface EventLandscapeWizardTarget {
  source: LandscapeSource;
  id: string;
  name: string;
  sectors: string[];
  portcos: string[];
  notes?: string;
  location?: string;
  start?: string;
  end?: string;
  lumaUrl?: string;
  campaignPurpose?: string;
  format?: string;
  existing?: LandscapeStatusEntry | null;
}

type StepId = "purpose" | "landscape" | "luma" | "create";
const STEPS: Array<{ id: StepId; label: string }> = [
  { id: "purpose", label: "1. Purpose" },
  { id: "landscape", label: "2. Landscape" },
  { id: "luma", label: "3. Luma" },
  { id: "create", label: "4. Create" },
];

interface CreatedResult {
  slug: string;
  created: boolean;
  url: string;
  lumaUrl: string;
  warnings: string[];
  portcoCount: number;
  attendeeCount: number;
  crmSaveWarning?: string;
}

export function EventLandscapeWizard({
  open,
  onOpenChange,
  target,
  onCompleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: EventLandscapeWizardTarget | null;
  onCompleted?: (result: { url: string; lumaUrl: string; slug: string; created: boolean }) => void;
}) {
  const getContext = useServerFn(getLandscapeWizardContextFn);
  const draftPurpose = useServerFn(draftLandscapePurposeFn);
  const suggestCategories = useServerFn(suggestLandscapeCategoriesFn);
  const createLuma = useServerFn(createLumaEventFn);
  const createLandscape = useServerFn(createEventLandscapeFn);

  const [step, setStep] = useState<StepId>("purpose");
  const [purpose, setPurpose] = useState("");
  const [approach, setApproach] = useState("");
  const [intention, setIntention] = useState("");
  const [draftingPurpose, setDraftingPurpose] = useState(false);

  const [portcoDetails, setPortcoDetails] = useState<
    Array<{ name: string; urid: string; domain: string; sector: string; summary: string }>
  >([]);
  const [attendeeCount, setAttendeeCount] = useState(0);
  const [lumaConfigured, setLumaConfigured] = useState(true);
  const [secretConfigured, setSecretConfigured] = useState(true);
  const [loadingCtx, setLoadingCtx] = useState(false);

  const [categories, setCategories] = useState<LandscapeCategoryDraft[]>([]);
  const [suggestingCats, setSuggestingCats] = useState(false);

  const [skipLuma, setSkipLuma] = useState(false);
  const [lumaName, setLumaName] = useState("");
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [timezone, setTimezone] = useState("America/Chicago");
  const [locationType, setLocationType] = useState<"venue" | "online">("venue");
  const [lumaLocation, setLumaLocation] = useState("");
  const [lumaDescription, setLumaDescription] = useState("");
  const [descriptionTouched, setDescriptionTouched] = useState(false);
  const [visibility, setVisibility] = useState<"public" | "private">("private");
  const [coverUrl, setCoverUrl] = useState("");
  const [lumaUrl, setLumaUrl] = useState("");
  const [creatingLuma, setCreatingLuma] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CreatedResult | null>(null);
  const [error, setError] = useState("");

  const targetKey = target ? `${target.source}:${target.id}` : "";
  const isEvent = target?.source === "event";

  useEffect(() => {
    if (!open || !target) return;
    setStep("purpose");
    setPurpose("");
    setApproach("");
    setIntention("");
    setCategories([]);
    setResult(null);
    setError("");

    const dates = defaultLocalDateRange(target.start, target.end);
    const existingLuma = (target.lumaUrl || target.existing?.luma_url || "").trim();
    const rawLoc = (target.location || "").trim();
    setSkipLuma(target.source === "campaign" && !existingLuma);
    setLumaName(target.name);
    setStartLocal(dates.startLocal);
    setEndLocal(dates.endLocal);
    setTimezone("America/Chicago");
    setLocationType(isOnlineMeetingUrl(rawLoc) ? "online" : "venue");
    setLumaLocation(rawLoc);
    setLumaDescription("");
    setDescriptionTouched(false);
    setVisibility("private");
    setCoverUrl("");
    setLumaUrl(existingLuma);

    let cancelled = false;
    setLoadingCtx(true);
    void getContext({ data: { source: target.source, id: target.id, portcos: target.portcos } })
      .then((ctx) => {
        if (cancelled) return;
        setPortcoDetails(ctx.portcos);
        setAttendeeCount(ctx.attendeeCount);
        setLumaConfigured(ctx.lumaConfigured);
        setSecretConfigured(ctx.secretConfigured);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingCtx(false);
      });

    setDraftingPurpose(true);
    void draftPurpose({
      data: {
        source: target.source,
        name: target.name,
        sectors: target.sectors,
        portcos: target.portcos,
        ...(target.notes ? { notes: target.notes } : {}),
        ...(target.location ? { location: target.location } : {}),
        ...(target.start ? { start: target.start } : {}),
        ...(target.end ? { end: target.end } : {}),
        ...(target.campaignPurpose ? { campaignPurpose: target.campaignPurpose } : {}),
        ...(target.format ? { format: target.format } : {}),
      },
    })
      .then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setPurpose(res.draft.purpose);
          setApproach(res.draft.approach);
          setIntention(res.draft.intention);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setDraftingPurpose(false);
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetKey]);

  // Keep Luma markdown description synced with Purpose/Intention/Approach until manually edited.
  useEffect(() => {
    if (!descriptionTouched) {
      setLumaDescription(buildLumaDescription({ purpose, intention, approach }));
    }
  }, [purpose, intention, approach, descriptionTouched]);

  const startIso = useMemo(() => localDateTimeToIso(startLocal, timezone), [startLocal, timezone]);
  const endIso = useMemo(() => localDateTimeToIso(endLocal, timezone), [endLocal, timezone]);

  if (!target) return null;

  async function handleRedraftPurpose() {
    if (!target) return;
    setDraftingPurpose(true);
    setError("");
    try {
      const res = await draftPurpose({
        data: {
          source: target.source,
          name: target.name,
          sectors: target.sectors,
          portcos: target.portcos,
          ...(target.notes ? { notes: target.notes } : {}),
          ...(target.location ? { location: target.location } : {}),
          ...(target.start ? { start: target.start } : {}),
          ...(target.end ? { end: target.end } : {}),
          ...(target.campaignPurpose ? { campaignPurpose: target.campaignPurpose } : {}),
          ...(target.format ? { format: target.format } : {}),
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setPurpose(res.draft.purpose);
      setApproach(res.draft.approach);
      setIntention(res.draft.intention);
      toast.success("V.I.C. refreshed the brief");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not draft brief");
    } finally {
      setDraftingPurpose(false);
    }
  }

  async function handleSuggestCategories() {
    if (!target) return;
    setSuggestingCats(true);
    setError("");
    try {
      const res = await suggestCategories({
        data: {
          name: target.name,
          purpose,
          approach,
          intention,
          sectors: target.sectors,
          portcos: target.portcos,
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setCategories(res.categories);
      toast.success(`V.I.C. suggested ${res.categories.length} categories`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not suggest categories");
    } finally {
      setSuggestingCats(false);
    }
  }

  async function handleCreateLuma() {
    setError("");
    if (!lumaName.trim()) return void setError("Enter an event name for Luma.");
    if (!startIso) return void setError("Enter a valid start date and time.");
    if (endIso && endIso < startIso) return void setError("End time must be after start time.");
    if (locationType === "online" && lumaLocation.trim() && !isOnlineMeetingUrl(lumaLocation)) {
      return void setError("Online meeting location must start with https://");
    }
    setCreatingLuma(true);
    try {
      const res = await createLuma({
        data: {
          name: lumaName.trim(),
          start_at: startIso,
          end_at: endIso || startIso,
          timezone,
          locationType,
          location: lumaLocation.trim(),
          description: lumaDescription.trim(),
          visibility,
          ...(coverUrl.trim() ? { cover_url: coverUrl.trim() } : {}),
        },
      });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      setLumaUrl(res.url);
      toast.success("Luma event created");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not create Luma event";
      setError(msg);
      toast.error(msg);
    } finally {
      setCreatingLuma(false);
    }
  }

  async function handleCreateLandscape() {
    if (!target) return;
    setError("");
    setSubmitting(true);
    try {
      const finalLuma = skipLuma ? "" : lumaUrl.trim();
      const res = await createLandscape({
        data: {
          source: target.source,
          id: target.id,
          name: lumaName.trim() || target.name,
          purpose: purpose.trim(),
          approach: approach.trim(),
          intention: intention.trim(),
          ...(startIso ? { start: startIso } : target.start ? { start: target.start } : {}),
          ...(endIso ? { end: endIso } : target.end ? { end: target.end } : {}),
          ...(lumaLocation.trim() ? { location: lumaLocation.trim() } : target.location ? { location: target.location } : {}),
          ...(finalLuma ? { luma_url: finalLuma } : {}),
          sectors: target.sectors,
          portcos: target.portcos,
          ...(categories.length > 0 ? { categories } : {}),
        },
      });
      if (!res.ok) {
        setError(res.error);
        toast.error(res.error);
        return;
      }
      setResult(res);
      toast.success(res.created ? "Draft landscape created" : "Landscape updated");
      onCompleted?.({ url: res.url, lumaUrl: res.lumaUrl, slug: res.slug, created: res.created });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not create landscape";
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  }

  function goNext() {
    setError("");
    if (step === "purpose") {
      if (!purpose.trim()) return void setError("Add a short purpose before continuing.");
      setStep("landscape");
      return;
    }
    if (step === "landscape") {
      setStep("luma");
      return;
    }
    if (step === "luma") {
      const needsLuma = isEvent || !skipLuma;
      if (needsLuma && !lumaUrl.trim()) {
        return void setError(
          isEvent
            ? "Create a Luma event or paste an existing Luma URL before continuing."
            : "Create a Luma event, paste a Luma URL, or toggle Skip Luma.",
        );
      }
      if (lumaUrl.trim() && !/^https?:\/\//i.test(lumaUrl.trim())) {
        return void setError("Luma URL must start with https://");
      }
      setStep("create");
    }
  }

  function goBack() {
    setError("");
    if (step === "landscape") setStep("purpose");
    else if (step === "luma") setStep("landscape");
    else if (step === "create") setStep("luma");
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <Globe className="h-4 w-4 text-primary shrink-0" />
            <span className="truncate">
              {target.existing ? "Update landscape" : "Create landscape"} — {target.name}
            </span>
          </DialogTitle>
          <DialogDescription>
            {target.existing
              ? "Updates purpose, dates, Luma link, and attendee access without changing boxes the team has curated."
              : "Draft the brief with V.I.C., set up Luma registration, and create a draft landscape in DTC Landscapes."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5 border-b border-border pb-3">
          {STEPS.map((s) => {
            const active = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                disabled={!!result}
                onClick={() => !result && setStep(s.id)}
                className={`rounded-full border px-2.5 py-0.5 text-xs transition ${
                  active
                    ? "border-primary bg-primary/10 text-primary font-semibold"
                    : "border-border text-muted-foreground hover:bg-muted/50"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>

        <div className="flex-1 overflow-y-auto py-2 space-y-4 min-h-[260px]">
          {error && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {step === "purpose" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  V.I.C. drafts these from the {isEvent ? "event" : "campaign"} record. Edit them as needed.
                </p>
                <Button size="sm" variant="outline" className="h-7 text-xs shrink-0" disabled={draftingPurpose} onClick={() => void handleRedraftPurpose()}>
                  {draftingPurpose ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
                  {draftingPurpose ? "Drafting…" : "Re-draft with V.I.C."}
                </Button>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Purpose (1–2 sentences)</Label>
                <Textarea
                  rows={3}
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="Why we are bringing this group together…"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Intention (main goal)</Label>
                <Textarea
                  rows={2}
                  value={intention}
                  onChange={(e) => setIntention(e.target.value)}
                  placeholder="Primary outcome for DTC and attendees…"
                  className="text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Approach</Label>
                <Textarea
                  rows={2}
                  value={approach}
                  onChange={(e) => setApproach(e.target.value)}
                  placeholder="Format, flow, and how companies are featured…"
                  className="text-xs"
                />
              </div>
            </div>
          )}

          {step === "landscape" && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold">Portfolio companies to place ({target.portcos.length})</Label>
                  <span className="text-[11px] text-muted-foreground">
                    {loadingCtx ? "Checking attendees…" : `${attendeeCount} attendee email${attendeeCount === 1 ? "" : "s"} linked`}
                  </span>
                </div>
                {target.portcos.length === 0 ? (
                  <p className="text-xs text-muted-foreground rounded-md border border-dashed border-border p-3">
                    No PortCos are tagged on this {isEvent ? "event" : "campaign"} yet. You can still create the landscape and place companies in the DTC Landscapes Builder.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5 rounded-md border border-border bg-muted/20 p-2.5 max-h-40 overflow-y-auto">
                    {(portcoDetails.length ? portcoDetails : target.portcos.map((name) => ({ name, domain: "", sector: "" }))).map((p) => (
                      <Badge key={p.name} variant="secondary" className="text-xs font-normal">
                        {p.name}
                        {p.domain && <span className="ml-1 text-[10px] text-muted-foreground">· {p.domain}</span>}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-md border border-border p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-foreground">Category layout (optional)</p>
                    <p className="text-[11px] text-muted-foreground">
                      Leave blank to let DTC Landscapes draft categories, or ask V.I.C. to suggest them now.
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    {categories.length > 0 && (
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setCategories([])}>
                        Let Landscapes draft
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs"
                      disabled={suggestingCats || target.portcos.length === 0}
                      onClick={() => void handleSuggestCategories()}
                    >
                      {suggestingCats ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1" />}
                      {suggestingCats ? "Suggesting…" : "Suggest categories with V.I.C."}
                    </Button>
                  </div>
                </div>

                {categories.length > 0 && (
                  <div className="space-y-2 pt-2">
                    {categories.map((cat, idx) => (
                      <div key={idx} className="rounded-md border border-border bg-background p-2.5 space-y-1.5">
                        <div className="flex items-center gap-2">
                          <Input
                            value={cat.name}
                            onChange={(e) =>
                              setCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, name: e.target.value } : c)))
                            }
                            className="h-7 text-xs font-medium"
                          />
                          <span className="text-[10px] text-muted-foreground shrink-0">
                            R{cat.row} C{cat.column} · span {cat.span}
                          </span>
                          <Button
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-muted-foreground hover:text-destructive shrink-0"
                            aria-label={`Remove ${cat.name}`}
                            onClick={() => setCategories((prev) => prev.filter((_, i) => i !== idx))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                        <Input
                          value={cat.description}
                          onChange={(e) =>
                            setCategories((prev) => prev.map((c, i) => (i === idx ? { ...c, description: e.target.value } : c)))
                          }
                          placeholder="Category description"
                          className="h-7 text-xs"
                        />
                        <div className="flex flex-wrap gap-1">
                          {cat.companies.map((co) => (
                            <Badge key={co} variant="outline" className="text-[10px]">{co}</Badge>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {step === "luma" && (
            <div className="space-y-3">
              {!isEvent && (
                <label className="flex items-center justify-between rounded-md border border-border bg-muted/20 px-3 py-2 text-xs">
                  <span>Skip Luma registration page for this campaign</span>
                  <Switch checked={skipLuma} onCheckedChange={setSkipLuma} />
                </label>
              )}

              {!skipLuma && (
                <>
                  {!lumaConfigured && (
                    <div className="rounded-md border border-border bg-muted/40 p-2.5 text-xs text-foreground">
                      <strong>LUMA_API_KEY</strong> is not set in project secrets yet. Add your Luma Plus API key to create events directly, or paste an existing Luma URL below.
                    </div>
                  )}

                  {lumaUrl && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
                      <span className="truncate font-medium text-foreground">Luma link ready: {lumaUrl}</span>
                      <a href={lumaUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline shrink-0">
                        Open <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  )}

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">Event name</Label>
                      <Input value={lumaName} onChange={(e) => setLumaName(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Start</Label>
                      <Input type="datetime-local" value={startLocal} onChange={(e) => setStartLocal(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">End</Label>
                      <Input type="datetime-local" value={endLocal} onChange={(e) => setEndLocal(e.target.value)} className="h-8 text-xs" />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Timezone (IANA)</Label>
                      <Select value={timezone} onValueChange={setTimezone}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {COMMON_TIMEZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-xs">Visibility</Label>
                      <Select value={visibility} onValueChange={(v) => setVisibility(v as "public" | "private")}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="private">Private</SelectItem>
                          <SelectItem value="public">Public</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Location</Label>
                        <div className="flex gap-1">
                          <Button type="button" size="sm" variant={locationType === "venue" ? "secondary" : "ghost"} className="h-6 px-2 text-[11px]" onClick={() => setLocationType("venue")}>
                            Venue address
                          </Button>
                          <Button type="button" size="sm" variant={locationType === "online" ? "secondary" : "ghost"} className="h-6 px-2 text-[11px]" onClick={() => setLocationType("online")}>
                            Online URL
                          </Button>
                        </div>
                      </div>
                      <Input
                        value={lumaLocation}
                        onChange={(e) => setLumaLocation(e.target.value)}
                        placeholder={locationType === "online" ? "https://zoom.us/j/..." : "Venue name, street, city"}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <div className="flex items-center justify-between">
                        <Label className="text-xs">Description (Markdown)</Label>
                        {descriptionTouched && (
                          <button
                            type="button"
                            className="text-[11px] text-primary underline"
                            onClick={() => {
                              setDescriptionTouched(false);
                              setLumaDescription(buildLumaDescription({ purpose, intention, approach }));
                            }}
                          >
                            Rebuild from Purpose
                          </button>
                        )}
                      </div>
                      <Textarea
                        rows={4}
                        value={lumaDescription}
                        onChange={(e) => {
                          setDescriptionTouched(true);
                          setLumaDescription(e.target.value);
                        }}
                        className="text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1 sm:col-span-2">
                      <Label className="text-xs">Cover image URL (optional)</Label>
                      <Input
                        type="url"
                        value={coverUrl}
                        onChange={(e) => setCoverUrl(e.target.value)}
                        placeholder="https://images.lumacdn.com/..."
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      disabled={creatingLuma || !lumaConfigured}
                      onClick={() => void handleCreateLuma()}
                    >
                      {creatingLuma ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Calendar className="h-3.5 w-3.5 mr-1.5" />}
                      {creatingLuma ? "Creating on Luma…" : lumaUrl ? "Create new Luma event" : "Create on Luma"}
                    </Button>
                    <Input
                      type="url"
                      value={lumaUrl}
                      onChange={(e) => setLumaUrl(e.target.value)}
                      placeholder="Or paste existing Luma URL (https://lu.ma/...)"
                      className="h-8 text-xs flex-1 min-w-[200px]"
                    />
                  </div>
                </>
              )}
            </div>
          )}

          {step === "create" && !result && (
            <div className="space-y-3">
              {!secretConfigured && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
                  LANDSCAPES_SYNC_SECRET is not configured on the server.
                </div>
              )}
              <div className="rounded-md border border-border bg-muted/20 p-3 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Record</span>
                  <span className="font-medium text-right">{lumaName || target.name} ({target.source})</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Portfolio companies</span>
                  <span className="font-medium">{target.portcos.length}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Attendee emails synced</span>
                  <span className="font-medium">{attendeeCount}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Categories</span>
                  <span className="font-medium">
                    {categories.length > 0 ? `${categories.length} V.I.C. categories` : "Drafted by DTC Landscapes"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Luma URL</span>
                  <span className="font-medium truncate max-w-[300px]">{skipLuma ? "Skipped" : lumaUrl || "None"}</span>
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                New landscapes start as <strong>Draft</strong> in DTC Landscapes so the team can review and publish them in the Builder.
              </p>
            </div>
          )}

          {result && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-md border border-primary/30 bg-primary/5 p-3 text-xs">
                <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-foreground">
                    {result.created ? "Draft landscape created" : "Landscape updated"}
                  </p>
                  <p className="text-muted-foreground">
                    Placed {result.portcoCount} PortCo{result.portcoCount === 1 ? "" : "s"} and synced {result.attendeeCount} attendee email{result.attendeeCount === 1 ? "" : "s"}. New landscapes start as Draft — publish in the DTC Landscapes Builder.
                  </p>
                </div>
              </div>
              <LandscapeQrCode url={result.url} title={target.name} />
              {result.lumaUrl && (
                <p className="text-xs text-muted-foreground">
                  Luma URL saved to CRM:{" "}
                  <a href={result.lumaUrl} target="_blank" rel="noreferrer" className="text-primary underline break-all">
                    {result.lumaUrl}
                  </a>
                </p>
              )}
              {result.crmSaveWarning && (
                <p className="text-xs text-destructive">{result.crmSaveWarning}</p>
              )}
              {result.warnings.length > 0 && (
                <div className="rounded-md border border-border bg-muted/40 p-2.5 text-xs space-y-1">
                  <p className="font-medium">Notes from DTC Landscapes:</p>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {result.warnings.map((w, i) => <li key={i}>{w}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="border-t border-border pt-3 flex items-center justify-between gap-2 sm:justify-between">
          {result ? (
            <Button className="ml-auto" onClick={() => onOpenChange(false)}>Done</Button>
          ) : (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={step === "purpose" || submitting}
                onClick={goBack}
              >
                <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Back
              </Button>
              {step !== "create" ? (
                <Button type="button" size="sm" onClick={goNext}>
                  Next <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              ) : (
                <Button type="button" size="sm" disabled={submitting || !secretConfigured} onClick={() => void handleCreateLandscape()}>
                  {submitting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Globe className="h-3.5 w-3.5 mr-1.5" />}
                  {submitting ? "Sending to Landscapes…" : target.existing ? "Update landscape" : "Create landscape"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}