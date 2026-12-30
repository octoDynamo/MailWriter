import { motion } from "motion/react";
import { ArrowUp, Languages, NotebookPen, Ruler, SlidersHorizontal, Square, UserRound, X, Zap } from "lucide-react";
import type { Dispatch, ReactNode, RefObject, SetStateAction } from "react";
import { t } from "../lib/i18n";
import {
  LANGS, LENGTHS, MODES, PLATFORMS, REFINEMENTS, TONES, type Inputs, type Mode, type Options,
} from "../lib/mail";
import { MODE_ICONS, PLATFORM_ICONS } from "./Chat";
import { AutoTextarea, Dropdown, MenuItem, MenuLabel, cn } from "./ui";

const MODE_ORDER: Mode[] = ["reply", "compose", "message", "improve"];

/**
 * The bottom of the conversation: the e-mail to answer (if any), then how to answer it, then the options as icon menus.
 * refining: a draft is shown and nothing new was pasted, so the instruction changes that draft.
 */
export function ChatComposer({
  mode, setMode, inputs, setInputs, options, setOptions, notes, setNotes, busy, refining, inConversation,
  onSend, onStop, context, intentRef,
}: {
  mode: Mode;
  setMode: (m: Mode) => void;
  inputs: Inputs;
  setInputs: Dispatch<SetStateAction<Inputs>>;
  options: Options;
  setOptions: Dispatch<SetStateAction<Options>>;
  notes: string;
  setNotes: (notes: string) => void;
  busy: boolean;
  refining: boolean;
  inConversation: boolean;
  onSend: () => void;
  onStop: () => void;
  context?: ReactNode;          // chips above the box (conversation, suggestion…)
  intentRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const cfg = MODES[mode];
  const set = (key: keyof Inputs) => (e: { target: { value: string } }) =>
    setInputs(prev => ({ ...prev, [key]: e.target.value }));
  const addPhrase = (phrase: string) => {
    setInputs(prev => {
      const v = prev.intent.trim();
      return { ...prev, intent: v ? v + (/[.!?]$/.test(v) ? " " : ". ") + phrase : phrase };
    });
    intentRef.current?.focus();
  };

  const pasted = mode === "improve"
    ? { key: "draft" as const, label: t("Texte à améliorer"),
        placeholder: t("Collez ici le brouillon à corriger et à rendre plus professionnel…") }
    : mode === "compose" ? null
    : { key: "received" as const,
        label: inConversation ? (mode === "message" ? t("Nouveau message reçu") : t("Nouvelle réponse reçue"))
                              : (mode === "message" ? t("Message reçu") : t("E-mail reçu")),
        hint: t("facultatif"),
        placeholder: inConversation ? t("Collez ici la dernière réponse de votre interlocuteur…")
          : mode === "message" ? t("Collez ici le message auquel vous répondez…") : t("Collez ici l'e-mail auquel vous voulez répondre…") };

  const empty = !inputs.intent.trim() && !inputs.received.trim() && !inputs.draft.trim();
  const tone = TONES.find(o => o.value === options.tone)!;
  const length = LENGTHS.find(o => o.value === options.length)!;
  const lang = LANGS.find(o => o.value === options.lang)!;
  const platform = PLATFORMS.find(o => o.value === inputs.platform) ?? PLATFORMS[0];
  const ModeIcon = MODE_ICONS[mode];
  const PlatformIcon = PLATFORM_ICONS[platform.value];
  const phrases = refining ? REFINEMENTS : cfg.chips;

  return (
    <div className="flex flex-col gap-2">
      {context}
      <div className="rounded-2xl border border-border bg-surface shadow-lg shadow-black/[0.04] transition focus-within:border-accent/50 focus-within:ring-4 focus-within:ring-accent-soft">
        {pasted && (
          <div className="border-b border-border px-4 pb-1 pt-2.5">
            <FieldLabel label={pasted.label} hint={"hint" in pasted ? pasted.hint : undefined}
              onClear={inputs[pasted.key] ? () => setInputs(prev => ({ ...prev, [pasted.key]: "" })) : undefined} />
            <AutoTextarea id="pasted" minRows={2} value={inputs[pasted.key]} onChange={set(pasted.key)}
              placeholder={pasted.placeholder}
              className="max-h-[200px] w-full bg-transparent text-[14px] leading-relaxed outline-none placeholder:text-muted/60" />
          </div>
        )}
        {mode === "compose" && (
          <div className="border-b border-border px-4 pb-2 pt-2.5">
            <FieldLabel label={t("Destinataire")} hint={t("facultatif")} />
            <input id="recipient" value={inputs.recipient} onChange={set("recipient")}
              placeholder={t("Ex. : Mme Claire Martin, responsable RH chez Acme")}
              className="w-full bg-transparent py-0.5 text-[14px] outline-none placeholder:text-muted/60" />
          </div>
        )}

        <div className="px-4 pt-2.5">
          <FieldLabel label={refining ? t("Modification demandée") : t(cfg.intentLabel)} />
          <AutoTextarea ref={intentRef} id="intent" minRows={2} value={inputs.intent} onChange={set("intent")}
            onKeyDown={e => {
              if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); }
            }}
            placeholder={refining ? t("Demandez une modification… ex. : mentionne mon absence la semaine prochaine") : t(cfg.placeholder)}
            className="max-h-[160px] w-full bg-transparent text-[14px] leading-relaxed outline-none placeholder:text-muted/60" />
        </div>

        {/* Options */}
        <div className="flex flex-wrap items-center gap-0.5 px-2 pb-2 pt-1">
          <Dropdown icon={ModeIcon} label={t(cfg.label)} title={t("Type de rédaction")} width={290}>
            {close => (<>
              <MenuLabel>{t("Type de rédaction")}</MenuLabel>
              {MODE_ORDER.map(m => (
                <MenuItem key={m} icon={MODE_ICONS[m]} selected={mode === m} hint={t(MODES[m].description)}
                  onClick={() => { setMode(m); close(); }}>
                  {t(MODES[m].title)}
                </MenuItem>
              ))}
            </>)}
          </Dropdown>

          {mode === "message" && (<>
            <Dropdown icon={PlatformIcon} label={t(platform.label)} title={t("Plateforme")} width={230}>
              {close => (<>
                <MenuLabel>{t("Plateforme")}</MenuLabel>
                {PLATFORMS.map(pl => (
                  <MenuItem key={pl.value} icon={PLATFORM_ICONS[pl.value]} selected={inputs.platform === pl.value}
                    onClick={() => { setInputs(prev => ({ ...prev, platform: pl.value })); close(); }}>
                    {t(pl.label)}
                  </MenuItem>
                ))}
                <div className="my-1 border-t border-border" />
                <MenuItem selected={options.emojis} hint={t("Un ou deux, seulement s'ils sont pertinents")}
                  onClick={() => setOptions(o => ({ ...o, emojis: !o.emojis }))}>
                  {t("Autoriser les emojis")}
                </MenuItem>
              </>)}
            </Dropdown>
            <Dropdown icon={UserRound} label={inputs.recipient.trim() || undefined} title={t("Destinataire")}
              dot={!!inputs.recipient.trim()} width={290}>
              {() => (
                <div className="flex flex-col gap-2 p-1.5">
                  <MenuLabel>{t("Destinataire")}</MenuLabel>
                  <input autoFocus value={inputs.recipient} onChange={set("recipient")} className="field py-2 text-[13px]"
                    placeholder={t("Ex. : Karim, mon chef d'équipe")} />
                </div>
              )}
            </Dropdown>
          </>)}

          <Dropdown icon={SlidersHorizontal} label={t(tone.label)} title={t("Ton")} width={200}>
            {close => (<>
              <MenuLabel>{t("Ton")}</MenuLabel>
              {TONES.map(o => (
                <MenuItem key={o.value} selected={options.tone === o.value}
                  onClick={() => { setOptions(prev => ({ ...prev, tone: o.value })); close(); }}>{t(o.label)}</MenuItem>
              ))}
            </>)}
          </Dropdown>
          <Dropdown icon={Ruler} label={t(length.label)} title={t("Longueur")} width={200}>
            {close => (<>
              <MenuLabel>{t("Longueur")}</MenuLabel>
              {LENGTHS.map(o => (
                <MenuItem key={o.value} selected={options.length === o.value}
                  onClick={() => { setOptions(prev => ({ ...prev, length: o.value })); close(); }}>{t(o.label)}</MenuItem>
              ))}
            </>)}
          </Dropdown>
          <Dropdown icon={Languages} label={t(lang.label)} title={t("Langue de l'e-mail")} width={240}>
            {close => (<>
              <MenuLabel>{t("Langue de l'e-mail")}</MenuLabel>
              {LANGS.map(o => (
                <MenuItem key={o.value} selected={options.lang === o.value}
                  onClick={() => { setOptions(prev => ({ ...prev, lang: o.value })); close(); }}>{t(o.label)}</MenuItem>
              ))}
            </>)}
          </Dropdown>
          <Dropdown icon={Zap} title={t("Phrases rapides")} width={260}>
            {close => (<>
              <MenuLabel>{refining ? t("Ajuster la réponse") : t("Phrases rapides")}</MenuLabel>
              <div className="max-h-[280px] overflow-y-auto">
                {phrases.map(c => <MenuItem key={c} onClick={() => { addPhrase(t(c)); close(); }}>{t(c)}</MenuItem>)}
              </div>
            </>)}
          </Dropdown>
          <Dropdown icon={NotebookPen} title={t("Contexte à retenir")} dot={!!notes.trim()} width={320}>
            {() => (
              <div className="flex flex-col gap-2 p-1.5">
                <MenuLabel>{t("Contexte à retenir")}</MenuLabel>
                <AutoTextarea autoFocus minRows={3} value={notes} onChange={e => setNotes(e.target.value)}
                  placeholder={t("Ex. : budget validé à 50 000 MAD ; M. Alami décide ; livraison prévue fin mars.")}
                  className="field max-h-[220px] py-2 text-[13px]" />
                <p className="px-1 text-[11.5px] leading-snug text-muted">
                  {t("Gardé avec la conversation et respecté dans chaque réponse.")}
                </p>
              </div>
            )}
          </Dropdown>

          <div className="ml-auto flex items-center gap-2 pl-2">
            <span className="hidden text-[11.5px] text-muted md:inline">{t("Entrée pour envoyer")}</span>
            {busy ? (
              <button type="button" onClick={onStop} title={t("Arrêter (Esc)")} aria-label={t("Arrêter")}
                className="grid size-9 place-items-center rounded-xl border border-border bg-surface-2 text-fg transition hover:bg-border">
                <Square className="size-3.5 fill-current" />
              </button>
            ) : (
              <motion.button type="button" whileTap={{ scale: 0.94 }} onClick={onSend} disabled={empty}
                title={t("Envoyer")} aria-label={t("Envoyer")}
                className="grid size-9 place-items-center rounded-xl bg-accent text-white shadow-sm transition hover:bg-accent-2 disabled:opacity-40">
                <ArrowUp className="size-4" />
              </motion.button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function FieldLabel({ label, hint, onClear }: { label: string; hint?: string; onClear?: () => void }) {
  return (
    <div className="flex items-center gap-2 pb-0.5">
      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
        {label} {hint && <span className="font-normal normal-case tracking-normal text-muted/70">· {hint}</span>}
      </span>
      {onClear && (
        <button type="button" onClick={onClear} title={t("Effacer")} aria-label={t("Effacer")}
          className={cn("ml-auto grid size-5 place-items-center rounded-md text-muted transition hover:bg-surface-2 hover:text-fg")}>
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}
