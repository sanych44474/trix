// The Mini App's privacy-policy gate (apps/mini-app/src/logic/policyGate.ts, ADR-0019): asked while
// the accepted version differs from the current one, and only from a dashboard the server just sent
// (a cached copy may be stale, and offline the person must not be locked out). A failed accept
// lets them in for this session (asked again on the next fresh load); a 409 means the version
// changed and the dashboard reloads. After accepting, the cached copy carries the acceptance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptFailure, needsPolicyAcceptance, shouldShowPolicyGate, withPolicy } from "../apps/mini-app/src/logic/policyGate";
import { ApiError } from "../apps/mini-app/src/api";

const policy = (acceptedVersion: string | null) => ({ version: "2026-12-15", acceptedVersion, acceptedAt: acceptedVersion ? "2026-12-15T10:00:00Z" : null, url: "https://x/privacy.html" });

test("never accepted, or an older version accepted: ask", () => {
  assert.equal(needsPolicyAcceptance(policy(null)), true);
  assert.equal(needsPolicyAcceptance(policy("2026-10-20")), true);
});

test("the current version accepted, or no policy in the payload (older server): don't ask", () => {
  assert.equal(needsPolicyAcceptance(policy("2026-12-15")), false);
  assert.equal(needsPolicyAcceptance(undefined), false);
});

test("the gate shows only for a dashboard fresh from the server, and not after this session deferred that version", () => {
  assert.equal(shouldShowPolicyGate(policy(null), { fresh: true, deferred: null }), true);
  assert.equal(shouldShowPolicyGate(policy(null), { fresh: false, deferred: null }), false, "cached/offline: never block");
  assert.equal(shouldShowPolicyGate(policy(null), { fresh: true, deferred: "2026-12-15" }), false);
  assert.equal(shouldShowPolicyGate(policy(null), { fresh: true, deferred: "2026-10-20" }), true, "a newer version asks again");
  assert.equal(shouldShowPolicyGate(policy("2026-12-15"), { fresh: true, deferred: null }), false);
});

test("a failed accept: 409 reloads; offline, timeouts and server errors let the person in", () => {
  assert.equal(acceptFailure(new ApiError("conflict", "policy_version_changed", 409)), "reload");
  assert.equal(acceptFailure(new ApiError("dependency_unavailable", "x", 503)), "defer");
  assert.equal(acceptFailure(new TypeError("Failed to fetch")), "defer");
});

test("withPolicy: the dashboard (and so its cached copy) carries the accepted status", () => {
  const dash = { viewer: { id: 1, role: "solo", onboarded: true, policy: policy(null) }, today: "2026-12-15" };
  const next = withPolicy(dash, policy("2026-12-15"));
  assert.equal(next.viewer.policy?.acceptedVersion, "2026-12-15");
  assert.equal(needsPolicyAcceptance(next.viewer.policy), false);
  assert.equal(dash.viewer.policy.acceptedVersion, null, "not mutated");
  assert.equal(next.today, "2026-12-15");
});
