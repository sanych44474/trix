// Ratchet for ADR-0005's request side: every JSON body a src/webapp handler reads goes through a
// validator (validateBody / readBody / validateSaveBody), never a bare cast. A body that is
// cast, not checked, is how the Mini App once sent `value` while the handler read `name`.
// KNOWN lists the files that still read a body some other way; it may only shrink.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readBody, readJsonBody, validateBody } from "../src/webapp/validate";
import * as S from "../src/webapp/bodySchemas";
import { bodyReadProblems } from "./body-reads";

const WEBAPP = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "webapp");

/** File -> why it is allowed to read a body without validateBody. Empty means none. */
const KNOWN: Record<string, string> = {
  "emailAuth.ts": "readAuthJson: content-type and size capped, then every field is typeof- and regex-checked inline",
  "providerAuth.ts": "readAuthJson: same as emailAuth.ts",
  "pushApi.ts": "readAuthJson: token regex, platform allowlist, bounded appVersion, all checked inline",
};

function scan() {
  const found: Record<string, string[]> = {};
  for (const f of readdirSync(WEBAPP).filter((x) => x.endsWith(".ts") && x !== "validate.ts")) {
    const problems = bodyReadProblems(f, readFileSync(join(WEBAPP, f), "utf8"));
    if (problems.length) found[f] = problems;
  }
  return found;
}

test("every JSON body read in src/webapp goes through a validator (ratchet)", () => {
  const found = scan();
  const unexpected = Object.entries(found).filter(([f]) => !(f in KNOWN)).flatMap(([, p]) => p);
  assert.deepEqual(unexpected, [], `unvalidated body reads:\n${unexpected.join("\n")}`);
  const stale = Object.keys(KNOWN).filter((f) => !(f in found));
  assert.deepEqual(stale, [], `listed in KNOWN but now clean, delete the entry: ${stale.join(", ")}`);
});

test("the ratchet catches the casts and bare reads this change removed", () => {
  assert.equal(bodyReadProblems("x.ts", "body = (await req.json()) as QuickLogBody;").length, 1);
  assert.equal(bodyReadProblems("x.ts", "const b = parsed.body as Record<string, unknown>;").length, 1);
  assert.equal(bodyReadProblems("x.ts", "const x = (parsed.body as { id?: unknown }).id;").length, 1);
  assert.equal(bodyReadProblems("x.ts", "const body = (parsed.body ?? {}) as { a?: unknown };").length, 1);
  assert.equal(bodyReadProblems("x.ts", "const parsed = await readJsonBody(req);\nif (!parsed.ok) return parsed.response;\nconst n = 1;\nconst m = 2;\n").length, 1);
  assert.equal(bodyReadProblems("x.ts", "const parsed = await readJsonBody(req);\nif (!parsed.ok) return parsed.response;\nconst v = validateBody(parsed.body, s);").length, 0);
  assert.equal(bodyReadProblems("x.ts", "const parsed = await readBody(req, s);").length, 0);
});

test("readBody: a body of the wrong shape is a 400 validation_error naming the field", async () => {
  const post = (body: string) => new Request("https://x.test/api/log", { method: "POST", body });
  for (const [schema, bad] of [
    [S.quickLog, '{"kind":"nope"}'],
    [S.quickLog, '{}'],
    [S.quickLog, '{"kind":"water","ml":"lots"}'],
    [S.planEdit, '{"action":"explode"}'],
    [S.planEdit, '[]'],
    [S.chatSend, '{"text":5}'],
    [S.trainerShareAssign, '{"templateId":1,"clientIds":"all"}'],
    [S.trainerClientFlag, '{"flagged":"yes"}'],
    [S.ownerAnnounce, 'null'],
  ] as const) {
    const r = await readBody(post(bad), schema);
    assert.equal(r.ok, false, bad);
    if (!r.ok) {
      assert.equal(r.response.status, 400, bad);
      const j = (await r.response.json()) as { code?: string; detail?: string };
      assert.equal(j.code, "validation_error", bad);
      assert.ok(j.detail || bad === "null" || bad === "[]", `detail names the field: ${bad}`);
    }
  }
  const ok = await readBody(post('{"kind":"water","ml":250}'), S.quickLog);
  assert.equal(ok.ok, true);
  const plan = await readBody(post('{"action":"weight","weekday":1,"index":0,"value":"80","extra":1}'), S.planEdit);
  assert.equal(plan.ok && plan.value.extra, 1, "looseObject keeps keys it does not name");
  assert.equal(validateBody({ text: "hi" }, S.trainerText).ok, true);
  assert.equal((await readJsonBody(post("not json"))).ok, false);
});

test("quick log: an unknown kind or a non-object body is a 400 validation_error envelope", async () => {
  const { handleQuickLogApi } = await import("../src/webapp/quickLogApi");
  const { getOrCreateUser } = await import("../src/adapters/d1/v2Users");
  const { newDb } = await import("./harness");
  const db = newDb();
  await getOrCreateUser(db, 79, 79, "en", "Ann");
  for (const body of ['{"kind":"yoga"}', "[]", '{"kind":"water","ml":"lots"}', "not json"]) {
    const req = new Request("https://example.test/api/log?debugUser=79", { method: "POST", headers: { "content-type": "application/json" }, body });
    const res = await handleQuickLogApi(req, new URL(req.url), { DB: db, ALLOW_DEBUG_USER: "1", TELEGRAM_BOT_TOKEN: "t" } as never);
    assert.equal(res.status, 400, body);
    assert.equal(((await res.json()) as { code?: string; error?: string }).code ?? "bad request", body === "not json" ? "bad request" : "validation_error", body);
  }
});

test("object(): an optional field the client did not send is absent, so `in` still tells sent from unsent", () => {
  const schema = S.settingsAction;
  const r = validateBody({ action: "progression", auto: false }, schema);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal("capKg" in r.value, false);
    assert.equal("auto" in r.value, true);
  }
  const withNull = validateBody({ action: "progression", exercise: "x", capKg: null }, schema);
  assert.ok(withNull.ok && "capKg" in withNull.value, "an explicit null is still 'sent'");
});
