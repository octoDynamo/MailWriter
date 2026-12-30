import { AnimatePresence, motion } from "motion/react";
import {
  BellRing, Briefcase, CalendarClock, CalendarPlus, CalendarX, Check, CircleCheck, Copy, CornerDownRight, ExternalLink, Hash,
  LoaderCircle, Mail, MessageCircle, MessageSquare, MessagesSquare, Paperclip, RefreshCw, Reply, SendHorizontal, Smartphone,
  Sparkles, SpellCheck, Square, SquarePen, Star, StickyNote, TriangleAlert, Users, WandSparkles, X, type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { checkGrammar } from "../lib/api";
import type { CalItem, NewItem, Proposal } from "../lib/calendar";
import { ATTACHMENT_RE, LT_LANG, applyFix, filterMatches, type Issue } from "../lib/grammar";
import { plural, t } from "../lib/i18n";
import {
  MODES, PLATFORMS, REFINEMENTS, draftText,
  type Draft, type Inputs, type Lang, type Mode, type Options, type Platform, type ThreadTurn,
} from "../lib/mail";
import { fmtDay, fmtTime, toDay } from "../lib/time";
import { KIND_META } from "./CalendarView";
import { AutoTextarea, Dropdown, MenuItem, MenuLabel, cn, relativeDate, spring } from "./ui";

export type Phase = "idle" | "waiting" | "streaming";
export type KeepState = "idle" | "saving" | "saved";
/** The current exchange as it was sent: shown on the right, answered by the draft on the left. */
export type Sent = {
  mode: Mode; inputs: Inputs; options: Options;
  at: string;               // when it was sent: the dates of the instruction are relative to it
  receivedAt?: string;      // when the received e-mail was sent
  time?: string;            // the dates given to the model (calendar.ts timeBlock)
};
/** A ready-made entry of the « Planifier » menu (send tomorrow at 9, remind in 2 working days…). */
export type QuickPlan = { group: "send" | "followup"; label: string; item: NewItem };
type Grammar = { status: "idle" | "checking" | "done" | "stale" | "error"; issues: Issue[]; error?: string };

export const MODE_ICONS: Record<Mode, LucideIcon> = {
  reply: Reply, compose: SquarePen, message: MessageSquare, improve: WandSparkles,
};

export const PLATFORM_ICONS: Record<Platform, LucideIcon> = {
  teams: Users, slack: Hash, whatsapp: MessageCircle, linkedin: Briefcase, sms: Smartphone, autre: MessagesSquare,
};

const platformLabel = (p: Platform) => t(PLATFORMS.find(x => x.value === p)?.label ?? "Message");

const copy = async (text: string, onCopied: () => void) => {
  try { await navigator.clipboard.writeText(text); onCopied(); } catch { /* clipboard unavailable */ }
};

export function ChatThread(p: {
  thread: ThreadTurn[];
  sent: Sent | null;
  refinements: string[];
  draft: Draft;
  setDraft: (d: Draft) => void;
  onDraftCommit: (d?: Draft) => void;
  phase: Phase;
  sender: string;
  unverified: string[];
  known: string;            // text the user wrote or knows: not flagged as misspelled
  resultVersion: number;    // changes after each finished generation, to re-run the grammar check
  keepState: KeepState;
  onKeep: () => void;
  canRegen: boolean;
  onStop: () => void;
  onRegen: () => void;
  onRefine: (instruction: string) => void;
  onCopied: (what: string) => void;
  empty: ReactNode;
  // Calendar
  convId: number | null;
  agenda: CalItem[];          // entries linked to this conversation
  proposals: Proposal[];
  quickPlans: QuickPlan[];
  dateIssues: string[];       // dates of the draft whose weekday is wrong
  onPlan: (item: NewItem, direct?: boolean) => void;   // direct: add it, else open the editor
  onEditItem: (item: CalItem) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);   // at the bottom: stay there while the answer is written or the composer grows
  const turns = p.thread.length + (p.sent ? 1 : 0) + p.refinements.length;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => { if (pinned.current) el.scrollTop = el.scrollHeight; });
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, []);

  // A new message: show it, even if the user had scrolled up
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTop = el.scrollHeight;
  }, [turns]);

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto"
      onScroll={e => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 pb-8 pt-6 lg:px-6">
        {!p.thread.length && !p.sent && p.empty}

        {p.thread.map((turn, i) => (
          <div key={i} className="flex flex-col gap-4">
            <UserBubble mode={turn.mode} received={turn.received} intent={turn.intent ?? ""} />
            {(turn.refinements ?? []).map((r, j) => <RefineBubble key={j} text={r} />)}
            <AssistantRow>
              <PastDraft turn={turn} onCopied={() => p.onCopied(t("Copié"))}
                onNote={p.convId != null ? () => p.onPlan({ kind: "note", title: "", day: toDay(new Date()), convId: p.convId!, turn: i }) : undefined} />
              <LinkedItems items={p.agenda.filter(it => it.turn === i)} onEdit={p.onEditItem} />
            </AssistantRow>
          </div>
        ))}

        {p.sent && (
          <div className="flex flex-col gap-4">
            <UserBubble mode={p.sent.mode} received={p.sent.mode === "improve" ? p.sent.inputs.draft : p.sent.inputs.received}
              intent={p.sent.inputs.intent} recipient={p.sent.inputs.recipient}
              platform={p.sent.mode === "message" ? p.sent.inputs.platform : undefined} />
            {p.refinements.map((r, j) => <RefineBubble key={j} text={r} />)}
            <AssistantRow>
              <CurrentDraft {...p} sent={p.sent} />
            </AssistantRow>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Right: what I sent ---------- */

function UserBubble({ mode, received, intent, recipient, platform }: {
  mode: Mode; received: string; intent: string; recipient?: string; platform?: Platform;
}) {
  const ModeIcon = MODE_ICONS[mode];
  const quoteLabel = mode === "improve" ? t("Texte à améliorer") : mode === "message" ? t("Message reçu") : t("E-mail reçu");
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="ml-auto flex w-full max-w-[85%] flex-col items-end gap-1.5">
      <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
        <ModeIcon className="size-3" /> {t(MODES[mode].label)}
        {platform && <> · {platformLabel(platform)}</>}
        {recipient?.trim() && <> · {t("À : {recipient}", { recipient: recipient.trim() })}</>}
      </div>
      <div className="flex w-full flex-col gap-2.5 rounded-2xl rounded-tr-md border border-accent/20 bg-accent-soft px-4 py-3 text-[14px] leading-relaxed">
        {received.trim() && <Quote label={quoteLabel} text={received.trim()} />}
        {intent.trim() && <p className="whitespace-pre-wrap">{intent.trim()}</p>}
        {!intent.trim() && !received.trim() && <p className="text-muted">{t("Une réponse appropriée.")}</p>}
      </div>
    </motion.div>
  );
}

/** A pasted e-mail inside my bubble: a few lines, the rest on demand. */
function Quote({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.split("\n").length > 6 || text.length > 420;
  return (
    <div className="rounded-xl border border-border bg-surface/90 px-3.5 py-2.5 text-[13px]">
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
        <Mail className="size-3" /> {label}
      </div>
      <p className={cn("whitespace-pre-wrap text-fg/90", !open && long && "line-clamp-6")}>{text}</p>
      {long && (
        <button className="mt-1 text-[12px] font-medium text-accent hover:underline" onClick={() => setOpen(o => !o)}>
          {open ? t("Réduire") : t("Afficher tout")}
        </button>
      )}
    </div>
  );
}

function RefineBubble({ text }: { text: string }) {
  return (
    <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={spring}
      className="ml-auto flex max-w-[85%] items-center gap-1.5 rounded-2xl rounded-tr-md border border-accent/20 bg-accent-soft px-3.5 py-2 text-[13.5px]">
      <CornerDownRight className="size-3.5 shrink-0 text-accent" /> <span className="whitespace-pre-wrap">{t(text)}</span>
    </motion.div>
  );
}

/* ---------- Left: what the model wrote ---------- */

function AssistantRow({ children }: { children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="flex gap-3">
      <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent text-white shadow-sm">
        <Mail className="size-4" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">{children}</div>
    </motion.div>
  );
}

function PastDraft({ turn, onCopied, onNote }: { turn: ThreadTurn; onCopied: () => void; onNote?: () => void }) {
  const isMessage = turn.mode === "message";
  return (
    <div className="overflow-hidden rounded-2xl rounded-tl-md border border-border bg-surface shadow-sm">
      {!isMessage && turn.subject && (
        <div className="border-b border-border px-4 py-2.5 text-[14px] font-semibold">{turn.subject}</div>
      )}
      <p className="whitespace-pre-wrap px-4 py-3 text-[14.5px] leading-7">{turn.body}</p>
      <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
        <ToolButton icon={Copy} title={t("Copier")} onClick={() => copy(isMessage ? turn.body : draftText(turn), onCopied)} />
        {onNote && <ToolButton icon={StickyNote} title={t("Ajouter une note sur cet e-mail")} onClick={onNote} />}
        <span className="ml-auto pr-2 text-[11.5px] text-muted">
          {turn.received.trim() && turn.receivedAt && <>{t("Reçu {date}", { date: relativeDate(turn.receivedAt).toLowerCase() })} · </>}
          {relativeDate(turn.date)}
        </span>
      </div>
    </div>
  );
}

function CurrentDraft(p: Parameters<typeof ChatThread>[0] & { sent: Sent }) {
  const { draft, setDraft, onDraftCommit, phase, sent } = p;
  const [grammar, setGrammar] = useState<Grammar>({ status: "idle", issues: [] });
  const [grammarOpen, setGrammarOpen] = useState(false);
  const busy = phase !== "idle";
  const isMessage = sent.mode === "message";
  const lang: Lang = sent.options.lang;
  const words = draft.body.trim() ? draft.body.trim().split(/\s+/).length : 0;
  const mentionsAttachment = !busy && ATTACHMENT_RE.test(`${draft.subject}\n${draft.body}`);

  const runGrammar = async (text = draft.body) => {
    if (!text.trim()) return;
    setGrammar({ status: "checking", issues: [] });
    try {
      const matches = await checkGrammar(text, LT_LANG[lang]);
      setGrammar({ status: "done", issues: filterMatches(matches, text, p.known) });
    } catch (e) {
      setGrammar({ status: "error", issues: [], error: (e as Error).message });
    }
  };

  // Check automatically after each generation
  useEffect(() => {
    setGrammarOpen(false);
    if (p.resultVersion > 0) runGrammar();
    else setGrammar({ status: "idle", issues: [] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.resultVersion]);

  const editBody = (body: string) => {
    setDraft({ ...draft, body });
    if (grammar.status === "done" && grammar.issues.length) setGrammar(g => ({ ...g, status: "stale" }));
  };

  const fix = (issue: Issue, value: string) => {
    const res = applyFix(draft.body, grammar.issues, issue, value);
    if (!res) return setGrammar(g => ({ ...g, status: "stale" }));
    const next = { ...draft, body: res.text };
    setDraft(next);
    onDraftCommit(next);
    setGrammar({ status: "done", issues: res.issues });
  };

  const fixAll = () => {
    let text = draft.body;
    // From the end so earlier offsets stay valid
    for (const issue of [...grammar.issues].sort((a, b) => b.offset - a.offset)) {
      const value = issue.replacements[0]?.value;
      if (value !== undefined && text.slice(issue.offset, issue.offset + issue.length) === issue.original)
        text = text.slice(0, issue.offset) + value + text.slice(issue.offset + issue.length);
    }
    const next = { ...draft, body: text };
    setDraft(next);
    onDraftCommit(next);
    runGrammar(text);   // a fix can reveal new errors (e.g. agreement), so check again
  };

  const ignore = (issue: Issue) => setGrammar(g => ({ ...g, issues: g.issues.filter(i => i !== issue) }));
  const issues = grammar.status === "done" ? grammar.issues.length : 0;
  const PlatformIcon = PLATFORM_ICONS[sent.inputs.platform];

  return (
    <>
      <div className={cn("rounded-2xl rounded-tl-md border bg-surface shadow-sm transition-colors",
        busy ? "border-accent/50 ring-4 ring-accent-soft" : "border-border")}>
        {isMessage ? (
          <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-[12.5px] text-muted">
            <PlatformIcon className="size-3.5 text-accent" /> {t("Message {platform}", { platform: platformLabel(sent.inputs.platform) })}
            <span className="ml-auto">{p.sender || t("Moi")}</span>
          </div>
        ) : (
          <div className="flex items-center gap-3 border-b border-border px-4 py-1.5">
            <label htmlFor="subject" className="shrink-0 text-[12.5px] text-muted">{t("Objet")}</label>
            <input id="subject" value={draft.subject} readOnly={busy}
              onChange={e => setDraft({ ...draft, subject: e.target.value })} onBlur={() => onDraftCommit()}
              placeholder={phase === "waiting" ? "…" : t("Sans objet")}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-[14px] font-semibold outline-none placeholder:font-normal placeholder:text-muted/60" />
          </div>
        )}

        <div className="px-4 py-3">
          {phase === "waiting" ? <Skeleton /> : phase === "streaming" ? (
            <div className="whitespace-pre-wrap text-[14.5px] leading-7">{draft.body}<span className="caret" /></div>
          ) : (
            <AutoTextarea minRows={4} value={draft.body} aria-label={t("Message")}
              onChange={e => editBody(e.target.value)} onBlur={() => onDraftCommit()}
              className="block w-full bg-transparent text-[14.5px] leading-7 outline-none" />
          )}
        </div>

        {/* Tools */}
        <div className="flex flex-wrap items-center gap-0.5 rounded-b-2xl border-t border-border bg-surface-2/40 px-1.5 py-1.5">
          {busy ? (
            <ToolButton icon={Square} title={t("Arrêter")} label={t("Arrêter")} onClick={p.onStop} />
          ) : (<>
            {isMessage ? (
              <ToolButton icon={Copy} title={t("Copier le message")} disabled={!draft.body.trim()}
                onClick={() => copy(draft.body, () => p.onCopied(t("Message copié")))} />
            ) : (
              <Dropdown icon={Copy} title={t("Copier")} width={220} side="auto">
                {close => (<>
                  <MenuItem onClick={() => { copy(draftText(draft), () => p.onCopied(t("E-mail copié"))); close(); }}>{t("Tout copier")}</MenuItem>
                  <MenuItem onClick={() => { copy(draft.body, () => p.onCopied(t("Message copié"))); close(); }}>{t("Copier le message")}</MenuItem>
                  <MenuItem onClick={() => { copy(draft.subject, () => p.onCopied(t("Objet copié"))); close(); }}>{t("Copier l'objet")}</MenuItem>
                </>)}
              </Dropdown>
            )}
            {!isMessage && (
              <ToolButton icon={ExternalLink} title={t("Ouvrir dans votre logiciel de messagerie")} disabled={!draft.body.trim()}
                onClick={() => { location.href = `mailto:?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`; }} />
            )}
            <ToolButton icon={RefreshCw} title={t("Générer une autre version")} disabled={!p.canRegen} onClick={p.onRegen} />
            <Dropdown icon={WandSparkles} title={t("Ajuster")} label={t("Ajuster")} width={220} side="auto">
              {close => (<>
                <MenuLabel>{t("Ajuster la réponse")}</MenuLabel>
                {REFINEMENTS.map(r => <MenuItem key={r} onClick={() => { close(); p.onRefine(r); }}>{t(r)}</MenuItem>)}
              </>)}
            </Dropdown>
            <ToolButton icon={grammar.status === "done" && !issues ? CircleCheck : SpellCheck}
              title={t("Orthographe et grammaire")} active={grammarOpen || issues > 0}
              onClick={() => {
                if (grammar.status === "idle" || grammar.status === "stale" || grammar.status === "error") { runGrammar(); setGrammarOpen(true); }
                else setGrammarOpen(o => !o);
              }}>
              {grammar.status === "checking" ? <LoaderCircle className="size-3 animate-spin" />
                : issues > 0 && <span className="rounded-full bg-warn px-1.5 text-[10.5px] font-semibold leading-4 text-white">{issues}</span>}
            </ToolButton>
            <ToolButton icon={p.keepState === "saved" ? Check : p.keepState === "saving" ? LoaderCircle : Star}
              title={p.keepState === "saved" ? t("Gardé comme exemple") : p.keepState === "saving" ? t("Mise à jour du modèle…")
                : t("Ajoute ce texte aux exemples de votre profil : le modèle s'en inspirera")}
              active={p.keepState === "saved"} disabled={p.keepState !== "idle" || !draft.body.trim()} onClick={p.onKeep}
              spin={p.keepState === "saving"} />
            {p.convId != null && <PlanMenu {...p} turn={p.thread.length} />}
          </>)}
          <span className="ml-auto px-2 text-[11.5px] text-muted">
            {words > 0 && !busy && t("{words} mots · ~{min} min de lecture", { words, min: Math.max(1, Math.round(words / 200)) })}
          </span>
        </div>
      </div>

      {!busy && <LinkedItems items={p.agenda.filter(it => it.turn == null || it.turn >= p.thread.length)} onEdit={p.onEditItem} />}

      {/* Checks */}
      <AnimatePresence>
        {!busy && p.dateIssues.length > 0 && (
          <Notice key="dates" icon={CalendarX} tone="warn" title={t("Date à vérifier")}>
            {p.dateIssues.join(" · ")}
          </Notice>
        )}
        {!busy && p.unverified.length > 0 && (
          <Notice key="facts" icon={TriangleAlert} tone="warn" title={t("À vérifier avant l'envoi")}>
            {t("Ces informations ne figurent pas dans votre demande :")}
            <span className="mt-1.5 flex flex-wrap gap-1.5">
              {p.unverified.map(u => (
                <span key={u} className="rounded-md border border-warn/30 bg-surface px-2 py-0.5 text-[12.5px] font-medium text-fg">{u}</span>
              ))}
            </span>
          </Notice>
        )}
        {mentionsAttachment && (
          <Notice key="attachment" icon={Paperclip} tone="accent" title={t("Pièce jointe mentionnée")}>
            {t("pensez à joindre le fichier avant l'envoi.")}
          </Notice>
        )}
        {!busy && p.proposals.length > 0 && (
          <motion.div key="proposals" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }} transition={spring} className="overflow-hidden">
            <Proposals proposals={p.proposals} onPick={pr => p.onPlan(pr.item, pr.direct)} />
          </motion.div>
        )}
        {grammarOpen && !busy && (
          <motion.div key="grammar" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }} transition={spring} className="overflow-hidden">
            <GrammarPanel grammar={grammar} text={draft.body} onCheck={() => runGrammar()} onFix={fix} onFixAll={fixAll}
              onIgnore={ignore} onClose={() => setGrammarOpen(false)} />
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

/* ---------- Calendar ---------- */

/** « Planifier »: schedule the sending, a reminder if they don't answer, a note or a date of this conversation. */
function PlanMenu(p: Parameters<typeof ChatThread>[0] & { turn: number }) {
  const today = toDay(new Date());
  const base = { title: "", day: today, convId: p.convId! };
  const group = (g: QuickPlan["group"]) => p.quickPlans.filter(q => q.group === g);
  return (
    <Dropdown icon={CalendarPlus} title={t("Planifier")} label={t("Planifier")} width={280} side="auto"
      dot={p.agenda.some(it => !it.done && (it.kind === "send" || it.kind === "followup"))}>
      {close => (<>
        <MenuLabel>{t("Programmer l'envoi")}</MenuLabel>
        {group("send").map(q => (
          <MenuItem key={q.label} icon={SendHorizontal} onClick={() => { close(); p.onPlan(q.item, true); }}>{q.label}</MenuItem>
        ))}
        <MenuItem icon={CalendarClock} onClick={() => { close(); p.onPlan({ ...base, kind: "send", time: "09:00" }); }}>
          {t("Choisir la date et l'heure…")}
        </MenuItem>
        <MenuLabel>{t("Relancer sans réponse")}</MenuLabel>
        {group("followup").map(q => (
          <MenuItem key={q.label} icon={BellRing} onClick={() => { close(); p.onPlan(q.item, true); }}>{q.label}</MenuItem>
        ))}
        <div className="my-1 border-t border-border" />
        <MenuItem icon={StickyNote} onClick={() => { close(); p.onPlan({ ...base, kind: "note", turn: p.turn }); }}>{t("Note sur cet e-mail…")}</MenuItem>
        <MenuItem icon={StickyNote} onClick={() => { close(); p.onPlan({ ...base, kind: "note" }); }}>{t("Note sur la conversation…")}</MenuItem>
        <MenuItem icon={CalendarClock} onClick={() => { close(); p.onPlan({ ...base, kind: "event" }); }}>{t("Rendez-vous ou échéance…")}</MenuItem>
      </>)}
    </Dropdown>
  );
}

/** What is planned for this e-mail or conversation, under it. */
function LinkedItems({ items, onEdit }: { items: CalItem[]; onEdit: (item: CalItem) => void }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map(it => {
        const meta = KIND_META[it.kind];
        const Icon = meta.icon;
        const when = it.kind === "period" ? `${fmtDay(it.day)} → ${fmtDay(it.end ?? it.day)}` : fmtDay(it.day) + (it.time ? ` · ${fmtTime(it.time)}` : "");
        return (
          <button key={it.id} onClick={() => onEdit(it)} title={it.text || it.title}
            className={cn("flex max-w-full items-center gap-1.5 rounded-lg px-2 py-1 text-[12px] transition hover:brightness-95", meta.chip,
              it.done && "opacity-60")}>
            <Icon className="size-3.5 shrink-0" />
            <span className="shrink-0 font-medium">{t(meta.label)} · {when}</span>
            {(it.kind === "note" || it.kind === "event" || it.kind === "period") && (it.title || it.text) && (
              <span className="truncate opacity-90">— {it.title || it.text}</span>
            )}
            {it.done && <Check className="size-3.5 shrink-0" />}
          </button>
        );
      })}
    </div>
  );
}

function Proposals({ proposals, onPick }: { proposals: Proposal[]; onPick: (p: Proposal) => void }) {
  const label = (pr: Proposal) => {
    const date = fmtDay(pr.day) + (pr.time && pr.kind === "date" ? ` · ${fmtTime(pr.time)}` : "");
    if (pr.kind === "followup") return t("Relancer le {date} sans réponse", { date });
    if (pr.kind === "send") return t("Programmer l'envoi {date} à {time}", { date, time: fmtTime(pr.time ?? "09:00") });
    return t("Ajouter {date} au calendrier", { date });
  };
  const icon = { date: CalendarPlus, followup: BellRing, send: SendHorizontal } as const;
  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-2">
      <span className="flex items-center gap-1.5 text-[12px] font-medium text-muted"><Sparkles className="size-3.5 text-accent" /> {t("Suggestions")}</span>
      {proposals.map(pr => {
        const Icon = icon[pr.kind];
        return (
          <motion.button key={pr.key} whileTap={{ scale: 0.96 }} onClick={() => onPick(pr)}
            title={pr.kind === "date" ? pr.item.title : pr.kind === "send" ? t("Vous êtes hors de vos horaires de travail") : undefined}
            className="chip flex items-center gap-1.5 py-0.5 text-fg">
            <Icon className="size-3.5 text-accent" /> {label(pr)}
          </motion.button>
        );
      })}
    </div>
  );
}

export function ToolButton({ icon: Icon, title, label, onClick, disabled, active, spin, children }: {
  icon: LucideIcon; title: string; label?: string; onClick: () => void; disabled?: boolean; active?: boolean; spin?: boolean;
  children?: ReactNode;
}) {
  return (
    <motion.button type="button" whileTap={{ scale: 0.94 }} title={title} aria-label={title} onClick={onClick} disabled={disabled}
      className={cn("tool", active && "text-accent")}>
      <Icon className={cn("size-4", spin && "animate-spin")} />
      {label && <span className="hidden sm:inline">{label}</span>}
      {children}
    </motion.button>
  );
}

function Notice({ icon: Icon, tone, title, children }: { icon: LucideIcon; tone: "warn" | "accent"; title: string; children: ReactNode }) {
  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}
      transition={spring} className="overflow-hidden">
      <div className={cn("flex gap-3 rounded-xl border p-3 text-[13px]",
        tone === "warn" ? "border-warn/30 bg-warn/10" : "border-accent/25 bg-accent-soft")}>
        <Icon className={cn("mt-0.5 size-4 shrink-0", tone === "warn" ? "text-warn" : "text-accent")} />
        <div className="min-w-0">
          <span className="font-medium">{title}</span>
          <span className="text-muted"> — {children}</span>
        </div>
      </div>
    </motion.div>
  );
}

function GrammarPanel({ grammar, text, onCheck, onFix, onFixAll, onIgnore, onClose }: {
  grammar: Grammar; text: string; onCheck: () => void; onClose: () => void;
  onFix: (issue: Issue, value: string) => void; onFixAll: () => void; onIgnore: (issue: Issue) => void;
}) {
  const { status, issues } = grammar;
  const fixable = issues.filter(i => i.replacements.length).length;
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-surface">
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 text-[13px]">
        {status === "checking" ? <LoaderCircle className="size-4 shrink-0 animate-spin text-muted" />
          : status === "done" && !issues.length ? <CircleCheck className="size-4 shrink-0 text-ok" />
          : <SpellCheck className={cn("size-4 shrink-0", issues.length ? "text-warn" : "text-muted")} />}
        <span className="min-w-0 flex-1">
          {status === "checking" && <span className="text-muted">{t("Vérification de l'orthographe et de la grammaire…")}</span>}
          {status === "idle" && <span className="text-muted">{t("Orthographe et grammaire")}</span>}
          {status === "done" && (issues.length
            ? <span className="font-medium">{plural(issues.length, "{n} correction suggérée", "{n} corrections suggérées")}</span>
            : <span className="font-medium">{t("Aucune faute détectée")}</span>)}
          {status === "stale" && <span className="text-muted">{t("Texte modifié — relancez la vérification")}</span>}
          {status === "error" && <span className="text-muted">{t("Correcteur indisponible : {message}", { message: grammar.error ?? "" })}</span>}
        </span>
        {status === "done" && fixable > 1 && (
          <button className="btn" onClick={onFixAll}><Check className="size-3.5" /> {t("Tout corriger")}</button>
        )}
        {status !== "checking" && (
          <button className="btn" onClick={onCheck}><SpellCheck className="size-3.5" /> {t("Vérifier")}</button>
        )}
        <button className="btn btn-ghost size-7 p-0 text-muted" title={t("Fermer")} aria-label={t("Fermer")} onClick={onClose}>
          <X className="size-3.5" />
        </button>
      </div>
      {status === "done" && issues.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          <AnimatePresence initial={false}>
            {issues.map(issue => (
              <motion.li key={`${issue.offset}-${issue.rule.id}`} exit={{ opacity: 0 }} className="flex gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] leading-relaxed"><IssueContext text={text} issue={issue} /></div>
                  <div className="mt-0.5 text-[12px] text-muted">{issue.message}</div>
                  {issue.replacements.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {issue.replacements.slice(0, 3).map(r => (
                        <motion.button key={r.value} whileTap={{ scale: 0.95 }} onClick={() => onFix(issue, r.value)}
                          className="chip border-ok/40 font-medium text-fg hover:border-ok hover:bg-ok/10">
                          {r.value || t("(supprimer)")}
                        </motion.button>
                      ))}
                    </div>
                  )}
                </div>
                <button className="btn btn-ghost size-7 shrink-0 p-0 text-muted" title={t("Ignorer")} onClick={() => onIgnore(issue)}>
                  <X className="size-3.5" />
                </button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}

function IssueContext({ text, issue }: { text: string; issue: Issue }) {
  const start = Math.max(0, issue.offset - 35);
  const end = Math.min(text.length, issue.offset + issue.length + 35);
  const flat = (s: string) => s.replace(/\s+/g, " ");
  return (
    <span>
      {start > 0 && "…"}{flat(text.slice(start, issue.offset))}
      <mark className="rounded bg-warn/20 px-0.5 text-fg underline decoration-warn decoration-wavy underline-offset-4">{issue.original}</mark>
      {flat(text.slice(issue.offset + issue.length, end))}{end < text.length && "…"}
    </span>
  );
}

function Skeleton() {
  const widths = ["40%", "92%", "85%", "70%", "0", "88%", "60%", "0", "30%"];
  return (
    <div className="flex min-h-[180px] flex-col gap-3 pt-1">
      {widths.map((w, i) =>
        w === "0" ? <div key={i} className="h-1" /> : (
          <motion.div key={i} className="h-3 rounded-full bg-surface-2" style={{ width: w }}
            animate={{ opacity: [0.5, 1, 0.5] }} transition={{ repeat: Infinity, duration: 1.4, delay: i * 0.08 }} />
        ),
      )}
    </div>
  );
}
