// ADR-0005, request side: for every write operation in packages/contracts/openapi.yaml whose body a
// handler validates (src/webapp/bodySchemas.ts SPEC_BODY_SCHEMAS), the validator must accept a
// minimal body built from the spec (required fields only) and reject a body missing any required
// field. A spec/handler drift such as the Mini App sending `value` while the handler read `name`
// fails here, not in production. The spec is read with scripts/lib/miniYaml.mjs (no YAML dependency).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseYaml } from "../scripts/lib/miniYaml.mjs";
import { SPEC_BODY_SCHEMAS } from "../src/webapp/bodySchemas";

// biome-ignore lint/suspicious/noExplicitAny: an OpenAPI document is untyped JSON
type Json = any;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const spec: Json = parseYaml(readFileSync(join(ROOT, "packages/contracts/openapi.yaml"), "utf8"));
const WRITE = ["post", "put", "patch"];

function resolve(s: Json): Json {
  if (s?.$ref) return resolve(spec.components.schemas[String(s.$ref).split("/").pop()!]);
  if (s?.allOf) {
    const out: Json = { type: "object", properties: {}, required: [] };
    for (const part of s.allOf.map(resolve)) Object.assign(out, part, { properties: Object.assign(out.properties, part.properties), required: out.required.concat(part.required ?? []) });
    return out;
  }
  if (s?.anyOf || s?.oneOf) return resolve((s.anyOf ?? s.oneOf).find((x: Json) => x.type !== "null") ?? s.anyOf[0]);
  return s ?? {};
}

/** The smallest value the schema allows: required properties only, bounds at their minimum. */
function minimal(raw: Json): unknown {
  const s = resolve(raw);
  const type = Array.isArray(s.type) ? s.type.find((t: string) => t !== "null") : s.type;
  if (s.enum) return s.enum[0];
  if (type === "object" || s.properties) {
    const out: Record<string, unknown> = {};
    for (const k of s.required ?? []) out[k] = minimal(s.properties?.[k] ?? {});
    return out;
  }
  if (type === "array") return s.minItems ? Array.from({ length: s.minItems }, () => minimal(s.items)) : [];
  if (type === "integer" || type === "number") return s.minimum ?? 1;
  if (type === "boolean") return true;
  if (type === "string") return s.format === "date" ? "2026-01-05" : s.format === "date-time" ? "2026-01-05T10:00:00Z" : "x".repeat(Math.max(s.minLength ?? 1, 1));
  return null;
}

/** Operations with a JSON request body: "METHOD /path" -> its body schema. */
const ops: Record<string, Json> = {};
for (const [path, item] of Object.entries<Json>(spec.paths)) {
  for (const m of WRITE) {
    const schema = item[m]?.requestBody?.content?.["application/json"]?.schema;
    if (schema) ops[`${m.toUpperCase()} ${path}`] = schema;
  }
}

// Spec bodies with no entry in SPEC_BODY_SCHEMAS, and why. A new write route must be registered or listed here.
const NOT_COVERED: Record<string, string> = {
  "POST /api/v2/auth/email/start": "auth bodies are read by readAuthJson with inline checks (see test/body-validation.test.ts KNOWN)",
  "POST /api/v2/auth/email/verify": "same",
  "POST /api/v2/auth/google/verify": "same",
  "POST /api/v2/auth/telegram/complete": "same",
  "POST /api/v2/push/devices": "same",
  "DELETE /api/v2/push/devices": "same",
  "POST /api/v2/whatsnew/seen": "version is optional and the handler takes no body fields it can reject",
  "POST /api/v2/injuries": "schema is built from AREA_KEY/SEVERITIES inside miscApi.ts",
  "POST /api/v2/photo": "multipart upload, not JSON",
  "POST /api/v2/media/import-csv": "multipart upload",
  "POST /api/v2/media/meal-photo": "multipart upload",
  "POST /api/v2/media/form-check": "multipart upload",
  "POST /api/v2/media/transcribe": "multipart upload",
  "POST /api/v2/photocompare": "multipart upload",
  "POST /api/v2/weekcard": "multipart upload",
  "POST /api/v2/story": "multipart upload",
};

// Bodies whose minimal spec instance needs a hand-made example because the handler also checks business rules.
const SAMPLE: Record<string, unknown> = {
  "POST /api/v2/workout/save": { entries: [{ name: "Bench Press", sets: [{ reps: 5, weight: 60 }] }] },
};

// Required in the spec but not rejected by the validator, because the handler accepts a partial body.
const PARTIAL_OK: Record<string, string> = {
  "POST /api/v2/onboarding": "a body may leave out answers the profile already holds; domain/onboardingAnswers.ts missingCoreFields answers 400 'incomplete' for what is still missing",
};

test("every write operation with a JSON body is covered or explicitly listed", () => {
  const uncovered = Object.keys(ops).filter((k) => !(k in SPEC_BODY_SCHEMAS) && !(k in NOT_COVERED));
  assert.deepEqual(uncovered, [], "register these in SPEC_BODY_SCHEMAS (src/webapp/bodySchemas.ts) or list them in NOT_COVERED");
  const unknown = Object.keys(SPEC_BODY_SCHEMAS).filter((k) => !(k in ops));
  assert.deepEqual(unknown, [], "SPEC_BODY_SCHEMAS names routes that are not in openapi.yaml");
});

for (const [route, schema] of Object.entries(SPEC_BODY_SCHEMAS)) {
  if (!(route in ops)) continue;
  test(`contract body: ${route}`, () => {
    const body = SAMPLE[route] ?? minimal(ops[route]);
    const ok = schema.parse(body, "$");
    assert.equal(ok.ok, true, `validator rejects the spec's own minimal body ${JSON.stringify(body)}: ${ok.ok ? "" : ok.error}`);
    const required: string[] = resolve(ops[route]).required ?? [];
    for (const field of route in PARTIAL_OK ? [] : required) {
      const without = { ...(body as Record<string, unknown>) };
      delete without[field];
      const r = schema.parse(without, "$");
      assert.equal(r.ok, false, `validator accepts a body without the required field "${field}"`);
    }
  });
}
