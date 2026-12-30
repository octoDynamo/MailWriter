import { motion } from "motion/react";
import {
  BellRing, CalendarClock, CalendarDays, CalendarRange, Check, ChevronLeft, ChevronRight, ExternalLink, Inbox, PenLine, Plus,
  SendHorizontal, SquarePen, StickyNote, type LucideIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  covers, dueItems, historyEntries, itemEntry, isWorkday,
  type CalColor, type CalItem, type CalKind, type Entry, type EntryKind, type NewItem, type PeriodType, type WorkHours,
} from "../lib/calendar";
import { t } from "../lib/i18n";
import { cleanSubject, type HistoryItem } from "../lib/mail";
import { useStored } from "../lib/storage";
import { addDays, dayDiff, fmtDay, fmtLong, fmtMonth, fmtTime, fromDay, isoWeekday, toDay, weekdayNames, type Day } from "../lib/time";
import { Modal, Segmented, cn, spring } from "./ui";

export const KIND_META: Record<EntryKind, { label: string; icon: LucideIcon; chip: string; dot: string }> = {
  received: { label: "Reçu", icon: Inbox, chip: "bg-slate-500/10 text-slate-700 dark:text-slate-300", dot: "bg-slate-400" },
  written: { label: "Rédigé", icon: PenLine, chip: "bg-sky-500/10 text-sky-700 dark:text-sky-300", dot: "bg-sky-500" },
  send: { label: "Envoi prévu", icon: SendHorizontal, chip: "bg-blue-600/10 text-blue-700 dark:text-blue-300", dot: "bg-blue-600" },
  followup: { label: "Relance", icon: BellRing, chip: "bg-amber-500/15 text-amber-800 dark:text-amber-300", dot: "bg-amber-500" },
  note: { label: "Note", icon: StickyNote, chip: "bg-violet-500/10 text-violet-700 dark:text-violet-300", dot: "bg-violet-500" },
  event: { label: "Événement", icon: CalendarClock, chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300", dot: "bg-emerald-500" },
  period: { label: "Période", icon: CalendarRange, chip: "bg-slate-500/10 text-fg", dot: "bg-slate-500" },
};

export const COLORS: Record<CalColor, { bar: string; dot: string }> = {
  sky: { bar: "bg-sky-500/20 text-sky-900 dark:bg-sky-400/20 dark:text-sky-100", dot: "bg-sky-500" },
  violet: { bar: "bg-violet-500/20 text-violet-900 dark:bg-violet-400/20 dark:text-violet-100", dot: "bg-violet-500" },
  emerald: { bar: "bg-emerald-500/20 text-emerald-900 dark:bg-emerald-400/20 dark:text-emerald-100", dot: "bg-emerald-500" },
  amber: { bar: "bg-amber-500/25 text-amber-900 dark:bg-amber-400/20 dark:text-amber-100", dot: "bg-amber-500" },
  rose: { bar: "bg-rose-500/20 text-rose-900 dark:bg-rose-400/20 dark:text-rose-100", dot: "bg-rose-500" },
  slate: { bar: "bg-slate-500/20 text-slate-900 dark:bg-slate-400/20 dark:text-slate-100", dot: "bg-slate-500" },
};
const PERIOD_COLOR: Record<PeriodType, CalColor> = { project: "emerald", absence: "rose", other: "slate" };
const periodColor = (it: CalItem) => it.color ?? PERIOD_COLOR[it.period ?? "other"];

const FILTERS: EntryKind[] = ["received", "written", "send", "followup", "note", "event", "period"];

const byTime = (a: Entry, b: Entry) => (a.time ?? "").localeCompare(b.time ?? "");
const subjectOf = (h?: HistoryItem) => (h ? cleanSubject(h.subject) || t("(sans objet)") : "");

type Actions = {
  onNew: (item: NewItem) => void;
  onEdit: (item: CalItem) => void;
  onToggle: (item: CalItem) => void;
  onOpen: (convId: number) => void;
  onFollowUp: (item: CalItem) => void;
};

export function CalendarView(p: Actions & { items: CalItem[]; history: HistoryItem[]; work: WorkHours }) {
  const today = toDay(new Date());
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selected, setSelected] = useState<Day>(today);
  const [hidden, setHidden] = useStored<EntryKind[]>("mw.calendar.hidden", []);
  const show = (k: EntryKind) => !hidden.includes(k);

  const fromHistory = useMemo(() => historyEntries(p.history), [p.history]);
  const entries = useMemo(() => [...fromHistory, ...p.items.filter(it => it.kind !== "period").map(itemEntry)]
    .filter(e => show(e.kind)), [fromHistory, p.items, hidden]);   // eslint-disable-line react-hooks/exhaustive-deps
  const periods = useMemo(() => (show("period") ? p.items.filter(it => it.kind === "period") : []), [p.items, hidden]);   // eslint-disable-line react-hooks/exhaustive-deps
  const byDay = useMemo(() => {
    const map = new Map<Day, Entry[]>();
    for (const e of entries) map.set(e.day, [...(map.get(e.day) ?? []), e]);
    for (const list of map.values()) list.sort(byTime);
    return map;
  }, [entries]);
  const conv = (id?: number) => p.history.find(h => h.id === id);

  // Weeks shown: Monday before the 1st → Sunday after the last day
  const first = month;
  const start = addDays(first, -(isoWeekday(first) - 1));
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
  const weeks = Math.ceil((dayDiff(toDay(last), toDay(start)) + 1) / 7);
  const names = weekdayNames();

  const go = (n: number) => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const goToday = () => { const d = new Date(); setMonth(new Date(d.getFullYear(), d.getMonth(), 1)); setSelected(today); };
  const newOn = (kind: CalKind, day = selected): NewItem =>
    kind === "period" ? { kind, title: "", day, end: toDay(addDays(fromDay(day), 4)), period: "project" } : { kind, title: "", day };

  const dayItems = [
    ...periods.filter(it => covers(it, selected)).map(itemEntry),
    ...(byDay.get(selected) ?? []),
  ];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4 p-4 lg:p-6 xl:flex-row">
      {/* Month */}
      <section className="min-w-0 flex-1 overflow-hidden rounded-2xl border border-border bg-surface shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
          <button className="btn btn-ghost size-8 p-0" onClick={() => go(-1)} title={t("Mois précédent")} aria-label={t("Mois précédent")}>
            <ChevronLeft className="size-4" />
          </button>
          <button className="btn btn-ghost size-8 p-0" onClick={() => go(1)} title={t("Mois suivant")} aria-label={t("Mois suivant")}>
            <ChevronRight className="size-4" />
          </button>
          <h2 className="min-w-0 flex-1 text-[15px] font-semibold tracking-tight first-letter:uppercase">{fmtMonth(month)}</h2>
          <button className="btn h-8" onClick={goToday}>{t("Aujourd'hui")}</button>
        </div>
        <div className="flex flex-wrap gap-1 border-b border-border px-3 py-2">
          <div className="contents">
            {FILTERS.map(k => {
              const meta = KIND_META[k];
              return (
                <button key={k} onClick={() => setHidden(h => (h.includes(k) ? h.filter(x => x !== k) : [...h, k]))}
                  aria-pressed={show(k)} title={t(meta.label)}
                  className={cn("flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] transition",
                    show(k) ? "border-border bg-surface text-fg" : "border-transparent text-muted/60 line-through")}>
                  <span className={cn("size-2 rounded-full", meta.dot, !show(k) && "opacity-40")} /> {t(meta.label)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-7 border-b border-border bg-surface-2/40 text-center text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
          {names.map(n => <div key={n} className="py-1.5">{n.replace(".", "")}</div>)}
        </div>
        <div className="grid grid-cols-7">
          {Array.from({ length: weeks }, (_, w) => {
            const weekStart = toDay(addDays(start, w * 7)), weekEnd = toDay(addDays(start, w * 7 + 6));
            const { lane, count } = lanes(periods, weekStart, weekEnd);
            return Array.from({ length: 7 }, (_, col) => {
              const date = addDays(start, w * 7 + col);
              const day = toDay(date);
              const list = byDay.get(day) ?? [];
              const outside = date.getMonth() !== month.getMonth();
              return (
                <div key={day} role="button" tabIndex={0} onClick={() => setSelected(day)}
                  onDoubleClick={() => p.onNew(newOn("note", day))}
                  onKeyDown={e => { if (e.key === "Enter") setSelected(day); }}
                  className={cn("group min-h-[76px] cursor-pointer border-b border-r border-border pb-1.5 transition-colors sm:min-h-[112px]",
                    col === 6 && "border-r-0", !isWorkday(date, p.work) && "bg-surface-2/40",
                    selected === day ? "bg-accent-soft" : "hover:bg-surface-2/60")}>
                  <div className="flex items-center justify-between px-1.5 pt-1.5">
                    <span className={cn("grid size-6 place-items-center rounded-full text-[12px] font-medium",
                      day === today ? "bg-accent text-white" : outside ? "text-muted/50" : "text-fg")}>
                      {date.getDate()}
                    </span>
                    {list.length > 0 && (
                      <span className="flex gap-0.5 sm:hidden">
                        {[...new Set(list.map(e => e.kind))].slice(0, 3).map(k => <span key={k} className={cn("size-1.5 rounded-full", KIND_META[k].dot)} />)}
                      </span>
                    )}
                  </div>
                  {/* Periods: one lane each, so a period stays on the same line across the week */}
                  {count > 0 && (
                    <div className="mt-1 flex flex-col gap-0.5">
                      {Array.from({ length: Math.min(count, 3) }, (_, l) => {
                        const it = periods.find(x => lane.get(x.id) === l && covers(x, day));
                        if (!it) return <div key={l} className="h-[18px]" />;
                        const isStart = it.day === day, isEnd = (it.end ?? it.day) === day;
                        return (
                          <button key={l} title={it.title} onClick={e => { e.stopPropagation(); p.onEdit(it); }}
                            className={cn("h-[18px] truncate text-left text-[11px] font-medium leading-[18px]", COLORS[periodColor(it)].bar,
                              isStart && "ml-1 rounded-l-md pl-1.5", isEnd && "mr-1 rounded-r-md", !isStart && col === 0 && "pl-1.5")}>
                            <span className="hidden sm:inline">{(isStart || col === 0) && it.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="mt-1 hidden flex-col gap-0.5 px-1 sm:flex">
                    {list.slice(0, 3).map(e => <EntryChip key={e.key} entry={e} {...p} />)}
                    {list.length > 3 && <span className="px-1.5 text-[11px] font-medium text-muted">{t("+{n} autres", { n: list.length - 3 })}</span>}
                  </div>
                </div>
              );
            });
          })}
        </div>
      </section>

      {/* Day + upcoming */}
      <aside className="flex w-full shrink-0 flex-col gap-4 xl:w-[340px]">
        <section className="rounded-2xl border border-border bg-surface shadow-sm">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <CalendarDays className="size-4 text-accent" />
            <h3 className="min-w-0 flex-1 truncate text-[14px] font-semibold first-letter:uppercase">{fmtLong(selected)}</h3>
          </div>
          <div className="grid grid-cols-2 gap-1 border-b border-border px-3 py-2">
            {(["note", "event", "period", "send"] as const).map(k => {
              const Icon = KIND_META[k].icon;
              return (
                <button key={k} className="btn btn-ghost h-7 min-w-0 justify-start gap-1.5 px-2 text-[12px] text-muted hover:text-fg"
                  onClick={() => p.onNew(newOn(k))}>
                  <Plus className="size-3" /><Icon className="size-3.5" /> <span className="truncate">{t(KIND_META[k].label)}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-col p-2">
            {dayItems.length ? dayItems.map(e => <EntryRow key={e.key} entry={e} conv={conv(e.convId)} {...p} />) : (
              <p className="px-2 py-6 text-center text-[12.5px] text-muted">{t("Rien ce jour-là. Double-cliquez sur un jour pour ajouter une note.")}</p>
            )}
          </div>
        </section>
        <Upcoming {...p} />
      </aside>
    </div>
  );
}

/** Lanes for the periods of a week: longest first, each on the first free line. */
function lanes(periods: CalItem[], weekStart: Day, weekEnd: Day) {
  const list = periods.filter(it => it.day <= weekEnd && (it.end ?? it.day) >= weekStart)
    .sort((a, b) => a.day.localeCompare(b.day) || (b.end ?? b.day).localeCompare(a.end ?? a.day));
  const ends: Day[] = [];
  const lane = new Map<number, number>();
  for (const it of list) {
    let l = ends.findIndex(e => e < it.day);
    if (l < 0) { l = ends.length; ends.push(""); }
    ends[l] = it.end ?? it.day;
    lane.set(it.id, l);
  }
  return { lane, count: ends.length };
}

function EntryChip({ entry, onEdit, onOpen }: { entry: Entry } & Actions) {
  const meta = KIND_META[entry.kind];
  const Icon = meta.icon;
  return (
    <button title={`${t(meta.label)} · ${entry.title}`}
      onClick={e => { e.stopPropagation(); if (entry.item) onEdit(entry.item); else if (entry.convId != null) onOpen(entry.convId); }}
      className={cn("flex min-w-0 items-center gap-1 rounded-md px-1.5 py-px text-left text-[11px] leading-[17px]", meta.chip,
        entry.item?.done && "line-through opacity-60")}>
      <Icon className="size-3 shrink-0" />
      {entry.time && <span className="shrink-0 tabular-nums opacity-80">{fmtTime(entry.time)}</span>}
      <span className="truncate">{entry.title || t(meta.label)}</span>
    </button>
  );
}

function EntryRow({ entry, conv, onEdit, onToggle, onOpen, onFollowUp }: { entry: Entry; conv?: HistoryItem } & Actions) {
  const it = entry.item;
  const meta = KIND_META[entry.kind];
  const Icon = meta.icon;
  const tile = it?.kind === "period" ? COLORS[periodColor(it)].bar : meta.chip;
  const span = it?.kind === "period" ? `${fmtDay(it.day)} → ${fmtDay(it.end ?? it.day)}`
    : [entry.time && fmtTime(entry.time), it?.endTime && `→ ${fmtTime(it.endTime)}`].filter(Boolean).join(" ");
  return (
    <motion.div layout transition={spring} className="group flex items-start gap-2.5 rounded-xl px-2 py-2 hover:bg-surface-2/60">
      <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg", tile)}><Icon className="size-3.5" /></span>
      <div className="min-w-0 flex-1">
        <div className={cn("text-[13px] font-medium leading-snug", it?.done && "text-muted line-through")}>{entry.title || t(meta.label)}</div>
        <div className="truncate text-[11.5px] text-muted">
          {[t(meta.label), span, conv && subjectOf(conv) !== entry.title && subjectOf(conv)].filter(Boolean).join(" · ")}
        </div>
        {it?.text && <p className="mt-1 whitespace-pre-wrap text-[12.5px] leading-snug text-fg/80">{it.text}</p>}
        {it?.kind === "followup" && !it.done && it.convId != null && (
          <button className="mt-1.5 text-[12px] font-medium text-accent hover:underline" onClick={() => onFollowUp(it)}>
            {t("Rédiger la relance")}
          </button>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {(it?.kind === "send" || it?.kind === "followup") && (
          <button className={cn("grid size-7 place-items-center rounded-md transition hover:bg-surface", it.done ? "text-ok" : "text-muted hover:text-fg")}
            title={it.done ? t("Marquer comme à faire") : it.kind === "send" ? t("Marquer comme envoyé") : t("Marquer comme faite")}
            onClick={() => onToggle(it)}>
            <Check className="size-4" />
          </button>
        )}
        {entry.convId != null && conv && (
          <button className="grid size-7 place-items-center rounded-md text-muted transition hover:bg-surface hover:text-fg"
            title={t("Ouvrir la conversation")} onClick={() => onOpen(entry.convId!)}>
            <ExternalLink className="size-3.5" />
          </button>
        )}
        {it && (
          <button className="grid size-7 place-items-center rounded-md text-muted transition hover:bg-surface hover:text-fg"
            title={t("Modifier")} onClick={() => onEdit(it)}>
            <SquarePen className="size-3.5" />
          </button>
        )}
      </div>
    </motion.div>
  );
}

/** The next two weeks: sendings and reminders to do, events, deadlines. */
function Upcoming(p: Actions & { items: CalItem[]; history: HistoryItem[] }) {
  const today = toDay(new Date());
  const horizon = toDay(addDays(new Date(), 14));
  const list = p.items
    .map(it => (it.kind === "period" ? { ...itemEntry(it), day: it.end ?? it.day } : itemEntry(it)))
    .filter(e => e.day >= today && e.day <= horizon && !e.item?.done && e.kind !== "note" &&
      (e.kind !== "period" || e.item?.period === "project"))
    .sort((a, b) => (a.day + (a.time ?? "")).localeCompare(b.day + (b.time ?? "")));
  const late = dueItems(p.items).filter(it => it.day < today);
  return (
    <section className="rounded-2xl border border-border bg-surface shadow-sm">
      <div className="border-b border-border px-4 py-3 text-[14px] font-semibold">{t("À venir")}</div>
      <div className="flex flex-col p-2">
        {late.map(it => <EntryRow key={`late${it.id}`} entry={{ ...itemEntry(it), title: `${it.title} · ${t("en retard")}` }}
          conv={p.history.find(h => h.id === it.convId)} {...p} />)}
        {list.map(e => (
          <EntryRow key={`up${e.key}`} conv={p.history.find(h => h.id === e.convId)} {...p}
            entry={{ ...e, title: e.kind === "period" ? t("Échéance : {title}", { title: e.title }) : e.title,
              time: e.kind === "period" ? undefined : e.time }} />
        ))}
        {!list.length && !late.length && <p className="px-2 py-6 text-center text-[12.5px] text-muted">{t("Rien de prévu dans les deux prochaines semaines.")}</p>}
      </div>
    </section>
  );
}

/* ---------- Editor ---------- */

const KINDS: CalKind[] = ["note", "event", "period", "send", "followup"];
const PERIODS: { value: PeriodType; label: string }[] = [
  { value: "project", label: "Projet" }, { value: "absence", label: "Absence" }, { value: "other", label: "Autre" },
];

export function CalendarEditor({ value, history, onSave, onDelete, onClose }: {
  value: CalItem | NewItem | null;
  history: HistoryItem[];
  onSave: (item: CalItem | NewItem) => void;
  onDelete: (id: number) => void;
  onClose: () => void;
}) {
  const [form, setForm] = useState<CalItem | NewItem | null>(value);
  const [last, setLast] = useState(value);
  if (value !== last) { setLast(value); setForm(value); }   // a new item to edit
  const f = form ?? value;
  const set = (patch: Partial<CalItem>) => setForm(x => ({ ...(x ?? value!), ...patch }));
  const existing = f && "id" in f;
  const isTask = f?.kind === "send" || f?.kind === "followup";
  const valid = !!f && (!!f.title.trim() || !!f.text?.trim() || (isTask && f.convId != null)) &&
    (f.kind !== "period" || (f.end ?? f.day) >= f.day) && (!f.endTime || !f.time || f.endTime > f.time);

  return (
    <Modal open={!!value} onClose={onClose} title={existing ? t("Modifier l'entrée") : t("Ajouter au calendrier")}
      footer={f && <>
        {existing && (
          <button className="btn mr-auto text-danger hover:border-danger/40" onClick={() => onDelete((f as CalItem).id)}>{t("Supprimer")}</button>
        )}
        <button className="btn" onClick={onClose}>{t("Annuler")}</button>
        <button className="btn border-transparent bg-accent text-white hover:border-transparent hover:bg-accent-2" disabled={!valid}
          onClick={() => onSave({ ...f, title: f.title.trim() || (f.convId != null ? subjectOf(history.find(h => h.id === f.convId)) : ""), text: f.text?.trim() || undefined })}>
          {t("Enregistrer")}
        </button>
      </>}>
      {f && (
        <div className="flex flex-col gap-4">
          <Segmented id="cal-kind" value={f.kind} options={KINDS.map(k => ({ value: k, label: t(KIND_META[k].label) }))}
            onChange={kind => set(kind === "period"
              ? { kind, end: f.end ?? toDay(addDays(fromDay(f.day), 4)), period: f.period ?? "project", time: undefined, endTime: undefined }
              : { kind, end: undefined })} />

          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
            {isTask ? t("Objet") : f.kind === "note" ? t("Note") : t("Titre")}
            <input autoFocus className="field" value={f.title} onChange={e => set({ title: e.target.value })}
              placeholder={f.kind === "period" ? t("Ex. : Migration ERP — livraison") : f.kind === "note" ? t("Ex. : attend la validation du budget")
                : isTask ? t("Par défaut : l'objet de la conversation") : t("Ex. : Réunion de lancement")} />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
              {f.kind === "period" ? t("Début") : t("Date")}
              <input type="date" className="field" value={f.day} onChange={e => e.target.value && set({ day: e.target.value })} />
            </label>
            {f.kind === "period" ? (
              <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
                {t("Fin (échéance)")}
                <input type="date" className="field" value={f.end ?? f.day} min={f.day} onChange={e => e.target.value && set({ end: e.target.value })} />
              </label>
            ) : (
              <div className="flex gap-2">
                <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-[12.5px] font-medium text-muted">
                  {f.kind === "event" ? t("De") : t("Heure")}
                  <input type="time" className="field" value={f.time ?? ""} onChange={e => set({ time: e.target.value || undefined })} />
                </label>
                {f.kind === "event" && (
                  <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-[12.5px] font-medium text-muted">
                    {t("À")}
                    <input type="time" className="field" value={f.endTime ?? ""} onChange={e => set({ endTime: e.target.value || undefined })} />
                  </label>
                )}
              </div>
            )}
          </div>

          {f.kind === "period" && (
            <div className="flex flex-col gap-2">
              <Segmented id="cal-period" value={f.period ?? "project"} options={PERIODS.map(o => ({ ...o, label: t(o.label) }))}
                onChange={period => set({ period, color: undefined })} />
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-medium text-muted">{t("Couleur")}</span>
                {(Object.keys(COLORS) as CalColor[]).map(c => (
                  <button key={c} type="button" aria-label={c} onClick={() => set({ color: c })}
                    className={cn("size-6 rounded-full ring-offset-2 ring-offset-surface transition", COLORS[c].dot,
                      periodColor(f as CalItem) === c && "ring-2 ring-fg/60")} />
                ))}
              </div>
              <p className="text-[12px] text-muted">
                {f.period === "absence" ? t("Ces jours ne seront jamais proposés comme créneaux libres.")
                  : t("L'assistant connaît vos projets et leurs échéances quand un e-mail parle de dates.")}
              </p>
            </div>
          )}

          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
            {t("Conversation")}
            <select className="field cursor-pointer" value={f.convId ?? ""}
              onChange={e => set({ convId: e.target.value ? Number(e.target.value) : undefined, turn: undefined })}>
              <option value="">{t("Aucune")}</option>
              {history.map(h => <option key={h.id} value={h.id}>{subjectOf(h)} — {fmtDay(toDay(new Date(h.date)))}</option>)}
            </select>
          </label>

          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
            {t("Détails")} <span className="sr-only">{t("facultatif")}</span>
            <textarea className="field resize-y" rows={3} value={f.text ?? ""} onChange={e => set({ text: e.target.value })}
              placeholder={t("Facultatif")} />
          </label>

          {isTask && (
            <label className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={!!f.done} onChange={e => set({ done: e.target.checked })} />
              {f.kind === "send" ? t("Envoyé") : t("Relance faite")}
            </label>
          )}
        </div>
      )}
    </Modal>
  );
}

/* ---------- Today, on the welcome screen ---------- */

export function TodayPanel(p: Actions & { items: CalItem[]; history: HistoryItem[]; onCalendar: () => void }) {
  const now = new Date();
  const today = toDay(now), soon = toDay(addDays(now, 3));
  const due = dueItems(p.items, now);
  const rest = p.items.filter(it => !due.includes(it) && !it.done && (
    (it.kind !== "period" && it.day === today) ||
    (it.kind === "period" && it.period === "project" && (it.end ?? it.day) >= today && (it.end ?? it.day) <= soon)));
  const list = [...due, ...rest].slice(0, 6);
  if (!list.length) return null;
  return (
    <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface text-left shadow-sm">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2.5">
        <CalendarDays className="size-4 text-accent" />
        <span className="flex-1 text-[13.5px] font-semibold">{t("Aujourd'hui")}</span>
        <button className="text-[12px] font-medium text-accent hover:underline" onClick={p.onCalendar}>{t("Voir le calendrier")}</button>
      </div>
      <div className="flex flex-col p-1.5">
        {list.map(it => (
          <EntryRow key={it.id} conv={p.history.find(h => h.id === it.convId)} {...p}
            entry={it.kind === "period"
              ? { ...itemEntry(it), title: t("Échéance {date} : {title}", { date: fmtDay(it.end ?? it.day), title: it.title }) }
              : { ...itemEntry(it), title: it.day < today ? `${it.title} · ${t("en retard")}` : it.title }} />
        ))}
      </div>
    </div>
  );
}
