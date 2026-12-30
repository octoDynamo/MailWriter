import { AnimatePresence, motion } from "motion/react";
import { CalendarClock, CornerDownRight, Menu, MessagesSquare, PenLine, SquarePen, X, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CalendarEditor, CalendarView, TodayPanel } from "./components/CalendarView";
import { ChatThread, MODE_ICONS, type KeepState, type Phase, type QuickPlan, type Sent } from "./components/Chat";
import { ChatComposer } from "./components/ChatComposer";
import { DocsView } from "./components/DocsView";
import { ProfileDialog } from "./components/ProfileDialog";
import { SettingsDialog } from "./components/SettingsDialog";
import { Sidebar, type Status, type View } from "./components/Sidebar";
import { Toasts, cn, relativeDate, spring, type ToastItem } from "./components/ui";
import { addExample, type ExampleData } from "./lib/api";
import {
  addWorkdays, dueItems, nextWorkStart, proposals as findProposals, timeBlock, type CalItem, type NewItem,
} from "./lib/calendar";
import { plural, setUiLang, t } from "./lib/i18n";
import {
  MAIL_OPTIONS, MODES, PLATFORMS, buildPrompt, cleanSubject, defaultOptions, draftText, emptyInputs, emptyProfile, findThread,
  findUnverified, formatReminder, initialSettings, parseOutput, stripQuoted, threadSubject, threadText, turnOf, validate,
  type Draft, type HistoryItem, type Inputs, type Mode, type Options, type Profile, type Settings, type ThreadTurn,
} from "./lib/mail";
import { listModels, streamChat, type Message } from "./lib/ollama";
import { useStored } from "./lib/storage";
import { fmtDay, fmtTime, fromDay, mailDate, toDay, toTime, wrongWeekdays } from "./lib/time";

const emptyDraft: Draft = { subject: "", body: "" };
const INITIAL_SETTINGS = initialSettings();

/** How a result is saved: as a new conversation, or into the open one (a new exchange, or another version). */
type Save = { update: boolean; thread: ThreadTurn[]; refinements: string[]; exchange?: Sent };

export default function App() {
  const [theme, setTheme] = useStored<"light" | "dark">("mw.theme", "dark");
  const [settings, setSettings] = useStored<Settings>("mw.settings.v2", INITIAL_SETTINGS);
  setUiLang(settings.uiLang);   // before anything renders: every component below translates with t()
  const [profile, setProfile] = useState<Profile>(emptyProfile);
  const [history, setHistory] = useStored<HistoryItem[]>("mw.history", []);
  const [options, setOptions] = useStored<Options>("mw.options", defaultOptions);
  const [view, setView] = useStored<View>("mw.view", "mail");
  const [calendar, setCalendar] = useStored<CalItem[]>("mw.calendar", []);
  const [editing, setEditing] = useState<CalItem | NewItem | null>(null);   // calendar entry in the editor

  // Composer (bottom): the next message
  const [mode, setMode] = useState<Mode>("reply");
  const [inputs, setInputs] = useState<Inputs>(emptyInputs);
  const [followUp, setFollowUp] = useState(false);   // with a draft shown: write a new message instead of changing it
  // Conversation (above): earlier exchanges, then the current one (what was sent, changes asked, the draft)
  const [thread, setThread] = useState<ThreadTurn[]>([]);
  const [sent, setSent] = useState<Sent | null>(null);
  const [refinements, setRefinements] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [notes, setNotes] = useState("");                   // context to remember for this conversation
  const [activeId, setActiveId] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);   // conversation suggestion the user declined

  const [phase, setPhase] = useState<Phase>("idle");
  const [conversation, setConversation] = useState<Message[]>([]);   // messages behind the current draft
  const [baseMessages, setBaseMessages] = useState<Message[] | null>(null);
  const [resultVersion, setResultVersion] = useState(0);   // bumped when a result is ready (triggers grammar check)
  const [keepState, setKeepState] = useState<KeepState>("idle");

  const [status, setStatus] = useState<Status>("checking");
  const [models, setModels] = useState<string[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const intentRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => { document.documentElement.classList.toggle("dark", theme === "dark"); }, [theme]);

  const toast = useCallback((text: string, tone: ToastItem["tone"] = "default", ms = 2400) => {
    const id = Date.now() + Math.random();
    setToasts(list => [...list, { id, text, tone }]);
    setTimeout(() => setToasts(list => list.filter(x => x.id !== id)), ms);
  }, []);

  /* ---------- Ollama status ---------- */
  const checkStatus = useCallback(async () => {
    try {
      const names = await listModels();
      setModels(names);
      setStatus(names.includes(settings.model) ? "ready" : "missing");
    } catch {
      setStatus("offline");
    }
  }, [settings.model]);

  useEffect(() => {
    checkStatus();
    const timer = setInterval(checkStatus, 15000);
    return () => clearInterval(timer);
  }, [checkStatus]);

  /* ---------- Profile (profil.txt, served locally by serve.py) ---------- */
  const loadProfile = useCallback(() => {
    fetch("profile.json", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : emptyProfile))
      .then(p => setProfile({ ...emptyProfile, ...p }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadProfile();
    window.addEventListener("focus", loadProfile);
    return () => window.removeEventListener("focus", loadProfile);
  }, [loadProfile]);

  /* ---------- History ---------- */
  const saveToHistory = (d: Draft, s: Save) => {
    const date = new Date().toISOString();
    if (s.update && activeId != null && history.some(h => h.id === activeId)) {
      // The conversation moves to the top of the list
      setHistory(h => {
        const item = h.find(x => x.id === activeId)!;
        const next: HistoryItem = {
          ...item, ...d, date, thread: s.thread, notes, refinements: s.refinements, kept: false,
          ...(s.exchange && { mode: s.exchange.mode, inputs: s.exchange.inputs, options: s.exchange.options, receivedAt: s.exchange.receivedAt }),
        };
        return [next, ...h.filter(x => x.id !== activeId)];
      });
      return;
    }
    const ex = s.exchange ?? sent;
    if (!ex) return;
    const item: HistoryItem = {
      id: Date.now(), date, mode: ex.mode, inputs: ex.inputs, options: ex.options, ...d,
      thread: s.thread, notes, refinements: s.refinements, receivedAt: ex.receivedAt,
    };
    setHistory(h => [item, ...h].slice(0, 100));
    setActiveId(item.id);
  };

  const commitDraft = (d: Draft = draft) => {
    if (activeId == null) return;
    setHistory(h => h.map(x => (x.id === activeId ? { ...x, ...d } : x)));
  };

  /* ---------- « Garder comme exemple »: adds the result to profil.txt and rebuilds the model ---------- */
  const keepExample = async () => {
    if (!sent) return;
    const src = sent.inputs;   // the inputs the result was written from, not what is typed now
    const ex: ExampleData = { received: src.received, intent: src.intent, subject: draft.subject, reply: draft.body, platform: "" };
    if (sent.mode === "message") {
      ex.platform = PLATFORMS.find(p => p.value === src.platform)?.label ?? "Teams";
      ex.subject = "";
    } else if (sent.mode === "compose") {
      ex.received = "";
      ex.intent = (src.recipient ? `Destinataire : ${src.recipient}\n` : "") + src.intent;
    } else if (sent.mode === "improve") {
      ex.received = "";
      ex.intent = "Corriger et améliorer ce brouillon pour en faire un e-mail professionnel :\n" + src.draft +
        (src.intent ? `\nConsignes : ${src.intent}` : "");
    }
    const id = activeId;
    setKeepState("saving");
    try {
      const res = await addExample(ex);
      setKeepState("saved");
      // Remembered with the conversation, so the star stays off after a reload
      if (id != null) setHistory(h => h.map(x => (x.id === id ? { ...x, kept: true } : x)));
      toast(res.duplicate ? t("Déjà dans vos exemples")
        : t("Exemple ajouté — le modèle s'en inspirera ({n} au total)", { n: res.examples }));
      loadProfile();
    } catch (e) {
      setKeepState("idle");
      toast(t("Erreur : {message}", { message: (e as Error).message }), "error");
    }
  };

  /* ---------- Generation ---------- */
  const run = async (messages: Message[], kind: Mode, save: Save, onEmpty?: () => void) => {
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setPhase("waiting");
    setDraft(emptyDraft);
    setKeepState("idle");
    let raw = "";
    try {
      raw = await streamChat(settings.model, messages, text => {
        raw = text;
        setPhase("streaming");
        setDraft(parseOutput(text, kind));
      }, ctrl.signal, MAIL_OPTIONS);
      setConversation([...messages, { role: "assistant", content: raw }]);
      saveToHistory(parseOutput(raw, kind), save);
      setResultVersion(v => v + 1);
    } catch (e) {
      const err = e as Error;
      if (err.name === "AbortError") {
        toast(t("Rédaction arrêtée"));
        setConversation([...messages, { role: "assistant", content: raw }]);
      } else {
        toast(status === "offline" ? t("Ollama n'est pas démarré") : t("Erreur : {message}", { message: err.message }), "error");
        if (!raw) onEmpty?.();
        checkStatus();
      }
    } finally {
      abortRef.current = null;
      setPhase("idle");
    }
  };

  const busy = phase !== "idle";
  const hasNew = mode === "improve" ? !!inputs.draft.trim() : !!inputs.received.trim();
  const refining = sent != null && !hasNew && !followUp;
  // A new message goes into the open conversation; an « Améliorer » result is not one, so it starts a new conversation
  const continuing = sent != null ? sent.mode !== "improve" : thread.length > 0;

  /** The exchange on screen, as a finished turn of the conversation. */
  const currentTurn = (): ThreadTurn => ({
    mode: sent!.mode, received: stripQuoted(sent!.inputs.received), intent: sent!.inputs.intent, refinements,
    receivedAt: sent!.receivedAt,
    subject: draft.subject, body: draft.body, date: history.find(h => h.id === activeId)?.date ?? new Date().toISOString(),
  });

  const send = () => {
    if (busy || view !== "mail") return;
    if (refining) {
      const instruction = inputs.intent.trim();
      if (!instruction) return toast(t("Écrivez ce qu'il faut modifier."), "error");
      setInputs(i => ({ ...i, intent: "" }));
      return refine(instruction);
    }
    // Without a new e-mail, a « reply » inside a conversation is a follow-up I write (e.g. a reminder)
    const kind: Mode = continuing && sent && mode === "reply" && !inputs.received.trim() ? "compose" : mode;
    const err = validate(kind, inputs);
    if (err) return toast(err, "error");

    const nextThread = sent ? (continuing ? [...thread, currentTurn()] : []) : thread;
    const update = activeId != null && continuing;
    const typed = inputs;
    const now = new Date();
    const received = kind === "improve" ? "" : typed.received;
    const receivedAt = received.trim() ? (mailDate(received, now) ?? now).toISOString() : undefined;
    const time = timeBlock({ now, intent: typed.intent, received, receivedAt, items: calendar, work: settings, convId: update ? activeId : null });
    const exchange: Sent = { mode: kind, inputs, options, at: now.toISOString(), receivedAt, time };
    // They answered, or I am writing the reminder: the reminders of this conversation are done
    if (update) setCalendar(c => c.map(x => (x.convId === activeId && x.kind === "followup" && !x.done &&
      (received.trim() || x.day <= toDay(now)) ? { ...x, done: true } : x)));
    setThread(nextThread);
    setSent(exchange);
    setRefinements([]);
    setFollowUp(false);
    setDismissed(null);
    setInputs(i => ({ ...emptyInputs, recipient: i.recipient, platform: i.platform }));
    if (!update) setActiveId(null);
    const base: Message[] = [{ role: "user", content: buildPrompt(kind, typed, options, settings, profile, { thread: nextThread, notes, time }) }];
    setBaseMessages(base);
    // Nothing came back: take the message back into the composer rather than losing it
    run(base, kind, { update, thread: nextThread, refinements: [], exchange }, () => {
      setSent(null);
      setThread(thread);
      setInputs(typed);
    });
  };

  const regenerate = () => {
    if (!baseMessages || busy || !sent) return;
    const msgs = conversation.length
      ? [...baseMessages, { role: "assistant" as const, content: draftText(draft) },
         { role: "user" as const, content: `Propose une autre version, formulée différemment, avec les mêmes consignes. ${formatReminder(sent.mode)}` }]
      : baseMessages;
    const next = [...refinements, "Autre version"];
    setRefinements(next);
    run(msgs, sent.mode, { update: true, thread, refinements: next });
  };

  const refine = (instruction: string) => {
    if (!conversation.length || busy || !sent) return toast(t("Rédigez d'abord un texte."));
    const what = sent.mode === "message" ? "le message" : "l'e-mail";
    const next = [...refinements, instruction];
    setRefinements(next);
    run([
      ...conversation.slice(0, -1),
      { role: "assistant", content: draftText(draft) },   // keeps manual edits
      { role: "user", content: `Modifie ${what} : ${instruction}. ${formatReminder(sent.mode)}` },
    ], sent.mode, { update: true, thread, refinements: next });
  };

  const stop = () => abortRef.current?.abort();

  /** Empties the conversation; the composer keeps what is typed unless clearComposer. */
  const resetConversation = (clearComposer: boolean) => {
    stop();
    if (clearComposer) setInputs(emptyInputs);
    setThread([]);
    setSent(null);
    setRefinements([]);
    setDraft(emptyDraft);
    setConversation([]);
    setBaseMessages(null);
    setActiveId(null);
    setNotes("");
    setFollowUp(false);
    setKeepState("idle");
    setDismissed(null);
  };

  const newDraft = () => {
    resetConversation(true);
    setDrawerOpen(false);
    setView("mail");
    setTimeout(() => intentRef.current?.focus());
  };

  // Leave the conversation but keep what was typed, to send it as a new one
  const detach = () => {
    const left = activeId;
    resetConversation(false);
    setDismissed(left);
  };

  // A pasted e-mail continues an earlier conversation: reopen it, the e-mail will be its next exchange
  const attachThread = (h: HistoryItem) => {
    if (busy) return;
    resetConversation(false);
    setThread([...(h.thread ?? []), turnOf(h)]);
    setNotes(h.notes ?? "");
    setActiveId(h.id);
    setMode(h.mode === "message" ? "message" : "reply");
    setInputs(i => ({ ...i, recipient: h.inputs.recipient, platform: h.inputs.platform }));
    if (h.options) setOptions({ ...defaultOptions, ...h.options });
    toast(t("Suite de la conversation « {subject} »", { subject: h.subject || t("sans objet") }));
  };

  const suggestion = useMemo(() => {
    if (sent || thread.length || (mode !== "reply" && mode !== "message")) return null;
    const h = findThread(inputs.received, history);
    return h && h.id !== dismissed ? h : null;
  }, [sent, thread.length, mode, inputs.received, history, dismissed]);

  // Keep the conversation's notes with it
  useEffect(() => {
    if (activeId == null) return;
    setHistory(h => (h.some(x => x.id === activeId && (x.notes ?? "") !== notes)
      ? h.map(x => (x.id === activeId ? { ...x, notes } : x)) : h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes]);

  /* ---------- From the documents: « Rédiger un e-mail avec ceci » ---------- */
  const draftFromDoc = (text: string) => {
    newDraft();
    setMode("compose");
    setInputs({ ...emptyInputs, intent: `${t("Rédige un e-mail à partir des informations suivantes :")}\n${text}` });
    toast(t("Repris dans « Nouvel e-mail » : précisez le destinataire et la demande"));
  };

  const openHistory = (h: HistoryItem) => {
    if (busy) return;
    const opts = { ...defaultOptions, ...(h.options ?? options) };
    const hInputs = { ...emptyInputs, ...h.inputs };
    resetConversation(false);
    const time = timeBlock({ now: new Date(h.date), intent: hInputs.intent, received: h.mode === "improve" ? "" : hInputs.received,
      receivedAt: h.receivedAt, items: calendar, work: settings, convId: h.id });
    setSent({ mode: h.mode ?? "reply", inputs: hInputs, options: opts, at: h.date, receivedAt: h.receivedAt, time });
    setThread(h.thread ?? []);
    setRefinements(h.refinements ?? []);
    setDraft({ subject: h.subject, body: h.body });
    if (h.kept) setKeepState("saved");
    setNotes(h.notes ?? "");
    setActiveId(h.id);
    const base: Message[] = [{ role: "user", content: buildPrompt(h.mode ?? "reply", hInputs, opts, settings, profile,
      { thread: h.thread ?? [], notes: h.notes ?? "", time }) }];
    setBaseMessages(base);
    setConversation([...base, { role: "assistant", content: draftText(h) }]);
    // The next message continues this conversation, in the same way
    setMode(h.mode === "message" ? "message" : h.mode === "improve" ? "improve" : "reply");
    setInputs(i => ({ ...i, recipient: hInputs.recipient, platform: hInputs.platform }));
    setOptions(opts);
    setResultVersion(v => v + 1);
    setDrawerOpen(false);
    setView("mail");
  };

  const deleteHistory = (id: number) => {
    setHistory(h => h.filter(x => x.id !== id));
    unlinkCalendar(x => x === id);
    if (activeId === id) resetConversation(false);
  };

  /* ---------- Calendar ---------- */
  // A deleted conversation: its sendings and reminders go, its notes and dates stay without the link
  const unlinkCalendar = (gone: (convId: number) => boolean) => setCalendar(c => c
    .filter(x => x.convId == null || !gone(x.convId) || (x.kind !== "send" && x.kind !== "followup"))
    .map(x => (x.convId != null && gone(x.convId) ? { ...x, convId: undefined, turn: undefined } : x)));

  const addItem = (item: NewItem) => {
    setCalendar(c => [...c, { ...item, id: Date.now() + Math.floor(Math.random() * 1000) }]);
    // Reminders can also show as system notifications (asked once)
    if ((item.kind === "send" || item.kind === "followup") && "Notification" in window && Notification.permission === "default")
      Notification.requestPermission().catch(() => {});
  };

  const saveItem = (item: CalItem | NewItem) => {
    if ("id" in item) {
      setCalendar(c => c.map(x => (x.id === item.id
        ? { ...item, notified: x.notified && x.day === item.day && x.time === item.time && !!x.done === !!item.done } : x)));
    } else addItem(item);
    setEditing(null);
    toast(t("Calendrier mis à jour"));
  };

  const deleteItem = (id: number) => { setCalendar(c => c.filter(x => x.id !== id)); setEditing(null); toast(t("Entrée supprimée")); };
  const toggleItem = (item: CalItem) => setCalendar(c => c.map(x => (x.id === item.id ? { ...x, done: !x.done } : x)));

  /** From the chat: add a ready-made entry, or open the editor to complete it. */
  const plan = (item: NewItem, direct = false) => {
    if (!direct) return setEditing(item);
    addItem(item);
    const date = fmtDay(item.day);
    toast(item.kind === "send" ? t("Envoi programmé : {date} à {time}", { date, time: fmtTime(item.time ?? settings.workStart) })
      : t("Relance prévue le {date}", { date }));
  };

  const openConversation = (id: number) => {
    const h = history.find(x => x.id === id);
    if (h) openHistory(h);
    else toast(t("Conversation introuvable"), "error");
  };

  // « Rédiger la relance »: back in the conversation, the composer ready for a follow-up
  const followUpFrom = (item: CalItem) => {
    const h = history.find(x => x.id === item.convId);
    if (!h || busy) return;
    openHistory(h);
    setFollowUp(true);
    setInputs(i => ({ ...i, received: "", intent: t("Relance courtoise : je n'ai pas encore eu de réponse à mon dernier message.") }));
    setTimeout(() => intentRef.current?.focus());
  };

  // Reminders: when a sending or a reminder is due (checked every 30 s)
  useEffect(() => {
    const check = () => {
      const due = dueItems(calendar).filter(x => !x.notified);
      if (!due.length) return;
      for (const x of due) {
        const text = x.kind === "send" ? t("C'est l'heure d'envoyer « {title} »", { title: x.title })
          : t("Relance à faire : « {title} »", { title: x.title });
        toast(text, "default", 8000);
        try {
          if ("Notification" in window && Notification.permission === "granted") new Notification("Mail Writer", { body: text });
        } catch {
          // notifications unavailable
        }
      }
      setCalendar(c => c.map(x => (due.some(d => d.id === x.id) ? { ...x, notified: true } : x)));
    };
    check();
    const timer = setInterval(check, 30000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendar]);

  /* ---------- Keyboard shortcuts ---------- */
  const sendRef = useRef(send);
  sendRef.current = send;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "Enter") { e.preventDefault(); sendRef.current(); }
      if (e.key === "Escape") abortRef.current?.abort();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const unverified = useMemo(
    () => (busy || !sent ? [] : findUnverified(draft, sent.inputs, settings, profile, { thread, notes, time: sent.time })),
    [busy, sent, draft, settings, profile, thread, notes],
  );

  // « lundi 3 novembre » when the 3rd is a Tuesday
  const dateIssues = useMemo(() => (busy || !sent ? [] : wrongWeekdays(`${draft.subject}\n${draft.body}`, new Date(sent.at)).map(r =>
    t("« {text} » : le {date} tombe un {weekday}", {
      text: r.text, date: fmtDay(toDay(r.start), { day: "numeric", month: "long" }), weekday: fmtDay(toDay(r.start), { weekday: "long" }),
    }))), [busy, sent, draft]);

  /* ---------- Calendar, for the open conversation ---------- */
  const convTitle = cleanSubject(threadSubject(thread) || (sent?.mode !== "message" ? draft.subject : "")) ||
    draft.body.replace(/\s+/g, " ").slice(0, 60);
  const agenda = useMemo(() => calendar.filter(x => activeId != null && x.convId === activeId), [calendar, activeId]);
  const due = dueItems(calendar);
  const planned = useMemo(() => new Set(calendar.filter(x => !x.done && x.convId != null && (x.kind === "send" || x.kind === "followup"))
    .map(x => x.convId!)), [calendar]);

  const proposals = useMemo(() => (busy || !sent ? [] : findProposals({
    now: new Date(), mode: sent.mode, received: sent.mode === "improve" ? "" : sent.inputs.received, receivedAt: sent.receivedAt,
    at: sent.at, draft, items: calendar, convId: activeId, work: settings, subject: convTitle,
  })), [busy, sent, draft, calendar, activeId, settings, convTitle]);

  const quickPlans = useMemo((): QuickPlan[] => {
    if (activeId == null) return [];
    const now = new Date();
    const dayLabel = (d: Date) => (toDay(d) === toDay(now) ? t("Aujourd'hui")
      : toDay(d) === toDay(new Date(now.getTime() + 86400000)) ? t("Demain") : fmtDay(toDay(d)));
    const entry = (kind: "send" | "followup", d: Date, time: string): NewItem => ({ kind, title: convTitle, day: toDay(d), time, convId: activeId });
    // Outside working hours: when work starts. During: in an hour, or the next working morning
    const start = nextWorkStart(now, settings);
    const sends = start ? [start] : [new Date(Math.ceil((now.getTime() + 3600000) / 900000) * 900000),
      fromDay(toDay(addWorkdays(now, 1, settings)), settings.workStart)];
    return [
      ...sends.map((d): QuickPlan => ({ group: "send", label: t("{date} à {time}", { date: dayLabel(d), time: fmtTime(toTime(d)) }),
        item: entry("send", d, toTime(d)) })),
      ...[2, 5].map((n): QuickPlan => {
        const d = addWorkdays(now, n, settings);
        return { group: "followup", label: t("Dans {n} jours ouvrés · {date}", { n, date: fmtDay(toDay(d)) }), item: entry("followup", d, settings.workStart) };
      }),
    ];
  }, [activeId, settings, convTitle]);

  // Words the grammar checker should not flag: what the user typed and their profile
  const src = sent?.inputs ?? inputs;
  const known = [src.received, src.intent, src.draft, src.recipient, profile.knowledge, profile.signature,
                 settings.name, threadText({ thread, notes })].join("\n");

  const openProfile = () => { setProfileOpen(true); setSettingsOpen(false); setDrawerOpen(false); };

  const sidebar = (
    <Sidebar
      history={history} activeId={activeId} status={status} model={settings.model} theme={theme}
      view={view} onView={v => { setView(v); setDrawerOpen(false); }} due={due.length} planned={planned}
      examples={profile.examples}
      onOpen={openHistory} onDelete={deleteHistory} onClearAll={() => { setHistory([]); unlinkCalendar(() => true); resetConversation(false); }}
      onNew={newDraft} onSettings={() => { setSettingsOpen(true); setDrawerOpen(false); }} onProfile={openProfile}
      onToggleTheme={() => setTheme(th => (th === "dark" ? "light" : "dark"))}
    />
  );

  const exchanges = thread.length + (sent ? 1 : 0);
  const subject = threadSubject(thread) || (sent?.mode !== "message" ? draft.subject : "");
  const heading = view === "docs"
    ? { title: t("Documents"), description: t("Résumez vos fichiers et posez-leur des questions : tout est analysé sur ce PC.") }
    : view === "calendar"
    ? { title: t("Calendrier"), description: t("E-mails reçus et rédigés, envois programmés, relances, notes et échéances") }
    : exchanges
      ? { title: subject || t(MODES[sent?.mode ?? mode].title), description: plural(exchanges, "{n} échange", "{n} échanges") }
      : { title: t("Nouvelle conversation"), description: t("100 % local · privé") };

  // They ask to meet: offer to answer with my free slots
  const wantsSlots = !refining && mode !== "improve" && MEETING_RE.test(stripQuoted(inputs.received)) && !/cr[ée]neau|slot/i.test(inputs.intent);
  const offerSlots = () => {
    const phrase = t("Propose 2 ou 3 de mes créneaux libres.");
    setInputs(i => ({ ...i, intent: i.intent.trim() ? `${i.intent.trim()}${/[.!?]$/.test(i.intent.trim()) ? "" : "."} ${phrase}` : phrase }));
    intentRef.current?.focus();
  };

  /* ---------- Above the composer: what « Envoyer » will do ---------- */
  const context = (
    <AnimatePresence initial={false}>
      {wantsSlots && (
        <ContextBar key="slots" icon={CalendarClock}>
          <span className="min-w-0 flex-1">{t("On vous demande vos disponibilités ?")}</span>
          <button className="btn btn-ghost h-7 px-2 text-[12px] font-medium text-accent" onClick={offerSlots}>
            {t("Proposer mes créneaux libres")}
          </button>
        </ContextBar>
      )}
      {suggestion && (
        <ContextBar key="suggestion" icon={MessagesSquare}>
          <span className="min-w-0 flex-1">
            {mode === "message" ? t("Ce message") : t("Cet e-mail")} {t("semble faire suite à")}{" "}
            <b className="font-medium">« {suggestion.subject || t("sans objet")} »</b> ({relativeDate(suggestion.date).toLowerCase()}).
          </span>
          <button className="btn h-7 border-transparent bg-accent px-2.5 text-[12px] text-white hover:border-transparent hover:bg-accent-2"
            onClick={() => attachThread(suggestion)}>{t("Continuer")}</button>
          <button className="btn btn-ghost h-7 px-2 text-[12px] text-muted" onClick={() => setDismissed(suggestion.id)}>{t("Non")}</button>
        </ContextBar>
      )}
      {sent && !hasNew && (
        <ContextBar key="target" icon={followUp ? CornerDownRight : PenLine}>
          <span className="min-w-0 flex-1">
            {followUp ? (continuing ? t("Nouveau message dans la conversation") : t("Nouvelle conversation"))
              : t("Votre consigne modifiera la dernière réponse")}
          </span>
          <button className="btn btn-ghost h-7 px-2 text-[12px] font-medium text-accent" onClick={() => setFollowUp(f => !f)}>
            {followUp ? t("Modifier plutôt la dernière réponse") : t("Écrire un nouveau message")}
          </button>
        </ContextBar>
      )}
      {continuing && (hasNew || !sent) && (
        <ContextBar key="thread" icon={CornerDownRight}>
          <span className="min-w-0 flex-1 truncate">
            {subject ? t("Suite de la conversation « {subject} »", { subject }) : t("Suite de la conversation")}
          </span>
          <button className="btn btn-ghost h-7 px-2 text-[12px] text-muted" onClick={detach}
            title={t("Rédiger plutôt comme une nouvelle conversation")}>
            <X className="size-3.5" /> {t("Détacher")}
          </button>
        </ContextBar>
      )}
    </AnimatePresence>
  );

  return (
    <div className="flex h-full overflow-hidden bg-bg">
      {/* Sidebar (desktop) */}
      <aside className="hidden w-[280px] shrink-0 border-r border-border bg-surface lg:block">
        {sidebar}
      </aside>

      {/* Sidebar (mobile drawer) */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setDrawerOpen(false)}
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
            <motion.aside className="fixed inset-y-0 left-0 z-40 w-[290px] border-r border-border bg-surface lg:hidden"
              initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }} transition={spring}>
              {sidebar}
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* Main */}
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border bg-surface px-4 lg:px-6">
          <button className="btn btn-ghost size-9 p-0 lg:hidden" onClick={() => setDrawerOpen(true)} aria-label="Menu">
            <Menu className="size-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-[14.5px] font-semibold tracking-tight">{heading.title}</h1>
            <p className="truncate text-[12px] text-muted">{heading.description}</p>
          </div>
          {view === "mail" && exchanges > 0 && (
            <button className="btn ml-auto shrink-0" onClick={newDraft} title={t("Nouvelle conversation")}>
              <SquarePen className="size-3.5" /> <span className="hidden sm:inline">{t("Nouvelle conversation")}</span>
            </button>
          )}
        </header>

        {/* Both views stay mounted so switching keeps their state */}
        <div className={cn("flex min-h-0 flex-1 flex-col", view !== "mail" && "hidden")}>
          <ChatThread
            thread={thread} sent={sent} refinements={refinements}
            draft={draft} setDraft={setDraft} onDraftCommit={commitDraft} phase={phase}
            sender={settings.name || profile.name} unverified={unverified} known={known} resultVersion={resultVersion}
            keepState={keepState} onKeep={keepExample} canRegen={!!baseMessages}
            onStop={stop} onRegen={regenerate} onRefine={refine} onCopied={text => toast(text)}
            convId={busy ? null : activeId} agenda={agenda} proposals={proposals} quickPlans={quickPlans} dateIssues={dateIssues}
            onPlan={plan} onEditItem={setEditing}
            empty={<Welcome onPick={m => { setMode(m); intentRef.current?.focus(); }} today={
              <TodayPanel items={calendar} history={history} onNew={setEditing} onEdit={setEditing} onToggle={toggleItem}
                onOpen={openConversation} onFollowUp={followUpFrom} onCalendar={() => setView("calendar")} />
            } />}
          />
          <div className="shrink-0 px-4 pb-4 lg:px-6">
            <div className="mx-auto w-full max-w-3xl">
              <ChatComposer
                mode={mode} setMode={setMode} inputs={inputs} setInputs={setInputs}
                options={options} setOptions={setOptions} notes={notes} setNotes={setNotes}
                busy={busy} refining={refining} inConversation={continuing}
                onSend={send} onStop={stop} context={context} intentRef={intentRef}
              />
            </div>
          </div>
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto", view !== "docs" && "hidden")}>
          <DocsView active={view === "docs"} model={settings.model} onToast={toast} onUseInEmail={draftFromDoc} />
        </div>
        <div className={cn("min-h-0 flex-1 overflow-y-auto", view !== "calendar" && "hidden")}>
          <CalendarView items={calendar} history={history} work={settings} onNew={setEditing} onEdit={setEditing}
            onToggle={toggleItem} onOpen={openConversation} onFollowUp={followUpFrom} />
        </div>
      </main>

      <SettingsDialog
        open={settingsOpen} onClose={() => setSettingsOpen(false)} settings={settings} profile={profile} models={models}
        onSave={s => { setSettings(s); setUiLang(s.uiLang); setSettingsOpen(false); toast(t("Paramètres enregistrés")); }}
        onOpenProfile={openProfile}
      />
      <ProfileDialog
        open={profileOpen} onClose={() => setProfileOpen(false)}
        onSaved={message => { setProfileOpen(false); toast(message); loadProfile(); }}
      />
      <CalendarEditor value={editing} history={history} onSave={saveItem} onDelete={deleteItem} onClose={() => setEditing(null)} />
      <Toasts items={toasts} />
    </div>
  );
}

function ContextBar({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
      transition={spring} className="overflow-hidden">
      <div className="flex items-center gap-2 rounded-xl border border-accent/25 bg-accent-soft px-3 py-1.5 text-[12.5px]">
        <Icon className="size-3.5 shrink-0 text-accent" />
        {children}
      </div>
    </motion.div>
  );
}

const WELCOME: Mode[] = ["reply", "compose", "message", "improve"];
const MEETING_RE = /rendez-vous|\brdv\b|r[ée]union|disponibilit|cr[ée]neau|meeting|\bcall\b|visio|availab/i;

function Welcome({ onPick, today }: { onPick: (m: Mode) => void; today: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-6 py-10 text-center">
      <div className="grid size-12 place-items-center rounded-2xl bg-accent text-white shadow-md shadow-accent/25">
        <SquarePen className="size-5" />
      </div>
      <div>
        <h2 className="text-[19px] font-semibold tracking-tight">{t("Que voulez-vous rédiger ?")}</h2>
        <p className="mx-auto mt-1.5 max-w-md text-[13.5px] leading-relaxed text-muted">
          {t("Collez en bas l'e-mail reçu s'il y en a un, puis dites comment répondre. Vous pourrez ensuite ajuster la réponse ou continuer la conversation.")}
        </p>
      </div>
      <div className="grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {WELCOME.map(m => {
          const Icon = MODE_ICONS[m];
          return (
            <button key={m} onClick={() => onPick(m)}
              className="flex items-start gap-3 rounded-xl border border-border bg-surface p-3.5 text-left transition hover:border-accent/50 hover:shadow-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-soft text-accent"><Icon className="size-4" /></span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold">{t(MODES[m].title)}</span>
                <span className="block text-[12.5px] leading-snug text-muted">{t(MODES[m].description)}</span>
              </span>
            </button>
          );
        })}
      </div>
      {today}
    </div>
  );
}
