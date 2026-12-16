// Stored v2_ai_usage / v2_ai_calls rows written while Ollama was a provider keep a provider name
// the code no longer knows. The owner AI report must read them without crashing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { orAI } from "../src/features/owner/ownerReport";
import { newDb } from "./harness";

test("owner AI report tolerates legacy 'ollama' rows in usage and call stats", async () => {
  const db = newDb() as unknown as D1Database;
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO v2_ai_usage (provider, kind, model, ok, date, createdAt) VALUES (?, 'coach', 'gpt-oss:120b', 1, ?, ?)").bind("ollama", now.slice(0, 10), now).run();
  await db.prepare("INSERT INTO v2_ai_usage (provider, kind, model, ok, date, createdAt) VALUES (?, 'coach', 'm', 1, ?, ?)").bind("groq", now.slice(0, 10), now).run();
  await db.prepare("INSERT INTO v2_ai_calls (provider, kind, latencyMs, tokens, ok, wasFallback, createdAt) VALUES (?, 'coach', 900, 120, 1, 1, ?)").bind("ollama", now).run();
  const text = await orAI(db);
  assert.match(text, /AI usage/);
  assert.match(text, /Groq/);
});
