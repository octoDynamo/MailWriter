// Local API served by serve.py (profile, examples, grammar). Nothing leaves this PC.
import { uiLang } from "./i18n";

async function post<T>(url: string, body: unknown): Promise<T> {
  // X-UI-Lang: serve.py answers its messages in the interface language
  const headers = { "Content-Type": "application/json", "X-Mail-Writer": "1", "X-UI-Lang": uiLang() };
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || res.statusText);
  return data as T;
}

export type ExampleData = { received: string; intent: string; subject: string; reply: string; platform: string };
export type ProfileData = {
  identity: [string, string][];
  style: [string, string][];
  signature: string;
  expressions: string[];
  avoid: string[];
  context: string[];
  rules: string[];
  examples: ExampleData[];
};
type SaveResult = { ok: boolean; message: string; examples: number; duplicate?: boolean };

export async function getProfileData(): Promise<ProfileData> {
  const res = await fetch("api/profile", { cache: "no-store" });
  if (!res.ok) throw new Error(res.statusText);
  return res.json();
}

export const saveProfileData = (profile: ProfileData) => post<SaveResult>("api/profile", profile);
export const addExample = (example: ExampleData) => post<SaveResult>("api/examples", example);

export type GrammarMatch = {
  message: string;
  offset: number;
  length: number;
  replacements: { value: string }[];
  rule: { id: string; issueType: string };
};

export async function checkGrammar(text: string, language: string): Promise<GrammarMatch[]> {
  const data = await post<{ matches?: GrammarMatch[] }>("api/grammar", { text, language });
  return data.matches ?? [];
}
