import { AnimatePresence, motion, type HTMLMotionProps } from "motion/react";
import { Check, ChevronDown, Copy, X, type LucideIcon } from "lucide-react";
import {
  useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject, type TextareaHTMLAttributes,
} from "react";
import { t, uiLang } from "../lib/i18n";

export function cn(...classes: (string | false | null | undefined)[]) {
  return classes.filter(Boolean).join(" ");
}

export const spring = { type: "spring", bounce: 0.18, duration: 0.45 } as const;

export function Card({ className, children, ...props }: HTMLMotionProps<"section">) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring}
      className={cn("relative flex min-w-0 flex-col rounded-2xl border border-border bg-surface shadow-sm", className)}
      {...props}
    >
      {children}
    </motion.section>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-surface-2 px-1.5 font-sans text-[11px] font-medium text-muted shadow-[0_1px_0_var(--border)]">
      {children}
    </kbd>
  );
}

export function Segmented<T extends string>({ id, value, options, onChange }: {
  id: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="flex rounded-xl border border-border bg-surface-2/60 p-1 dark:bg-bg/60">
      {options.map(o => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn(
            "relative min-w-0 flex-1 truncate rounded-lg px-2 py-1.5 text-[13px] font-medium transition-colors",
            value === o.value ? "text-fg" : "text-muted hover:text-fg",
          )}
        >
          {value === o.value && (
            <motion.span layoutId={`seg-${id}`} transition={spring}
              className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-border dark:bg-surface-2 dark:ring-border-strong" />
          )}
          <span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Icon button that opens a menu (or any panel) above or below it. children gets close() for items that pick a value.
 * Closes on outside click and Esc (without reaching the page's own Esc, which stops a generation).
 */
export function Dropdown({ icon: Icon, label, title, active, dot, side: wanted = "top", align = "start", width = 248, children }: {
  icon: LucideIcon;
  label?: string;          // shown next to the icon from the sm breakpoint
  title: string;
  active?: boolean;        // highlights the icon (a non-default value is chosen)
  dot?: boolean;           // small marker: something is set inside
  side?: "top" | "bottom" | "auto";   // auto: above, or below when there is no room above
  align?: "start" | "end";
  width?: number;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<"top" | "bottom">(wanted === "bottom" ? "bottom" : "top");
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || wanted !== "auto" || !ref.current || !menuRef.current) return;
    const room = ref.current.getBoundingClientRect().top - 72;   // below the page header
    if (menuRef.current.offsetHeight + 8 > room) setSide("bottom");
  }, [open, wanted]);
  useEffect(() => {
    if (open && side === "bottom" && wanted === "auto") menuRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open, side, wanted]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("mousedown", onDown); window.removeEventListener("keydown", onKey, true); };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button type="button" title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open}
        onClick={() => { if (!open && wanted === "auto") setSide("top"); setOpen(o => !o); }}
        className={cn("tool", open && "bg-surface-2 text-fg", active && "text-accent")}>
        <span className="relative">
          <Icon className="size-4" />
          {dot && <span className="absolute -right-1 -top-1 size-2 rounded-full border-2 border-surface bg-accent" />}
        </span>
        {label && <span className="hidden max-w-[120px] truncate sm:inline">{label}</span>}
        <ChevronDown className={cn("size-3 opacity-50 transition-transform", open && "rotate-180")} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div ref={menuRef} role="menu" style={{ width }}
            initial={{ opacity: 0, y: side === "top" ? 6 : -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: side === "top" ? 4 : -4, scale: 0.98, transition: { duration: 0.1 } }} transition={{ duration: 0.15 }}
            className={cn("absolute z-50 max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-surface p-1.5 shadow-xl",
              side === "top" ? "bottom-full mb-2" : "top-full mt-2", align === "end" ? "right-0" : "left-0")}>
            {children(() => setOpen(false))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">{children}</div>;
}

export function MenuItem({ icon: Icon, selected, hint, onClick, children }: {
  icon?: LucideIcon; selected?: boolean; hint?: string; onClick: () => void; children: ReactNode;
}) {
  return (
    <button type="button" role="menuitemradio" aria-checked={!!selected} onClick={onClick}
      className={cn("flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-surface-2",
        selected && "text-accent")}>
      {Icon && <Icon className="mt-0.5 size-4 shrink-0" />}
      <span className="min-w-0 flex-1">
        <span className={cn("block", selected ? "font-semibold" : "font-medium text-fg")}>{children}</span>
        {hint && <span className="block text-[12px] leading-snug text-muted">{hint}</span>}
      </span>
      {selected && <Check className="mt-0.5 size-4 shrink-0" />}
    </button>
  );
}

/** Textarea that grows with its content, up to its CSS max-height. */
export function AutoTextarea({ minRows = 3, className, value, ref: outer, ...props }:
  TextareaHTMLAttributes<HTMLTextAreaElement> & { minRows?: number; ref?: RefObject<HTMLTextAreaElement | null> }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  const setRef = (el: HTMLTextAreaElement | null) => {
    ref.current = el;
    if (outer) outer.current = el;
  };
  return <textarea {...props} ref={setRef} rows={minRows} value={value} className={cn("resize-none", className)} />;
}

export function CopyButton({ text, label, primary, onCopied }: {
  text: string; label?: string; primary?: boolean; onCopied?: () => void;
}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1600);
    return () => clearTimeout(t);
  }, [done]);

  return (
    <motion.button
      whileTap={{ scale: 0.96 }}
      type="button"
      disabled={!text.trim()}
      title={label ?? t("Copier")}
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setDone(true); onCopied?.(); } catch { /* ignore */ }
      }}
      className={cn("btn", primary && "border-transparent bg-fg text-bg hover:bg-fg/90 hover:border-transparent")}
    >
      <span className="relative grid size-3.5 place-items-center">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span key={done ? "ok" : "copy"} initial={{ scale: 0.4, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.4, opacity: 0 }} transition={{ duration: 0.15 }}>
            {done ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </motion.span>
        </AnimatePresence>
      </span>
      {label}
    </motion.button>
  );
}

export function Modal({ open, onClose, title, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid place-items-center p-4"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
          <motion.div
            role="dialog" aria-modal="true" aria-label={title}
            initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }} transition={spring}
            className={cn("relative flex max-h-[88vh] w-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl",
              wide ? "max-w-3xl" : "max-w-xl")}
          >
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <h2 className="text-[15px] font-semibold">{title}</h2>
              <button className="btn btn-ghost size-8 p-0" onClick={onClose} aria-label={t("Fermer")}><X className="size-4" /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export type ToastItem = { id: number; text: string; tone: "default" | "error" };

export function Toasts({ items }: { items: ToastItem[] }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex flex-col items-center gap-2 px-4">
      <AnimatePresence>
        {items.map(t => (
          <motion.div
            key={t.id} layout
            initial={{ opacity: 0, y: 16, scale: 0.95 }} animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.95 }} transition={spring}
            className={cn(
              "rounded-xl border px-4 py-2.5 text-[13px] font-medium shadow-xl backdrop-blur-xl",
              t.tone === "error" ? "border-danger/30 bg-surface text-danger" : "border-border bg-surface/90 text-fg",
            )}
          >
            {t.text}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

const formatters = {
  fr: new Intl.RelativeTimeFormat("fr", { numeric: "auto" }),
  en: new Intl.RelativeTimeFormat("en", { numeric: "auto" }),
};
export function relativeDate(iso: string) {
  const rtf = formatters[uiLang()];
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return t("À l'instant");
  if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
  if (abs < 7 * 86400) return rtf.format(Math.round(diff / 86400), "day");
  return new Date(iso).toLocaleDateString(uiLang() === "en" ? "en-GB" : "fr-FR", { day: "numeric", month: "short" });
}
