// Texts sent to the model stay in French whatever the interface language; only what is shown goes through t()
import { t, type UiLang } from "./i18n";

export type Mode = "reply" | "compose" | "message" | "improve";
export type Tone = "tres-formel" | "formel" | "cordial";
export type Length = "courte" | "standard" | "detaillee";
export type Lang = "fr" | "en" | "ar" | "auto";
export type Platform = "teams" | "slack" | "whatsapp" | "linkedin" | "sms" | "autre";

export type Inputs = { received: string; recipient: string; draft: string; intent: string; platform: Platform };
export type Options = { tone: Tone; length: Length; lang: Lang; emojis: boolean };
export type Draft = { subject: string; body: string };
export type Settings = {
  name: string; title: string; company: string; phone: string;
  closing: string; extra: string; model: string;
  uiLang: UiLang;   // language of the interface (the e-mails' language is an option of each draft)
  // Working hours: free slots proposed in e-mails, reminders, sending times ("HH:MM"; workDays 1 = Monday … 7 = Sunday)
  workStart: string; workEnd: string; lunchStart: string; lunchEnd: string; workDays: number[];
};
/** A finished exchange of a conversation: what I received (if anything), my instruction and what I sent. */
export type ThreadTurn = Draft & {
  mode: Mode; received: string; date: string; intent?: string; refinements?: string[];
  receivedAt?: string;       // when the received e-mail was sent (its pasted header), else when it was pasted
};
/** A conversation: the earlier exchanges (thread), then the current one (inputs + subject/body). */
export type HistoryItem = Draft & {
  id: number; date: string; mode: Mode; inputs: Inputs; options?: Options;
  thread?: ThreadTurn[];
  notes?: string;            // context to remember for the whole conversation
  refinements?: string[];    // changes asked on the current exchange (« Plus court »…), shown in the chat
  kept?: boolean;            // the current draft was added to the profile's examples
  receivedAt?: string;       // the current exchange's received e-mail: see ThreadTurn
};
/** time: dates worked out for this prompt (today, the dates cited, my agenda), see calendar.ts timeBlock. */
export type ThreadContext = { thread: ThreadTurn[]; notes: string; time?: string };
export const noThread: ThreadContext = { thread: [], notes: "" };

/** Room for the conversation history in the prompt (fits an 8 GB GPU, same as the documents). */
export const MAIL_OPTIONS = { num_ctx: 8192 };

export const emptyInputs: Inputs = { received: "", recipient: "", draft: "", intent: "", platform: "teams" };
export const defaultOptions: Options = { tone: "formel", length: "standard", lang: "fr", emojis: false };

export const PLATFORMS: { value: Platform; label: string; prompt: string }[] = [
  { value: "teams", label: "Teams", prompt: "Microsoft Teams, entre collègues ou partenaires : direct et professionnel, salutation courte possible (« Bonjour X, »), pas de signature. Une courte liste à tirets est permise si elle aide." },
  { value: "slack", label: "Slack", prompt: "Slack : direct, un peu moins formel qu'un e-mail, pas de salutation longue ni de signature. Une courte liste à tirets est permise si elle aide." },
  { value: "whatsapp", label: "WhatsApp", prompt: "WhatsApp professionnel : très court et naturel, comme à l'oral, pas de signature." },
  { value: "linkedin", label: "LinkedIn", prompt: "message privé LinkedIn : salutation, quelques phrases au plus, appel à l'action clair, signé du prénom seulement." },
  { value: "sms", label: "SMS", prompt: "SMS : une à deux phrases, sans mise en forme." },
  { value: "autre", label: "Autre", prompt: "messagerie instantanée professionnelle : court et clair, sans signature." },
];

const MESSAGE_LENGTHS: Record<Length, string> = {
  courte: "très courte (1 à 2 phrases)",
  standard: "courte (2 à 4 phrases)",
  detaillee: "un paragraphe, ou quelques points à tirets",
};
export const defaultSettings: Settings = {
  name: "", title: "", company: "", phone: "", closing: "", extra: "", model: "mail-writer", uiLang: "fr",
  workStart: "09:00", workEnd: "18:00", lunchStart: "12:30", lunchEnd: "14:00", workDays: [1, 2, 3, 4, 5],
};

/** Identity from profil.txt, served by serve.py. The model already knows it via its Modelfile. */
export type Profile = { name: string; signature: string; knowledge: string; examples: number };
export const emptyProfile: Profile = { name: "", signature: "", knowledge: "", examples: 0 };

/** Settings from the previous version stored a default name; drop it so profil.txt takes over. */
export function initialSettings(): Settings {
  try {
    const old = JSON.parse(localStorage.getItem("mw.settings") ?? "null");
    if (old) {
      const s: Settings = { ...defaultSettings, ...old };
      if (s.name === "Mahdi Boukhouali" && !s.title && !s.company && !s.phone) s.name = "";
      return s;
    }
  } catch {
    // ignore unreadable storage
  }
  return defaultSettings;
}

export const TONES: { value: Tone; label: string; prompt: string }[] = [
  { value: "tres-formel", label: "Très formel", prompt: "très formel et protocolaire" },
  { value: "formel", label: "Formel", prompt: "formel et courtois" },
  { value: "cordial", label: "Cordial", prompt: "professionnel mais chaleureux" },
];
export const LENGTHS: { value: Length; label: string; prompt: string }[] = [
  { value: "courte", label: "Courte", prompt: "courte (3 à 5 phrases)" },
  { value: "standard", label: "Standard", prompt: "standard" },
  { value: "detaillee", label: "Détaillée", prompt: "détaillée" },
];
export const LANGS: { value: Lang; label: string; prompt: string }[] = [
  { value: "fr", label: "Français", prompt: "français" },
  { value: "en", label: "Anglais", prompt: "anglais" },
  { value: "ar", label: "Arabe", prompt: "arabe" },
  { value: "auto", label: "Comme l'e-mail reçu", prompt: "la même langue que l'e-mail reçu" },
];

export const MODES: Record<Mode, {
  label: string; title: string; description: string;
  intentLabel: string; placeholder: string; button: string; chips: string[];
}> = {
  reply: {
    label: "Répondre",
    title: "Répondre à un e-mail",
    description: "Collez l'e-mail reçu et décrivez ce que vous voulez répondre.",
    intentLabel: "Ce que je veux répondre",
    placeholder: "Ex. : accepter la réunion mais proposer jeudi à 14h, et demander l'ordre du jour.",
    button: "Rédiger la réponse",
    chips: ["Accepter", "Refuser poliment", "Demander des précisions", "Proposer une autre date",
            "Proposer des créneaux libres", "Remercier", "Accuser réception", "Je reviens vers vous rapidement"],
  },
  compose: {
    label: "E-mail",
    title: "Rédiger un nouvel e-mail",
    description: "Décrivez le message, l'assistant s'occupe de la forme.",
    intentLabel: "Objet et contenu du mail",
    placeholder: "Ex. : demander un rendez-vous la semaine prochaine pour présenter notre offre.",
    button: "Rédiger le mail",
    chips: ["Relance", "Demande de rendez-vous", "Proposer des créneaux libres", "Demande d'information", "Candidature",
            "Réclamation", "Remerciement", "Demande de devis"],
  },
  message: {
    label: "Message",
    title: "Rédiger un message",
    description: "Teams, Slack, WhatsApp, LinkedIn… un message court, sans format e-mail.",
    intentLabel: "Ce que je veux dire",
    placeholder: "Ex. : demander à Karim s'il peut me faire un point rapide sur le déploiement avant 15h.",
    button: "Rédiger le message",
    chips: ["Demander un point rapide", "Relancer", "Confirmer", "Remercier", "Prévenir d'un retard",
            "Partager une information", "Demander un avis"],
  },
  improve: {
    label: "Améliorer",
    title: "Améliorer un texte",
    description: "Corrigez et professionnalisez un brouillon existant.",
    intentLabel: "Consignes (facultatif)",
    placeholder: "Ex. : garde le même contenu, rends-le plus professionnel.",
    button: "Améliorer le texte",
    chips: ["Corriger les fautes uniquement", "Rendre plus formel", "Raccourcir", "Clarifier"],
  },
};

export const REFINEMENTS = ["Plus court", "Plus formel", "Plus chaleureux", "Plus direct", "Corriger les fautes", "Traduire en anglais"];

export function signature(s: Settings) {
  return [s.name, s.title, s.company, s.phone].filter(Boolean).join("\n");
}

export function buildPrompt(mode: Mode, inputs: Inputs, options: Options, settings: Settings, profile: Profile,
                            ctx: ThreadContext = noThread) {
  const intent = inputs.intent.trim();
  const me = settings.name || profile.name;
  const parts: string[] = [];
  const { thread } = ctx;
  if (ctx.time) parts.push(ctx.time);
  if (ctx.notes.trim()) parts.push(`Contexte de cette conversation, à respecter :\n${ctx.notes.trim()}`);
  if (thread.length && mode !== "improve") {
    // The quoted history at the bottom of the new e-mail repeats the thread: keep only what is new
    const received = stripQuoted(inputs.received);
    const what = mode === "message" ? "message" : "e-mail";
    parts.push(mode === "compose"
      ? "Tâche : rédiger un nouvel e-mail dans cette conversation (par exemple une relance ou une suite), sans nouveau message reçu de mon interlocuteur."
      : `Tâche : rédiger ma réponse au dernier ${what} reçu, dans une conversation qui se poursuit.` +
        (me ? ` Je suis ${me} ; la réponse est adressée à mon interlocuteur.` : ""));
    if (mode === "message") {
      const platform = PLATFORMS.find(p => p.value === inputs.platform) ?? PLATFORMS[0];
      parts.push(`Format : message ${platform.label} (messagerie instantanée), PAS un e-mail. Plateforme : ${platform.prompt}`);
    }
    parts.push("Historique de la conversation, du plus ancien au plus récent :\n\n" + formatThread(thread));
    if (inputs.recipient.trim()) parts.push("Destinataire : " + inputs.recipient.trim());
    if (received) parts.push(`Dernier ${what} reçu, auquel je réponds maintenant :\n"""\n${received}\n"""`);
    parts.push((mode === "compose" ? "Objet et contenu souhaités :\n" : "Ce que je veux répondre :\n") +
      (intent || "Une réponse appropriée."));
  } else if (mode === "reply") {
    parts.push("Tâche : rédiger une réponse à l'e-mail ci-dessous." +
      (me ? ` Cet e-mail m'a été envoyé, à moi (${me}).` : "") +
      " La réponse est écrite par moi et adressée à l'expéditeur de l'e-mail : salue l'expéditeur par son nom, pas moi.");
    if (inputs.received.trim()) parts.push(`E-mail reçu :\n"""\n${inputs.received.trim()}\n"""`);
    parts.push("Ce que je veux répondre :\n" + (intent || "Une réponse appropriée."));
  } else if (mode === "compose") {
    parts.push("Tâche : rédiger un nouvel e-mail.");
    if (inputs.recipient.trim()) parts.push("Destinataire : " + inputs.recipient.trim());
    parts.push("Objet et contenu souhaités :\n" + intent);
  } else if (mode === "message") {
    const platform = PLATFORMS.find(p => p.value === inputs.platform) ?? PLATFORMS[0];
    parts.push(`Tâche : rédiger un message ${platform.label} (messagerie instantanée), PAS un e-mail.` + (me ? ` Je suis ${me}.` : ""));
    parts.push("Plateforme : " + platform.prompt);
    if (inputs.recipient.trim()) parts.push("Destinataire : " + inputs.recipient.trim());
    if (inputs.received.trim()) parts.push(`Message reçu auquel je réponds :\n"""\n${inputs.received.trim()}\n"""`);
    parts.push("Ce que je veux dire :\n" + (intent || "Une réponse appropriée."));
  } else {
    parts.push("Tâche : corriger et améliorer le texte ci-dessous pour en faire un e-mail professionnel, en gardant le sens et les informations.");
    parts.push(`Texte :\n"""\n${inputs.draft.trim()}\n"""`);
    if (intent) parts.push("Consignes : " + intent);
  }

  const find = <T extends { value: string; prompt: string }>(list: T[], v: string) => list.find(x => x.value === v)!.prompt;
  const isMessage = mode === "message";
  const rules = [
    `Ton : ${find(TONES, options.tone)}.`,
    `Longueur : ${isMessage ? MESSAGE_LENGTHS[options.length] : find(LENGTHS, options.length)}.`,
    `Langue : ${find(LANGS, options.lang)}.`,
  ];
  if (isMessage) {
    rules.push("Tutoiement ou vouvoiement : fais comme mon interlocuteur ; s'il me tutoie, tutoie-le.");
    rules.push("Ne termine PAS par une formule de politesse (« Cordialement », « Bien à vous »…) ni par mon nom" +
      (inputs.platform === "linkedin" ? ", sauf mon prénom seul." : "."));
    rules.push(options.emojis ? "Un ou deux emojis pertinents sont permis." : "Pas d'emojis.");
  } else {
    // Only override the profile's signature when one is set in the page's settings
    const sig = signature(settings);
    if (sig) rules.push("Signature (remplace celle du profil) :\n" + sig);
    if (settings.closing) rules.push(`Formule de politesse à privilégier : ${settings.closing}.`);
  }
  if (settings.extra) rules.push("Consignes permanentes : " + settings.extra);
  if (thread.length && mode !== "improve") {
    rules.push("Conversation : tiens compte de tout l'historique. Reste cohérent avec ce que j'ai déjà écrit et promis, " +
      "ne redemande pas une information déjà donnée, ne répète pas mes messages précédents et ne te présente pas comme " +
      "à un premier contact. Une information donnée dans l'historique n'est pas inventée : tu peux la reprendre.");
    const subject = threadSubject(thread);
    if (!isMessage && subject) rules.push(`Objet : garde celui de la conversation, « RE : ${subject} ».`);
  }
  if (ctx.time) {
    rules.push("Dates : appuie-toi uniquement sur les repères de temps ci-dessus. Écris chaque date avec le jour de la semaine et la date " +
      "exacts : remplace « demain », « lundi prochain »… par leur date calculée (ex. « lundi 2 novembre »). " +
      "N'ajoute pas de date que je n'ai pas demandée.");
    if (ctx.time.includes("Créneaux libres"))
      rules.push("Disponibilités : pour proposer un rendez-vous, choisis 2 ou 3 de mes créneaux libres, sur des jours différents. " +
        "Ne révèle pas le contenu de mon agenda.");
    rules.push("N'emploie « Bonne soirée » ou « Bon week-end » que si c'est cohérent avec le jour et l'heure actuels.");
  }
  rules.push("N'invente aucune date, heure, montant, nom ou engagement : si une telle information n'est pas fournie ci-dessus, écris [À COMPLÉTER] à sa place.");
  rules.push(isMessage
    ? "Format : uniquement le texte du message, prêt à être collé. Pas de ligne « Objet », pas de formule de politesse d'e-mail, pas de signature, pas de guillemets autour, pas de commentaire."
    : "Format : commence par une ligne « Objet : … », puis une ligne vide, puis le corps de l'e-mail. Pas de markdown, pas de commentaire.");
  parts.push("Consignes :\n" + rules.join("\n"));
  return parts.join("\n\n");
}

/** Reminder appended to refinements so the model keeps the right output format. */
export function formatReminder(mode: Mode) {
  return mode === "message"
    ? "Garde le même format : uniquement le texte du message, sans objet ni signature."
    : "Garde le même format (ligne « Objet : … », ligne vide, corps).";
}

export function validate(mode: Mode, inputs: Inputs): string | null {
  if (mode === "reply" && !inputs.received.trim() && !inputs.intent.trim())
    return t("Collez l'e-mail reçu ou décrivez ce que vous voulez répondre.");
  if (mode === "compose" && !inputs.intent.trim()) return t("Décrivez le contenu du mail.");
  if (mode === "message" && !inputs.received.trim() && !inputs.intent.trim()) return t("Décrivez ce que vous voulez dire.");
  if (mode === "improve" && !inputs.draft.trim()) return t("Collez le texte à améliorer.");
  return null;
}

export function parseOutput(raw: string, mode: Mode = "reply"): Draft {
  const t = raw.replace(/<think>[\s\S]*?<\/think>/g, "").replace(/^\s+/, "").replace(/\*\*/g, "").replace(/[ \t]+$/gm, "");
  const m = t.match(/^(?:Objet|Sujet|Subject|الموضوع)\s*:\s*(.*)(?:\n|$)/i);
  if (mode === "message") {
    // Messages have no subject: drop one if the model added it anyway, and any wrapping quotes
    const body = (m ? t.slice(m[0].length) : t).trim().replace(/^[«"“]\s*([\s\S]*?)\s*[»"”]$/, "$1");
    return { subject: "", body: stripEmailClosing(body) };
  }
  if (m) return { subject: m[1].trim(), body: t.slice(m[0].length).replace(/^\s+/, "") };
  return { subject: "", body: t };
}

const CLOSING_RE = /^((bien|très) )?cordialement|^bien à (vous|toi)|^(sincères |meilleures )?salutations|^(best |kind |warm )?regards|^best,?$/i;

/** Removes an e-mail style closing (« Cordialement, » + signature) that ends an instant message. */
function stripEmailClosing(body: string) {
  const lines = body.split("\n");
  const last = lines.length - 1;
  for (let i = last; i >= Math.max(0, last - 5); i--) {
    if (CLOSING_RE.test(lines[i].trim()) && lines[i].trim().length <= 40) {
      return lines.slice(0, i).join("\n").trimEnd();
    }
  }
  return body;
}

export function draftText(d: Draft) {
  return (d.subject.trim() ? `Objet : ${d.subject.trim()}\n\n` : "") + d.body;
}

/* Flag dates, times and amounts in the draft that the user never provided */
const MONTHS = "janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre";
const DAYS = "lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche";
const FACT_RE = new RegExp(
  `\\b(?:${DAYS})\\s+\\d{1,2}(?:er)?(?:\\s+(?:${MONTHS}))?(?:\\s+\\d{4})?` +   // lundi 25 septembre
  `|\\b\\d{1,2}(?:er)?\\s+(?:${MONTHS})(?:\\s+\\d{4})?` +                     // 25 septembre 2026
  `|\\b\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?\\b` +                          // 25/09/2026
  `|\\b\\d{1,2}\\s?h\\s?\\d{0,2}\\b` +                                        // 14h30
  `|\\d[\\d\\s.,]*\\s?(?:€|euros?|EUR|MAD|DH|dirhams?|\\$|%)`,                // 1 200 €
  "gi");

export function findUnverified(draft: Draft, inputs: Inputs, settings: Settings, profile: Profile,
                               ctx: ThreadContext = noThread): string[] {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  const source = norm([inputs.received, inputs.intent, inputs.draft, inputs.recipient, signature(settings),
                       profile.signature, profile.knowledge, settings.extra, threadText(ctx), ctx.time ?? ""].join(" "));
  const found = `${draft.subject}\n${draft.body}`.match(FACT_RE) ?? [];
  // « jeudi 29 octobre 2026 » is given when « jeudi 29 octobre » is (the coming days are listed without their year)
  return [...new Set(found.map(f => f.trim()))].filter(f => !source.includes(norm(f)) && !source.includes(norm(f).replace(/\s+\d{4}$/, "")));
}

/* ---------- Conversations ---------- */

// Where the quoted history starts in a pasted reply (Outlook, Gmail, Apple Mail, forwards)
const QUOTE_START_RE = /^(-{2,}\s*(original message|message d'origine|message transféré|forwarded message).*|_{10,}|(de|from|von)\s*:.+)$/i;
const WROTE_RE = /^(le|on)\s.+(a écrit|wrote)\s*:?$/i;

/** The new part of a pasted e-mail, without the quoted conversation below it. */
export function stripQuoted(text: string) {
  const t = text.trim();
  const lines = t.split("\n");
  for (let i = 1; i < lines.length; i++) {   // from line 1: the pasted e-mail may start with its own « De : » header
    const line = lines[i].trim();
    const two = `${line} ${lines[i + 1]?.trim() ?? ""}`;   // « Le lun. 12 oct. à 10:00, X a\nécrit : »
    if (QUOTE_START_RE.test(line) || WROTE_RE.test(line) || (/^(le|on)\s/i.test(line) && WROTE_RE.test(two))) {
      const head = lines.slice(0, i).join("\n").trim();
      return head.length >= 20 ? head : t;
    }
  }
  return lines.filter(l => !l.trimStart().startsWith(">")).join("\n").trim();
}

const SUBJECT_PREFIX_RE = /^\s*((re|r[ée]p|r[ée]f|tr|fw|fwd|aw|wg|sv)\s*(\[\d+\])?\s*:\s*)+/i;
const normSubject = (s: string) => s.replace(SUBJECT_PREFIX_RE, "").replace(/\s+/g, " ").trim().toLowerCase();

/** A subject without « RE : », « TR : »… */
export const cleanSubject = (s: string) => s.replace(SUBJECT_PREFIX_RE, "").trim();

/** The conversation's subject, without « RE : ». */
export function threadSubject(thread: ThreadTurn[]) {
  const s = thread.find(t => t.subject.trim())?.subject ?? "";
  return s.replace(SUBJECT_PREFIX_RE, "").trim();
}

/** Everything said in the conversation, for the fact and grammar checks. */
export function threadText(ctx: ThreadContext) {
  return [ctx.notes, ...ctx.thread.flatMap(t => [t.received, t.subject, t.body])].join("\n");
}

const THREAD_CHARS = 12000;   // about 4 000 tokens of history
const shorten = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()} […]` : text);

/** The earlier exchanges for the prompt. Recent ones in full; when too long, older ones are shortened. */
function formatThread(thread: ThreadTurn[]) {
  const block = (t: ThreadTurn, i: number, max: number) => {
    const date = new Date(t.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
    const lines = [`Échange ${i + 1} (${date}) :`];
    if (t.received.trim()) lines.push(`Reçu de mon interlocuteur :\n"""\n${shorten(t.received.trim(), max)}\n"""`);
    lines.push(`${t.received.trim() ? "Ma réponse envoyée" : "Mon message envoyé"}${t.subject ? ` (objet : ${t.subject})` : ""} :\n` +
      `"""\n${shorten(t.body.trim(), max)}\n"""`);
    return lines.join("\n");
  };
  const out: string[] = [];
  let used = 0;
  for (let i = thread.length - 1; i >= 0; i--) {
    const full = block(thread[i], i, 5000);
    const text = used + full.length <= THREAD_CHARS || i === thread.length - 1 ? full : block(thread[i], i, 400);
    if (used + text.length > THREAD_CHARS && i > 0 && i < thread.length - 1) {
      out.unshift(`(${i} échange${i > 1 ? "s" : ""} plus ancien${i > 1 ? "s" : ""} non repris)`);
      out.unshift(block(thread[0], 0, 400));   // the first exchange sets the context
      break;
    }
    out.unshift(text);
    used += text.length;
  }
  return out.join("\n\n");
}

/** A history item's current exchange, as a finished turn of its thread. */
export function turnOf(h: HistoryItem): ThreadTurn {
  return {
    mode: h.mode, received: stripQuoted(h.inputs.received), intent: h.inputs.intent, refinements: h.refinements,
    subject: h.subject, body: h.body, date: h.date, receivedAt: h.receivedAt,
  };
}

/**
 * The conversation a pasted e-mail most likely continues: same subject (« RE : … »), or it quotes
 * what I sent (or what was received) earlier in that conversation.
 */
export function findThread(received: string, history: HistoryItem[]): HistoryItem | null {
  if (received.trim().length < 40) return null;
  const norm = (s: string) => s.replace(/^[ \t]*>+[ \t]?/gm, "").replace(/\s+/g, " ").trim().toLowerCase();
  const pasted = norm(received);
  const subject = normSubject(received.match(/^\s*(?:objet|subject|sujet)\s*:\s*(.+)$/im)?.[1] ?? "");
  const candidates = history
    .filter(h => h.mode !== "improve" && h.body.trim() && norm(h.inputs.received) !== pasted)   // not the same e-mail again
    .map(h => {
      const turns = [...(h.thread ?? []), turnOf(h)];
      return {
        h,
        subjects: turns.map(t => normSubject(t.subject)).filter(s => s.length >= 4),
        lines: new Set(turns.flatMap(t => `${t.body}\n${t.received}`.split("\n")).map(norm).filter(l => l.length >= 30)),
      };
    });
  // Lines found in several conversations (my usual closing, signature…) say nothing about which one this is
  const count = new Map<string, number>();
  for (const c of candidates) for (const l of c.lines) count.set(l, (count.get(l) ?? 0) + 1);

  let best: HistoryItem | null = null;
  let bestScore = 0;
  for (const c of candidates) {
    const own = [...c.lines].filter(l => count.get(l) === 1);
    const hits = own.filter(l => pasted.includes(l)).length;
    const score = (subject && c.subjects.includes(subject) ? 2 : 0) + (hits >= 2 || (hits === 1 && own.length <= 2) ? 3 : 0);
    if (score > bestScore) { best = c.h; bestScore = score; }   // history is newest first: ties keep the most recent
  }
  return best;
}
