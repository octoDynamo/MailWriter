// The calendar: what I planned (sendings, reminders, notes, events, periods) and, from the conversations, when
// e-mails were received and written. Stored in this browser only, like the history.
import { cleanSubject, stripQuoted, turnOf, type Draft, type HistoryItem, type Mode, type Settings } from "./mail";
import {
  addDays, describe, findDates, withoutHeaders, frDate, frRange, frTime, fromDay, fromMinutes, isoWeekday, minutes, startOfDay, toDay, toTime,
  type Day,
} from "./time";

export type CalKind = "send" | "followup" | "note" | "event" | "period";
export type PeriodType = "project" | "absence" | "other";
export type CalColor = "sky" | "violet" | "emerald" | "amber" | "rose" | "slate";

export type CalItem = {
  id: number;
  kind: CalKind;
  title: string;
  day: Day;
  end?: Day;            // period: its last day (a project's deadline)
  time?: string;        // "HH:MM"
  endTime?: string;     // event
  text?: string;
  convId?: number;      // linked conversation (history item id)
  turn?: number;        // linked e-mail of that conversation (index of the exchange)
  period?: PeriodType;
  color?: CalColor;
  done?: boolean;       // send: sent; followup: done, or they answered
  notified?: boolean;   // the reminder was shown
};
export type NewItem = Omit<CalItem, "id">;

export type WorkHours = Pick<Settings, "workStart" | "workEnd" | "lunchStart" | "lunchEnd" | "workDays">;

/** Something shown on a day: a planned item, or an e-mail received / written in a conversation. */
export type EntryKind = CalKind | "received" | "written";
export type Entry = { key: string; kind: EntryKind; day: Day; time?: string; title: string; convId?: number; item?: CalItem };

export const covers = (it: CalItem, day: Day) => (it.kind === "period" ? it.day <= day && day <= (it.end ?? it.day) : it.day === day);

/** When e-mails were received and written, from the conversations. */
export function historyEntries(history: HistoryItem[]): Entry[] {
  const out: Entry[] = [];
  for (const h of history) {
    [...(h.thread ?? []), turnOf(h)].forEach((turn, i) => {
      const title = cleanSubject(turn.subject) || turn.body.replace(/\s+/g, " ").slice(0, 60);
      if (turn.received.trim()) {
        const at = new Date(turn.receivedAt ?? turn.date);
        out.push({ key: `r${h.id}-${i}`, kind: "received", day: toDay(at), time: toTime(at), title, convId: h.id });
      }
      if (turn.body.trim()) {
        const at = new Date(turn.date);
        out.push({ key: `w${h.id}-${i}`, kind: "written", day: toDay(at), time: toTime(at), title, convId: h.id });
      }
    });
  }
  return out;
}

export const itemEntry = (it: CalItem): Entry => ({ key: `c${it.id}`, kind: it.kind, day: it.day, time: it.time, title: it.title, convId: it.convId, item: it });

/** Sendings and reminders whose time has come and that are not done. */
export function dueItems(items: CalItem[], now = new Date()) {
  const today = toDay(now), time = toTime(now);
  return items.filter(it => (it.kind === "send" || it.kind === "followup") && !it.done &&
    (it.day < today || (it.day === today && (!it.time || it.time <= time))));
}

/* ---------- Working hours ---------- */

export const isWorkday = (d: Date, w: WorkHours) => w.workDays.includes(isoWeekday(d));

export function addWorkdays(from: Date, n: number, w: WorkHours) {
  let d = startOfDay(from);
  for (let left = n; left > 0;) { d = addDays(d, 1); if (isWorkday(d, w) || !w.workDays.length) left--; }
  return d;
}

/** Outside working hours: the next moment work starts (to schedule an e-mail written in the evening). */
export function nextWorkStart(now: Date, w: WorkHours): Date | null {
  const t = now.getHours() * 60 + now.getMinutes();
  if (isWorkday(now, w) && t >= minutes(w.workStart) && t < minutes(w.workEnd)) return null;
  if (isWorkday(now, w) && t < minutes(w.workStart)) return fromDay(toDay(now), w.workStart);
  if (!w.workDays.length) return null;
  return fromDay(toDay(addWorkdays(now, 1, w)), w.workStart);
}

type Range = [number, number];
function subtract(ranges: Range[], [a, b]: Range): Range[] {
  return ranges.flatMap(([x, y]): Range[] => (b <= x || a >= y ? [[x, y]] : [...(a > x ? [[x, a] as Range] : []), ...(b < y ? [[b, y] as Range] : [])]));
}

const absent = (items: CalItem[], day: Day) => items.some(it => it.kind === "period" && it.period === "absence" && covers(it, day));

/** My free time on the next working days, from tomorrow: working hours minus lunch, events and absences. */
export function freeSlots(now: Date, items: CalItem[], w: WorkHours, count = 5) {
  const out: { day: Day; ranges: Range[] }[] = [];
  for (let i = 1; out.length < count && i <= 30; i++) {
    const d = addDays(startOfDay(now), i);
    const day = toDay(d);
    if (!isWorkday(d, w) || absent(items, day)) continue;
    let ranges: Range[] = [[minutes(w.workStart), minutes(w.workEnd)]];
    if (w.lunchStart && w.lunchEnd) ranges = subtract(ranges, [minutes(w.lunchStart), minutes(w.lunchEnd)]);
    for (const it of items) {
      if (it.kind === "event" && it.day === day && it.time)
        ranges = subtract(ranges, [minutes(it.time), it.endTime ? minutes(it.endTime) : minutes(it.time) + 60]);
    }
    ranges = ranges.filter(([a, b]) => b - a >= 30);
    if (ranges.length) out.push({ day, ranges });
  }
  return out;
}

/* ---------- The prompt's time block ---------- */

// The e-mail or my instruction is about dates or availability: give the model my agenda
const AGENDA_RE = /disponib|\bdispo|cr[ée]neau|rendez-vous|\brdv\b|r[ée]union|meeting|\bcall\b|appel|visio|\bquand\b|planning|planifi|d[ée]lai|deadline|[ée]ch[ée]ance|livraison|calendrier|agenda|semaine|\bslot|availab|schedule|\bwhen\b|\bdate/i;

const WORKDAY_NAMES = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];
function workDaysText(w: WorkHours) {
  const d = [...w.workDays].sort();
  const contiguous = d.length > 1 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  return contiguous ? `du ${WORKDAY_NAMES[d[0] - 1]} au ${WORKDAY_NAMES[d[d.length - 1] - 1]}` : d.map(x => WORKDAY_NAMES[x - 1]).join(", ");
}
const span = (a: string, b?: string) => (b ? `${frTime(a)}–${frTime(b)}` : frTime(a));

function itemLine(it: CalItem) {
  const start = fromDay(it.day);
  if (it.kind === "period") {
    const range = frRange(start, fromDay(it.end ?? it.day));
    if (it.period === "absence") return `Absent${it.title ? ` (${it.title})` : ""} : ${range}.`;
    return `${it.period === "project" ? "Projet" : "Période"} « ${it.title} » : ${range}` +
      (it.period === "project" ? ` (échéance : ${frDate(fromDay(it.end ?? it.day))})` : "") + ".";
  }
  const when = frDate(start) + (it.time ? `, ${span(it.time, it.endTime)}` : "");
  if (it.kind === "event") return `${when} : ${it.title}.`;
  return `${when} : ${it.title}${it.text ? ` — ${it.text}` : ""}.`;
}

/**
 * Dates for the prompt, worked out here: today, the coming days, what the dates in my instruction and in the
 * received e-mail stand for, the notes and dates of this conversation and, when it is about dates, my agenda.
 */
export function timeBlock(o: {
  now: Date; intent: string; received: string; receivedAt?: string;
  items: CalItem[]; work: WorkHours; convId: number | null;
}): string {
  const { now, work } = o;
  const lines = [`Aujourd'hui : ${frDate(now)}, ${frTime(toTime(now))}.`];
  const coming = Array.from({ length: 14 }, (_, i) => addDays(startOfDay(now), i + 1));
  lines.push("Jours à venir : " + coming.map(d => frDate(d, { year: d.getFullYear() !== now.getFullYear() })).join(", ") + ".");
  const mon = coming.find(d => d.getDay() === 1)!;
  lines.push(`Semaine prochaine : ${frRange(mon, addDays(mon, 4))}.`);

  const received = withoutHeaders(stripQuoted(o.received));
  const receivedAt = o.receivedAt ? new Date(o.receivedAt) : null;
  if (received && receivedAt && toDay(receivedAt) !== toDay(now))
    lines.push(`L'e-mail reçu date du ${frDate(receivedAt)}, ${frTime(toTime(receivedAt))}.`);

  const cite = (text: string, ref: Date) => findDates(text, ref).map(r => `« ${r.text} » = ${describe(r)}`);
  const mine = cite(o.intent, now);
  if (mine.length) lines.push(`Dates citées dans ma demande : ${mine.join(" ; ")}.`);
  const theirs = received ? cite(received, receivedAt ?? now) : [];
  if (theirs.length) lines.push(`Dates citées dans l'e-mail reçu${receivedAt ? " (par rapport à sa date d'envoi)" : ""} : ${theirs.join(" ; ")}.`);

  const today = toDay(now);
  const linked = o.items.filter(it => o.convId != null && it.convId === o.convId && (it.kind === "note" || it.kind === "event" || it.kind === "period"));
  if (linked.length) lines.push("Notes et dates de cette conversation :\n" + linked.slice(0, 8).map(it => `- ${itemLine(it)}`).join("\n"));

  if (AGENDA_RE.test(`${o.intent}\n${received}`) || mine.length) {
    const horizon = toDay(addDays(now, 21));
    const agenda = o.items
      .filter(it => (it.kind === "event" || it.kind === "period") && !linked.includes(it) &&
        (it.end ?? it.day) >= today && it.day <= horizon)
      .sort((a, b) => (a.day + (a.time ?? "")).localeCompare(b.day + (b.time ?? "")))
      .slice(0, 10);
    const hours = `${frTime(work.workStart)}–${frTime(work.workEnd)}` +
      (work.lunchStart && work.lunchEnd ? ` (pause ${frTime(work.lunchStart)}–${frTime(work.lunchEnd)})` : "");
    lines.push(`Mon agenda — horaires de travail : ${workDaysText(work)}, ${hours}.` +
      (agenda.length ? "\n" + agenda.map(it => `- ${itemLine(it)}`).join("\n") : ""));
    const slots = freeSlots(now, o.items, work);
    if (slots.length) lines.push("Créneaux libres : " + slots.map(s =>
      `${frDate(fromDay(s.day), { year: false })} ${s.ranges.map(([a, b]) => span(fromMinutes(a), fromMinutes(b))).join(", ")}`).join(" ; ") + ".");
  }
  return "Repères de temps (calculés, fiables) :\n" + lines.join("\n");
}

/* ---------- Suggestions under a reply ---------- */

export type Proposal = { key: string; kind: "date" | "followup" | "send"; day: Day; time?: string; item: NewItem; direct: boolean };

/** The sentence around a date, as the title of the calendar entry it suggests. */
function sentenceAround(text: string, index: number) {
  const before = text.slice(0, index), after = text.slice(index);
  const start = Math.max(before.lastIndexOf("\n"), before.search(/[.!?][^.!?]*$/)) + 1;
  const endRel = after.search(/[.!?\n]/);
  const s = text.slice(start, endRel < 0 ? undefined : index + endRel).replace(/\s+/g, " ").trim();
  return s.length > 80 ? `${s.slice(0, 78).trimEnd()}…` : s;
}

// My reply asks for something: worth a reminder if they don't answer
const ASKS_RE = /\?|merci de|pourriez|pouvez-vous|pourrais|je vous saurais gré|dans l'attente|could you|can you|please|let me know|confirm/i;

export function proposals(o: {
  now: Date; mode: Mode; received: string; receivedAt?: string; at: string; draft: Draft;
  items: CalItem[]; convId: number | null; work: WorkHours; subject: string;
}): Proposal[] {
  if (o.convId == null) return [];
  const today = toDay(o.now);
  const mine = o.items.filter(it => it.convId === o.convId);
  const out: Proposal[] = [];

  // Dates in the e-mail I received and in my reply: a meeting, a deadline, a delivery…
  // (not the dates of my reply when it lists several: those are options I offer, not appointments)
  const received = withoutHeaders(stripQuoted(o.received));
  const sources: [string, Date][] = [[received, new Date(o.receivedAt ?? o.at)], [o.draft.body, new Date(o.at)]];
  for (const [text, ref] of sources) {
    const dates = findDates(text, ref).filter(r => !r.weak);
    if (text === o.draft.body && dates.length > 1) continue;
    for (const r of dates) {
      const day = toDay(r.start);
      if (r.weak || day <= today || out.some(p => p.day === day) || mine.some(it => it.kind === "event" && it.day === day)) continue;
      out.push({ key: `d${day}`, kind: "date", day, time: r.time, direct: false,
        item: { kind: "event", title: sentenceAround(text, r.index) || o.subject, day, time: r.time, convId: o.convId } });
    }
  }
  out.splice(3);

  if (o.mode !== "improve" && !mine.some(it => it.kind === "followup" && !it.done) && ASKS_RE.test(o.draft.body)) {
    const day = toDay(addWorkdays(o.now, 3, o.work));
    out.push({ key: "followup", kind: "followup", day, direct: true,
      item: { kind: "followup", title: o.subject, day, time: o.work.workStart, convId: o.convId } });
  }
  const start = nextWorkStart(o.now, o.work);
  if (start && o.mode !== "improve" && !mine.some(it => it.kind === "send" && !it.done)) {
    out.push({ key: "send", kind: "send", day: toDay(start), time: toTime(start), direct: true,
      item: { kind: "send", title: o.subject, day: toDay(start), time: toTime(start), convId: o.convId } });
  }
  return out;
}
