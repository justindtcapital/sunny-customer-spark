import { useEffect, useRef, useState } from "react";
import { addMonths, eachDayOfInterval, endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { fetchHomeMomentum } from "@/utils/home.functions";
import { teamMemberFor } from "@/lib/user-ownership";
import { actionDayCounts, orderedDateRange, type ActionDateRange } from "@/lib/action-calendar";
import { reportingDay } from "@/lib/home-momentum";

/** Action calendar with per-day counts: this week by default, expandable to the full month. Click a day or drag across days to filter; clicking the one selected day clears the filter. */
export function ActionCalendar({ owner, range, onChange, compact = false }: { owner: string; range: ActionDateRange; onChange: (r: ActionDateRange) => void; compact?: boolean }) {
  const W = compact ? "w-[224px]" : "w-[280px]";
  const [month, setMonth] = useState<Date | null>(null);
  const [today, setToday] = useState("");
  const [expanded, setExpanded] = useState(false);
  const anchor = useRef("");
  const fetchHome = useServerFn(fetchHomeMomentum);
  const email = teamMemberFor(owner)?.email || "";
  const { data } = useQuery({ queryKey: ["my-actions", "followups", email], queryFn: () => fetchHome({ data: { email, scope: "mine" } }), enabled: !!email, staleTime: 60_000 });
  useEffect(() => { const day = reportingDay(new Date()); setToday(day); setMonth(new Date(`${day}T12:00:00`)); }, []);
  const counts = actionDayCounts(data?.reminders || []);
  if (!month) return <div aria-hidden className={`h-[92px] ${W} rounded-md border border-border bg-card`} />;
  const todayDate = new Date(`${today}T12:00:00`);
  const single = (day: string) => !!range && range.start === day && range.end === day;

  const cell = (date: Date, dim = false) => {
    const key = format(date, "yyyy-MM-dd");
    const selected = !!range && key >= range.start && key <= range.end;
    const count = counts.get(key) || 0;
    return <Button key={key} data-daykey={key} aria-label={`${key}, ${count} actions`} aria-pressed={selected} variant={selected ? "default" : "ghost"} className={`${compact ? "h-6 text-[11px]" : "h-8 text-xs"} w-full flex-col gap-0 rounded-sm p-0 leading-none ${key === today ? "ring-1 ring-primary" : ""} ${dim ? "opacity-40" : ""}`} onClick={(e) => { if (e.detail === 0) onChange(single(key) ? null : orderedDateRange(key, key)); }}><span>{date.getDate()}</span><span className={`${compact ? "h-2 text-[8px]" : "h-2.5 text-[9px]"} tabular-nums ${selected ? "text-primary-foreground/80" : count ? "text-primary" : "text-muted-foreground"}`}>{count || ""}</span></Button>;
  };

  const drag = {
    onPointerDown: (e: React.PointerEvent) => { if (e.button !== 0) return; const day = (e.target as HTMLElement).closest<HTMLElement>("[data-daykey]")?.dataset.daykey; if (!day) return; if (single(day)) { onChange(null); return; } anchor.current = day; e.currentTarget.setPointerCapture(e.pointerId); onChange(orderedDateRange(day, day)); },
    onPointerMove: (e: React.PointerEvent) => { if (!anchor.current) return; const day = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-daykey]")?.dataset.daykey; if (day) onChange(orderedDateRange(anchor.current, day)); },
    onPointerUp: (e: React.PointerEvent) => { anchor.current = ""; if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); },
    onPointerCancel: () => { anchor.current = ""; },
  };

  const days = expanded
    ? eachDayOfInterval({ start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }), end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }) })
    : eachDayOfInterval({ start: startOfWeek(todayDate, { weekStartsOn: 1 }), end: endOfWeek(todayDate, { weekStartsOn: 1 }) });
  return (
    <div aria-label="Action calendar" className={`${W} shrink-0 select-none self-start rounded-md border border-border bg-card px-2 pb-0.5 pt-1.5`}>
      {expanded && <div className="mb-1 flex items-center justify-between">
        <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="h-3.5 w-3.5" /></Button>
        <span className="text-xs font-semibold">{format(month, "MMMM yyyy")}</span>
        <Button variant="ghost" size="icon" className="h-6 w-6" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-3.5 w-3.5" /></Button>
      </div>}
      <div className="grid grid-cols-7 text-center text-[10px] text-muted-foreground">{["M", "T", "W", "T", "F", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}</div>
      <div className="mt-0.5 grid touch-none grid-cols-7 gap-0.5" {...drag}>{days.map((date) => cell(date, expanded && date.getMonth() !== month.getMonth()))}</div>
      <Button variant="ghost" className="mt-0.5 h-4 w-full rounded-sm p-0 text-muted-foreground" aria-expanded={expanded} aria-label={expanded ? "Show this week only" : "Show full month"} title={expanded ? "Show this week only" : "Show full month"}
        onClick={() => { if (expanded) setMonth(todayDate); setExpanded(!expanded); }}>{expanded ? <Minus className="h-3 w-3" /> : <Plus className="h-3 w-3" />}</Button>
    </div>
  );
}
