import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { searchPeopleFn } from "@/utils/knowledge.functions";
import type { SignalRecipient } from "@/lib/signal-share";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Linkedin, Users, Sparkles, Copy, ExternalLink, Loader2, Mail, Inbox, Check } from "lucide-react";
import { toast } from "sonner";
import { scoreNetworkTargets, draftLinkedInPost, type ScoredTarget } from "@/utils/broadcast.functions";
import type { FeedCard } from "@/lib/signal-feed";
import { sendSignalToNewsFn } from "@/utils/signals.functions";
import { signalNewsEmail, type SignalNewsKind } from "@/lib/signals-page";

type Mode = "linkedin" | "targets" | "news" | "person";

interface BroadcastDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  card: FeedCard | null;
  /** Launch the email composer (reuses EmailDraftDialog) for a scored target. */
  onEmailTarget: (target: ScoredTarget) => void;
  onChoosePerson?: (person: SignalRecipient) => void;
}

export function BroadcastDialog({ open, onOpenChange, card, onEmailTarget, onChoosePerson }: BroadcastDialogProps) {
  const searchPeople = useServerFn(searchPeopleFn);
  const [personQuery, setPersonQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [mode, setMode] = useState<Mode>("linkedin");
  const people = useQuery({
    queryKey: ["signal-share-people", submittedQuery],
    queryFn: () => searchPeople({ data: { q: submittedQuery } }),
    enabled: open && mode === "person" && submittedQuery.length >= 2,
    staleTime: 30_000,
  });
  const [post, setPost] = useState("");
  const [postBusy, setPostBusy] = useState(false);
  const [targets, setTargets] = useState<ScoredTarget[] | null>(null);
  const [targetsBusy, setTargetsBusy] = useState(false);
  const [newsKind, setNewsKind] = useState<SignalNewsKind | null>(null);
  const [newsBusy, setNewsBusy] = useState(false);
  const [newsSentTo, setNewsSentTo] = useState("");

  if (!card) return null;
  const kind: SignalNewsKind = newsKind ?? (card.sourceType.startsWith("PortCo") ? "PortCo" : "Industry");
  const realSource = card.sourceUrl && !card.sourceIsSearch ? card.sourceUrl : undefined;
  const newsMail = signalNewsEmail({ id: card.storedId, kind, company: card.company, headline: card.headline, summary: card.summary, sourceUrl: realSource });

  const reset = () => {
    setPersonQuery("");
    setSubmittedQuery("");
    setMode("linkedin");
    setPost("");
    setPostBusy(false);
    setTargets(null);
    setTargetsBusy(false);
    setNewsKind(null);
    setNewsBusy(false);
    setNewsSentTo("");
  };

  const sendToNews = async () => {
    setNewsBusy(true);
    try {
      const res = await sendSignalToNewsFn({
        data: { id: card.storedId, kind, company: card.company, headline: card.headline, summary: card.summary, sourceUrl: realSource },
      });
      setNewsSentTo(res.to);
      toast.success(`Sent to ${res.to}`);
    } catch (e) {
      console.error("sendSignalToNews failed", e);
      toast.error(e instanceof Error ? e.message : "Could not send to news@.");
    } finally {
      setNewsBusy(false);
    }
  };

  const close = (o: boolean) => {
    if (!o) reset();
    onOpenChange(o);
  };

  const genPost = async () => {
    setPostBusy(true);
    try {
      const res = await draftLinkedInPost({
        data: { company: card.company, headline: card.headline, summary: card.summary, sourceUrl: realSource },
      });
      if (!res.ok || !res.post) {
        toast.error(res.error || "Could not draft the post.");
        return;
      }
      setPost(res.post);
    } catch (e) {
      console.error("draftLinkedInPost failed", e);
      toast.error("Draft failed — see console.");
    } finally {
      setPostBusy(false);
    }
  };

  const copyPost = async () => {
    try {
      await navigator.clipboard.writeText(post);
      toast.success("Post copied");
    } catch {
      toast.error("Could not copy.");
    }
  };

  const openLinkedIn = () => {
    const url = `https://www.linkedin.com/feed/?shareActive=true&text=${encodeURIComponent(post)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const findTargets = async () => {
    setTargetsBusy(true);
    setTargets(null);
    try {
      const res = await scoreNetworkTargets({
        data: {
          company: card.company,
          companyDomain: card.logoDomain,
          headline: card.headline,
          summary: card.summary,
          segment: card.segment,
        },
      });
      if (!res.ok) {
        toast.error(res.error || "Could not score contacts.");
        setTargets([]);
        return;
      }
      setTargets(res.targets);
      if (res.targets.length === 0) toast.info("No strongly relevant contacts found.");
    } catch (e) {
      console.error("scoreNetworkTargets failed", e);
      toast.error("Scoring failed — see console.");
      setTargets([]);
    } finally {
      setTargetsBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" /> Broadcast
          </DialogTitle>
          <DialogDescription className="text-xs">
            {card.company} · {card.headline}
          </DialogDescription>
        </DialogHeader>

        {/* Mode switch */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant={mode === "linkedin" ? "default" : "outline"} size="sm" className="h-8 text-xs" onClick={() => setMode("linkedin")}>
            <Linkedin className="h-3.5 w-3.5" /> LinkedIn post
          </Button>
          <Button variant={mode === "targets" ? "default" : "outline"} size="sm" className="h-8 text-xs" onClick={() => setMode("targets")}>
            <Users className="h-3.5 w-3.5" /> Send to relevant contacts
          </Button>
          {onChoosePerson && <Button variant={mode === "person" ? "default" : "outline"} size="sm" className="h-8 text-xs" onClick={() => setMode("person")}>
            <Mail className="h-3.5 w-3.5" /> Send to someone specific
          </Button>}
          <Button variant={mode === "news" ? "default" : "outline"} size="sm" className="h-8 text-xs" onClick={() => setMode("news")}>
            <Inbox className="h-3.5 w-3.5" /> Send to Venture Pulse
          </Button>
        </div>

        {mode === "person" && onChoosePerson && (
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">Find someone in Network or Prospecting, then review and refine your message with V.I.C. Nothing is sent automatically.</p>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const q = personQuery.trim(); if (q === submittedQuery) void people.refetch(); else setSubmittedQuery(q); }}>
              <Input aria-label="Search people to share this signal with" placeholder="Name, company or email" value={personQuery} onChange={(e) => { setPersonQuery(e.target.value); setSubmittedQuery(""); }} />
              <Button type="submit" size="sm" disabled={personQuery.trim().length < 2}>Search</Button>
            </form>
            {people.isFetching && <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status"><Loader2 className="h-4 w-4 animate-spin" /> Searching people…</p>}
            {people.isError && <div role="alert" className="text-sm text-destructive">Could not load people. <Button variant="outline" size="sm" onClick={() => void people.refetch()}>Try again</Button></div>}
            {submittedQuery && !people.isFetching && !people.isError && people.data?.length === 0 && <p className="text-sm text-muted-foreground">No people found. Try a name, company or email.</p>}
            {submittedQuery && !people.isFetching && <div className="max-h-80 space-y-2 overflow-y-auto">
              {people.data?.map((p) => <div key={p.urid || `${p.where}:${p.email}:${p.name}`} className="rounded-lg border border-border p-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{p.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{[p.title, p.company, p.where].filter(Boolean).join(" · ")}</p>
                  <p className="truncate text-xs text-muted-foreground">{p.email || "No email on file — add it on their profile first"}</p>
                </div>
                <Button size="sm" variant="outline" className="shrink-0 text-xs" disabled={!p.email} onClick={() => { onChoosePerson(p); close(false); }}><Sparkles className="h-3.5 w-3.5" /> Action with V.I.C.</Button>
              </div>)}
            </div>}
          </div>
        )}
        {mode === "linkedin" && (
          <div className="space-y-3 py-1">
            {!post && !postBusy && (
              <p className="text-xs text-muted-foreground">
                Draft a LinkedIn post in DTC's voice about this signal — with a link to the article, #DTC and relevant hashtags.
              </p>
            )}
            {postBusy && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-6 justify-center">
                <Loader2 className="h-4 w-4 animate-spin" /> Drafting…
              </div>
            )}
            {post && (
              <Textarea value={post} onChange={(e) => setPost(e.target.value)} rows={10} className="text-sm" />
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" className="h-8 text-xs" onClick={genPost} disabled={postBusy}>
                <Sparkles className="h-3.5 w-3.5" /> {post ? "Regenerate" : "Generate post"}
              </Button>
              {post && (
                <>
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={copyPost}>
                    <Copy className="h-3.5 w-3.5" /> Copy
                  </Button>
                  <Button variant="outline" size="sm" className="h-8 text-xs" onClick={openLinkedIn}>
                    <Linkedin className="h-3.5 w-3.5" /> Open LinkedIn <ExternalLink className="h-3 w-3" />
                  </Button>
                </>
              )}
            </div>
          </div>
        )}

        {mode === "targets" && (
          <div className="space-y-3 py-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Shortlist only strong fits — specific topical overlap, not a long maybe-list.
              </p>
              <Button size="sm" className="h-8 text-xs shrink-0" onClick={findTargets} disabled={targetsBusy}>
                {targetsBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Users className="h-3.5 w-3.5" />}
                {targets ? "Re-score" : "Find targets"}
              </Button>
            </div>

            {targetsBusy && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground py-6 justify-center">
                <Loader2 className="h-4 w-4 animate-spin" /> Scoring your network…
              </div>
            )}

            {targets && targets.length > 0 && (
              <div className="max-h-80 overflow-y-auto overflow-x-hidden space-y-2 pr-2 -mr-2">
                {targets.map((t, i) => (
                  <div key={`${t.email}-${i}`} className="rounded-lg border border-border p-2.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold truncate">{t.name}</span>
                        <Badge variant="secondary" className="text-[10px]">{t.score}/100</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground truncate">
                        {[t.title, t.company].filter(Boolean).join(" · ")}
                      </div>
                      {t.reason && <p className="text-[11px] text-muted-foreground mt-0.5">{t.reason}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] shrink-0"
                      disabled={!t.email}
                      title={t.email ? "" : "No email on file"}
                      onClick={() => onEmailTarget(t)}
                    >
                      <Mail className="h-3 w-3" /> Email
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {targets && targets.length === 0 && !targetsBusy && (
              <p className="text-sm text-muted-foreground text-center py-4">No strongly relevant contacts found.</p>
            )}
          </div>
        )}
        {mode === "news" && (
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">
              Emails this signal to the news@ inbox from the team mailbox. Venture Pulse picks it up like any forwarded email and files it for review — it won't be added to Signals twice.
            </p>
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-muted-foreground mr-1">File as</span>
              {(["PortCo", "Industry"] as const).map((k) => (
                <Button key={k} variant={kind === k ? "default" : "outline"} size="sm" className="h-7 text-[11px]" onClick={() => setNewsKind(k)} disabled={!!newsSentTo}>
                  {k === "PortCo" ? "PortCo news" : "Industry news"}
                </Button>
              ))}
            </div>
            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-1.5">
              <div><span className="text-muted-foreground">Subject:</span> <span className="font-medium">{newsMail.subject}</span></div>
              <pre className="whitespace-pre-wrap font-sans text-foreground">{newsMail.body}</pre>
            </div>
            {newsSentTo ? (
              <p className="inline-flex items-center gap-1.5 text-sm text-primary"><Check className="h-4 w-4" /> Sent to {newsSentTo}</p>
            ) : (
              <Button size="sm" className="h-8 text-xs" onClick={sendToNews} disabled={newsBusy}>
                {newsBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />} Send to news@
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
