// Talks only to the local Ollama server on this PC.
export const OLLAMA = "http://localhost:11434";

export type Message = { role: "system" | "user" | "assistant"; content: string };

export async function listModels(): Promise<string[]> {
  const res = await fetch(`${OLLAMA}/api/tags`);
  if (!res.ok) throw new Error(res.statusText);
  const data = await res.json();
  return (data.models ?? []).map((m: { name: string }) => m.name.replace(/:latest$/, ""));
}

/** Streams a chat reply, calling onText with the full text so far. Returns the final text. */
export async function streamChat(
  model: string,
  messages: Message[],
  onText: (text: string) => void,
  signal: AbortSignal,
  options?: Record<string, number>,   // e.g. a larger num_ctx for long documents
): Promise<string> {
  const res = await fetch(`${OLLAMA}/api/chat`, {
    method: "POST",
    body: JSON.stringify({ model, messages, think: false, stream: true, options }),
    signal,
  });
  if (!res.ok || !res.body) throw new Error((await res.text()) || res.statusText);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let full = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const chunk = JSON.parse(line);
      if (chunk.error) throw new Error(chunk.error);
      if (chunk.message?.content) {
        full += chunk.message.content;
        onText(full);
      }
    }
  }
  return full;
}
