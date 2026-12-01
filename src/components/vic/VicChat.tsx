import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, getToolName, type UIMessage } from "ai";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { vicFetch } from "@/lib/vic-client";
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from "@/components/ai-elements/conversation";
import { Message, MessageContent, MessageResponse } from "@/components/ai-elements/message";
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from "@/components/ai-elements/prompt-input";
import { Tool, ToolContent, ToolHeader, ToolInput, ToolOutput } from "@/components/ai-elements/tool";
import { AttendeesReview, CompleteFollowUpsReview, EmailReview, FollowUpReview, LogActionReview, RelationshipReview, WorkstreamReview } from "./VicReviewCards";
import { AddCampaignMembersReview, AddContactReview, CampaignResultsReview, CreateCampaignReview, EditContactReview, MergeContactsReview } from "./VicContactCampaignReviews";
import { CreateEventReview, CreateWorkstreamReview, UpdateEventReview } from "./VicPortfolioEventReviews";
import { VicDomainReview } from "./VicDomainReview";
import { useAuth } from "@/lib/auth-context";
import { VicMark } from "./VicMark";
import { VicSkillPicker } from "./VicSkillPicker";
import { getVicSkill } from "@/lib/vic-skills";
import { useVicWorkspace } from "./VicWorkspaceControls";
import { Button } from "@/components/ui/button";

const SUGGESTIONS = [
  "Do any PortCos work with vector databases?",
  "Who in my network is a CISO in healthcare?",
  "What events do we have in 2027?",
  "What do our meeting notes say about Maven pricing?",
];

/** Loads a thread's saved messages, then renders the chat. */
export function VicChat({ threadId, page, pageLabel }: { threadId: string; page?: string; pageLabel?: string }) {
  // Messages are tagged with their thread so switching chats never shows (or hands off into) the previous chat's messages.
  const [loaded, setLoaded] = useState<{ id: string; msgs: UIMessage[] } | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.from("vic_messages").select("message").eq("thread_id", threadId).order("created_at").then(({ data, error }) => {
      if (!live) return;
      if (error) toast.error("Couldn't load this chat.");
      setLoaded({ id: threadId, msgs: (data || []).map((r) => r.message as unknown as UIMessage) });
    });
    return () => { live = false; };
  }, [threadId]);
  const initial = loaded?.id === threadId ? loaded.msgs : null;
  if (!initial) return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  return <VicChatWindow key={threadId} threadId={threadId} initial={initial} page={page} pageLabel={pageLabel} />;
}

function VicChatWindow({ threadId, initial, page, pageLabel }: { threadId: string; initial: UIMessage[]; page?: string; pageLabel?: string }) {
  const [text, setText] = useState("");
  const { skillId, setSkillId, folders, sources } = useVicWorkspace();
  const sourcesRef = useRef(sources);
  sourcesRef.current = sources;
  const skillRef = useRef(skillId);
  skillRef.current = skillId;
  const { email } = useAuth();
  const me = email || "";
  const foldersRef = useRef(folders);
  foldersRef.current = folders;
  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/vic", fetch: vicFetch, body: () => ({ threadId, page, kbFolderIds: foldersRef.current, skillId: skillRef.current, externalSources: sourcesRef.current }) }),
    [threadId, page],
  );
  const { messages, sendMessage, status, stop } = useChat({
    id: threadId,
    messages: initial,
    transport,
    onError: (e) => toast.error(/402/.test(e.message) ? "AI credits are used up for this workspace." : /429/.test(e.message) ? "V.I.C. is busy — try again in a moment." : e.message || "V.I.C. hit an error."),
  });
  const busy = status === "submitted" || status === "streaming";
  const send = (t: string) => {
    if (!t.trim() || busy) return;
    void sendMessage({ text: t.trim(), metadata: skillId ? { skillId } : undefined });
    setText("");
  };
  // A question typed on the homepage tile or Update V.I.C. is handed over once, then cleared.
  // Sent on the next tick (cancelled if the chat unmounts first) so a dev double-mount can't swallow it.
  const handedOff = useRef(false);
  useEffect(() => {
    if (handedOff.current || initial.length) return;
    const key = `vic-pending:${threadId}`;
    const timer = setTimeout(() => {
      const pending = sessionStorage.getItem(key);
      if (!pending || handedOff.current) return;
      handedOff.current = true;
      sessionStorage.removeItem(key);
      send(pending);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <Conversation className="flex-1 min-h-0">
        <ConversationContent>
          {messages.length === 0 && (
            <ConversationEmptyState icon={<VicMark className="h-10 w-10" />} title={pageLabel ? `Ask V.I.C. about ${pageLabel}` : "Ask V.I.C."}>
              {!pageLabel && <div className="mt-3 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <Button key={s} type="button" variant="outline" size="sm" onClick={() => send(s)} className="h-auto whitespace-normal text-left">{s}</Button>
                ))}
              </div>}
            </ConversationEmptyState>
          )}
          {messages.map((m) => (
            <Message key={m.id} from={m.role}>
              <MessageContent className={m.role === "user" ? "bg-primary text-primary-foreground" : "bg-transparent"}>
                {m.role === "user" && getVicSkill((m.metadata as { skillId?: unknown } | undefined)?.skillId) && <p className="mb-2 text-xs font-semibold">{getVicSkill((m.metadata as { skillId?: unknown }).skillId)?.name}</p>}
                {m.parts.map((p, i) => {
                  if (p.type === "text") return m.role === "user" ? <p key={i} className="whitespace-pre-wrap">{p.text}</p> : <MessageResponse key={i}>{p.text}</MessageResponse>;
                  if (isToolUIPart(p)) {
                    const name = getToolName(p);
                    const out = p.state === "output-available" ? (p.output as Record<string, unknown>) : null;
                    if (out?.status === "awaiting_review" && name === "proposeDomainClassifications") return <VicDomainReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeRelationshipChange")
                      return <RelationshipReview key={i} proposal={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeEmailDraft")
                      return <EmailReview key={i} draft={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeFollowUp") return <FollowUpReview key={i} p={out as never} me={me} />;
                    if (out?.status === "awaiting_review" && name === "proposeCompleteFollowUps") return <CompleteFollowUpsReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeLogAction") return <LogActionReview key={i} p={out as never} me={me} threadId={threadId} />;
                    if (out?.status === "awaiting_review" && name === "proposeWorkstreamUpdate") return <WorkstreamReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeEventAttendees") return <AttendeesReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeAddContact") return <AddContactReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeEditContact") return <EditContactReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeMergeContacts") return <MergeContactsReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeCreateCampaign") return <CreateCampaignReview key={i} p={out as never} me={me} />;
                    if (out?.status === "awaiting_review" && name === "proposeAddCampaignMembers") return <AddCampaignMembersReview key={i} p={out as never} me={me} />;
                    if (out?.status === "awaiting_review" && name === "proposeCampaignResults") return <CampaignResultsReview key={i} p={out as never} me={me} />;
                    if (out?.status === "awaiting_review" && name === "proposeCreateWorkstream") return <CreateWorkstreamReview key={i} p={out as never} />;
                    if (out?.status === "awaiting_review" && name === "proposeCreateEvent") return <CreateEventReview key={i} p={out as never} me={me} />;
                    if (out?.status === "awaiting_review" && name === "proposeUpdateEvent") return <UpdateEventReview key={i} p={out as never} />;
                    return (
                      <Tool key={i} defaultOpen={false}>
                        <ToolHeader type={p.type as never} state={p.state} title={name.replace(/([A-Z])/g, " $1").toLowerCase()} />
                        <ToolContent>
                          <ToolInput input={p.input} />
                          <ToolOutput output={p.state === "output-available" ? p.output : undefined} errorText={p.state === "output-error" ? p.errorText : undefined} />
                        </ToolContent>
                      </Tool>
                    );
                  }
                  return null;
                })}
              </MessageContent>
            </Message>
          ))}
          {status === "submitted" && <div className="text-xs text-muted-foreground px-1">V.I.C. is thinking…</div>}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className="border-t border-border p-3">
        <PromptInput onSubmit={(msg) => send(msg.text || "")}>
          <PromptInputBody>
            <PromptInputTextarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={pageLabel ? `Ask V.I.C. about ${pageLabel}…` : getVicSkill(skillId)?.placeholder || "Ask V.I.C.…"} />
          </PromptInputBody>
          <PromptInputFooter className="flex-wrap justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <VicSkillPicker value={skillId} onChange={setSkillId} onDraft={setText} disabled={busy} placement="upload" />
            </div>
            <PromptInputSubmit status={status} onStop={stop} disabled={!busy && !text.trim()} />
          </PromptInputFooter>
        </PromptInput>
      </div>
    </div>
  );
}
