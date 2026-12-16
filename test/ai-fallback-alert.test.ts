// The hourly owner alert on the provider-attempt fallback share (docs/slos.md: over 25% strained,
// over 60% degraded), deduped like the other proactive alerts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newDb } from "./harness";
import { checkOwnerAlerts } from "../src/schedulerJobs/global";
import { setOwnerChatId } from "../src/adapters/d1/v2Admin";
import { aiFallbackLevel } from "../src/domain/aiHealth";
import type { Sender } from "../src/schedulerJobs/shared";

function seed(db: ReturnType<typeof newDb>, attempts: number, fallbacks: number): void {
  const now = new Date().toISOString();
  for (let i = 0; i < attempts; i++) {
    db.prepare("INSERT INTO v2_ai_calls (accountId, provider, kind, latencyMs, ok, wasFallback, createdAt) VALUES (NULL, 'groq', 'coach', 10, 1, ?, ?)")
      .bind(i < fallbacks ? 1 : 0, now).run();
  }
}

function fakeBot() {
  const sent: string[] = [];
  const bot = { api: { sendMessage: async (_chat: number, text: string) => { sent.push(text); return {}; } } } as unknown as Sender;
  return { bot, sent };
}

test("levels: over 25% strained, over 60% degraded, and nothing below the minimum sample", () => {
  assert.equal(aiFallbackLevel(100, 25), "healthy");
  assert.equal(aiFallbackLevel(100, 26), "strained");
  assert.equal(aiFallbackLevel(100, 61), "degraded");
  assert.equal(aiFallbackLevel(9, 9), "healthy", "fewer than 10 attempts is too few to judge");
});

test("a strained hour alerts the owner once; the next pass within the hour stays quiet", async () => {
  const db = newDb();
  await setOwnerChatId(db, 555);
  seed(db, 10, 4);
  const { bot, sent } = fakeBot();
  await checkOwnerAlerts(db, bot);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /AI strained/);
  assert.match(sent[0], /40%/);
  await checkOwnerAlerts(db, bot);
  assert.equal(sent.length, 1, "deduped for an hour");
});

test("a degraded hour alerts even after a strained alert, and a healthy hour does not alert", async () => {
  const db = newDb();
  await setOwnerChatId(db, 555);
  seed(db, 10, 4);
  const { bot, sent } = fakeBot();
  await checkOwnerAlerts(db, bot);
  seed(db, 10, 10); // 14 of 20
  await checkOwnerAlerts(db, bot);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /AI degraded/);

  const quiet = newDb();
  await setOwnerChatId(quiet, 555);
  seed(quiet, 20, 2);
  const q = fakeBot();
  await checkOwnerAlerts(quiet, q.bot);
  assert.equal(q.sent.length, 0);
});
