import type { GrammarMatch } from "./api";
import type { Lang } from "./mail";

export type Issue = GrammarMatch & { original: string };

export const LT_LANG: Record<Lang, string> = { fr: "fr", en: "en-US", ar: "ar", auto: "auto" };

/** Drops LanguageTool noise: typography rules, placeholders, and names it doesn't know. */
export function filterMatches(matches: GrammarMatch[], text: string, known: string): Issue[] {
  const knownLower = known.toLowerCase();
  return matches
    .map(m => ({ ...m, original: text.slice(m.offset, m.offset + m.length) }))
    .filter(m => {
      if (m.rule.issueType === "typographical" || m.rule.issueType === "whitespace") return false;
      if (/\[[^\]]*$/.test(text.slice(Math.max(0, m.offset - 20), m.offset))) return false;   // inside [À COMPLÉTER]
      if (m.rule.issueType === "misspelling") {
        if (/^\p{Lu}/u.test(m.original)) return false;                    // probably a proper name
        if (knownLower.includes(m.original.toLowerCase())) return false;  // word the user wrote themselves
      }
      return true;
    });
}

/** Applies one replacement and shifts the offsets of the remaining issues. */
export function applyFix(text: string, issues: Issue[], issue: Issue, value: string) {
  if (text.slice(issue.offset, issue.offset + issue.length) !== issue.original) return null;   // text was edited
  const next = text.slice(0, issue.offset) + value + text.slice(issue.offset + issue.length);
  const delta = value.length - issue.length;
  const rest = issues
    .filter(i => i !== issue)
    .map(i => (i.offset > issue.offset ? { ...i, offset: i.offset + delta } : i));
  return { text: next, issues: rest };
}

export const ATTACHMENT_RE =
  /ci-?joint|pi[eè]ces? jointes?|en annexe|je (vous|te) (joins|transmets)|vous trouverez[^.]{0,40}(joint|annexe)|\battach(ed|ment)|\benclosed\b|please find/i;
