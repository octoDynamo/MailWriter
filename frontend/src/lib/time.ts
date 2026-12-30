// Dates for the prompts and the calendar. Worked out in code: small models get date arithmetic wrong, so they
// are given « lundi prochain = lundi 2 novembre 2026 » instead of being asked to compute it.
// A Day is "YYYY-MM-DD" in local time; a time is "HH:MM".
import { uiLang } from "./i18n";

export type Day = string;

const pad = (n: number) => String(n).padStart(2, "0");
export const toDay = (d: Date): Day => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const toTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export function fromDay(day: Day, time = "00:00") {
  const [y, m, d] = day.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h || 0, mi || 0);
}
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
export const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;   // 1 = Monday … 7 = Sunday
export const minutes = (time: string) => { const [h, m] = time.split(":").map(Number); return h * 60 + (m || 0); };
export const fromMinutes = (n: number) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;
export const dayDiff = (a: Day, b: Day) => Math.round((fromDay(a).getTime() - fromDay(b).getTime()) / 86400000);

/* ---------- French, for the prompts ---------- */

const FR_DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const FR_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

export function frDate(d: Date, { weekday = true, year = true } = {}) {
  return `${weekday ? `${FR_DAYS[d.getDay()]} ` : ""}${d.getDate() === 1 ? "1er" : d.getDate()} ${FR_MONTHS[d.getMonth()]}` +
    (year ? ` ${d.getFullYear()}` : "");
}
/** « 9h », « 14h30 »: the way times are written in French e-mails. */
export const frTime = (time: string) => { const [h, m] = time.split(":"); return `${Number(h)}h${m === "00" ? "" : m}`; };

export function frRange(a: Date, b: Date) {
  if (a.toDateString() === b.toDateString()) return `le ${frDate(a)}`;
  if (a.getFullYear() !== b.getFullYear()) return `du ${frDate(a)} au ${frDate(b)}`;
  if (a.getMonth() !== b.getMonth()) return `du ${frDate(a, { year: false })} au ${frDate(b)}`;
  return `du ${FR_DAYS[a.getDay()]} ${a.getDate() === 1 ? "1er" : a.getDate()} au ${frDate(b)}`;
}

/* ---------- Interface language, for display ---------- */

const locale = () => (uiLang() === "en" ? "en-GB" : "fr-FR");
export const fmtDay = (day: Day, o: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  fromDay(day).toLocaleDateString(locale(), o);
export const fmtLong = (day: Day) => fmtDay(day, { weekday: "long", day: "numeric", month: "long" });
export const fmtTime = (time: string) => fromDay("2000-01-01", time).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
export const fmtMonth = (d: Date) => d.toLocaleDateString(locale(), { month: "long", year: "numeric" });
/** Monday-first short weekday names. */
export const weekdayNames = () => Array.from({ length: 7 }, (_, i) =>
  new Date(2026, 0, 5 + i).toLocaleDateString(locale(), { weekday: "short" }));

/* ---------- Dates written in a text ---------- */

const WEEKDAYS: Record<string, number> = {
  dimanche: 0, lundi: 1, mardi: 2, mercredi: 3, jeudi: 4, vendredi: 5, samedi: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};
const MONTHS: Record<string, number> = {
  janvier: 0, janv: 0, january: 0, jan: 0, février: 1, fevrier: 1, févr: 1, fevr: 1, february: 1, feb: 1,
  mars: 2, march: 2, mar: 2, avril: 3, april: 3, avr: 3, apr: 3, mai: 4, may: 4, juin: 5, june: 5, jun: 5,
  juillet: 6, juil: 6, july: 6, jul: 6, août: 7, aout: 7, august: 7, aug: 7, septembre: 8, september: 8, sept: 8, sep: 8,
  octobre: 9, october: 9, oct: 9, novembre: 10, november: 10, nov: 10, décembre: 11, decembre: 11, december: 11, déc: 11, dec: 11,
};
const NUMBERS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, dix: 10, quinze: 15,
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, ten: 10, fifteen: 15,
};

const B = "(?<![\\p{L}\\d])";   // word boundaries that also work with accented letters
const E = "(?![\\p{L}\\d])";
const WD_FR = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche";
const WD_EN = "monday|tuesday|wednesday|thursday|friday|saturday|sunday";
const MON = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const NUM = `\\d{1,2}|${Object.keys(NUMBERS).join("|")}`;

/** A date found in a text: one day, or a span (« la semaine prochaine »). */
export type DateRef = {
  text: string; index: number;
  start: Date; end?: Date; time?: string;
  weak?: boolean;     // today, yesterday, a span: not worth proposing as a calendar entry
  said?: number;      // weekday written next to an explicit date (« lundi 3 novembre »), to check it
};
type Found = Omit<DateRef, "text" | "index">;

const num = (s: string) => NUMBERS[s.toLowerCase()] ?? Number(s);
const sameDay = (ref: Date, days: number): Found => ({ start: addDays(startOfDay(ref), days) });

/** The year of a date written without one: this year, or next year when it is long past. */
function withYear(ref: Date, month: number, day: number, year?: string) {
  if (year) return new Date(year.length === 2 ? 2000 + Number(year) : Number(year), month, day);
  const d = new Date(ref.getFullYear(), month, day);
  return d.getTime() < startOfDay(ref).getTime() - 60 * 86400000 ? new Date(ref.getFullYear() + 1, month, day) : d;
}
const valid = (d: Date, month: number, day: number) => d.getMonth() === month && d.getDate() === day;

function weekday(ref: Date, wd: number, qualifier = ""): Date {
  const q = qualifier.toLowerCase();
  const base = startOfDay(ref);
  if (q === "dernier" || q === "last") return addDays(base, -(((base.getDay() - wd + 7) % 7) || 7));
  if ((q === "ce" || q === "cette" || q === "this") && base.getDay() === wd) return base;
  const next = addDays(base, ((wd - base.getDay() + 7) % 7) || 7);
  return q === "en huit" ? addDays(next, 7) : next;
}
const friday = (ref: Date) => { const b = startOfDay(ref); return addDays(b, (5 - b.getDay() + 7) % 7); };
const nextMonday = (ref: Date) => weekday(ref, 1);

const RULES: { re: RegExp; make: (m: RegExpExecArray, ref: Date) => Found | null; habit?: boolean }[] = [
  { // lundi 2 novembre 2026, 2 nov., 2 November
    re: new RegExp(`${B}(?:(${WD_FR}|${WD_EN}),?\\s+)?(?:le\\s+)?(\\d{1,2})(?:er|st|nd|rd|th)?\\s+(${MON})${E}\\.?(?:\\s+(\\d{4})${E})?`, "giu"),
    make: (m, ref) => {
      const month = MONTHS[m[3].toLowerCase()], day = Number(m[2]);
      const d = withYear(ref, month, day, m[4]);
      return valid(d, month, day) ? { start: d, said: m[1] ? WEEKDAYS[m[1].toLowerCase()] : undefined } : null;
    },
  },
  { // Monday, November 2, 2026
    re: new RegExp(`${B}(?:(${WD_EN}),?\\s+)?(${MON})${E}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${E}(?:,?\\s+(\\d{4})${E})?`, "giu"),
    make: (m, ref) => {
      const month = MONTHS[m[2].toLowerCase()], day = Number(m[3]);
      const d = withYear(ref, month, day, m[4]);
      return valid(d, month, day) ? { start: d, said: m[1] ? WEEKDAYS[m[1].toLowerCase()] : undefined } : null;
    },
  },
  { // 2026-11-02
    re: new RegExp(`${B}(\\d{4})-(\\d{2})-(\\d{2})${E}`, "gu"),
    make: m => { const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])); return valid(d, Number(m[2]) - 1, Number(m[3])) ? { start: d } : null; },
  },
  { // 02/11/2026, 2/11, 02.11.2026 (day first); not a fraction (« 1/2 journée »)
    re: new RegExp(`${B}(\\d{1,2})(?:/(\\d{1,2})(?:/(\\d{2,4}))?|\\.(\\d{1,2})\\.(\\d{4}))${E}(?!\\s*(?:journées?|journees?|jours?|heures?|temps|des|du|de|of)${E})`, "giu"),
    make: (m, ref) => {
      const day = Number(m[1]), month = Number(m[2] ?? m[4]) - 1;
      if (month < 0 || month > 11) return null;
      const d = withYear(ref, month, day, m[3] ?? m[5]);
      return valid(d, month, day) ? { start: d } : null;
    },
  },
  { re: new RegExp(`${B}(?:après[- ]demain|apres[- ]demain|the day after tomorrow)${E}`, "giu"), make: (_, ref) => sameDay(ref, 2) },
  { re: new RegExp(`${B}(?:demain|tomorrow)${E}`, "giu"), make: (_, ref) => sameDay(ref, 1) },
  { re: new RegExp(`${B}(?:aujourd['’]hui|today|ce jour)${E}`, "giu"), make: (_, ref) => ({ ...sameDay(ref, 0), weak: true }) },
  { re: new RegExp(`${B}(?:hier|yesterday)${E}`, "giu"), make: (_, ref) => ({ ...sameDay(ref, -1), weak: true }) },
  { // dans 3 jours, d'ici deux semaines, dans huit jours (= a week), in 2 weeks
    re: new RegExp(`${B}(dans|d['’]ici|sous|in|within)\\s+(${NUM})\\s+(jours?|semaines?|mois|days?|weeks?|months?)${E}`, "giu"),
    make: (m, ref) => {
      const n = num(m[2]), unit = m[3].toLowerCase();
      if (!n) return null;
      if (unit.startsWith("j") || unit.startsWith("d")) return sameDay(ref, n === 8 && unit.startsWith("j") ? 7 : n === 15 && unit.startsWith("j") ? 14 : n);
      if (unit.startsWith("s") || unit.startsWith("w")) return sameDay(ref, n * 7);
      const d = startOfDay(ref);
      return { start: new Date(d.getFullYear(), d.getMonth() + n, d.getDate()) };
    },
  },
  {
    re: new RegExp(`${B}(?:(?:la|de la)\\s+)?semaine\\s+(?:prochaine|suivante)${E}|${B}next\\s+week${E}`, "giu"),
    make: (_, ref) => { const mon = nextMonday(ref); return { start: mon, end: addDays(mon, 4), weak: true }; },
  },
  {
    re: new RegExp(`${B}(?:en\\s+|à\\s+la\\s+)?fin\\s+(?:de\\s+la\\s+|de\\s+cette\\s+|de\\s+)?semaine${E}|${B}(?:by\\s+the\\s+)?end\\s+of\\s+(?:the|this)\\s+week${E}`, "giu"),
    make: (_, ref) => ({ start: friday(ref) }),
  },
  {
    re: new RegExp(`${B}cette\\s+semaine${E}|${B}this\\s+week${E}`, "giu"),
    make: (_, ref) => ({ start: startOfDay(ref), end: friday(ref), weak: true }),
  },
  {
    re: new RegExp(`${B}(?:en\\s+|à\\s+la\\s+)?fin\\s+(?:du|de\\s+ce)\\s+mois${E}|${B}(?:by\\s+the\\s+)?end\\s+of\\s+(?:the|this)\\s+month${E}`, "giu"),
    make: (_, ref) => ({ start: new Date(ref.getFullYear(), ref.getMonth() + 1, 0) }),
  },
  {
    re: new RegExp(`${B}(?:le\\s+)?mois\\s+prochain${E}|${B}next\\s+month${E}`, "giu"),
    make: (_, ref) => ({ start: new Date(ref.getFullYear(), ref.getMonth() + 1, 1), end: new Date(ref.getFullYear(), ref.getMonth() + 2, 0), weak: true }),
  },
  { // lundi prochain, ce vendredi, mardi en huit, jeudi dernier
    re: new RegExp(`${B}(?:(ce|cette)\\s+)?(${WD_FR})${E}(?:\\s+(prochain|suivant|dernier|en huit)${E})?`, "giu"),
    make: (m, ref) => ({ start: weekday(ref, WEEKDAYS[m[2].toLowerCase()], m[1] ?? (m[3] === "suivant" ? "prochain" : m[3])) }),
    habit: true,
  },
  { // next Monday, this Friday, on Tuesday
    re: new RegExp(`${B}(?:(next|this|coming|last|on)\\s+)?(${WD_EN})${E}`, "giu"),
    make: (m, ref) => ({ start: weekday(ref, WEEKDAYS[m[2].toLowerCase()], m[1]) }),
    habit: true,
  },
];

// « du lundi au vendredi », « le lundi », « chaque mardi »: a habit, not a date
const HABIT_RE = /(?:\b(?:du|au|les|chaque|tous les|le|every|on)\s+)$/i;
const TIME_RE = /^\s*,?\s*(?:à|a|at|vers|dès|des|avant|from|de|entre)?\s*(\d{1,2})(?:\s*(?:h|:)\s*(\d{2})?|\s*(am|pm))(?![\d\p{L}])/iu;

/** Every date written in the text, relative to ref (when the text was written), in reading order. */
export function findDates(text: string, ref: Date): DateRef[] {
  const out: DateRef[] = [];
  const taken: [number, number][] = [];
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (let m = rule.re.exec(text); m; m = rule.re.exec(text)) {
      const a = m.index, b = a + m[0].length;
      if (taken.some(([x, y]) => a < y && b > x)) continue;
      if (rule.habit && !m[1] && !m[3] && HABIT_RE.test(text.slice(Math.max(0, a - 12), a))) continue;
      const found = rule.make(m, ref);
      if (!found) continue;
      const t = TIME_RE.exec(text.slice(b, b + 24));
      if (t && !found.end) {
        let h = Number(t[1]);
        if (t[3]?.toLowerCase() === "pm" && h < 12) h += 12;
        if (t[3]?.toLowerCase() === "am" && h === 12) h = 0;
        if (h <= 23) found.time = `${pad(h)}:${t[2] ?? "00"}`;
      }
      taken.push([a, b]);
      out.push({ ...found, text: m[0].trim().replace(/\.$/, ""), index: a });
    }
  }
  return out.sort((x, y) => x.index - y.index);
}

/** How the prompt states a date found in a text. */
export function describe(r: DateRef) {
  if (r.end) return frRange(r.start, r.end);
  return frDate(r.start) + (r.time ? ` à ${frTime(r.time)}` : "");
}

/** Explicit dates whose weekday is wrong (« lundi 3 novembre » when the 3rd is a Tuesday). */
export function wrongWeekdays(text: string, ref: Date) {
  return findDates(text, ref).filter(r => r.said != null && r.said !== r.start.getDay());
}

/* ---------- When an e-mail was sent, from its pasted header ---------- */

const HEADER_RE = /^\s*\**(?:envoyé|envoye|date|sent|reçu|received)\**\s*:\s*(.+)$/im;
const HEADER_LINE_RE = /^\s*\**(?:de|from|à|a|to|cc|cci|bcc|objet|subject|sujet|envoyé|envoye|date|sent|reçu|received)\**\s*:.*$/gim;

/** The e-mail without its header lines (De, Envoyé, Objet…): their dates are not dates cited in the e-mail. */
export const withoutHeaders = (text: string) => text.replace(HEADER_LINE_RE, "").trim();

/** The date in the header of a pasted e-mail (« Envoyé : mardi 27 octobre 2026 10:12 »), if any. */
export function mailDate(text: string, now = new Date()): Date | null {
  const head = text.split("\n").slice(0, 20).join("\n");
  const value = HEADER_RE.exec(head)?.[1];
  if (!value) return null;
  const date = findDates(value, now).find(r => !r.weak && !r.end);
  if (!date) return null;
  const t = /(\d{1,2})\s*[:h]\s*(\d{2})(?:\s*(am|pm))?/i.exec(value.slice(date.index + date.text.length) || value);
  const d = new Date(date.start);
  if (t) {
    let h = Number(t[1]);
    if (t[3]?.toLowerCase() === "pm" && h < 12) h += 12;
    if (t[3]?.toLowerCase() === "am" && h === 12) h = 0;
    d.setHours(h, Number(t[2]));
  }
  // A header says when it was sent: never in the future, and not years ago
  if (d.getTime() > now.getTime() + 86400000 || d.getTime() < now.getTime() - 2 * 365 * 86400000) return null;
  return d;
}
