import { useEffect, useMemo, useState } from "react";
import { canonicalOwnerName, TEAM_OWNER_NAMES } from "@/lib/user-ownership";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Linkedin,
  Loader2,
  Mail,
  Megaphone,
  Paperclip,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AppendPortcoListButton } from "@/components/actions/AppendPortcoListButton";
import { appendPortcoList } from "@/lib/portco-list";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialogAction,
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EventPicker, loadEvents } from "@/components/events/EventPicker";
import { PortcoTagPicker } from "@/components/crm/PortcoTagPicker";
import { PortfolioDetail } from "@/components/portfolio/PortfolioDetail";
import { useAuth } from "@/lib/auth-context";
import { CampaignList, CampaignTypeBadge } from "@/components/campaigns/CampaignList";
import { CampaignResults } from "@/components/campaigns/CampaignResults";
import { EventLandscapeWizard, type EventLandscapeWizardTarget } from "@/components/landscapes/EventLandscapeWizard";
import { fetchEventLandscapesFn } from "@/utils/event-landscape.functions";
import { NameListControls, NameListEmpty } from "@/components/campaigns/NameListControls";
import { PeopleTable } from "@/components/campaigns/PeopleTable";
import { PortcoAudience } from "@/components/campaigns/PortcoAudience";
import { NetworkAudience } from "@/components/campaigns/NetworkAudience";
import { clearPreload, readPreload } from "@/lib/campaign-preload";
import {
  CAMPAIGN_PURPOSES,
  CAMPAIGN_SEND_MODES,
  CAMPAIGN_TEAM,
  campaignEmailBatches,
  joinAddresses,
  unfilledPlaceholders,
  fillTemplate,
  followUpDueDate,
  mailtoLink,
  mergeCandidates,
  parseCandidateCsv,
  personKeyOf,
  type CampaignChannel,
  type CampaignEmailBatch,
  type CampaignSendMode,
  type CampaignMember,
  type CampaignRecord,
  type CandidatePerson,
  type FollowUpUnit,
  summarizeMembers,
  searchPeople,
  sortPeopleByName,
  type NameSort,
  addToDiscoverySelection,
  discoveryKeyOf,
  toggleDiscoverySelection,
} from "@/lib/campaigns";
import { fetchContacts, fetchTargets, fetchPortfolioCompanies } from "@/utils/sheets.functions";
import { findProspects } from "@/utils/prospects.functions";
import { metroLabel } from "@/lib/metro-areas";
import {
  addCampaignMembers,
  draftCampaignTemplate,
  fetchCampaignMembers,
  fetchCampaigns,
  deleteCampaignFn,
  finishCampaign,
  logCampaignSend,
  logCampaignSends,
  personalizeCampaignMessages,
  saveCampaignFn,
  saveMemberDrafts,
  setCampaignFollowUps,
  uploadCampaignAttachment,
} from "@/utils/campaigns.functions";

export const Route = createFileRoute("/campaigns")({
  head: () => ({
    meta: [
      { title: "Campaign Manager — VenturePulse" },
      {
        name: "description",
        content: "Build outreach campaigns from your network and prospects, draft with AI, and track sends and follow-ups.",
      },
      { property: "og:title", content: "Campaign Manager — VenturePulse" },
      {
        property: "og:description",
        content: "Build outreach campaigns from your network and prospects, draft with AI, and track sends and follow-ups.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (s: Record<string, unknown>): { event?: string; purpose?: string; campaign?: string; preload?: string } => ({
    campaign: typeof s.campaign === "string" ? s.campaign : undefined,
    preload: typeof s.preload === "string" ? s.preload : undefined,
    event: typeof s.event === "string" ? s.event : undefined,
    purpose: typeof s.purpose === "string" ? s.purpose : undefined,
  }),
  component: CampaignBuilderPage,
});

type Step = "start" | "build" | "confirm" | "decide" | "message" | "send" | "results";
type Selection = { id?: string; legacy?: string; n: number };
const STEPS: { id: Step; label: string }[] = [
  { id: "start", label: "Campaign" },
  { id: "build", label: "Build list" },
  { id: "confirm", label: "Confirm list" },
  { id: "message", label: "Message" },
  { id: "send", label: "Send & follow up" },
  { id: "results", label: "Results" },
];
const NEW = "__new__";

interface Draft {
  subject: string;
  body: string;
  linkedin: string;
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Label className="text-[10px] uppercase tracking-wider font-semibold text-muted-foreground mb-1 block">
      {children}
    </Label>
  );
}

function CampaignBuilderPage() {
  const { email: userEmail } = useAuth();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>("start");
  const [campaign, setCampaign] = useState<CampaignRecord | null>(null);
  const [staged, setStaged] = useState<CandidatePerson[]>([]);

  const campaignsQ = useQuery({ queryKey: ["campaigns"], queryFn: () => fetchCampaigns(), staleTime: 30_000 });
  const membersQ = useQuery({
    queryKey: ["campaign-members", campaign?.id],
    queryFn: () => fetchCampaignMembers({ data: { campaignId: campaign!.id } }),
    enabled: !!campaign?.id,
  });
  const members = membersQ.data || [];
  const memberKeys = useMemo(() => new Set(members.map((m) => m.personKey)), [members]);

  const refreshMembers = async () => {
    await qc.invalidateQueries({ queryKey: ["campaign-members", campaign?.id] });
    await qc.invalidateQueries({ queryKey: ["campaigns"] });
  };

  // Campaign labels already on Network / Prospecting records but not yet builder campaigns.
  const contactsQ = useQuery({ queryKey: ["campaign-contacts"], queryFn: () => fetchContacts(), staleTime: 60_000 });
  const targetsQ = useQuery({ queryKey: ["campaign-targets"], queryFn: () => fetchTargets(), staleTime: 60_000 });
  const allCampaigns = campaignsQ.data?.campaigns || [];
  const fetchLandscapes = useServerFn(fetchEventLandscapesFn);
  const campaignIds = useMemo(() => allCampaigns.map((c) => c.id), [allCampaigns]);
  const campaignLandscapesQ = useQuery({
    queryKey: ["campaign-landscapes", campaignIds.join(",")],
    queryFn: () => fetchLandscapes({ data: { source: "campaign", ids: campaignIds } }),
    enabled: campaignIds.length > 0,
    staleTime: 60_000,
  });
  const campaignLandscapes = campaignLandscapesQ.data?.landscapes ?? {};
  const [landscapeTarget, setLandscapeTarget] = useState<EventLandscapeWizardTarget | null>(null);
  const openCampaignLandscapeWizard = (c: CampaignRecord) => {
    setLandscapeTarget({
      source: "campaign",
      id: c.id,
      name: c.name,
      sectors: [],
      portcos: c.portcos,
      notes: [c.templateSubject, c.templateBody, c.events.length ? `Events: ${c.events.join(", ")}` : ""].filter(Boolean).join("\n\n"),
      campaignPurpose: c.purpose,
      lumaUrl: c.lumaUrl || campaignLandscapes[c.id]?.luma_url || "",
      existing: campaignLandscapes[c.id] ?? null,
    });
  };
  const legacyLabels = useMemo(() => {
    const builderNames = new Set(allCampaigns.map((c) => c.name.trim().toLowerCase()));
    const counts = new Map<string, number>();
    const add = (v?: string) => {
      const n = (v || "").trim();
      if (!n || builderNames.has(n.toLowerCase())) return;
      counts.set(n, (counts.get(n) || 0) + 1);
    };
    (contactsQ.data || []).forEach((c) => add((c as ContactLike).campaign));
    (targetsQ.data || []).forEach((t) => add((t as TargetLike).campaign));
    return [...counts.entries()].map(([n, count]) => ({ name: n, count })).sort((x, y) => x.name.localeCompare(y.name));
  }, [contactsQ.data, targetsQ.data, allCampaigns]);

  const [selection, setSelection] = useState<Selection>({ n: 0 });
  const selectedKey = selection.legacy ? `legacy:${selection.legacy}` : campaign?.id || selection.id || "";
  const activeCampaign = campaign ?? (selection.id ? allCampaigns.find((c) => c.id === selection.id) ?? null : null);
  const activeLandscapeUrl = activeCampaign
    ? campaignLandscapes[activeCampaign.id]?.url || activeCampaign.landscapeUrl || ""
    : "";
  const me = canonicalOwnerName(userEmail || "");
  const ownsCampaign = (c: CampaignRecord) =>
    (!!c.owner && canonicalOwnerName(c.owner) === me) || (!!c.createdBy && canonicalOwnerName(c.createdBy) === me);
  const selectCampaign = (c: CampaignRecord) => {
    setStaged([]);
    setSelection((s) => ({ id: c.id, n: s.n + 1 }));
    // Sent campaigns open straight into Results for the owner; closed ones show final results.
    if (c.status === "closed" || ((c.status === "actioning" || c.status === "done") && ownsCampaign(c))) {
      setCampaign(c);
      setStep("results");
    } else {
      setCampaign(null);
      setStep("start");
    }
  };
  // Any saved campaign can step back — edit details, add people, re-send — even once actioning.
  const sent = !!campaign && campaign.status !== "draft" && campaign.status !== "saved";
  const closed = !!campaign && campaign.status === "closed";
  const canJumpTo = (id: Step) => {
    if (!campaign) return false;
    if (id === "start" || id === "build") return !closed || id === "start";
    if (id === "confirm") return !closed && staged.length > 0;
    if (id === "message" || id === "send") return !closed && members.length > 0;
    if (id === "results") return sent;
    return false;
  };
  const jumpTo = (id: Step) => {
    if (id === "start" && campaign) setSelection((s) => ({ id: campaign.id, n: s.n + 1 }));
    setStep(id);
  };
  const resetToNew = () => {
    setCampaign(null);
    setStaged([]);
    setSelection((s) => ({ n: s.n + 1 }));
    setStep("start");
  };

  return (
    <div className="w-full min-w-0 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h1 className="flex flex-wrap items-center gap-2 text-lg font-bold text-foreground">
          <Megaphone className="h-5 w-5 text-primary" />
          Campaign Manager
          {activeCampaign && <span className="text-muted-foreground font-normal">· {activeCampaign.name}</span>}
          {activeCampaign && <CampaignTypeBadge purpose={activeCampaign.purpose} />}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {activeCampaign && (
            activeLandscapeUrl ? (
              <>
                <Button size="sm" asChild>
                  <a href={activeLandscapeUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3.5 w-3.5 mr-1.5" /> Open landscape
                  </a>
                </Button>
                <Button variant="outline" size="sm" onClick={() => openCampaignLandscapeWizard(activeCampaign)}>
                  Update landscape
                </Button>
              </>
            ) : (
              <Button size="sm" variant="outline" onClick={() => openCampaignLandscapeWizard(activeCampaign)}>
                <Globe className="h-3.5 w-3.5 mr-1.5" /> Create landscape
              </Button>
            )
          )}
          {campaign && (
            <Button variant="ghost" size="sm" onClick={resetToNew}>
              Start over
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-5 md:grid-cols-[300px_minmax(0,1fr)] items-start">
        <CampaignList
          campaigns={allCampaigns}
          legacy={legacyLabels}
          loading={campaignsQ.isLoading}
          userEmail={userEmail || ""}
          selectedKey={selectedKey}
          landscapes={campaignLandscapes}
          onOpenLandscapeWizard={openCampaignLandscapeWizard}
          onSelect={selectCampaign}
          onSelectLegacy={(name) => {
            setCampaign(null);
            setStaged([]);
            setSelection((s) => ({ legacy: name, n: s.n + 1 }));
            setStep("start");
          }}
          onNew={resetToNew}
        />
        <div className="min-w-0">
      <div className="flex flex-wrap gap-2 mb-5">
        {STEPS.map((s, i) => {
          const active = s.id === step || (step === "decide" && s.id === "confirm");
          const canJump = !active && canJumpTo(s.id);
          const label = s.id === "build" && sent ? "Add more people" : s.id === "start" && campaign ? "Edit campaign" : s.label;
          return (
            <button
              type="button"
              key={s.id}
              disabled={!canJump}
              onClick={() => canJump && jumpTo(s.id)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
                active ? "border-primary bg-primary/10 text-primary font-semibold" : "border-border text-muted-foreground"
              } ${canJump && !active ? "hover:bg-muted/50" : ""}`}
            >
              <span>{i + 1}</span>
              {label}
            </button>
          );
        })}
      </div>

      {step === "start" && (
        <StartStep
          campaigns={allCampaigns}
          userEmail={userEmail || ""}
          selection={selection}
          onReady={(c, next, prefill) => {
            setCampaign(c);
            setStaged(prefill || []);
            void qc.invalidateQueries({ queryKey: ["campaigns"] });
            setStep(next);
          }}
        />
      )}
      {step === "build" && campaign && (
        <BuildStep
          key={campaign.id}
          campaign={campaign}
          staged={staged}
          memberKeys={memberKeys}
          userEmail={userEmail || ""}
          onStaged={setStaged}
          onCampaign={setCampaign}
          onBack={() => setStep("start")}
          onNext={() => setStep("confirm")}
        />
      )}
      {step === "confirm" && campaign && (
        <ConfirmStep
          key={campaign.id}
          campaign={campaign}
          staged={staged}
          members={members}
          onStaged={setStaged}
          userEmail={userEmail || ""}
          onBack={() => setStep("build")}
          onSaved={async () => {
            setStaged([]);
            await refreshMembers();
            setStep("decide");
          }}
        />
      )}
      {step === "decide" && campaign && (
        <div className="rounded-lg border border-border bg-card p-6 text-center space-y-4">
          <p className="text-sm text-foreground">
            The list for <b>{campaign.name}</b> is saved ({members.length} people).
          </p>
          <div className="flex justify-center gap-3">
            <Button variant="outline" onClick={() => setStep("build")}>
              <Plus className="h-4 w-4 mr-1" /> Add more people
            </Button>
            {sent && (
              <Button variant="outline" onClick={() => setStep("results")}>
                Back to results
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                toast.success("Saved. Open it from the campaign list any time.");
                setCampaign(null);
                setStep("start");
              }}
            >
              Save and action later
            </Button>
            <Button onClick={() => setStep("message")}>
              Action now <ArrowRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </div>
      )}
      {(step === "message" || step === "send") && campaign && (
        <ActionSteps
          key={campaign.id}
          step={step}
          campaign={campaign}
          members={members}
          loadingMembers={membersQ.isLoading}
          userEmail={userEmail || ""}
          onCampaign={setCampaign}
          onStep={setStep}
          onMembersChanged={refreshMembers}
          onDone={() => {
            setCampaign((c) => (c ? { ...c, status: "actioning" } : c));
            setStep("results");
            void qc.invalidateQueries({ queryKey: ["campaigns"] });
          }}
        />
      )}
      {step === "results" && campaign && (
        <CampaignResults
          key={campaign.id}
          campaign={campaign}
          members={members}
          loadingMembers={membersQ.isLoading}
          userEmail={userEmail || ""}
          onCampaign={setCampaign}
          onClosed={resetToNew}
        />
      )}
        </div>
      </div>
      <EventLandscapeWizard
        open={!!landscapeTarget}
        onOpenChange={(o) => { if (!o) setLandscapeTarget(null); }}
        target={landscapeTarget}
        onCompleted={(res) => {
          if (campaign && landscapeTarget?.id === campaign.id) {
            setCampaign((c) => (c ? { ...c, landscapeUrl: res.url, ...(res.lumaUrl ? { lumaUrl: res.lumaUrl } : {}) } : c));
          }
          void qc.invalidateQueries({ queryKey: ["campaign-landscapes"] });
          void qc.invalidateQueries({ queryKey: ["campaigns"] });
        }}
      />
    </div>
  );
}


// ── Step 1 ────────────────────────────────────────────────────

function StartStep({
  campaigns,
  userEmail,
  selection,
  onReady,
}: {
  campaigns: CampaignRecord[];
  userEmail: string;
  selection: Selection;
  onReady: (c: CampaignRecord, next: Step, prefill?: CandidatePerson[]) => void;
}) {
  const save = useServerFn(saveCampaignFn);
  const addMembers = useServerFn(addCampaignMembers);
  const qc = useQueryClient();
  const contactsQ = useQuery({ queryKey: ["campaign-contacts"], queryFn: () => fetchContacts(), staleTime: 60_000 });
  const targetsQ = useQuery({ queryKey: ["campaign-targets"], queryFn: () => fetchTargets(), staleTime: 60_000 });
  const portfolioQ = useQuery({ queryKey: ["campaign-portcos"], queryFn: () => fetchPortfolioCompanies() });
  const portcoNames = useMemo(
    () => Array.from(new Set((portfolioQ.data || []).map((p) => p.name))).sort(),
    [portfolioQ.data],
  );
  const [choice, setChoice] = useState<string>(NEW);
  const [name, setName] = useState("");
  const [autoName, setAutoName] = useState("");
  const [legacy, setLegacy] = useState("");
  const [purpose, setPurpose] = useState("");
  const [eventName, setEventName] = useState("");
  const [portcos, setPortcos] = useState<string[]>([]);
  const [owner, setOwner] = useState("");
  const [busy, setBusy] = useState(false);
  const [openPortco, setOpenPortco] = useState("");

  const existing = campaigns.find((c) => c.id === choice) || null;
  // Id of a campaign just created with "Save for later", until the list refresh includes it.
  const [savedId, setSavedId] = useState("");
  // People picked on the Network page ("Add to campaign" → New); added once this campaign is named and saved.
  const preloadSearch = Route.useSearch().preload;
  const [preloaded, setPreloaded] = useState<CandidatePerson[]>([]);
  const discardPreload = () => {
    clearPreload();
    setPreloaded([]);
  };
  const pick = (id: string) => {
    const next = id || NEW;
    setChoice(next);
    setSavedId("");
    setLegacy("");
    setAutoName("");
    const c = campaigns.find((x) => x.id === next);
    setName(c?.name || "");
    setPurpose(c?.purpose || "");
    setEventName(c?.events[0] || "");
    setPortcos(c?.portcos || []);
    setOwner(c?.owner || "");
  };

  const legacyPeople = useMemo(
    () => (legacy ? labelPeople(legacy, contactsQ.data || [], targetsQ.data || []) : null),
    [legacy, contactsQ.data, targetsQ.data],
  );

  const pickLegacy = (label: string) => {
    pick(NEW);
    setLegacy(label);
    setName(label);
    setPurpose((p) => p || "General outreach");
  };

  // The left-hand list drives which campaign this step shows.
  useEffect(() => {
    if (selection.legacy) pickLegacy(selection.legacy);
    else pick(selection.id || NEW);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection.n]);
  // Runs after the list-driven pick above so its default reason isn't reset.
  useEffect(() => {
    if (!preloadSearch) return;
    const people = readPreload();
    setPreloaded(people);
    if (people.length) setPurpose((p) => p || "Network outreach");
  }, [preloadSearch]);

  const nameTaken = campaigns.some(
    (c) => c.id !== existing?.id && c.name.trim().toLowerCase() === name.trim().toLowerCase(),
  );
  const existingSent = !!existing && existing.status !== "draft" && existing.status !== "saved";

  const attendees = useMemo(
    () => (eventName ? eventAttendees(eventName, contactsQ.data || [], targetsQ.data || []) : null),
    [eventName, contactsQ.data, targetsQ.data],
  );
  const pickEvent = (ev: string) => {
    setEventName(ev);
    if (!ev) return;
    // New campaigns get "<Event> - Follow-up" unless the name was typed by hand.
    if (choice === NEW && !legacy && (!name.trim() || name === autoName)) {
      const auto = /follow/i.test(purpose) || !purpose ? `${ev} - Follow-up` : ev;
      setName(auto);
      setAutoName(auto);
    }
    const a = eventAttendees(ev, contactsQ.data || [], targetsQ.data || []);
    if (a.portcos.length) setPortcos((cur) => Array.from(new Set([...cur, ...a.portcos])));
  };

  // Arriving from a PortCo panel link: open that campaign in Current Campaigns.
  const linkSearch = Route.useSearch();
  const [linked, setLinked] = useState(false);
  useEffect(() => {
    if (linked || !linkSearch.campaign || !campaigns.some((c) => c.id === linkSearch.campaign)) return;
    setLinked(true);
    pick(linkSearch.campaign);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, linkSearch.campaign, campaigns]);

  // Arriving from an event ("Build campaign" on Events): preset purpose + event once people load.
  const search = Route.useSearch();
  const [seeded, setSeeded] = useState(false);
  useEffect(() => {
    if (seeded || !search.event || contactsQ.isLoading || targetsQ.isLoading) return;
    setSeeded(true);
    const pur = search.purpose && (CAMPAIGN_PURPOSES as readonly string[]).includes(search.purpose) ? search.purpose : "Event outreach";
    setPurpose(pur);
    const ev = search.event;
    const auto = /follow/i.test(pur) ? `${ev} - Follow-up` : `${ev} - Outreach`;
    setName(auto);
    setAutoName(auto);
    setEventName(ev);
    const a = eventAttendees(ev, contactsQ.data || [], targetsQ.data || []);
    if (a.portcos.length) setPortcos((cur) => Array.from(new Set([...cur, ...a.portcos])));
  }, [seeded, search.event, search.purpose, contactsQ.isLoading, targetsQ.isLoading, contactsQ.data, targetsQ.data]);

  // Existing campaign: people already tagged (by campaign label or the campaign's event) who
  // aren't yet membership rows — they count as actuals and are added before actioning.
  const existingMembersQ = useQuery({
    queryKey: ["campaign-members", existing?.id],
    queryFn: () => fetchCampaignMembers({ data: { campaignId: existing!.id } }),
    enabled: !!existing,
  });
  const untaggedExtra = useMemo(() => {
    if (!existing) return [] as CandidatePerson[];
    const cs = contactsQ.data || [];
    const ts = targetsQ.data || [];
    const pool = [
      ...labelPeople(existing.name, cs, ts),
      ...existing.events.flatMap((ev) => eventAttendees(ev, cs, ts).people),
    ];
    const have = new Set((existingMembersQ.data || []).map((m) => m.personKey));
    return mergeCandidates([], pool).list.filter((p) => !have.has(personKeyOf(p)));
  }, [existing, contactsQ.data, targetsQ.data, existingMembersQ.data]);

  // Auto-fill PortCos from the event catalog and from tagged people's records (adds only).
  const eventsQ = useQuery({ queryKey: ["campaign-event-catalog"], queryFn: () => loadEvents(), staleTime: 60_000 });
  useEffect(() => {
    if (!eventName) return;
    const ev = (eventsQ.data || []).find((e) => e.name.trim().toLowerCase() === eventName.trim().toLowerCase());
    const fromPeople = eventAttendees(eventName, contactsQ.data || [], targetsQ.data || []).portcos;
    const extra = [...(ev?.portcos || []), ...fromPeople].filter(Boolean);
    if (extra.length) setPortcos((cur) => {
      const next = Array.from(new Set([...cur, ...extra]));
      return next.length === cur.length ? cur : next;
    });
  }, [eventName, eventsQ.data, contactsQ.data, targetsQ.data, choice]);

  const actionNow = async () => {
    if (existing && untaggedExtra.length) {
      setBusy(true);
      try {
        await addMembers({
          data: {
            campaignId: existing.id,
            campaignName: existing.name,
            people: untaggedExtra,
            event: existing.events[0] || "",
            portcos,
            prime: "",
            by: userEmail,
          },
        });
        await qc.invalidateQueries({ queryKey: ["campaign-members", existing.id] });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not add tagged people");
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    await go("message");
  };

  const go = async (next: Step, savedMsg?: string) => {
    setBusy(true);
    try {
      const res = await save({
        data: {
          id: existing?.id || savedId || undefined,
          name: name.trim(),
          purpose,
          events: eventName ? [eventName] : [],
          portcos,
          owner,
          by: userEmail,
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      const pre = [...(attendees?.people || []), ...(legacyPeople || [])];
      const prefill = next === "build" && pre.length ? mergeCandidates([], pre).list : undefined;
      let added = 0;
      if (!existing && !savedId && preloaded.length) {
        const r = await addMembers({
          data: { campaignId: res.campaign.id, campaignName: res.campaign.name, people: preloaded, event: eventName, portcos, prime: "", by: userEmail },
        });
        added = r.added;
        discardPreload();
        await qc.invalidateQueries({ queryKey: ["campaign-members", res.campaign.id] });
        toast.success(`${r.added} ${r.added === 1 ? "person" : "people"} from Network added to ${res.campaign.name}`);
      }
      if (savedMsg) toast.success(savedMsg);
      if (!existing) {
        // Now it's a saved campaign: keep editing it here instead of creating another.
        setSavedId(res.campaign.id);
        setChoice(res.campaign.id);
        setLegacy("");
      }
      onReady({ ...res.campaign, memberCount: existing?.memberCount ?? (added || undefined) }, next, prefill);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the campaign");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="rounded-lg border border-border bg-card p-5 space-y-4">
        {preloaded.length > 0 && !existing && (
          <div className="flex items-start justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-xs">
            <div>
              <p className="font-medium text-foreground">
                {preloaded.length} {preloaded.length === 1 ? "person" : "people"} from Network ready to add
              </p>
              <p className="mt-0.5 text-muted-foreground line-clamp-2">
                {preloaded.map((p) => p.name).join(", ")}. Name this campaign and save — they're added straight away.
              </p>
            </div>
            <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={discardPreload}>
              Discard
            </Button>
          </div>
        )}
        <div>
          <SectionLabel>Why are you building this campaign?</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {CAMPAIGN_PURPOSES.map((p) => (
              <Button
                key={p}
                type="button"
                size="sm"
                variant={purpose === p ? "default" : "outline"}
                onClick={() => setPurpose(p)}
              >
                {p}
              </Button>
            ))}
          </div>
        </div>

        {/event/i.test(purpose) && (
          <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <SectionLabel>Event</SectionLabel>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => pick(NEW)}>
                <Plus className="h-3 w-3 mr-1" /> New campaign
              </Button>
            </div>
            <EventPicker value={eventName} onChange={pickEvent} placeholder="Pick the event" />
            {attendees && (
              <div className="text-[11px] text-muted-foreground space-y-1">
                <p>
                  {contactsQ.isLoading || targetsQ.isLoading
                    ? "Counting people tagged to this event…"
                    : `${attendees.people.length} people tagged to this event (${attendees.network} Network, ${attendees.prospect} Prospecting). They'll be pre-loaded into the list.`}
                </p>
                {attendees.portcos.length > 0 && (
                  <p>Portfolio companies: {attendees.portcos.join(", ")}</p>
                )}
                {attendees.people.length > 0 && (
                  <p className="line-clamp-3">
                    {attendees.people.map((p) => p.name).join(", ")}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {choice && (
          <>
            <div>
              <SectionLabel>Campaign name</SectionLabel>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Q4 Security Dinner"
              />
              {existing && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  Editing an existing campaign — change its name, type, event, owner or companies, then <span className="font-medium">Save changes</span>.
                  People and results stay as they are.
                </p>
              )}
              {legacyPeople && (
                <p className="text-[11px] text-muted-foreground mt-1">
                  Existing label from Network/Prospecting · {legacyPeople.length} people will be pre-loaded. Their records stay unchanged.
                </p>
              )}
              {nameTaken && <p className="text-[11px] text-destructive mt-1">That name is already used by another campaign.</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {!/event/i.test(purpose) && (
                <div>
                  <SectionLabel>Event (optional)</SectionLabel>
                  <EventPicker value={eventName} onChange={pickEvent} placeholder="Tag an event" />
                </div>
              )}
              <div>
                <SectionLabel>Owner (optional)</SectionLabel>
                <Select value={owner || "none"} onValueChange={(v) => setOwner(v === "none" ? "" : v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No owner</SelectItem>
                    {CAMPAIGN_TEAM.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <SectionLabel>Portfolio companies {/portco/i.test(purpose) ? "" : "(optional)"}</SectionLabel>
              <PortcoTagPicker value={portcos} onChange={setPortcos} options={portcoNames} onOpen={setOpenPortco} />
              <PortfolioDetail
                company={(portfolioQ.data || []).find((p) => p.name === openPortco) ?? null}
                open={!!openPortco}
                onOpenChange={(o) => {
                  if (!o) setOpenPortco("");
                }}
                crmContacts={(contactsQ.data || []).filter((c) => (c.portcoTags || []).includes(openPortco))}
              />
            </div>

            {existing && (
              <CampaignOverview
                key={existing.id}
                campaign={existing}
                userEmail={userEmail}
                tagged={untaggedExtra}
                onDeleted={() => pick("")}
              />
            )}
            {!existing && legacy && legacyPeople && (
              <CampaignOverview
                key={`legacy:${legacy}`}
                labelOnly
                campaign={{
                  id: `legacy:${legacy}`, name: legacy, purpose, events: eventName ? [eventName] : [], portcos,
                  owner, channel: "email", templateSubject: "", templateBody: "", status: "draft",
                  created: "", updated: "", createdBy: "",
                }}
                userEmail={userEmail}
                tagged={legacyPeople}
                onDeleted={() => pick(NEW)}
              />
            )}

            <div className="flex justify-end gap-2 pt-2">
              {existing ? (
                <>
                  <Button
                    variant="outline"
                    disabled={busy || !name.trim() || !purpose || nameTaken}
                    onClick={() => void go(existingSent ? "results" : "start", "Campaign saved")}
                  >
                    Save changes
                  </Button>
                  {existing.status !== "closed" && (
                    <>
                      <Button variant="outline" disabled={busy || !name.trim() || nameTaken} onClick={() => void go("build")}>
                        <Plus className="h-4 w-4 mr-1" /> Add more people
                      </Button>
                      <Button
                        disabled={busy || nameTaken || !((existingMembersQ.data?.length ?? existing.memberCount ?? 0) + untaggedExtra.length)}
                        onClick={() => void actionNow()}
                      >
                        {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                        {existingSent ? "Message & send" : "Action it now"} <ArrowRight className="h-4 w-4 ml-1" />
                      </Button>
                    </>
                  )}
                </>
              ) : (
                <>
                  <Button
                    variant="outline"
                    disabled={busy || !name.trim() || !purpose || nameTaken}
                    onClick={() => void go("start", "Saved. Open it from the campaign list any time.")}
                  >
                    Save for later
                  </Button>
                  <Button disabled={busy || !name.trim() || !purpose || nameTaken} onClick={() => void go("build")}>
                    {busy && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                    Build the list <ArrowRight className="h-4 w-4 ml-1" />
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </div>

    </div>
  );
}

// ── Event attendees ────────────────────────────────────────

type ContactLike = {
  name: string; email?: string; title: string; company: string; linkedinUrl?: string; location?: string; address?: string;
  sector: string; urid?: string; eventsAttended?: string[]; eventsInvited?: string[]; campaignEvent?: string;
  portcoTags?: string[]; portCoIntros?: string[]; campaign?: string;
};
type TargetLike = {
  name: string; email: string; title: string; company: string; linkedinUrl: string; location?: string; sector: string;
  urid?: string; event?: string; portcoTags?: string[]; campaign?: string;
};

function eventAttendees(event: string, contacts: ContactLike[], targets: TargetLike[]) {
  const ev = event.trim().toLowerCase();
  const hit = (xs: (string | undefined)[]) => xs.some((x) => (x || "").trim().toLowerCase() === ev);
  const people: CandidatePerson[] = [];
  const portcos = new Set<string>();
  let network = 0;
  let prospect = 0;
  for (const c of contacts) {
    if (!hit([...(c.eventsAttended || []), ...(c.eventsInvited || []), c.campaignEvent])) continue;
    network++;
    (c.portcoTags || []).forEach((p) => p && portcos.add(p));
    people.push({
      name: c.name, email: (c.email || "").split(/[,;]/)[0].trim(), title: c.title, company: c.company,
      linkedin: c.linkedinUrl || "", location: c.location || c.address, sector: c.sector, origin: "network", urid: c.urid,
    });
  }
  for (const t of targets) {
    if (!hit([t.event])) continue;
    prospect++;
    (t.portcoTags || []).forEach((p) => p && portcos.add(p));
    people.push({
      name: t.name, email: t.email, title: t.title, company: t.company, linkedin: t.linkedinUrl,
      location: t.location, sector: t.sector, origin: "prospect", urid: t.urid,
    });
  }
  const merged = mergeCandidates([], people).list;
  return { people: merged, network, prospect, portcos: [...portcos].sort() };
}

/** People on Network/Prospecting carrying a legacy campaign label. */
function labelPeople(label: string, contacts: ContactLike[], targets: TargetLike[]): CandidatePerson[] {
  const l = label.trim().toLowerCase();
  const people: CandidatePerson[] = [];
  for (const c of contacts) {
    if ((c.campaign || "").trim().toLowerCase() !== l) continue;
    people.push({
      name: c.name, email: (c.email || "").split(/[,;]/)[0].trim(), title: c.title, company: c.company,
      linkedin: c.linkedinUrl || "", location: c.location || c.address, sector: c.sector, origin: "network", urid: c.urid,
    });
  }
  for (const t of targets) {
    if ((t.campaign || "").trim().toLowerCase() !== l) continue;
    people.push({
      name: t.name, email: t.email, title: t.title, company: t.company, linkedin: t.linkedinUrl,
      location: t.location, sector: t.sector, origin: "prospect", urid: t.urid,
    });
  }
  return mergeCandidates([], people).list;
}

// ── Campaign overview + delete ─────────────────────────────

function CampaignOverview({
  campaign,
  userEmail,
  tagged = [],
  onDeleted,
  labelOnly = false,
}: {
  campaign: CampaignRecord;
  userEmail: string;
  tagged?: CandidatePerson[];
  onDeleted: () => void;
  labelOnly?: boolean;
}) {
  const qc = useQueryClient();
  const del = useServerFn(deleteCampaignFn);
  const q = useQuery({
    queryKey: ["campaign-members", campaign.id],
    queryFn: () => fetchCampaignMembers({ data: { campaignId: campaign.id } }),
    enabled: !labelOnly,
  });
  // Tagged people not yet saved as members still count as actuals (saved on "Action it now").
  const members = [
    ...(q.data || []),
    ...tagged.map(
      (p) =>
        ({
          personKey: personKeyOf(p),
          name: p.name,
          email: p.email || "",
          title: p.title || "",
          company: p.company || "",
          kind: p.origin === "network" ? "network" : "prospect",
          campaignId: campaign.id,
          linkedin: p.linkedin || "",
          added: "",
          subject: "",
          body: "",
          sentDate: "",
          sentChannel: "",
          followUpOwner: "",
          followUpDue: "",
        }) satisfies CampaignMember,
    ),
  ];
  const s = summarizeMembers(members);
  const [search, setSearch] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [removeNew, setRemoveNew] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const shown = useMemo(
    () => sortPeopleByName(searchPeople(members, search), nameSort),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q.data, tagged, search, nameSort],
  );
  const fmt = (d: string) => (d ? d.slice(0, 10) : "—");

  const doDelete = async () => {
    setDeleting(true);
    try {
      const r = await del({ data: { id: campaign.id, removeNewProspects: removeNew, by: userEmail } });
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(
        `Deleted "${r.name}": ${r.members} people untagged${r.prospectsRemoved ? `, ${r.prospectsRemoved} new prospects removed` : ""}`,
      );
      setOpen(false);
      onDeleted();
      await qc.invalidateQueries({ queryKey: ["campaigns"] });
      await qc.invalidateQueries({ queryKey: ["person-campaigns"] });
      await qc.invalidateQueries({ queryKey: ["campaign-targets"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not delete campaign");
    } finally {
      setDeleting(false);
    }
  };

  const Stat = ({ label, value, sub }: { label: string; value: string | number; sub?: string }) => (
    <div className="rounded-md border border-border bg-muted/30 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="text-lg font-semibold text-foreground leading-tight">{value}</div>
      {sub && <div className="text-[10px] text-muted-foreground truncate">{sub}</div>}
    </div>
  );

  return (
    <div className="rounded-lg border border-border p-3 space-y-3">
      <div className="flex items-center justify-between">
        <SectionLabel>In this campaign</SectionLabel>
        <span className="text-[11px] text-muted-foreground">
          Created {fmt(campaign.created)}
          {campaign.createdBy ? ` by ${canonicalOwnerName(campaign.createdBy)}` : ""} · Updated {fmt(campaign.updated)}
        </span>
      </div>
      {q.isLoading ? (
        <p className="text-xs text-muted-foreground flex items-center gap-1">
          <Loader2 className="h-3 w-3 animate-spin" /> Loading people…
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label="People" value={s.total} sub={`${s.network} Network · ${s.prospect} Prospecting`} />
            <Stat label="Contacted" value={s.contacted} sub={s.total ? `${Math.round((s.contacted / s.total) * 100)}%` : ""} />
            <Stat label="Personalized" value={s.personalized} />
            <Stat
              label="Follow-ups"
              value={s.openFollowUps}
              sub={s.openFollowUps ? `Next ${s.nextFollowUp}${s.followUpOwners.length ? ` · ${s.followUpOwners.join(", ")}` : ""}` : ""}
            />
          </div>
          {members.length > 0 && (
            <>
              <NameListControls
                query={search}
                onQuery={setSearch}
                sort={nameSort}
                onSort={setNameSort}
                shown={shown.length}
                total={members.length}
                placeholder="Search people by name…"
                noun="people"
              />
              <div className="max-h-56 overflow-auto rounded-md border border-border">
                <table className="w-full text-xs">
                  <thead className="bg-muted/50 text-muted-foreground sticky top-0">
                    <tr>
                      <th className="text-left px-2 py-1.5 font-medium">Name</th>
                      <th className="text-left px-2 py-1.5 font-medium">Title</th>
                      <th className="text-left px-2 py-1.5 font-medium">Company</th>
                      <th className="text-left px-2 py-1.5 font-medium">From</th>
                      <th className="text-left px-2 py-1.5 font-medium">Contacted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((m) => (
                      <tr key={m.personKey} className="border-t border-border">
                        <td className="px-2 py-1.5 text-foreground">
                          {m.name || m.email}
                          {m.email && <div className="text-[10px] text-muted-foreground">{m.email}</div>}
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">{m.title || "—"}</td>
                        <td className="px-2 py-1.5 text-muted-foreground">{m.company || "—"}</td>
                        <td className="px-2 py-1.5">
                          <Badge variant="outline" className="text-[9px]">
                            {m.kind === "network" ? "Network" : "Prospecting"}
                          </Badge>
                        </td>
                        <td className="px-2 py-1.5 text-muted-foreground">
                          {m.sentDate ? `${fmt(m.sentDate)}${m.sentChannel ? ` · ${m.sentChannel}` : ""}` : "Not yet"}
                        </td>
                      </tr>
                    ))}
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-2 py-1">
                          <NameListEmpty query={search} onClear={() => setSearch("")} noun="people" />
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
      {labelOnly ? (
        <p className="text-[11px] text-muted-foreground">
          Older label from Network/Prospecting. It becomes a full campaign once you build or action it.
        </p>
      ) : (
      <div className="flex justify-start">
        <AlertDialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setConfirmDelete(false); setRemoveNew(false); } }}>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive">
              <Trash2 className="h-3.5 w-3.5 mr-1" /> Delete campaign
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete "{campaign.name}"?</AlertDialogTitle>
              <AlertDialogDescription>
                This removes the campaign and untags all {s.total} people. Their Network and Prospecting records,
                their other campaigns, and outreach already logged are kept.
                {s.openFollowUps > 0 && ` ${s.openFollowUps} follow-ups set by this campaign will stay; clear them on each card if needed.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <label className="flex items-start gap-2 text-xs">
              <Checkbox checked={removeNew} onCheckedChange={(v) => setRemoveNew(!!v)} />
              <span>Also remove prospects this campaign added new (from search or upload) that aren't in any other campaign and were never contacted.</span>
            </label>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
              <Button
                variant="destructive"
                disabled={deleting}
                onClick={() => {
                  if (!confirmDelete) {
                    setConfirmDelete(true);
                    return;
                  }
                  void doDelete();
                }}
              >
                {deleting && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
                {confirmDelete ? "Click again to confirm" : "Delete campaign"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      )}
    </div>
  );
}

// ── Step 2 ────────────────────────────────────────────────────

function BuildStep({
  campaign,
  staged,
  memberKeys,
  userEmail,
  onStaged,
  onCampaign,
  onBack,
  onNext,
}: {
  campaign: CampaignRecord;
  staged: CandidatePerson[];
  memberKeys: Set<string>;
  userEmail: string;
  onStaged: (s: CandidatePerson[]) => void;
  onCampaign: (c: CampaignRecord) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const save = useServerFn(saveCampaignFn);
  const [tab, setTab] = useState<"portcos" | "internal" | "external" | "upload">(
    campaign.portcos.length ? "portcos" : "internal",
  );
  const [tagging, setTagging] = useState(false);
  const skipKeys = useMemo(() => new Set([...memberKeys, ...staged.map((p) => personKeyOf(p))]), [memberKeys, staged]);
  const add = (incoming: CandidatePerson[]) => {
    const r = mergeCandidates(staged, incoming, memberKeys);
    onStaged(r.list);
    toast.success(`${r.added} added${r.skipped ? ` · ${r.skipped} already on the list` : ""}`);
  };
  // People from the PortCo picker are staged at once; the campaign is tagged with those companies.
  const addFromPortcos = async (people: CandidatePerson[], portcos: string[]) => {
    add(people);
    const have = new Set(campaign.portcos.map((p) => p.toLowerCase()));
    const extra = portcos.filter((p) => !have.has(p.toLowerCase()));
    if (!extra.length) return;
    setTagging(true);
    try {
      const res = await save({ data: { id: campaign.id, portcos: [...campaign.portcos, ...extra], by: userEmail } });
      if (!res.ok) toast.error(`People added, but tagging companies failed: ${res.error}`);
      else onCampaign(res.campaign);
    } catch (e) {
      toast.error(`People added, but tagging companies failed: ${e instanceof Error ? e.message : "try again"}`);
    } finally {
      setTagging(false);
    }
  };
  const counts = staged.reduce<Record<string, number>>((acc, p) => {
    acc[p.origin] = (acc[p.origin] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold text-foreground">{staged.length} people staged</span>
        {Object.entries(counts).map(([k, v]) => (
          <Badge key={k} variant="outline" className="capitalize">
            {v} {k}
          </Badge>
        ))}
        {memberKeys.size > 0 && <span className="text-muted-foreground">· {memberKeys.size} already in this campaign</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ["portcos", "Portfolio companies"],
            ["internal", "Network & Prospecting"],
            ["external", "Get more (Sumble / Apollo)"],
            ["upload", "Upload"],
          ] as const
        ).map(([id, label]) => (
          <Button key={id} size="sm" variant={tab === id ? "default" : "outline"} onClick={() => setTab(id)}>
            {label}
          </Button>
        ))}
      </div>

      <div className="rounded-lg border border-border bg-card p-4">
        {tab === "portcos" && <PortcoAudience campaign={campaign} busy={tagging} skipKeys={skipKeys} onAdd={(p, cos) => void addFromPortcos(p, cos)} />}
        {tab === "internal" && <NetworkAudience campaign={campaign} onAdd={add} />}
        {tab === "external" && <ExternalSearch onAdd={add} skipKeys={skipKeys} />}
        {tab === "upload" && <UploadPeople onAdd={add} />}
      </div>

      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Back
        </Button>
        <Button disabled={staged.length === 0} onClick={onNext}>
          Review list ({staged.length}) <ArrowRight className="h-4 w-4 ml-1" />
        </Button>
      </div>
    </div>
  );
}


const JOB_LEVELS = ["C-Suite", "VP", "Director", "Manager"];

function ExternalSearch({ onAdd, skipKeys }: { onAdd: (p: CandidatePerson[]) => void; skipKeys: Set<string> }) {
  const run = useServerFn(findProspects);
  const [engine, setEngine] = useState<"sumble" | "apollo">("sumble");
  const [focus, setFocus] = useState("");
  const [industry, setIndustry] = useState("");
  const [location, setLocation] = useState("");
  const [levels, setLevels] = useState<string[]>(["VP", "Director"]);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<CandidatePerson[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  // Selection persists across searches, filter edits and result pages.
  const [selected, setSelected] = useState<CandidatePerson[]>([]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [q, setQ] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");
  const shown = useMemo(
    () => sortPeopleByName(searchPeople(results, q, (p) => `${p.company} ${p.title}`), nameSort),
    [results, q, nameSort],
  );
  const selectedKeys = useMemo(() => new Set(selected.map(discoveryKeyOf)), [selected]);
  const alreadyIn = (p: CandidatePerson) => skipKeys.has(personKeyOf(p));
  const selectable = shown.filter((p) => !alreadyIn(p));
  const allShownSelected = selectable.length > 0 && selectable.every((p) => selectedKeys.has(discoveryKeyOf(p)));

  const search = async (nextPage = 1) => {
    setBusy(true);
    try {
      const res = await run({
        data: {
          focus: engine === "sumble" ? focus : "",
          industry: engine === "sumble" ? industry : "",
          jobLevels: levels,
          jobFunctions: engine === "apollo" && focus ? [focus] : undefined,
          countries: engine === "apollo" && location.trim() ? location.split(";").map((x) => x.trim()).filter(Boolean) : undefined,
          companyLimit: 10,
          perCompany: 3,
          page: engine === "apollo" ? nextPage : undefined,
        },
      });
      if (!res.found) {
        toast.error(res.error || "Search failed");
        return;
      }
      setResults(
        res.prospects.map((p) => ({
          name: p.name,
          email: "",
          title: p.title,
          company: p.company,
          linkedin: p.linkedinUrl || "",
          location: p.location,
          sector: p.industry,
          origin: p.apolloId ? "apollo" : "sumble",
          apolloId: p.apolloId || undefined,
        })),
      );
      setPage(res.page ?? 1);
      setTotalPages(res.totalPages ?? 0);
      if (!res.prospects.length) toast.info("No people found. Try a broader search.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Search failed");
    } finally {
      setBusy(false);
    }
  };

  const confirmAdd = () => {
    onAdd(selected);
    setSelected([]);
    setConfirmOpen(false);
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-3">
        <div className="flex gap-2">
          <Button size="sm" variant={engine === "sumble" ? "default" : "outline"} onClick={() => setEngine("sumble")}>
            Sumble (by technology)
          </Button>
          <Button size="sm" variant={engine === "apollo" ? "default" : "outline"} onClick={() => setEngine("apollo")}>
            Apollo (by role)
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Input
            aria-label={engine === "sumble" ? "Technology" : "Job function"}
            placeholder={engine === "sumble" ? "Technology, e.g. Kubernetes" : "Job function, e.g. Security"}
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
          />
          {engine === "sumble" && (
            <Input aria-label="Industry" placeholder="Industry (optional)" value={industry} onChange={(e) => setIndustry(e.target.value)} />
          )}
          {engine === "apollo" && (
            <div>
              <Input aria-label="Location" placeholder="Location, e.g. San Francisco" value={location} onChange={(e) => setLocation(e.target.value)} />
              {location.split(";").map((x) => metroLabel(x)).filter(Boolean).length > 0 && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Includes the whole {location.split(";").map((x) => metroLabel(x)).filter(Boolean).join(", ")}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {JOB_LEVELS.map((l) => (
              <label key={l} className="flex items-center gap-1">
                <Checkbox
                  checked={levels.includes(l)}
                  onCheckedChange={(v) => setLevels((prev) => (v ? [...prev, l] : prev.filter((x) => x !== l)))}
                />
                {l}
              </label>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button size="sm" onClick={() => void search(1)} disabled={busy || (engine === "sumble" && !focus.trim() && !industry.trim())}>
            {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Search className="h-4 w-4 mr-1" />}
            Search
          </Button>
          {results.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={!selectable.length}
              onClick={() =>
                setSelected((prev) =>
                  allShownSelected
                    ? prev.filter((x) => !selectable.some((p) => discoveryKeyOf(p) === discoveryKeyOf(x)))
                    : addToDiscoverySelection(prev, selectable),
                )
              }
            >
              {allShownSelected ? "Unselect shown" : `Select shown (${selectable.length})`}
            </Button>
          )}
        </div>
        <p className="text-[11px] text-muted-foreground">
          Tick people to select them — selecting never sends anything. Change filters and search again as often as you like; your selection stays. Apollo searches are free; masked last names (e.g. Kh***h) help spot-check against LinkedIn. Separate multiple locations with ";".
        </p>
        {results.length > 0 && (
          <div className="space-y-2">
            <NameListControls query={q} onQuery={setQ} sort={nameSort} onSort={setNameSort} shown={shown.length} total={results.length} />
            <PeopleTable
              people={shown}
              selectable={{
                isSelected: (p) => selectedKeys.has(discoveryKeyOf(p)),
                toggle: (p) => {
                  if (alreadyIn(p)) {
                    toast.info(`${p.name} is already on this campaign's list`);
                    return;
                  }
                  setSelected((prev) => toggleDiscoverySelection(prev, p));
                },
              }}
              badge={(p) => (alreadyIn(p) ? "Already added" : p.origin)}
              emptyState={<NameListEmpty query={q} onClear={() => setQ("")} />}
            />
            {engine === "apollo" && totalPages > 1 && (
              <div className="flex items-center justify-end gap-2 text-xs">
                <Button size="sm" variant="outline" disabled={busy || page <= 1} onClick={() => void search(page - 1)}>
                  <ArrowLeft className="h-3.5 w-3.5 mr-1" /> Previous
                </Button>
                <span className="text-muted-foreground">
                  Page {page} of {totalPages}
                </span>
                <Button size="sm" variant="outline" disabled={busy || page >= totalPages} onClick={() => void search(page + 1)}>
                  Next <ArrowRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      <aside aria-label="Selected contacts" className="min-w-0 rounded-md border border-border bg-muted/30 p-3 lg:sticky lg:top-4 lg:self-start">
        <div className="mb-2 flex items-center justify-between gap-2">
          <span className="text-sm font-semibold">Selected ({selected.length})</span>
          {selected.length > 0 && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" onClick={() => setSelected([])}>
              Clear all
            </Button>
          )}
        </div>
        {selected.length === 0 ? (
          <p className="text-xs text-muted-foreground">No one selected yet. Tick people in the results to collect them here.</p>
        ) : (
          <ul className="max-h-[360px] space-y-1 overflow-auto">
            {selected.map((p) => (
              <li key={discoveryKeyOf(p)} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded bg-card px-2 py-1 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="truncate text-muted-foreground">{[p.title, p.company].filter(Boolean).join(" · ")}</div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 shrink-0"
                  aria-label={`Remove ${p.name}`}
                  onClick={() => setSelected((prev) => toggleDiscoverySelection(prev, p))}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Button size="sm" className="mt-3 w-full" disabled={!selected.length} onClick={() => setConfirmOpen(true)}>
          Add {selected.length} to campaign list
        </Button>
      </aside>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Add {selected.length} people to this campaign?</AlertDialogTitle>
            <AlertDialogDescription>
              They'll join the campaign's list for review. Nothing is sent — no emails or outreach happen until you send from the Message step.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmAdd}>Add {selected.length}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function UploadPeople({ onAdd }: { onAdd: (p: CandidatePerson[]) => void }) {
  const [text, setText] = useState("");
  const parsed = useMemo(() => parseCandidateCsv(text), [text]);
  const [q, setQ] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");
  const preview = useMemo(
    () => sortPeopleByName(searchPeople(parsed, q, (p) => `${p.company} ${p.title}`), nameSort).slice(0, 100),
    [parsed, q, nameSort],
  );
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" asChild>
          <label className="cursor-pointer">
            <Upload className="h-4 w-4 mr-1" /> Choose CSV
            <input
              type="file"
              accept=".csv,text/csv,.tsv,text/plain"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) setText(await f.text());
              }}
            />
          </label>
        </Button>
        <span className="text-[11px] text-muted-foreground">
          Or paste below. Needs a header row: name (or first/last), email, company, title, linkedin.
        </span>
      </div>
      <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="name,email,company,title,linkedin" />
      <div className="flex justify-between text-xs text-muted-foreground">
        <span>{parsed.length} people read</span>
        <Button size="sm" disabled={!parsed.length} onClick={() => onAdd(parsed)}>
          Add {parsed.length}
        </Button>
      </div>
      {parsed.length > 0 && (
        <div className="space-y-2">
          <NameListControls
            query={q}
            onQuery={setQ}
            sort={nameSort}
            onSort={setNameSort}
            shown={preview.length}
            total={parsed.length}
          />
          <PeopleTable people={preview} emptyState={<NameListEmpty query={q} onClear={() => setQ("")} />} />
        </div>
      )}
    </div>
  );
}

// ── Step 3 ────────────────────────────────────────────────────

function ConfirmStep({
  campaign,
  staged,
  members,
  onStaged,
  userEmail,
  onBack,
  onSaved,
}: {
  campaign: CampaignRecord;
  staged: CandidatePerson[];
  members: CampaignMember[];
  onStaged: (s: CandidatePerson[]) => void;
  userEmail: string;
  onBack: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const save = useServerFn(addCampaignMembers);
  const [q, setQ] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");
  const [busy, setBusy] = useState(false);
  const [prime, setPrime] = useState("");
  const filtered = useMemo(
    () => sortPeopleByName(searchPeople(staged, q), nameSort),
    [staged, q, nameSort],
  );
  const newCount = staged.filter((p) => p.origin !== "network" && p.origin !== "prospect").length;

  const confirm = async () => {
    setBusy(true);
    try {
      const res = await save({
        data: {
          campaignId: campaign.id,
          campaignName: campaign.name,
          people: staged,
          event: campaign.events[0] || "",
          portcos: campaign.portcos,
          prime,
          by: userEmail,
        },
      });
      toast.success(
        `${res.added} people added to ${campaign.name}${res.newProspects ? ` · ${res.newProspects} new in Prospecting` : ""}`,
      );
      await onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the list");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <NameListControls
            query={q}
            onQuery={setQ}
            sort={nameSort}
            onSort={setNameSort}
            shown={filtered.length}
            total={staged.length}
            placeholder="Search people by name…"
            noun="people"
          />
          <span className="text-xs text-muted-foreground">
            {staged.length} to add · {members.length} already in campaign
          </span>
          {newCount > 0 && (
            <div className="ml-auto flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Contact Prime for {newCount} new prospects</span>
              <Select value={prime || "none"} onValueChange={(v) => setPrime(v === "none" ? "" : v)}>
                <SelectTrigger className="h-8 w-40">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {TEAM_OWNER_NAMES.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
        <PeopleTable
          people={filtered}
          onRemove={(p) => onStaged(staged.filter((x) => x !== p))}
          badge={(p) => (p.origin === "network" || p.origin === "prospect" ? p.origin : `new · ${p.origin}`)}
          emptyState={<NameListEmpty query={q} onClear={() => setQ("")} noun="people" />}
        />
        <p className="text-[11px] text-muted-foreground">
          People already in Network or Prospecting stay exactly as they are; only the campaign is added. New people
          are added to Prospecting tagged with this campaign. Earlier campaigns are never removed.
        </p>
      </div>
      <div className="flex justify-between">
        <Button variant="outline" onClick={onBack}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Get more people
        </Button>
        <Button disabled={busy || !staged.length} onClick={() => void confirm()}>
          {busy ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Check className="h-4 w-4 mr-1" />}
          Confirm list
        </Button>
      </div>
    </div>
  );
}

// ── Steps 4–5 ─────────────────────────────────────────────────

function ActionSteps({
  step,
  campaign,
  members,
  loadingMembers,
  userEmail,
  onCampaign,
  onStep,
  onMembersChanged,
  onDone,
}: {
  step: Step;
  campaign: CampaignRecord;
  members: CampaignMember[];
  loadingMembers: boolean;
  userEmail: string;
  onCampaign: (c: CampaignRecord) => void;
  onStep: (s: Step) => void;
  onMembersChanged: () => Promise<void>;
  onDone: () => void;
}) {
  const draftFn = useServerFn(draftCampaignTemplate);
  const personalizeFn = useServerFn(personalizeCampaignMessages);
  const saveDraftsFn = useServerFn(saveMemberDrafts);
  const saveCampaign = useServerFn(saveCampaignFn);
  const uploadFn = useServerFn(uploadCampaignAttachment);
  const logSend = useServerFn(logCampaignSend);
  const logSends = useServerFn(logCampaignSends);
  const followFn = useServerFn(setCampaignFollowUps);
  const finishFn = useServerFn(finishCampaign);

  const [channel, setChannel] = useState<CampaignChannel>(campaign.channel || "email");
  const [objective, setObjective] = useState("");
  const [keyMessage, setKeyMessage] = useState("");
  const [tone, setTone] = useState("Warm and professional");
  const [length, setLength] = useState("Short");
  const [eventDetails, setEventDetails] = useState("");
  const [ctas, setCtas] = useState<{ label: string; url: string }[]>([]);
  const [template, setTemplate] = useState<Draft>({
    subject: campaign.templateSubject,
    body: campaign.templateBody,
    linkedin: "",
  });
  const [drafts, setDrafts] = useState<Record<string, Draft>>(() => {
    const d: Record<string, Draft> = {};
    for (const m of members) if (m.subject || m.body) d[m.personKey] = { subject: m.subject, body: m.body, linkedin: "" };
    return d;
  });
  const [busy, setBusy] = useState<string>("");
  const [useApollo, setUseApollo] = useState(false);
  const [sentNow, setSentNow] = useState<Set<string>>(new Set());
  const [fuAmount, setFuAmount] = useState(1);
  const [fuUnit, setFuUnit] = useState<FollowUpUnit>("weeks");
  const [fuOwner, setFuOwner] = useState(campaign.owner || CAMPAIGN_TEAM[0]);
  const [fuPicked, setFuPicked] = useState<Set<string>>(new Set());
  const [sendMode, setSendMode] = useState<CampaignSendMode>("individual");
  const [nameQ, setNameQ] = useState("");
  const [nameSort, setNameSort] = useState<NameSort>("az");
  const visibleMembers = useMemo(
    () => sortPeopleByName(searchPeople(members, nameQ), nameSort),
    [members, nameQ, nameSort],
  );

  const draftFor = (m: CampaignMember): Draft =>
    drafts[m.personKey] || {
      subject: fillTemplate(template.subject, m),
      body: fillTemplate(template.body, m),
      linkedin: fillTemplate(template.linkedin, m),
    };

  const runDraft = async () => {
    setBusy("draft");
    try {
      const res = await draftFn({
        data: {
          purpose: campaign.purpose,
          channel,
          objective,
          keyMessage,
          tone,
          length,
          events: campaign.events,
          eventDetails,
          portcos: campaign.portcos,
          ctas: ctas.filter((c) => c.url.trim()),
          senderName: userEmail ? userEmail.split("@")[0].replace(/\./g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "",
        },
      });
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setTemplate({ subject: res.subject, body: res.body, linkedin: res.linkedin });
      setDrafts({});
      await saveCampaign({ data: { id: campaign.id, channel, templateSubject: res.subject, templateBody: res.body, status: "actioning" } });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Draft failed");
    } finally {
      setBusy("");
    }
  };

  const runPersonalize = async () => {
    setBusy("personalize");
    try {
      const next: Record<string, Draft> = { ...drafts };
      for (let i = 0; i < members.length; i += 8) {
        const chunk = members.slice(i, i + 8);
        const res = await personalizeFn({
          data: {
            subject: template.subject,
            body: template.body,
            linkedin: template.linkedin,
            useApollo,
            people: chunk.map((m) => ({
              key: m.personKey,
              name: m.name,
              email: m.email,
              title: m.title,
              company: m.company,
              linkedin: m.linkedin,
            })),
          },
        });
        if (!res.ok) {
          toast.error(res.error);
          break;
        }
        for (const msg of res.messages) {
          const m = chunk.find((x) => x.personKey === msg.key);
          if (!m) continue;
          next[m.personKey] = {
            subject: msg.subject || fillTemplate(template.subject, m),
            body: msg.body || fillTemplate(template.body, m),
            linkedin: msg.linkedin || fillTemplate(template.linkedin, m),
          };
        }
        setDrafts({ ...next });
      }
      await saveDraftsFn({
        data: {
          campaignId: campaign.id,
          drafts: Object.entries(next).map(([personKey, d]) => ({ personKey, subject: d.subject, body: d.body })),
        },
      });
      toast.success("Personalized drafts ready");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Personalization failed");
    } finally {
      setBusy("");
    }
  };

  const uploadFile = async (f: File) => {
    if (f.size > 10 * 1024 * 1024) {
      toast.error("Files must be under 10 MB.");
      return;
    }
    setBusy("upload");
    try {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const res = await uploadFn({ data: { name: f.name, mimeType: f.type || "application/octet-stream", base64: btoa(bin) } });
      if (!res.ok || !res.url) {
        toast.error(res.ok ? "Upload worked but no link came back." : res.error);
        return;
      }
      setCtas((prev) => [...prev, { label: f.name, url: res.url }]);
      toast.success("File uploaded; link added to your calls to action");
    } finally {
      setBusy("");
    }
  };

  const saveTemplateAndContinue = async () => {
    setBusy("save");
    try {
      await saveCampaign({
        data: { id: campaign.id, channel, templateSubject: template.subject, templateBody: template.body, status: "actioning" },
      });
      onCampaign({ ...campaign, channel, templateSubject: template.subject, templateBody: template.body, status: "actioning" });
      const edited = Object.entries(drafts);
      if (edited.length)
        await saveDraftsFn({
          data: { campaignId: campaign.id, drafts: edited.map(([personKey, d]) => ({ personKey, subject: d.subject, body: d.body })) },
        });
      onStep("send");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy("");
    }
  };

  const doSend = async (m: CampaignMember, ch: "email" | "linkedin") => {
    const d = draftFor(m);
    if (ch === "email") {
      window.location.href = mailtoLink(m.email, d.subject, d.body);
    } else {
      await navigator.clipboard.writeText(d.linkedin || d.body).catch(() => undefined);
      if (m.linkedin) window.open(m.linkedin, "_blank", "noopener");
      toast.success("Message copied. Paste it into LinkedIn.");
    }
    setSentNow((prev) => new Set(prev).add(m.personKey));
    try {
      await logSend({
        data: {
          campaignId: campaign.id,
          campaignName: campaign.name,
          personKey: m.personKey,
          kind: m.kind,
          email: m.email,
          channel: ch,
          portcos: campaign.portcos,
          by: userEmail,
        },
      });
    } catch (e) {
      toast.error(`Couldn't log the send for ${m.name}: ${e instanceof Error ? e.message : "error"}`);
    }
  };

  const sendBatch = async (b: CampaignEmailBatch) => {
    window.location.href = mailtoLink(b.to, b.subject, b.body, { bcc: b.bcc });
    setSentNow((prev) => {
      const n = new Set(prev);
      for (const m of b.members) n.add(m.personKey);
      return n;
    });
    try {
      await logSends({
        data: {
          campaignId: campaign.id,
          campaignName: campaign.name,
          mode: sendMode,
          people: b.members.map((m) => ({ personKey: m.personKey, kind: m.kind, email: m.email })),
          portcos: campaign.portcos,
          by: userEmail,
        },
      });
    } catch (e) {
      toast.error(`Couldn't log the send for ${b.label}: ${e instanceof Error ? e.message : "error"}`);
    }
  };

  const applyFollowUps = async () => {
    const people = members.filter((m) => fuPicked.size === 0 || fuPicked.has(m.personKey));
    const due = followUpDueDate(new Date(), fuAmount, fuUnit);
    setBusy("followup");
    try {
      const res = await followFn({
        data: {
          campaignId: campaign.id,
          campaignName: campaign.name,
          owner: fuOwner,
          due,
          people: people.map((m) => ({ personKey: m.personKey, kind: m.kind, email: m.email })),
        },
      });
      toast.success(`Follow-ups set for ${res.set} people, due ${due} (${fuOwner})${res.failed ? ` · ${res.failed} failed` : ""}`);
      await onMembersChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not set follow-ups");
    } finally {
      setBusy("");
    }
  };

  if (loadingMembers) return <p className="text-sm text-muted-foreground">Loading the campaign list…</p>;

  if (step === "message") {
    return (
      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <div>
            <SectionLabel>Channel</SectionLabel>
            <div className="flex gap-2">
              {(["email", "linkedin", "both"] as const).map((c) => (
                <Button key={c} size="sm" variant={channel === c ? "default" : "outline"} onClick={() => setChannel(c)}>
                  {c === "email" ? "Email" : c === "linkedin" ? "LinkedIn" : "Both"}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <SectionLabel>What's the objective?</SectionLabel>
            <Textarea rows={2} value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="e.g. Invite CISOs to our Security dinner" />
          </div>
          <div>
            <SectionLabel>What are you trying to say?</SectionLabel>
            <Textarea rows={3} value={keyMessage} onChange={(e) => setKeyMessage(e.target.value)} />
          </div>
          {(campaign.events.length > 0 || /event|follow/i.test(campaign.purpose)) && (
            <div>
              <SectionLabel>Event details {campaign.events[0] ? `· ${campaign.events[0]}` : ""}</SectionLabel>
              <Textarea rows={2} value={eventDetails} onChange={(e) => setEventDetails(e.target.value)} placeholder="Date, place, what happened / what's planned" />
            </div>
          )}
          {campaign.portcos.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              Blurbs with website links will be added for: {campaign.portcos.join(", ")}
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <SectionLabel>Tone</SectionLabel>
              <Input value={tone} onChange={(e) => setTone(e.target.value)} />
            </div>
            <div>
              <SectionLabel>Length</SectionLabel>
              <Select value={length} onValueChange={setLength}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["Short", "Medium", "Detailed"].map((l) => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <SectionLabel>Calls to action & links</SectionLabel>
            <div className="space-y-1.5">
              {ctas.map((c, i) => (
                <div key={i} className="flex gap-1.5">
                  <Input
                    className="h-8"
                    placeholder="Label (e.g. RSVP for dinner)"
                    value={c.label}
                    onChange={(e) => setCtas(ctas.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                  />
                  <Input
                    className="h-8"
                    placeholder="https://…"
                    value={c.url}
                    onChange={(e) => setCtas(ctas.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))}
                  />
                  <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => setCtas(ctas.filter((_, j) => j !== i))}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setCtas([...ctas, { label: "", url: "" }])}>
                  <Plus className="h-3.5 w-3.5 mr-1" /> Link
                </Button>
                <Button size="sm" variant="outline" asChild disabled={busy === "upload"}>
                  <label className="cursor-pointer">
                    {busy === "upload" ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Paperclip className="h-3.5 w-3.5 mr-1" />}
                    Upload material
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void uploadFile(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </Button>
              </div>
            </div>
          </div>
          <Button className="w-full" onClick={() => void runDraft()} disabled={busy === "draft" || !objective.trim()}>
            {busy === "draft" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Wand2 className="h-4 w-4 mr-1" />}
            {template.body ? "Redraft with AI" : "Draft with AI"}
          </Button>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-card p-4 space-y-2">
            <p className="text-xs font-semibold text-foreground">
              Template <span className="font-normal text-muted-foreground">· use {"{{first_name}}"}, {"{{title}}"}, {"{{company}}"}</span>
            </p>
            {channel !== "linkedin" && (
              <>
                <Input placeholder="Subject" value={template.subject} onChange={(e) => setTemplate({ ...template, subject: e.target.value })} />
                <Textarea rows={10} placeholder="Email body" value={template.body} onChange={(e) => setTemplate({ ...template, body: e.target.value })} />
                <AppendPortcoListButton preselected={campaign.portcos || []} onAppend={(t) => setTemplate({ ...template, body: appendPortcoList(template.body, t) })} />
              </>
            )}
            {channel !== "email" && (
              <Textarea rows={4} placeholder="LinkedIn message" value={template.linkedin} onChange={(e) => setTemplate({ ...template, linkedin: e.target.value })} />
            )}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button size="sm" variant="outline" disabled={!template.body && !template.linkedin || busy === "personalize"} onClick={() => void runPersonalize()}>
                {busy === "personalize" ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <Sparkles className="h-4 w-4 mr-1" />}
                Personalize for {members.length} people
              </Button>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Switch checked={useApollo} onCheckedChange={setUseApollo} /> Pull work history from Apollo (uses credits)
              </label>
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-4 space-y-2 max-h-[520px] overflow-auto">
            <p className="text-xs font-semibold text-foreground">Per-person drafts ({members.length})</p>
            <NameListControls
              query={nameQ}
              onQuery={setNameQ}
              sort={nameSort}
              onSort={setNameSort}
              shown={visibleMembers.length}
              total={members.length}
              placeholder="Search people by name…"
              noun="people"
            />
            {visibleMembers.length === 0 && <NameListEmpty query={nameQ} onClear={() => setNameQ("")} noun="people" />}
            {visibleMembers.map((m) => {
              const d = draftFor(m);
              return (
                <details key={m.personKey} className="rounded-md border border-border px-3 py-2">
                  <summary className="cursor-pointer text-xs">
                    <b>{m.name}</b> <span className="text-muted-foreground">· {m.title} · {m.company}</span>
                    {drafts[m.personKey] && <Badge variant="outline" className="ml-2 text-[9px]">personalized</Badge>}
                  </summary>
                  <div className="mt-2 space-y-1.5">
                    {channel !== "linkedin" && (
                      <>
                        <Input className="h-8" value={d.subject} onChange={(e) => setDrafts((cur) => ({ ...cur, [m.personKey]: { ...d, subject: e.target.value } }))} />
                        <Textarea rows={6} value={d.body} onChange={(e) => setDrafts((cur) => ({ ...cur, [m.personKey]: { ...d, body: e.target.value } }))} />
                        <AppendPortcoListButton preselected={campaign.portcos || []} onAppend={(t) => setDrafts((cur) => ({ ...cur, [m.personKey]: { ...d, body: appendPortcoList(d.body, t) } }))} />
                      </>
                    )}
                    {channel !== "email" && (
                      <Textarea rows={3} value={d.linkedin} onChange={(e) => setDrafts((cur) => ({ ...cur, [m.personKey]: { ...d, linkedin: e.target.value } }))} />
                    )}
                  </div>
                </details>
              );
            })}
          </div>

          <div className="flex justify-between">
            <Button variant="outline" onClick={() => onStep("decide")}>
              <ArrowLeft className="h-4 w-4 mr-1" /> Back
            </Button>
            <Button disabled={busy === "save" || (!template.body && !template.linkedin)} onClick={() => void saveTemplateAndContinue()}>
              {busy === "save" && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
              Build send links <ArrowRight className="h-4 w-4 ml-1" />
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // step === "send"
  const emailPlan = campaignEmailBatches(members, sendMode, draftFor, template, userEmail);
  const modeInfo = CAMPAIGN_SEND_MODES.find((o) => o.value === sendMode);
  return (
    <div className="space-y-4">
      {campaign.channel !== "linkedin" && (
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <SectionLabel>How should the emails go out?</SectionLabel>
          <div className="flex flex-wrap gap-2">
            {CAMPAIGN_SEND_MODES.map((o) => (
              <Button key={o.value} size="sm" variant={sendMode === o.value ? "default" : "outline"} onClick={() => setSendMode(o.value)}>
                {o.label}
              </Button>
            ))}
          </div>
          <p className="text-[11px] text-muted-foreground">
            {modeInfo?.hint}
            {sendMode !== "individual" && " Shared emails use the template, not personalised drafts."}
            {emailPlan.skipped > 0 && ` ${emailPlan.skipped} ${emailPlan.skipped === 1 ? "person has" : "people have"} no email address and ${emailPlan.skipped === 1 ? "is" : "are"} left out.`}
          </p>
          {sendMode !== "individual" && (
            <div className="space-y-2">
              {emailPlan.batches.length === 0 && <p className="text-xs text-muted-foreground">Nobody on this list has an email address.</p>}
              {emailPlan.batches.map((b) => {
                const sent = b.members.every((m) => sentNow.has(m.personKey) || !!m.sentDate);
                const long = mailtoLink(b.to, b.subject, b.body, { bcc: b.bcc }).length > 1900;
                const copyList = b.bcc.length ? b.bcc : b.to;
                const leftover = unfilledPlaceholders(`${b.subject}\n${b.body}`);
                return (
                  <div key={b.key} className="rounded-md border border-border px-3 py-2 space-y-1.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 text-xs">
                        <div className="font-medium text-foreground">{b.label}</div>
                        <div className="text-muted-foreground break-all">
                          {b.bcc.length ? (
                            <>
                              To: {b.to.length ? joinAddresses(b.to, "; ") : "(blank)"} · BCC: {b.bcc.length} {b.bcc.length === 1 ? "person" : "people"}
                            </>
                          ) : (
                            <>To: {joinAddresses(b.to, "; ")}</>
                          )}
                        </div>
                        <div className="text-muted-foreground truncate">Subject: {b.subject || "(no subject)"}</div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {sent && (
                          <Badge variant="outline" className="text-[9px]">
                            Sent
                          </Badge>
                        )}
                        <Button size="sm" variant="outline" className="h-7" onClick={() => void sendBatch(b)}>
                          <Mail className="h-3.5 w-3.5 mr-1" /> Open email
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title={b.bcc.length ? "Copy BCC addresses" : "Copy addresses"}
                          onClick={() => {
                            void navigator.clipboard.writeText(joinAddresses(copyList, "; "));
                            toast.success(`${copyList.length} ${copyList.length === 1 ? "address" : "addresses"} copied, separated by semicolons`);
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                    {leftover.length > 0 && (
                      <p className="text-[10px] text-destructive">
                        Still has {leftover.join(", ")} — fill it in before sending, either in Message or in Outlook.
                      </p>
                    )}
                    {long && (
                      <p className="text-[10px] text-muted-foreground">
                        This is a long email. If Outlook opens without every address, copy the addresses and paste them into {b.bcc.length ? "BCC" : "To"}.
                      </p>
                    )}
                    <details>
                      <summary className="cursor-pointer text-[11px] text-muted-foreground">Preview message</summary>
                      <p className="mt-1 whitespace-pre-wrap text-xs text-foreground">{b.body}</p>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      <div className="rounded-lg border border-border bg-card">
        <div className="px-2 py-2">
          <NameListControls
            query={nameQ}
            onQuery={setNameQ}
            sort={nameSort}
            onSort={setNameSort}
            shown={visibleMembers.length}
            total={members.length}
            placeholder="Search people by name…"
            noun="people"
          />
        </div>
        <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-muted text-muted-foreground">
            <tr>
              <th className="w-8" />
              <th className="text-left px-2 py-1.5">Person</th>
              <th className="text-left px-2 py-1.5">Status</th>
              <th className="text-right px-2 py-1.5">Send</th>
            </tr>
          </thead>
          <tbody>
            {visibleMembers.map((m) => {
              const d = draftFor(m);
              const sent = sentNow.has(m.personKey) || !!m.sentDate;
              return (
                <tr key={m.personKey} className="border-t border-border">
                  <td className="px-2">
                    <Checkbox
                      aria-label={`Select ${m.name || m.email} for follow-up`}
                      checked={fuPicked.has(m.personKey)}
                      onCheckedChange={(v) =>
                        setFuPicked((prev) => {
                          const n = new Set(prev);
                          if (v) n.add(m.personKey);
                          else n.delete(m.personKey);
                          return n;
                        })
                      }
                    />
                  </td>
                  <td className="px-2 py-2">
                    <div className="font-medium text-foreground">{m.name}</div>
                    <div className="text-muted-foreground">
                      {m.title} · {m.company} · <span className="capitalize">{m.kind}</span>
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    {sent ? (
                      <Badge variant="outline" className="text-[9px]">
                        Sent {m.sentDate || "today"}
                      </Badge>
                    ) : (
                      <span className="text-muted-foreground">Not sent</span>
                    )}
                    {m.followUpDue && <div className="text-[10px] text-muted-foreground mt-0.5">Follow up {m.followUpDue} · {m.followUpOwner}</div>}
                  </td>
                  <td className="px-2 py-2 text-right space-x-1 whitespace-nowrap">
                    {campaign.channel !== "linkedin" && sendMode === "individual" && (
                      <>
                        <Button size="sm" variant="outline" className="h-7" disabled={!m.email} onClick={() => void doSend(m, "email")}>
                          <Mail className="h-3.5 w-3.5 mr-1" /> Open email
                        </Button>
                        <Button
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7"
                          title="Copy email body"
                          onClick={() => {
                            void navigator.clipboard.writeText(d.body);
                            toast.success("Email body copied");
                          }}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                    {campaign.channel !== "email" && (
                      <Button size="sm" variant="outline" className="h-7" onClick={() => void doSend(m, "linkedin")}>
                        <Linkedin className="h-3.5 w-3.5 mr-1" /> Copy & open LinkedIn
                        {!m.linkedin && <ExternalLink className="h-3 w-3 ml-1 opacity-40" />}
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
            {visibleMembers.length === 0 && (
              <tr>
                <td colSpan={4} className="px-2 py-1">
                  <NameListEmpty query={nameQ} onClear={() => setNameQ("")} noun="people" />
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>

      <div className="rounded-lg border border-border bg-card p-4 flex flex-wrap items-end gap-3">
        <div>
          <SectionLabel>Follow up in</SectionLabel>
          <div className="flex gap-1.5">
            <Input type="number" min={1} className="h-8 w-16" value={fuAmount} onChange={(e) => setFuAmount(Number(e.target.value))} />
            <Select value={fuUnit} onValueChange={(v) => setFuUnit(v as FollowUpUnit)}>
              <SelectTrigger className="h-8 w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="days">days</SelectItem>
                <SelectItem value="weeks">weeks</SelectItem>
                <SelectItem value="months">months</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div>
          <SectionLabel>For</SectionLabel>
          <Select value={fuOwner} onValueChange={setFuOwner}>
            <SelectTrigger className="h-8 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {CAMPAIGN_TEAM.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button size="sm" disabled={busy === "followup"} onClick={() => void applyFollowUps()}>
          {busy === "followup" && <Loader2 className="h-4 w-4 mr-1 animate-spin" />}
          Set follow-ups for {fuPicked.size || "everyone"} (due {followUpDueDate(new Date(), fuAmount, fuUnit)})
        </Button>
      </div>

      <div className="flex justify-between">
        <Button variant="outline" onClick={() => onStep("message")}>
          <ArrowLeft className="h-4 w-4 mr-1" /> Edit messages
        </Button>
        <Button
          disabled={busy === "finish"}
          onClick={async () => {
            setBusy("finish");
            try {
              await finishFn({ data: { campaignId: campaign.id, by: userEmail } });
              toast.success(`${campaign.name} saved`);
              onDone();
            } finally {
              setBusy("");
            }
          }}
        >
          <Check className="h-4 w-4 mr-1" /> Finish
        </Button>
      </div>
    </div>
  );
}
