import { AnimatePresence, motion } from "motion/react";
import {
  BellRing, CalendarDays, Library, Lock, Mail, MessageSquare, MessagesSquare, Moon, Plus, Reply, Search, Settings as SettingsIcon, SquarePen, Sun, Trash2, UserRound,
  WandSparkles, X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { plural, t } from "../lib/i18n";
import type { HistoryItem } from "../lib/mail";
import { cn, relativeDate, spring } from "./ui";

export type Status = "checking" | "ready" | "missing" | "offline";
export type View = "mail" | "docs" | "calendar";

const VIEWS = [
  { value: "mail" as const, label: "Rédaction", icon: SquarePen },
  { value: "docs" as const, label: "Documents", icon: Library },
  { value: "calendar" as const, label: "Calendrier", icon: CalendarDays },
];

const MODE_ICON = { reply: Reply, compose: SquarePen, message: MessageSquare, improve: WandSparkles } as const;

const STATUS: Record<Status, { text: string; dot: string }> = {
  checking: { text: "Connexion…", dot: "bg-muted" },
  ready: { text: "Modèle prêt", dot: "bg-ok" },
  missing: { text: "Modèle introuvable", dot: "bg-warn" },
  offline: { text: "Ollama arrêté", dot: "bg-danger" },
};

export function Sidebar(p: {
  history: HistoryItem[];
  activeId: number | null;
  status: Status;
  model: string;
  examples: number;
  theme: "light" | "dark";
  view: View;
  onView: (v: View) => void;
  due: number;                 // sendings and reminders whose time has come
  planned: Set<number>;        // conversations with a sending or reminder to do
  onProfile: () => void;
  onOpen: (h: HistoryItem) => void;
  onDelete: (id: number) => void;
  onClearAll: () => void;
  onNew: () => void;
  onSettings: () => void;
  onToggleTheme: () => void;
}) {
  const [query, setQuery] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = setTimeout(() => setConfirmClear(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmClear]);

  const q = query.trim().toLowerCase();
  const items = p.history.filter(h => !q || [h.subject, h.body, h.inputs.received, h.notes ?? "",
    ...(h.thread ?? []).flatMap(turn => [turn.subject, turn.body, turn.received])].join(" ").toLowerCase().includes(q));
  const status = STATUS[p.status];

  return (
    <div className="flex h-full flex-col gap-4 p-3">
      {/* Brand */}
      <div className="flex items-center gap-3 px-2 pt-2">
        <div className="relative grid size-9 shrink-0 place-items-center rounded-xl bg-accent text-white">
          <Mail className="size-[18px]" />
        </div>
        <div className="min-w-0">
          <div className="text-[15px] font-semibold tracking-tight">Mail Writer</div>
          <div className="flex items-center gap-1 text-[11.5px] text-muted"><Lock className="size-3" /> {t("100 % local · privé")}</div>
        </div>
      </div>

      {/* Views */}
      <div className="flex gap-1 rounded-xl border border-border bg-surface-2/50 p-1">
        {VIEWS.map(({ value, label, icon: Icon }) => (
          <button key={value} onClick={() => p.onView(value)}
            title={t(label)}
            className={cn("relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11.5px] font-medium transition-colors",
              p.view === value ? "text-fg" : "text-muted hover:text-fg")}>
            {p.view === value && <motion.span layoutId="view-tab" transition={spring}
              className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-border dark:bg-surface-2" />}
            <span className="relative">
              <Icon className={cn("size-4", p.view === value && "text-accent")} />
              {value === "calendar" && p.due > 0 && (
                <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-warn px-1 text-center text-[10px] font-semibold leading-4 text-white">{p.due}</span>
              )}
            </span>
            <span className="relative max-w-full truncate">{t(label)}</span>
          </button>
        ))}
      </div>

      <motion.button whileTap={{ scale: 0.98 }} onClick={p.onNew}
        className="btn justify-start gap-2.5 rounded-xl py-2.5 text-[13.5px] shadow-sm">
        <span className="grid size-5 place-items-center rounded-md bg-accent-soft text-accent"><Plus className="size-3.5" /></span>
        {t("Nouvelle conversation")}
      </motion.button>

      {/* History */}
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div className="flex items-center justify-between px-2">
          <span className="label">{t("Récents")}</span>
          <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] text-muted">{p.history.length}</span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted" />
          <input value={query} onChange={e => setQuery(e.target.value)} placeholder={t("Rechercher…")}
            className="field rounded-lg py-1.5 pl-8 text-[13px]" />
        </div>

        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
          <AnimatePresence initial={false}>
            {items.map(h => {
              const Icon = MODE_ICON[h.mode] ?? Reply;
              const active = p.activeId === h.id;
              return (
                <motion.div
                  key={h.id} layout
                  initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: -16, transition: { duration: 0.15 } }} transition={spring}
                  onClick={() => p.onOpen(h)}
                  className={cn("group relative mb-0.5 flex cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 transition-colors",
                    active ? "bg-surface-2" : "hover:bg-surface-2/60")}
                >
                  {active && <motion.span layoutId="hist-active" transition={spring}
                    className="absolute bottom-2 left-0 top-2 w-[3px] rounded-full bg-accent" />}
                  <Icon className={cn("mt-0.5 size-3.5 shrink-0", active ? "text-accent" : "text-muted")} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium">
                      {h.subject || (h.mode === "message" ? h.body.replace(/\s+/g, " ").slice(0, 80) : t("(sans objet)"))}
                    </div>
                    <div className="flex items-center gap-1.5 truncate text-[11.5px] text-muted">
                      {relativeDate(h.date)}
                      {p.planned.has(h.id) && <BellRing className="size-3 text-warn" aria-label={t("Envoi ou relance prévu")} />}
                      {!!h.thread?.length && (
                        <span className="flex items-center gap-0.5 rounded-full bg-surface-2 px-1.5 text-[10.5px]" title={t("Échanges dans la conversation")}>
                          <MessagesSquare className="size-2.5" /> {h.thread.length + 1}
                        </span>
                      )}
                    </div>
                  </div>
                  <button title={t("Supprimer")} aria-label={t("Supprimer")}
                    onClick={e => { e.stopPropagation(); p.onDelete(h.id); }}
                    className="grid size-6 shrink-0 place-items-center rounded-md text-muted opacity-0 transition hover:bg-surface hover:text-danger group-hover:opacity-100">
                    <X className="size-3.5" />
                  </button>
                </motion.div>
              );
            })}
          </AnimatePresence>
          {!items.length && (
            <p className="px-2 py-8 text-center text-[12.5px] text-muted">
              {q ? t("Aucun résultat.") : t("Vos e-mails rédigés apparaîtront ici.")}
            </p>
          )}
        </div>

        {p.history.length > 0 && (
          <button
            onClick={() => { if (confirmClear) { p.onClearAll(); setConfirmClear(false); } else setConfirmClear(true); }}
            className={cn("btn btn-ghost justify-start text-[12.5px]", confirmClear ? "text-danger" : "text-muted")}
          >
            <Trash2 className="size-3.5" />
            {confirmClear ? t("Cliquez pour confirmer") : t("Effacer l'historique")}
          </button>
        )}
      </div>

      {/* Footer: model status + settings */}
      <div className="rounded-xl border border-border bg-surface-2/50 p-2">
        <div className="flex items-center gap-2.5 px-1.5 py-1">
          <span className="relative flex size-2">
            {p.status === "ready" && <span className="absolute inline-flex size-full animate-ping rounded-full bg-ok opacity-60" />}
            <span className={cn("relative inline-flex size-2 rounded-full", status.dot)} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px] font-medium">{t(status.text)}</div>
            <div className="truncate text-[11px] text-muted">
              {p.model} · {plural(p.examples, "{n} exemple appris", "{n} exemples appris")}
            </div>
          </div>
        </div>
        <div className="mt-1 flex gap-1">
          <button onClick={p.onProfile} className="btn btn-ghost flex-1 justify-start text-muted hover:text-fg">
            <UserRound className="size-3.5" /> {t("Mon profil")}
          </button>
          <button onClick={p.onSettings} className="btn btn-ghost size-8 p-0 text-muted hover:text-fg" title={t("Paramètres")}>
            <SettingsIcon className="size-4" />
          </button>
          <button onClick={p.onToggleTheme} className="btn btn-ghost size-8 p-0 text-muted hover:text-fg" title={t("Changer de thème")}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={p.theme} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }}
                exit={{ rotate: 90, opacity: 0 }} transition={{ duration: 0.2 }}>
                {p.theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
              </motion.span>
            </AnimatePresence>
          </button>
        </div>
      </div>
    </div>
  );
}
