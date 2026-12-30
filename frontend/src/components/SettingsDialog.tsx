import { useEffect, useState } from "react";
import { FileText } from "lucide-react";
import { t, type UiLang } from "../lib/i18n";
import type { Profile, Settings } from "../lib/mail";
import { weekdayNames } from "../lib/time";
import { Modal, Segmented, cn } from "./ui";

const FIELDS: { key: "name" | "title" | "company" | "phone"; label: string; placeholder?: string }[] = [
  { key: "name", label: "Nom complet" },
  { key: "title", label: "Fonction", placeholder: "Ex. : Ingénieur commercial" },
  { key: "company", label: "Entreprise" },
  { key: "phone", label: "Téléphone" },
];

// Each language is named in itself, so it can be found whatever the current language
const UI_LANGS: { value: UiLang; label: string }[] = [
  { value: "fr", label: "Français" },
  { value: "en", label: "English" },
];

export function SettingsDialog({ open, onClose, settings, profile, models, onSave, onOpenProfile }: {
  open: boolean; onClose: () => void; settings: Settings; profile: Profile; models: string[]; onSave: (s: Settings) => void;
  onOpenProfile: () => void;
}) {
  const [form, setForm] = useState(settings);
  useEffect(() => { if (open) setForm(settings); }, [open, settings]);
  const set = (key: keyof Settings) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const modelOptions = models.includes(form.model) ? models : [form.model, ...models];

  return (
    <Modal open={open} onClose={onClose} title={t("Paramètres")}
      footer={<>
        <button className="btn" onClick={onClose}>{t("Annuler")}</button>
        <button className="btn border-transparent bg-fg text-bg hover:border-transparent hover:bg-fg/90"
          onClick={() => onSave({ ...form, model: form.model || "mail-writer" })}>{t("Enregistrer")}</button>
      </>}>
      <div className="flex flex-col gap-6">
        <section className="flex flex-col gap-3">
          <div>
            <h3 className="label">{t("Langue de l'interface")}</h3>
            <p className="mt-1 text-[12.5px] text-muted">
              {t("Les e-mails gardent la langue choisie dans chaque rédaction.")}
            </p>
          </div>
          <Segmented id="ui-lang" value={form.uiLang} options={UI_LANGS}
            onChange={uiLang => setForm(f => ({ ...f, uiLang }))} />
        </section>

        <section className="flex flex-col gap-3">
          <div>
            <h3 className="label">{t("Horaires de travail")}</h3>
            <p className="mt-1 text-[12.5px] text-muted">
              {t("Pour proposer vos créneaux libres dans les e-mails et programmer les envois aux heures de bureau.")}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([["workStart", "Début"], ["workEnd", "Fin"], ["lunchStart", "Pause de"], ["lunchEnd", "Pause à"]] as const).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
                {t(label)}
                <input type="time" className="field py-2" value={form[key]} onChange={set(key)} />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {weekdayNames().map((name, i) => {
              const day = i + 1, on = form.workDays.includes(day);
              return (
                <button key={day} type="button" aria-pressed={on}
                  onClick={() => setForm(f => ({ ...f, workDays: on ? f.workDays.filter(d => d !== day) : [...f.workDays, day].sort() }))}
                  className={cn("rounded-lg border px-3 py-1.5 text-[12.5px] font-medium capitalize transition",
                    on ? "border-accent/40 bg-accent-soft text-accent" : "border-border text-muted hover:text-fg")}>
                  {name.replace(".", "")}
                </button>
              );
            })}
          </div>
        </section>

        <div className="flex gap-3 rounded-xl border border-accent/25 bg-accent-soft p-4">
          <FileText className="mt-0.5 size-4 shrink-0 text-accent" />
          <div className="text-[13px] leading-relaxed">
            <div className="font-medium">{t("Votre profil : {name}", { name: profile.name || t("non rempli") })}</div>
            <div className="mt-0.5 text-muted">
              {t("Identité, signature, style, règles et exemples se règlent dans votre profil.")}
            </div>
            {profile.signature && (
              <pre className="mt-2.5 whitespace-pre-wrap rounded-lg border border-border bg-surface px-3 py-2 font-sans text-[12.5px] text-fg">{profile.signature}</pre>
            )}
            <button className="btn mt-3" onClick={onOpenProfile}>{t("Modifier mon profil")}</button>
          </div>
        </div>

        <section className="flex flex-col gap-3">
          <div>
            <h3 className="label">{t("Remplacer la signature")}</h3>
            <p className="mt-1 text-[12.5px] text-muted">{t("Facultatif. Laissez vide pour utiliser celle de votre profil.")}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {FIELDS.map(f => (
              <label key={f.key} className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
                {t(f.label)}
                <input className="field" value={form[f.key]} onChange={set(f.key)}
                  placeholder={f.key === "name" ? profile.name || f.placeholder : f.placeholder && t(f.placeholder)} />
              </label>
            ))}
          </div>
        </section>
        <p className="-mt-2 text-[12px] text-muted">{t("Ces réglages restent dans ce navigateur, sur votre ordinateur.")}</p>

        <section className="flex flex-col gap-3">
          <h3 className="label">{t("Style")}</h3>
          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
            {t("Formule de politesse préférée")}
            <input className="field" value={form.closing} onChange={set("closing")} placeholder={t("Ex. : Bien cordialement")} />
          </label>
          <label className="flex flex-col gap-1.5 text-[12.5px] font-medium text-muted">
            {t("Consignes permanentes")}
            <textarea className="field resize-y" rows={3} value={form.extra} onChange={set("extra")}
              placeholder={t("Ex. : Je vouvoie toujours. Évite les formules trop longues.")} />
          </label>
        </section>

        <section className="flex flex-col gap-3">
          <h3 className="label">{t("Modèle local")}</h3>
          <select className="field cursor-pointer" value={form.model} onChange={set("model")}>
            {modelOptions.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </section>
      </div>
    </Modal>
  );
}
