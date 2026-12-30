// Document library (RAG): files are read and indexed by serve.py / docs.py, answers are written by Ollama.
// Nothing leaves this PC.
import { plural, t, uiLang, type UiLang } from "./i18n";
import type { Message } from "./ollama";
import { frDate } from "./time";

export type DocKind = "pdf" | "word" | "excel" | "powerpoint" | "csv" | "texte";
export type Doc = {
  id: number; name: string; kind: DocKind; size: number; added: string;
  chars: number; parts: number; chunks: number; summary: string;
};
export type Passage = { doc: number; name: string; loc: string; text: string; score: number };

export const ACCEPT = ".pdf,.docx,.xlsx,.xlsm,.pptx,.csv,.txt,.md";

/** Room for the extracts (fits an 8 GB GPU; the block sizes in docs.py are chosen for it). */
export const DOC_OPTIONS = { num_ctx: 8192, temperature: 0.2 };
// Same num_ctx everywhere, or Ollama reloads the model; num_predict keeps notes short enough to combine
export const NOTES_OPTIONS = { ...DOC_OPTIONS, num_predict: 500 };
export const SUMMARY_OPTIONS = { ...DOC_OPTIONS, num_predict: 1200 };
/** Notes on a long document's parts are combined until they fit in one synthesis (about 5 000 tokens). */
export const NOTES_CHARS = 16000;

/** Consecutive texts joined into groups of at most max characters. */
export function groupTexts(texts: string[], max: number): string[] {
  const groups: string[] = [];
  for (const text of texts) {
    const last = groups.length - 1;
    if (last >= 0 && groups[last].length + text.length + 2 <= max) groups[last] += `\n\n${text}`;
    else groups.push(text);
  }
  return groups;
}

// X-UI-Lang: serve.py answers its error messages in the interface language
const headers = () => ({ "X-Mail-Writer": "1", "X-UI-Lang": uiLang() });

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data as T;
}

export async function listDocs(): Promise<Doc[]> {
  const res = await fetch("api/docs", { cache: "no-store" });
  if (!res.ok) throw new Error(res.statusText);
  return (await res.json()).docs;
}

export async function uploadDoc(file: File): Promise<Doc> {
  const res = await fetch("api/docs/upload", {
    method: "POST",
    headers: { ...headers(), "X-Filename": encodeURIComponent(file.name) },
    body: file,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data.doc;
}

export const deleteDoc = (id: number) => post("api/docs/delete", { id });
export const saveSummary = (id: number, summary: string) => post("api/docs/summary", { id, summary });
export const getBlocks = (id: number) => post<{ name: string; blocks: string[] }>("api/docs/blocks", { id });
export const searchDocs = async (question: string, ids: number[]) =>
  (await post<{ passages: Passage[] }>("api/docs/search", { question, ids })).passages;

/* ---------- Prompts ---------- */

const SYSTEM = `Tu es un assistant d'analyse de documents au service d'un professionnel. Tu travailles uniquement à partir des documents et extraits fournis.
- Réponds dans la langue de la question (français par défaut).
- Appuie chaque affirmation sur les extraits et cite la source entre crochets juste après, par ex. [1] ou [2][3].
- Si l'information n'est pas dans les extraits, dis-le clairement : « Je ne trouve pas cette information dans les documents. » N'invente jamais de chiffres, de dates, de noms ni d'engagements.
- Recopie les chiffres, montants et dates exactement comme dans le document, sans ajouter d'unité ni de devise qui n'y figure pas.
- Sois clair et structuré : phrases courtes, listes à puces si utile, **gras** pour les éléments clés, pas d'introduction inutile.`;

const quote = (text: string) => `"""\n${text}\n"""`;

/** Notes on one part of a long document (first step of its summary). */
export function partMessages(name: string, block: string, i: number, n: number): Message[] {
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: `Partie ${i}/${n} du document « ${name} » :\n${quote(block)}\n\n` +
      "Résume cette partie en notes factuelles : au maximum 10 puces d'une ligne, avec les idées principales, chiffres, " +
      "montants, dates, noms, décisions et actions demandées. Indique entre crochets la page ou la section quand elle " +
      "est donnée. Pas d'introduction ni de conclusion." },
  ];
}

// The summary's headings, in the language it is written in (the interface's)
const SUMMARY_HEADINGS: Record<UiLang, { lang: string; headings: string[] }> = {
  fr: { lang: "en français", headings: ["En bref", "Points clés", "Chiffres et dates", "Actions et échéances"] },
  en: { lang: "en anglais", headings: ["In short", "Key points", "Figures and dates", "Actions and deadlines"] },
};

export function summaryMessages(name: string, text: string, fromParts: boolean, lang: UiLang = "fr"): Message[] {
  const { lang: language, headings: [brief, points, figures, actions] } = SUMMARY_HEADINGS[lang];
  return [
    { role: "system", content: SYSTEM },
    { role: "user", content: (fromParts
      ? `Voici les notes prises sur chaque partie du document « ${name} » :\n${quote(text)}`
      : `Voici le document « ${name} » :\n${quote(text)}`) +
      `\n\nRédige une synthèse ${language}, avec ces rubriques en gras :\n` +
      `**${brief}** : 2 à 4 phrases, de quoi parle le document et à quoi il sert.\n` +
      `**${points}** : 3 à 8 puces.\n` +
      `**${figures}** : montants, quantités, dates et délais importants, recopiés exactement (omets la rubrique s'il n'y en a pas).\n` +
      `**${actions}** : ce qui est demandé, à qui, pour quand (omets la rubrique s'il n'y en a pas).\n` +
      "Pas de citation entre crochets dans la synthèse. N'invente rien." },
  ];
}

export type Exchange = { question: string; answer: string };

export function answerMessages(question: string, passages: Passage[], docs: Doc[], previous: Exchange[]): Message[] {
  // Summaries of the documents the extracts come from help with broad questions (« de quoi parle… »)
  const summaries = docs.filter(d => d.summary && passages.some(p => p.doc === d.id)).slice(0, 2)
    .map(d => `Synthèse de « ${d.name} » :\n${plainText(d.summary).slice(0, 1000)}`).join("\n\n");
  const names = docs.length <= 10 ? docs.map(d => `« ${d.name} »`).join(", ") : `${docs.length} documents`;
  const extracts = passages
    .map((p, i) => `[${i + 1}] ${p.name}${p.loc ? ` — ${p.loc}` : ""}\n${quote(p.text)}`).join("\n\n");
  const history: Message[] = previous.slice(-2).flatMap(e => [
    { role: "user" as const, content: e.question },
    { role: "assistant" as const, content: plainText(e.answer) },   // its [n] referred to older extracts
  ]);
  return [
    { role: "system", content: SYSTEM },
    ...history,
    { role: "user", content:
      `Date du jour : ${frDate(new Date())}.\nDocuments consultés : ${names}.\n\n` +
      (summaries ? `${summaries}\n\n` : "") +
      `Extraits trouvés dans les documents :\n\n${extracts || "(aucun extrait)"}\n\n` +
      `Question : ${question}\n\nRéponds à partir de ces extraits, en citant les sources [n].` },
  ];
}

/** What the search looks for: short follow-ups (« et la date ? ») keep the previous question's subject. */
export function searchQuery(question: string, previous: Exchange[]) {
  const last = previous.at(-1)?.question;
  return last && question.length < 60 ? `${last}\n${question}` : question;
}

/** Removes [n] citations (summaries have no sources to point to, though the model sometimes adds some). */
export const stripCitations = (text: string) => text.replace(/\s?\[\d+(?:,\s*\d+)*\]/g, "");

/** Plain text for the e-mail composer and the clipboard: no citations or markdown. */
export function plainText(text: string) {
  return stripCitations(text).replace(/\*\*(.+?)\*\*/g, "$1").replace(/^#+\s*/gm, "").trim();
}

export const KIND_LABEL: Record<DocKind, string> = {
  pdf: "PDF", word: "Word", excel: "Excel", powerpoint: "PowerPoint", csv: "CSV", texte: "Texte",
};

export function partsLabel(d: Doc) {
  const n = d.parts;
  if (d.kind === "pdf") return plural(n, "{n} page", "{n} pages");
  if (d.kind === "powerpoint") return plural(n, "{n} diapositive", "{n} diapositives");
  if (d.kind === "word") return plural(n, "{n} section", "{n} sections");
  return plural(d.chunks, "{n} passage", "{n} passages");
}

export function sizeLabel(bytes: number) {
  if (bytes < 1024) return t("{n} o", { n: bytes });
  if (bytes < 1024 * 1024) return t("{n} Ko", { n: Math.round(bytes / 1024) });
  const mb = (bytes / 1024 / 1024).toFixed(1);
  return t("{n} Mo", { n: uiLang() === "fr" ? mb.replace(".", ",") : mb });
}

/** Where a passage comes from, as docs.py names it (« page 3 », « « feuille Budget », lignes 2–13 »…), for display. */
export function locLabel(loc: string) {
  if (uiLang() === "fr") return loc;
  return loc.replace(/^diapositive /, "slide ").replace(/^début$/, "start").replace(/vue d'ensemble/, "overview")
    .replace(/« feuille /, "« sheet ").replace(/, lignes /, ", rows ");
}
