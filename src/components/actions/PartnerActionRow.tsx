import { CheckCircle2, GitBranch, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { priorityShort, priorityTone } from "./ActionsBanner";
import { statusTone } from "@/components/portfolio/WorkstreamsPanel";

export function PartnerActionRow({ title, company, priority, status, owner, due, workstream, completed, canComplete = true, onAction, onComplete, children }: {
  title: string; company?: string; priority?: string; status: string; owner?: string; due?: string;
  workstream?: boolean; completed?: boolean; canComplete?: boolean;
  onAction: () => void; onComplete: () => void; children?: React.ReactNode;
}) {
  return <li className="space-y-1.5 py-2 text-sm">
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {workstream && <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
      <span className="min-w-0 flex-1 break-words font-medium">{title}</span>
      {priority && <span title={priority} className={`shrink-0 rounded border px-1.5 py-px text-[10px] font-semibold ${priorityTone(priority)}`}>{priorityShort(priority)}</span>}
      <Badge variant="outline" className={`shrink-0 px-1 text-[10px] ${statusTone(status)}`}>{status}</Badge>
    </div>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {company && <span>{company}</span>}{owner && <span>{owner}</span>}{due && <span>Due {due.slice(0, 10)}</span>}
      <div className="ml-auto flex flex-wrap gap-1.5">
        <Button size="sm" className="h-7 gap-1 px-2 text-xs" onClick={onAction}><Sparkles className="h-3 w-3" />Action with V.I.C.</Button>
        {!completed && <Button size="sm" variant="outline" className="h-7 gap-1 px-2 text-xs" disabled={!canComplete} onClick={onComplete}><CheckCircle2 className="h-3 w-3" />Mark complete</Button>}
        {children}
      </div>
    </div>
  </li>;
}