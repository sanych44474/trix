import { RateLimitError, type TokenUsage } from "./errors";

type OpenAiUsage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };

/** An OpenAI-style usage block as TokenUsage, or null when it has no counts. */
function tokenUsage(model: string, u: OpenAiUsage | undefined): TokenUsage | null {
  if (!u || (u.prompt_tokens == null && u.completion_tokens == null && u.total_tokens == null)) return null;
  return { model, inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens, totalTokens: u.total_tokens };
}

// Statuses that mean "rotate key / fall through" rather than a hard failure:
// 401 bad key, 402 no credits, 403 forbidden, 413 payload too large, 429 rate limit, 503 down.
const FALLTHROUGH_STATUS = new Set([401, 402, 403, 413, 429, 503]);

/** Throw a labeled error for a non-OK response, classifying fall-through statuses as
 * RateLimitError so the orchestrator rotates the key / tries the next provider. */
export async function throwForResponse(res: Response, label: string): Promise<never> {
  const errText = await res.text();
  if (FALLTHROUGH_STATUS.has(res.status)) {
    throw new RateLimitError(res.status, errText.slice(0, 200));
  }
  throw new Error(`${label} ${res.status}: ${errText.slice(0, 300)}`);
}

/** Read a server-sent-events body, calling `onData` with each event's `data:` payload (the
 *  "[DONE]" sentinel ends the stream). Tolerates CRLF, multi-line data and chunk boundaries
 *  that split a line. Pure apart from reading the stream; test/ai-stream.test.ts. */
export async function readSse(body: ReadableStream<Uint8Array>, onData: (data: string) => void): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let data: string[] = [];
  const flush = () => {
    if (!data.length) return;
    const payload = data.join("\n");
    data = [];
    if (payload.trim() !== "[DONE]") onData(payload);
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "") flush();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
  if (buf.startsWith("data:")) data.push(buf.slice(5).replace(/^ /, ""));
  flush();
}

/** POST an OpenAI-compatible chat completion and return the assistant text.
 * Shared by the OpenAI-compatible providers (Groq, OpenRouter, Ollama): handles the
 * abort timeout, fall-through status classification, and `choices[0].message.content`
 * extraction so each provider only builds its body + headers. */
export async function openaiCompatChat(
  url: string,
  key: string,
  body: unknown,
  label: string,
  timeoutMs?: number,
  extraHeaders?: Record<string, string>,
  onUsage?: (usage: TokenUsage) => void,
  onPartial?: (textSoFar: string) => void,
): Promise<string> {
  const model = String((body as { model?: unknown }).model ?? "");
  const report = (u: OpenAiUsage | undefined) => {
    const usage = tokenUsage(model, u);
    if (usage) onUsage?.(usage);
  };
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...extraHeaders },
    // Streaming when a caller wants partial text (the bot's live coach draft): same request with
    // stream: true, deltas accumulated from SSE; the returned text is the same full answer.
    body: JSON.stringify(onPartial ? { ...(body as object), stream: true } : body),
    signal: AbortSignal.timeout(timeoutMs ?? 25000),
  });
  if (!res.ok) await throwForResponse(res, label);
  if (onPartial && res.body && (res.headers.get("content-type") ?? "").includes("event-stream")) {
    let acc = "";
    await readSse(res.body, (payload) => {
      try {
        // Usage arrives in the last chunk (OpenRouter) or under x_groq (Groq); otherwise not at all.
        const chunk = JSON.parse(payload) as { choices?: { delta?: { content?: string } }[]; usage?: OpenAiUsage; x_groq?: { usage?: OpenAiUsage } };
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) { acc += delta; onPartial(acc); }
        report(chunk.usage ?? chunk.x_groq?.usage);
      } catch { /* a keep-alive or malformed event — skip it */ }
    });
    const text = acc.trim();
    if (!text) throw new Error(`${label} returned no text`);
    return text;
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: OpenAiUsage;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`${label} returned no text`);
  report(data.usage);
  return text;
}
