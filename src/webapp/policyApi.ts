// POST /api/v2/policy/accept: the person accepted the privacy policy shown to them (ADR-0019). The
// body names the version they saw; only the current one is recorded, so a screen left open across
// a policy change cannot accept a text the person never read (409, and the app reloads).
import { acceptPolicy, getPolicyAcceptance } from "../adapters/d1/v2Policy";
import { PRIVACY_POLICY_VERSION, policyStatus } from "../domain/policy";
import { miniAppUser } from "./auth";
import { typedFailure } from "./failure";
import { policyAccept } from "./bodySchemas";
import { readJsonBody, validateBody } from "./validate";
import type { Env } from "../types";

export async function handlePolicyApi(req: Request, url: URL, env: Env): Promise<Response> {
  const user = await miniAppUser(req, url, env);
  if (!user) return typedFailure(401, "unauthorized", "unauthorized");
  if (url.pathname !== "/api/policy/accept") return typedFailure(404, "not_found", "not found");
  if (req.method !== "POST") return typedFailure(405, "validation_error", "method not allowed");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const v = validateBody(parsed.body, policyAccept);
  if (!v.ok) return v.response;
  if (v.value.version !== PRIVACY_POLICY_VERSION) return typedFailure(409, "conflict", "policy_version_changed");
  await acceptPolicy(env.DB, user._id, PRIVACY_POLICY_VERSION);
  return Response.json({ ok: true, policy: policyStatus(await getPolicyAcceptance(env.DB, user._id), url.origin) });
}
