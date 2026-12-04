import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { Workstream } from "@/lib/workstream-parse";
import { deleteWorkstreamFn } from "@/utils/asana.functions";
import { removeWorkstreamFromCache } from "@/lib/use-workstreams";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/** Confirmation modal for permanently deleting a workstream row while keeping notes and change log intact. */
export function DeleteWorkstreamDialog({
  workstream,
  open,
  onOpenChange,
  onDeleted,
}: {
  workstream: Workstream | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: (w: Workstream) => void;
}) {
  const remove = useServerFn(deleteWorkstreamFn);
  const qc = useQueryClient();
  const [deleting, setDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!workstream) return;
    setDeleting(true);
    const res = await remove({ data: { gid: workstream.gid } }).catch((e: unknown) => ({
      ok: false as const,
      error: e instanceof Error ? e.message : String(e),
    }));
    setDeleting(false);
    if (!res.ok) {
      toast.error(res.error || "Couldn't delete workstream.");
      return;
    }
    removeWorkstreamFromCache(workstream.gid);
    void qc.invalidateQueries({ queryKey: ["portco-table"] });
    void qc.invalidateQueries({ queryKey: ["dell-leverage"] });
    void qc.invalidateQueries({ queryKey: ["my-actions", "done"] });
    toast.success(`Deleted "${workstream.name || workstream.rawName}"`);
    onOpenChange(false);
    onDeleted?.(workstream);
  };

  const title = workstream ? workstream.name || workstream.rawName : "";
  const company = workstream?.company || "";

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!deleting) onOpenChange(next); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete workstream?</AlertDialogTitle>
          <AlertDialogDescription>
            This will permanently remove <span className="font-medium text-foreground">{title}</span>
            {company ? <> from <span className="font-medium text-foreground">{company}</span></> : null}.
            Past meeting notes, emails, and the change log will stay intact.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <Button type="button" variant="destructive" disabled={deleting} onClick={() => void handleConfirm()}>
            {deleting && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Delete workstream
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}