import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { getProfileData, saveProfileData, type ExampleData, type ProfileData } from "../lib/api";
import { t } from "../lib/i18n";
import { PLATFORMS } from "../lib/mail";
import { AutoTextarea, Modal, cn, spring } from "./ui";

type ListKey = "expressions" | "avoid" | "context" | "rules";
type Tab = "identity" | "style" | "rules" | "examples";

const TABS: { value: Tab; label: string }[] = [
  { value: "identity", label: "Identité" },
  { value: "style", label: "Style" },
  { value: "rules", label: "Règles et contexte" },
  { value: "examples", label: "Exemples" },
];

const LISTS: Record<ListKey, { label: string; hint: string; placeholder: string }> = {
  expressions: { label: "Mes expressions", hint: "Phrases que vous aimez utiliser",
    placeholder: "Je reste à votre disposition pour tout complément d'information." },
  avoid: { label: "À éviter", hint: "Ce que le modèle ne doit jamais écrire",
    placeholder: "Pas de point d'exclamation." },
  context: { label: "Contexte", hint: "Projets, clients, horaires, délais…",
    placeholder: "Je suis joignable du lundi au vendredi, de 9h à 18h." },
  rules: { label: "Règles", hint: "Comment réagir dans certaines situations",
    placeholder: "Si on me demande un devis, répondre que je l'envoie sous 48h." },
};

const emptyExample: ExampleData = { received: "", intent: "", subject: "", reply: "", platform: "" };

export function ProfileDialog({ open, onClose, onSaved }: {
  open: boolean; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [lists, setLists] = useState<Record<ListKey, string>>({ expressions: "", avoid: "", context: "", rules: "" });
  const [tab, setTab] = useState<Tab>("identity");
  const [expanded, setExpanded] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setData(null); setError(""); setExpanded(null);
    getProfileData()
      .then(d => {
        setData(d);
        setLists({ expressions: d.expressions.join("\n"), avoid: d.avoid.join("\n"),
                   context: d.context.join("\n"), rules: d.rules.join("\n") });
      })
      .catch(() => setError(t("Impossible de lire le profil. Relancez la commande « mail ».")));
  }, [open]);

  const setField = (key: "identity" | "style", index: number, value: string) =>
    setData(d => d && { ...d, [key]: d[key].map((row, i) => (i === index ? [row[0], value] : row)) });
  const setExample = (index: number, patch: Partial<ExampleData>) =>
    setData(d => d && { ...d, examples: d.examples.map((e, i) => (i === index ? { ...e, ...patch } : e)) });

  const save = async () => {
    if (!data) return;
    setSaving(true); setError("");
    const split = (s: string) => s.split("\n").map(l => l.trim()).filter(Boolean);
    try {
      const res = await saveProfileData({
        ...data,
        expressions: split(lists.expressions), avoid: split(lists.avoid),
        context: split(lists.context), rules: split(lists.rules),
        examples: data.examples.filter(e => e.reply.trim()),
      });
      onSaved(res.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={saving ? () => {} : onClose} title={t("Mon profil")} wide
      footer={<>
        {error && <span className="mr-auto self-center text-[12.5px] text-danger">{error}</span>}
        <button className="btn" onClick={onClose} disabled={saving}>{t("Annuler")}</button>
        <button className="btn border-transparent bg-fg text-bg hover:border-transparent hover:bg-fg/90"
          onClick={save} disabled={!data || saving}>
          {saving && <LoaderCircle className="size-3.5 animate-spin" />}
          {saving ? t("Mise à jour du modèle…") : t("Enregistrer et mettre à jour le modèle")}
        </button>
      </>}>
      {!data ? (
        <div className="grid place-items-center py-16 text-[13px] text-muted">
          {error || <LoaderCircle className="size-5 animate-spin" />}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <p className="text-[13px] text-muted">
            {t("Le modèle se base sur ce profil pour écrire comme vous. Il est enregistré dans")} <code className="font-mono text-[12px]">profil.txt</code>{t(", sur votre ordinateur.")}
          </p>

          <div className="flex gap-1 overflow-x-auto rounded-xl border border-border bg-surface-2/60 p-1 dark:bg-bg/60">
            {TABS.map(item => (
              <button key={item.value} onClick={() => setTab(item.value)}
                className={cn("relative flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors",
                  tab === item.value ? "text-fg" : "text-muted hover:text-fg")}>
                {tab === item.value && <motion.span layoutId="profile-tab" transition={spring}
                  className="absolute inset-0 rounded-lg bg-surface shadow-sm ring-1 ring-border dark:bg-surface-2 dark:ring-border-strong" />}
                <span className="relative">
                  {t(item.label)}{item.value === "examples" && data.examples.length > 0 && ` (${data.examples.length})`}
                </span>
              </button>
            ))}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6, transition: { duration: 0.1 } }} transition={spring}
              className="flex flex-col gap-5">

              {tab === "identity" && (<>
                <FieldGrid rows={data.identity} onChange={(i, v) => setField("identity", i, v)} />
                <Labeled label={t("Signature")} hint={t("Exactement comme elle doit apparaître à la fin des e-mails")}>
                  <AutoTextarea minRows={3} className="field max-h-[220px]" value={data.signature}
                    onChange={e => setData({ ...data, signature: e.target.value })}
                    placeholder={"Prénom Nom\nPoste — Entreprise"} />
                </Labeled>
              </>)}

              {tab === "style" && (<>
                <FieldGrid rows={data.style} onChange={(i, v) => setField("style", i, v)} />
                <ListField k="expressions" value={lists.expressions} onChange={v => setLists({ ...lists, expressions: v })} />
              </>)}

              {tab === "rules" && (["avoid", "context", "rules"] as ListKey[]).map(k => (
                <ListField key={k} k={k} value={lists[k]} onChange={v => setLists({ ...lists, [k]: v })} />
              ))}

              {tab === "examples" && (<>
                <p className="text-[13px] text-muted">
                  {t("De vrais textes écrits par vous : c'est ce qui aide le plus le modèle à écrire comme vous. 3 à 10 suffisent.")}{" "}
                  {t("Astuce : le bouton")} <b className="text-fg">{t("Garder comme exemple")}</b> {t("sous un résultat les ajoute automatiquement.")}
                </p>
                <div className="flex flex-col gap-2">
                  <AnimatePresence initial={false}>
                    {data.examples.map((ex, i) => (
                      <motion.div key={i} layout initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, height: 0 }} className="overflow-hidden rounded-xl border border-border">
                        <div className="flex items-center gap-3 px-3.5 py-2.5">
                          <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setExpanded(expanded === i ? null : i)}>
                            <span className="shrink-0 rounded-md bg-accent-soft px-2 py-0.5 text-[11.5px] font-medium text-accent">
                              {ex.platform || t("E-mail")}
                            </span>
                            <span className="truncate text-[13px]">
                              {ex.subject || ex.reply.replace(/\s+/g, " ").slice(0, 90) || t("Nouvel exemple")}
                            </span>
                            <ChevronDown className={cn("ml-auto size-4 shrink-0 text-muted transition-transform", expanded === i && "rotate-180")} />
                          </button>
                          <button className="btn btn-ghost size-7 p-0 text-muted hover:text-danger" title={t("Supprimer")}
                            onClick={() => { setData({ ...data, examples: data.examples.filter((_, j) => j !== i) }); setExpanded(null); }}>
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                        <AnimatePresence initial={false}>
                          {expanded === i && (
                            <motion.div initial={{ height: 0 }} animate={{ height: "auto" }} exit={{ height: 0 }} transition={spring}
                              className="overflow-hidden">
                              <div className="grid gap-3 border-t border-border p-3.5">
                                <Labeled label={t("Type")}>
                                  <select className="field cursor-pointer" value={ex.platform}
                                    onChange={e => setExample(i, { platform: e.target.value })}>
                                    <option value="">{t("E-mail")}</option>
                                    {PLATFORMS.map(p => <option key={p.value} value={p.label}>{t("Message {platform}", { platform: t(p.label) })}</option>)}
                                  </select>
                                </Labeled>
                                <Labeled label={ex.platform ? t("Message reçu") : t("E-mail reçu")} hint={t("facultatif")}>
                                  <AutoTextarea minRows={3} className="field max-h-[220px]" value={ex.received}
                                    onChange={e => setExample(i, { received: e.target.value })} />
                                </Labeled>
                                <Labeled label={t("Ma consigne")} hint={t("ce que je voulais dire")}>
                                  <input className="field" value={ex.intent} onChange={e => setExample(i, { intent: e.target.value })} />
                                </Labeled>
                                {!ex.platform && (
                                  <Labeled label={t("Objet de ma réponse")}>
                                    <input className="field" value={ex.subject} onChange={e => setExample(i, { subject: e.target.value })} />
                                  </Labeled>
                                )}
                                <Labeled label={t("Ma réponse")}>
                                  <AutoTextarea minRows={4} className="field max-h-[320px]" value={ex.reply}
                                    onChange={e => setExample(i, { reply: e.target.value })} />
                                </Labeled>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
                <button className="btn self-start" onClick={() => {
                  setData({ ...data, examples: [...data.examples, emptyExample] });
                  setExpanded(data.examples.length);
                }}>
                  <Plus className="size-3.5" /> {t("Ajouter un exemple")}
                </button>
              </>)}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
    </Modal>
  );
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12.5px] font-medium text-muted">
        {label} {hint && <span className="font-normal text-muted/70">· {hint}</span>}
      </span>
      {children}
    </label>
  );
}

function FieldGrid({ rows, onChange }: { rows: [string, string][]; onChange: (index: number, value: string) => void }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rows.map(([label, value], i) => (
        <Labeled key={i} label={label ? t(label) : t("Note")}>
          <input className="field" value={value} onChange={e => onChange(i, e.target.value)} />
        </Labeled>
      ))}
    </div>
  );
}

function ListField({ k, value, onChange }: { k: ListKey; value: string; onChange: (v: string) => void }) {
  const cfg = LISTS[k];
  return (
    <Labeled label={t(cfg.label)} hint={`${t(cfg.hint)} — ${t("une par ligne")}`}>
      <AutoTextarea minRows={3} className="field max-h-[260px]" value={value}
        onChange={e => onChange(e.target.value)} placeholder={t(cfg.placeholder)} />
    </Labeled>
  );
}
