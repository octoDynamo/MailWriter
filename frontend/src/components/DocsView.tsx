import { AnimatePresence, motion } from "motion/react";
import {
  ArrowUp, Check, File, FileSpreadsheet, FileText, Library, LoaderCircle, Lock, Presentation, RefreshCw, Sparkles,
  Square, SquarePen, Trash2, Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  ACCEPT, DOC_OPTIONS, KIND_LABEL, NOTES_CHARS, NOTES_OPTIONS, SUMMARY_OPTIONS, answerMessages, deleteDoc, getBlocks,
  groupTexts, listDocs, locLabel, partMessages, partsLabel, plainText, saveSummary, searchDocs, searchQuery, sizeLabel,
  stripCitations, summaryMessages, uploadDoc,
  type Doc, type DocKind, type Exchange, type Passage,
} from "../lib/docs";
import { plural, t, uiLang } from "../lib/i18n";
import { streamChat } from "../lib/ollama";
import { useStored } from "../lib/storage";
import { AutoTextarea, Card, CopyButton, cn, relativeDate, spring } from "./ui";

const KIND_ICON: Record<DocKind, typeof FileText> = {
  pdf: FileText, word: FileText, excel: FileSpreadsheet, powerpoint: Presentation, csv: FileSpreadsheet, texte: File,
};
const KIND_COLOR: Record<DocKind, string> = {
  pdf: "text-danger", word: "text-accent", excel: "text-ok", powerpoint: "text-warn", csv: "text-ok", texte: "text-muted",
};

const SUGGESTIONS = [
  "Quels sont les points clés ?", "Quels chiffres et montants sont mentionnés ?",
  "Quelles sont les dates et échéances ?", "Qu'est-ce qui est attendu de moi ?",
];

type Turn = {
  id: number;
  role: "user" | "assistant";
  text: string;
  sources?: Passage[];
  status?: string;       // progress shown before the text arrives (« Lecture de la partie 2/5… »)
  streaming?: boolean;
  error?: boolean;
  summaryOf?: number;    // doc id, for « Refaire le résumé »
};

/** Previous questions and answers, for follow-up questions. Turns always come in user/assistant pairs. */
function exchanges(turns: Turn[]): Exchange[] {
  const out: Exchange[] = [];
  for (let i = 0; i + 1 < turns.length; i += 2)
    if (!turns[i + 1].error && turns[i + 1].text) out.push({ question: turns[i].text, answer: turns[i + 1].text });
  return out;
}

export function DocsView({ active, model, onToast, onUseInEmail }: {
  active: boolean;
  model: string;
  onToast: (text: string, tone?: "default" | "error") => void;
  onUseInEmail: (text: string) => void;
}) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [selected, setSelected] = useStored<number[]>("mw.docs.selected", []);
  const [uploads, setUploads] = useState<{ id: number; name: string }[]>([]);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    try { setDocs(await listDocs()); } catch { /* serve.py not reachable: the upload will say why */ }
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  useEffect(() => {
    if (confirmDelete == null) return;
    const t = setTimeout(() => setConfirmDelete(null), 3000);
    return () => clearTimeout(t);
  }, [confirmDelete]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") abortRef.current?.abort(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  // Follow the answer as it is written, unless the user scrolled up to read
  const lastLength = useRef(0);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (turns.length !== lastLength.current || el.scrollHeight - el.scrollTop - el.clientHeight < 140)
      el.scrollTop = el.scrollHeight;
    lastLength.current = turns.length;
  }, [turns]);

  const sel = selected.filter(id => docs.some(d => d.id === id));
  const scope = sel.length ? docs.filter(d => sel.includes(d.id)) : docs;
  const toggle = (id: number) => setSelected(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));

  /* ---------- Library ---------- */
  const upload = async (list: FileList | File[]) => {
    const files = Array.from(list).map(file => ({ file, id: Date.now() + Math.random() }));
    setUploads(u => [...u, ...files.map(f => ({ id: f.id, name: f.file.name }))]);
    for (const { file, id } of files) {
      try {
        const doc = await uploadDoc(file);
        setDocs(d => [doc, ...d.filter(x => x.name !== doc.name)]);
        onToast(t("« {name} » analysé", { name: doc.name }));
      } catch (e) {
        onToast(`${file.name} : ${(e as Error).message}`, "error");
      } finally {
        setUploads(u => u.filter(x => x.id !== id));
      }
    }
  };

  const remove = async (d: Doc) => {
    if (confirmDelete !== d.id) return setConfirmDelete(d.id);
    setConfirmDelete(null);
    try {
      await deleteDoc(d.id);
      setDocs(list => list.filter(x => x.id !== d.id));
      setSelected(s => s.filter(x => x !== d.id));
    } catch (e) {
      onToast(t("Erreur : {message}", { message: (e as Error).message }), "error");
    }
  };

  /* ---------- Conversation ---------- */
  const patch = (id: number, p: Partial<Turn>) => setTurns(list => list.map(x => (x.id === id ? { ...x, ...p } : x)));

  /** Adds the user's turn and an empty answer, then runs job to fill the answer. */
  const run = async (userText: string, extra: Partial<Turn>, job: (aid: number, signal: AbortSignal) => Promise<void>) => {
    const aid = Date.now();
    setTurns(list => [...list, { id: aid - 1, role: "user", text: userText },
                         { id: aid, role: "assistant", text: "", streaming: true, ...extra }]);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    try {
      await job(aid, ctrl.signal);
    } catch (e) {
      const err = e as Error;
      if (err.name === "AbortError") setTurns(list => list.map(x => (x.id === aid ? { ...x, text: x.text || t("Arrêté.") } : x)));
      else patch(aid, { error: true, text: err instanceof TypeError
        ? t("Connexion impossible : Ollama ou Mail Writer n'est pas démarré.") : t("Erreur : {message}", { message: err.message }) });
    } finally {
      patch(aid, { streaming: false, status: undefined });
      abortRef.current = null;
      setBusy(false);
    }
  };

  const summarize = (doc: Doc, force = false) => {
    if (busy) return;
    run(t("Résume « {name} »", { name: doc.name }), { summaryOf: doc.id }, async (aid, signal) => {
      if (doc.summary && !force) return patch(aid, { text: doc.summary });
      patch(aid, { status: t("Lecture du document…") });
      const { blocks } = await getBlocks(doc.id);
      let text = blocks[0];
      if (blocks.length > 1) {
        // Long document: notes on each part first, then a synthesis of the notes
        const takeNotes = async (parts: string[], label: string) => {
          const notes: string[] = [];
          for (const [i, part] of parts.entries()) {
            patch(aid, { status: t(label, { i: i + 1, n: parts.length }) });
            notes.push(await streamChat(model, partMessages(doc.name, part, i + 1, parts.length), () => {}, signal, NOTES_OPTIONS));
          }
          return notes.map((n, i) => `Partie ${i + 1} :\n${n}`);
        };
        let notes = await takeNotes(blocks, "Lecture de la partie {i} sur {n}…");
        // Very long documents: notes on groups of notes, until they fit in one synthesis
        for (let groups = groupTexts(notes, NOTES_CHARS); groups.length > 1 && groups.length < notes.length;
             groups = groupTexts(notes, NOTES_CHARS))
          notes = await takeNotes(groups, "Regroupement des notes {i} sur {n}…");
        text = notes.join("\n\n");
      }
      patch(aid, { status: t("Rédaction de la synthèse…") });
      const summary = stripCitations(await streamChat(model, summaryMessages(doc.name, text, blocks.length > 1, uiLang()),
        part => patch(aid, { text: stripCitations(part) }), signal, SUMMARY_OPTIONS));
      await saveSummary(doc.id, summary);
      setDocs(d => d.map(x => (x.id === doc.id ? { ...x, summary } : x)));
    });
  };

  const ask = (q = question) => {
    q = q.trim();
    if (!q || busy) return;
    if (!docs.length) return onToast(t("Ajoutez d'abord un document."), "error");
    const previous = exchanges(turns);
    const inScope = scope;
    setQuestion("");
    run(q, {}, async (aid, signal) => {
      patch(aid, { status: t("Recherche dans les documents…") });
      const passages = await searchDocs(searchQuery(q, previous), sel);
      patch(aid, { sources: passages, status: t("Rédaction de la réponse…") });
      await streamChat(model, answerMessages(q, passages, inScope, previous), text => patch(aid, { text }), signal, DOC_OPTIONS);
    });
  };

  const scopeLabel = sel.length
    ? plural(sel.length, "{n} document sélectionné", "{n} documents sélectionnés")
    : docs.length ? t("Tous les documents ({n})", { n: docs.length }) : t("Aucun document");

  return (
    <div className="mx-auto grid w-full max-w-[1440px] grid-cols-[minmax(0,1fr)] gap-5 p-4 lg:p-8 xl:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]">
      {/* Library */}
      <Card className="self-start">
        <div className="flex items-center gap-2 border-b border-border px-5 py-3.5">
          <h2 className="text-[14px] font-semibold">{t("Mes documents")}</h2>
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">{docs.length}</span>
          {sel.length > 0 && (
            <button className="btn btn-ghost ml-auto h-7 px-2 text-[12px] text-muted" onClick={() => setSelected([])}>
              {t("Tout désélectionner")}
            </button>
          )}
        </div>
        <div className="flex flex-col gap-3 p-4">
          <div
            role="button" tabIndex={0}
            onClick={() => fileRef.current?.click()}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") fileRef.current?.click(); }}
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={e => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files); }}
            className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors",
              dragging ? "border-accent bg-accent-soft" : "border-border hover:border-border-strong hover:bg-surface-2/40")}
          >
            <div className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent"><Upload className="size-5" /></div>
            <div className="text-[13.5px] font-medium">{t("Glissez vos fichiers ici ou cliquez pour choisir")}</div>
            <div className="text-[12px] text-muted">{t("PDF, Word, Excel, PowerPoint, CSV, texte · 50 Mo max.")}</div>
            <input ref={fileRef} type="file" multiple accept={ACCEPT} hidden
              onChange={e => { if (e.target.files) upload(e.target.files); e.target.value = ""; }} />
          </div>

          <div className="-mx-1 flex max-h-[min(60vh,560px)] flex-col gap-1.5 overflow-y-auto px-1">
            <AnimatePresence initial={false}>
              {uploads.map(u => (
                <motion.div key={u.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                  className="flex items-center gap-3 rounded-xl border border-dashed border-border px-3 py-2.5">
                  <LoaderCircle className="size-5 shrink-0 animate-spin text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium">{u.name}</div>
                    <div className="text-[11.5px] text-muted">{t("Lecture et indexation…")}</div>
                  </div>
                </motion.div>
              ))}
              {docs.map(d => {
                const Icon = KIND_ICON[d.kind] ?? File;
                const checked = sel.includes(d.id);
                return (
                  <motion.div key={d.id} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -16, transition: { duration: 0.15 } }} transition={spring}
                    className={cn("group flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors",
                      checked ? "border-accent/50 bg-accent-soft" : "border-border hover:border-border-strong")}>
                    <button role="checkbox" aria-checked={checked} aria-label={t("Sélectionner {name}", { name: d.name })} onClick={() => toggle(d.id)}
                      className={cn("grid size-[18px] shrink-0 place-items-center rounded-md border transition",
                        checked ? "border-accent bg-accent text-white" : "border-border-strong hover:border-accent")}>
                      {checked && <Check className="size-3" />}
                    </button>
                    <Icon className={cn("size-5 shrink-0", KIND_COLOR[d.kind])} />
                    <div className="min-w-0 flex-1 cursor-pointer" onClick={() => toggle(d.id)}>
                      <div className="truncate text-[13.5px] font-medium" title={d.name}>{d.name}</div>
                      <div className="truncate text-[11.5px] text-muted">
                        {t(KIND_LABEL[d.kind])} · {partsLabel(d)} · {sizeLabel(d.size)} · {relativeDate(d.added)}
                      </div>
                    </div>
                    <button className="btn btn-ghost size-8 shrink-0 p-0 text-muted hover:text-accent" title={t("Résumer")}
                      aria-label={t("Résumer {name}", { name: d.name })} disabled={busy} onClick={() => summarize(d)}>
                      <Sparkles className="size-4" />
                    </button>
                    <button title={t("Supprimer")} aria-label={t("Supprimer {name}", { name: d.name })} onClick={() => remove(d)}
                      className={cn("btn btn-ghost h-8 shrink-0 px-2 text-[12px]",
                        confirmDelete === d.id ? "text-danger" : "text-muted hover:text-danger")}>
                      {confirmDelete === d.id ? t("Confirmer") : <Trash2 className="size-4" />}
                    </button>
                  </motion.div>
                );
              })}
            </AnimatePresence>
            {!docs.length && !uploads.length && (
              <p className="py-4 text-center text-[12.5px] text-muted">{t("Vos documents apparaîtront ici.")}</p>
            )}
          </div>
          <p className="flex items-center gap-1.5 text-[11.5px] text-muted">
            <Lock className="size-3" /> {t("Analysés sur ce PC, rien n'est envoyé sur Internet.")}
          </p>
        </div>
      </Card>

      {/* Conversation */}
      <Card className="h-[calc(100dvh-7.5rem)] min-h-[520px]" transition={{ ...spring, delay: 0.06 }}>
        <div className="flex items-center gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold">{t("Questions et résumés")}</h2>
            <p className="truncate text-[12px] text-muted">{scopeLabel}</p>
          </div>
          <div className="ml-auto flex gap-1.5">
            {busy && <button className="btn" onClick={() => abortRef.current?.abort()}><Square className="size-3 fill-current" /> {t("Arrêter")}</button>}
            {!busy && turns.length > 0 && (
              <button className="btn btn-ghost text-muted" onClick={() => setTurns([])}><Trash2 className="size-3.5" /> {t("Effacer")}</button>
            )}
          </div>
        </div>

        <div ref={scrollRef} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 py-5">
          {!turns.length && (
            <div className="m-auto flex max-w-md flex-col items-center gap-4 text-center">
              <div className="grid size-12 place-items-center rounded-2xl bg-accent-soft text-accent"><Library className="size-6" /></div>
              <div>
                <p className="text-[15px] font-semibold">{t("Interrogez vos documents")}</p>
                <p className="mt-1 text-[13px] text-muted">
                  {docs.length
                    ? t("Posez une question : la réponse cite les passages utilisés. Cochez des documents pour limiter la recherche.")
                    : t("Ajoutez un PDF, un fichier Word, Excel ou PowerPoint pour commencer.")}
                </p>
              </div>
              {docs.length > 0 && (
                <div className="flex flex-wrap justify-center gap-1.5">
                  {scope.length === 1 && (
                    <button className="chip max-w-full truncate" onClick={() => summarize(scope[0])}>
                      {t("Résumer « {name} »", { name: scope[0].name })}
                    </button>
                  )}
                  {SUGGESTIONS.map(s => <button key={s} className="chip" onClick={() => ask(t(s))}>{t(s)}</button>)}
                </div>
              )}
            </div>
          )}
          {turns.map(turn => turn.role === "user" ? (
            <motion.div key={turn.id} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="flex justify-end">
              <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-surface-2 px-3.5 py-2 text-[14px]">{turn.text}</div>
            </motion.div>
          ) : (
            <Answer key={turn.id} turn={turn} busy={busy} onCopied={() => onToast(t("Copié"))} onUseInEmail={onUseInEmail}
              onResummarize={() => { const d = docs.find(x => x.id === turn.summaryOf); if (d) summarize(d, true); }} />
          ))}
        </div>

        <div className="border-t border-border p-3">
          <div className="flex items-end gap-2 rounded-xl border border-border bg-surface-2/60 p-1.5 transition focus-within:border-accent/60 focus-within:ring-4 focus-within:ring-accent-soft">
            <AutoTextarea minRows={1} value={question} onChange={e => setQuestion(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }}
              placeholder={docs.length ? t("Posez une question sur vos documents…") : t("Ajoutez d'abord un document…")}
              className="max-h-40 min-w-0 flex-1 bg-transparent px-2 py-1.5 text-[14px] leading-relaxed outline-none placeholder:text-muted/70" />
            {busy ? (
              <button className="btn size-9 shrink-0 p-0" onClick={() => abortRef.current?.abort()} title={t("Arrêter (Esc)")} aria-label={t("Arrêter")}>
                <Square className="size-3 fill-current" />
              </button>
            ) : (
              <motion.button whileTap={{ scale: 0.94 }} disabled={!question.trim() || !docs.length} onClick={() => ask()} aria-label={t("Envoyer")}
                className="grid size-9 shrink-0 place-items-center rounded-lg bg-accent hover:bg-accent-2 text-white disabled:opacity-40 disabled:shadow-none">
                <ArrowUp className="size-4" />
              </motion.button>
            )}
          </div>
          <p className="mt-1.5 px-1 text-[11.5px] text-muted">
            {t("Entrée pour envoyer · Maj+Entrée pour aller à la ligne · vérifiez les chiffres importants dans les sources.")}
          </p>
        </div>
      </Card>
    </div>
  );
}

function Answer({ turn, busy, onCopied, onUseInEmail, onResummarize }: {
  turn: Turn; busy: boolean; onCopied: () => void; onUseInEmail: (text: string) => void; onResummarize: () => void;
}) {
  const [open, setOpen] = useState<number | null>(null);   // source shown below the answer (1-based)
  const sources = turn.sources ?? [];
  const source = open != null ? sources[open - 1] : undefined;
  const show = (n: number) => setOpen(o => (o === n ? null : n));

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="flex gap-3">
      <div className="grid size-7 shrink-0 place-items-center rounded-lg bg-accent text-white">
        <Sparkles className="size-3.5" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 pt-0.5">
        {turn.status && !turn.text && (
          <p className="flex items-center gap-2 text-[13px] text-muted"><LoaderCircle className="size-3.5 animate-spin" /> {turn.status}</p>
        )}
        {turn.error ? <p className="text-[13.5px] text-danger">{turn.text}</p> : turn.text && (
          <div>
            <Markdown text={turn.text} onCite={show} />
            {turn.streaming && <span className="caret" />}
          </div>
        )}

        {sources.length > 0 && !turn.error && (
          <div className="flex flex-wrap gap-1.5">
            {sources.map((s, i) => (
              <button key={i} onClick={() => show(i + 1)} title={s.text.slice(0, 300)}
                className={cn("chip flex max-w-full items-center gap-1.5 py-0.5 text-[12px]",
                  open === i + 1 && "border-accent/50 bg-accent-soft text-fg")}>
                <span className="font-semibold text-accent">{i + 1}</span>
                <span className="truncate">{s.name}{s.loc && ` · ${locLabel(s.loc)}`}</span>
              </button>
            ))}
          </div>
        )}
        <AnimatePresence initial={false}>
          {source && (
            <motion.div key={open} initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }} transition={spring} className="overflow-hidden">
              <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl border border-border bg-surface-2/50 p-3 text-[12.5px] leading-relaxed text-muted">
                <div className="mb-1.5 font-medium text-fg">[{open}] {source.name}{source.loc && ` — ${locLabel(source.loc)}`}</div>
                {source.text}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {!turn.streaming && !turn.error && turn.text && (
          <div className="flex flex-wrap gap-1.5">
            <CopyButton text={plainText(turn.text)} label={t("Copier")} onCopied={onCopied} />
            <button className="btn" onClick={() => onUseInEmail(plainText(turn.text))}>
              <SquarePen className="size-3.5" /> {t("Rédiger un e-mail avec ceci")}
            </button>
            {turn.summaryOf != null && (
              <button className="btn" disabled={busy} onClick={onResummarize}><RefreshCw className="size-3.5" /> {t("Refaire le résumé")}</button>
            )}
          </div>
        )}
      </div>
    </motion.div>
  );
}

/** Just enough markdown for the model's answers: paragraphs, headings, lists, **bold** and [n] citations. */
function Markdown({ text, onCite }: { text: string; onCite: (n: number) => void }) {
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const { ordered, items } = list;
    const Tag = ordered ? "ol" : "ul";
    blocks.push(
      <Tag key={blocks.length} className={cn("ml-5 space-y-1", ordered ? "list-decimal" : "list-disc marker:text-muted")}>
        {items.map((it, i) => <li key={i}>{inline(it, onCite)}</li>)}
      </Tag>,
    );
    list = null;
  };
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*(?:([-*•])|\d+[.)])\s+(.*)/);
    if (item) {
      const ordered = !item[1];
      if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] }; }
      list.items.push(item[2]);
      continue;
    }
    flush();
    if (!line.trim()) continue;
    const heading = line.match(/^#{1,6}\s+(.*)/);
    blocks.push(heading
      ? <p key={blocks.length} className="pt-1 font-semibold">{inline(heading[1], onCite)}</p>
      : <p key={blocks.length}>{inline(line, onCite)}</p>);
  }
  flush();
  return <div className="space-y-2 text-[14px] leading-relaxed">{blocks}</div>;
}

function inline(text: string, onCite: (n: number) => void): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\[\d+(?:,\s*\d+)*\])/g).map((part, i) => {
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**"))
      return <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong>;
    const cite = part.match(/^\[(\d+(?:,\s*\d+)*)\]$/);
    if (cite) return cite[1].split(/,\s*/).map(n => (
      <button key={`${i}-${n}`} onClick={() => onCite(+n)} title={t("Voir la source")}
        className="mx-0.5 inline-grid h-[18px] min-w-[18px] place-items-center rounded-md bg-accent-soft px-1 align-[1px] text-[11px] font-semibold text-accent transition hover:bg-accent hover:text-white">
        {n}
      </button>
    ));
    return part;
  });
}
