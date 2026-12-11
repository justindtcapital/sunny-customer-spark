import { useEffect, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { applyProfileLinkCatchUpFn, previewProfileLinkCatchUpFn } from "@/utils/event-planner.functions";

type Preview = Awaited<ReturnType<typeof previewProfileLinkCatchUpFn>>;

/** One-time catch-up: people already on event attendee lists whose profiles don't show the event yet. */
export function ProfileLinkCatchUpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const preview = useServerFn(previewProfileLinkCatchUpFn);
  const apply = useServerFn(applyProfileLinkCatchUpFn);
  const qc = useQueryClient();
  const router = useRouter();
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setData(null); setError("");
    preview().then(setData).catch((e) => setError((e as Error).message));
  }, [open, preview]);

  async function run() {
    setSaving(true);
    try {
      const r = await apply();
      toast.success(r.linked ? `${r.linked} event${r.linked === 1 ? "" : "s"} added to people's profiles` : "Profiles were already up to date");
      void qc.invalidateQueries({ queryKey: ["campaign-targets"] });
      void router.invalidate();
      onClose();
    } catch (e) {
      toast.error(`Profiles weren't updated. ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !saving) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Update profiles from attendee lists</DialogTitle>
          <DialogDescription>
            Adds each event to the profile of people already on its attendee list. Attended shows as attended; Invited and Registered show as invited. Nothing is removed or changed on the events.
          </DialogDescription>
        </DialogHeader>
        {error && <p className="text-xs text-destructive">Couldn't compare attendee lists with profiles: {error}</p>}
        {!data && !error && <p className="text-xs text-muted-foreground">Comparing attendee lists with profiles…</p>}
        {data && (
          <div className="space-y-2 text-xs">
            <p className="font-medium text-foreground">
              {data.linked ? `${data.linked} profile event${data.linked === 1 ? "" : "s"} to add across ${data.byEvent.length} event${data.byEvent.length === 1 ? "" : "s"}` : "Every profile already shows its events."}
            </p>
            {data.byEvent.length > 0 && (
              <ul className="max-h-64 space-y-1 overflow-y-auto rounded-md border border-border p-2">
                {data.byEvent.map((e) => (
                  <li key={e.eventName} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <span className="truncate">{e.eventName}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">
                      {[e.attended ? `${e.attended} attended` : "", e.invited ? `${e.invited} invited` : ""].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {(data.notFound > 0 || data.ambiguous > 0) && (
              <p className="text-muted-foreground">
                Left as they are: {[data.notFound ? `${data.notFound} not saved in Network or Prospecting` : "", data.ambiguous ? `${data.ambiguous} with a name shared by more than one person` : ""].filter(Boolean).join(", ")}.
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button size="sm" disabled={saving || !data?.linked} onClick={() => void run()}>{saving ? "Updating…" : "Update profiles"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
