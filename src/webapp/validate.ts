// Runtime input validation for the Mini App API. TypeScript checks nothing at the Worker
// boundary — a client can send any JSON shape, any field type, any string length — and until
// now every handler hand-rolled its own `Number(body.x)` / `typeof` / range checks inline,
// inconsistently, with several fields not checked at all (see the priority-fixes review this
// closes item #2 of). This is deliberately NOT a dependency (no zod/valibot): the validation
// surface this app actually needs — bounded strings, bounded numbers, enums, optional fields,
// nested objects — is small enough that a purpose-built ~150-line module is easier to audit and
// keep in this project's own house style than a general-purpose schema library would be.
//
// Usage:
//   const schema = object({ weekday: num({ min: 1, max: 7, int: true }), action: oneOf(["weight", "sets", "del"] as const) });
//   const parsed = validateBody(rawBody, schema);
//   if (!parsed.ok) return parsed.response; // already a 400 Response.json({ error, field })
//   parsed.value.weekday; // typed number, in range

import { typedFailure } from "./failure";

interface FieldSchema<T> {
  parse(value: unknown, path: string): { ok: true; value: T } | { ok: false; error: string };
}

export function str(opts: { min?: number; max?: number; pattern?: RegExp } = {}): FieldSchema<string> {
  return {
    parse(value, path) {
      if (typeof value !== "string") return { ok: false, error: `${path}: expected a string` };
      if (opts.min !== undefined && value.length < opts.min) return { ok: false, error: `${path}: too short (min ${opts.min})` };
      if (opts.max !== undefined && value.length > opts.max) return { ok: false, error: `${path}: too long (max ${opts.max})` };
      if (opts.pattern && !opts.pattern.test(value)) return { ok: false, error: `${path}: does not match the expected format` };
      return { ok: true, value };
    },
  };
}

export function num(opts: { min?: number; max?: number; int?: boolean } = {}): FieldSchema<number> {
  return {
    parse(value, path) {
      // Mirrors the codebase's existing convention of accepting a numeric string off the wire
      // (many current handlers do `Number(body.x)`) rather than forcing the client to send a
      // JSON number literal — but NaN/Infinity from a bad string must not silently become 0.
      const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
      if (!Number.isFinite(n)) return { ok: false, error: `${path}: expected a number` };
      if (opts.int && !Number.isInteger(n)) return { ok: false, error: `${path}: expected an integer` };
      if (opts.min !== undefined && n < opts.min) return { ok: false, error: `${path}: below minimum (${opts.min})` };
      if (opts.max !== undefined && n > opts.max) return { ok: false, error: `${path}: above maximum (${opts.max})` };
      return { ok: true, value: n };
    },
  };
}

export function bool(): FieldSchema<boolean> {
  return {
    parse(value, path) {
      if (typeof value !== "boolean") return { ok: false, error: `${path}: expected a boolean` };
      return { ok: true, value };
    },
  };
}

export function oneOf<T extends readonly string[]>(values: T): FieldSchema<T[number]> {
  return {
    parse(value, path) {
      if (typeof value !== "string" || !(values as readonly string[]).includes(value)) {
        return { ok: false, error: `${path}: expected one of ${values.join(", ")}` };
      }
      return { ok: true, value: value as T[number] };
    },
  };
}

/** Accepts any JSON value. Use it only for a field whose handler deliberately re-checks the type
 * itself (tolerant by design) and say why at the call site; it is the one explicit gap in a schema. */
export function anyValue(): FieldSchema<unknown> {
  return { parse: (value) => ({ ok: true, value }) };
}

/** A string or a finite number, kept as sent. For a value the handler stringifies anyway. */
export function strOrNum(opts: { max?: number } = {}): FieldSchema<string | number> {
  return {
    parse(value, path) {
      if (typeof value === "number" && Number.isFinite(value)) return { ok: true, value };
      return str({ max: opts.max }).parse(value, path);
    },
  };
}

/** A schema's value when it parses, `undefined` when it does not. For a patch whose contract is
 * "an invalid field is dropped and keeps its old value" (profile, trainer profile). */
export function lenient<T>(schema: FieldSchema<T>): FieldSchema<T | undefined> {
  return {
    parse(value, path) {
      const r = schema.parse(value, path);
      return r.ok ? r : { ok: true, value: undefined };
    },
  };
}

export function optional<T>(schema: FieldSchema<T>): FieldSchema<T | undefined> {
  return {
    parse(value, path) {
      if (value === undefined || value === null) return { ok: true, value: undefined };
      return schema.parse(value, path);
    },
  };
}

/** A bounded array of a given element schema. `maxItems` guards against an unbounded payload
 * (e.g. a client sending 10,000 set entries) turning into an unbounded D1 write. */
export function arrayOf<T>(schema: FieldSchema<T>, opts: { maxItems?: number } = {}): FieldSchema<T[]> {
  return {
    parse(value, path) {
      if (!Array.isArray(value)) return { ok: false, error: `${path}: expected an array` };
      if (opts.maxItems !== undefined && value.length > opts.maxItems) {
        return { ok: false, error: `${path}: too many items (max ${opts.maxItems})` };
      }
      const out: T[] = [];
      for (let i = 0; i < value.length; i++) {
        const r = schema.parse(value[i], `${path}[${i}]`);
        if (!r.ok) return r;
        out.push(r.value);
      }
      return { ok: true, value: out };
    },
  };
}

type ObjectShape = Record<string, FieldSchema<unknown>>;
type Infer<S extends ObjectShape> = { [K in keyof S]: S[K] extends FieldSchema<infer T> ? T : never };

export function object<S extends ObjectShape>(shape: S): FieldSchema<Infer<S>> {
  return {
    parse(value, path) {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return { ok: false, error: `${path}: expected an object` };
      }
      const src = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(shape)) {
        const r = shape[key].parse(src[key], path === "$" ? key : `${path}.${key}`);
        if (!r.ok) return r;
        // An absent optional field stays absent, so a handler's `"key" in body` still means "sent".
        if (r.value !== undefined || key in src) out[key] = r.value;
      }
      return { ok: true, value: out as Infer<S> };
    },
  };
}

/** Like `object`, but keeps keys the shape does not name (validated keys win). For an endpoint
 * whose per-action fields are checked by its own domain validator after this envelope check. */
export function looseObject<S extends ObjectShape>(shape: S): FieldSchema<Infer<S> & Record<string, unknown>> {
  const strict = object(shape);
  return {
    parse(value, path) {
      const r = strict.parse(value, path);
      if (!r.ok) return r;
      return { ok: true, value: { ...(value as Record<string, unknown>), ...r.value } as Infer<S> & Record<string, unknown> };
    },
  };
}

// Hard cap on request body size, checked BEFORE JSON.parse — an oversized body (accidental or
// malicious) must not be parsed at all. 256 KB comfortably covers the largest legitimate payload
// today (a full day's plan edit or meal log) with headroom; bump it deliberately if a real
// feature needs more, not as a silent side effect of a bug.
const MAX_BODY_BYTES = 256 * 1024;

/** Read and JSON-parse a request body with a size cap, returning a uniform 400 Response on any
 * failure (too large / not valid JSON) so callers don't each reinvent this. */
export async function readJsonBody(req: Request): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const len = req.headers.get("content-length");
  if (len && Number(len) > MAX_BODY_BYTES) {
    return { ok: false, response: Response.json({ error: "payload too large" }, { status: 413 }) };
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, response: Response.json({ error: "bad request" }, { status: 400 }) };
  }
  // Content-Length can be absent/wrong (chunked encoding); check the actual decoded size too.
  if (text.length > MAX_BODY_BYTES) {
    return { ok: false, response: Response.json({ error: "payload too large" }, { status: 413 }) };
  }
  try {
    return { ok: true, body: JSON.parse(text) };
  } catch {
    return { ok: false, response: Response.json({ error: "bad request" }, { status: 400 }) };
  }
}

/** Room for multipart boundaries and text fields on top of a route's largest file. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

/** Read a multipart/form-data body with a byte cap, before anything is buffered by the parser.
 * `req.formData()` buffers the whole body first, so the per-file size check that runs after it
 * comes too late: a single signed-in request could make the isolate hold 100 MB. Here the bytes
 * are counted as they arrive and reading stops at the cap. A malformed body yields `form: null`,
 * the same as the old `req.formData().catch(() => null)` callers relied on. */
export async function readMultipartBody(req: Request, maxBytes: number): Promise<{ ok: true; form: FormData | null } | { ok: false; response: Response }> {
  const tooLarge = { ok: false as const, response: Response.json({ error: "payload too large" }, { status: 413 }) };
  const len = req.headers.get("content-length");
  if (len && Number(len) > maxBytes) return tooLarge;
  if (!req.body) return { ok: true, form: null };
  // Content-Length can be absent or wrong (chunked encoding), so count the bytes actually read.
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return tooLarge;
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, response: Response.json({ error: "bad request" }, { status: 400 }) };
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const form = await new Response(bytes, { headers: { "content-type": req.headers.get("content-type") ?? "" } }).formData();
    return { ok: true, form };
  } catch {
    return { ok: true, form: null };
  }
}

/** Validate an already-parsed body against a schema, returning a uniform 400 Response with the
 * offending field on failure. `validateBody(await readJsonBody(req), schema)`-style two-step
 * (read then validate) lets a handler size-cap and JSON-parse once for the whole request even
 * when it only validates part of the body against a schema (e.g. a discriminated `action` field
 * routes to a different sub-schema per branch). */
export function validateBody<T>(body: unknown, schema: FieldSchema<T>): { ok: true; value: T } | { ok: false; response: Response } {
  const r = schema.parse(body, "$");
  if (r.ok) return r;
  return { ok: false, response: typedFailure(400, "validation_error", "invalid request", { detail: r.error }) };
}

/** Read (size-capped, JSON-parsed) and validate a request body in one step. Every handler that
 * takes a JSON body goes through this or readJsonBody + validateBody (test/body-validation.test.ts). */
export async function readBody<T>(req: Request, schema: FieldSchema<T>): Promise<{ ok: true; value: T } | { ok: false; response: Response }> {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed;
  return validateBody(parsed.body, schema);
}

export type { FieldSchema };
