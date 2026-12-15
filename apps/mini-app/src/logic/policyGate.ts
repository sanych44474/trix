// The privacy-policy gate (ADR-0019): the dashboard's viewer.policy says which version is current and
// which one this account accepted. Pure, tested by test/mini-app-policy.test.ts.
import { ApiError } from "../api";

export interface PolicyStatus { version: string; acceptedVersion: string | null; acceptedAt: string | null; url: string }

/** Ask while the accepted version is not the current one. No policy in the payload (an older server)
 *  never asks. */
export function needsPolicyAcceptance(policy: PolicyStatus | undefined): boolean {
  return !!policy && policy.acceptedVersion !== policy.version;
}

/** Show the gate only for a dashboard the server just sent (`fresh`): a cached copy may predate an
 *  acceptance, and offline the person must never be locked out. `deferred` is a version this
 *  session already let through after a failed accept. */
export function shouldShowPolicyGate(policy: PolicyStatus | undefined, s: { fresh: boolean; deferred: string | null }): boolean {
  return s.fresh && needsPolicyAcceptance(policy) && s.deferred !== policy?.version;
}

/** What to do when the accept fails: 409 = the version changed while the screen was open, reload
 *  and show the new one; anything else (offline, timeout, server error) lets the person in for this
 *  session, and the next fresh load asks again. */
export function acceptFailure(err: unknown): "reload" | "defer" {
  return err instanceof ApiError && err.status === 409 ? "reload" : "defer";
}

/** The dashboard with the accept reply's status, so state and the offline copy stop asking. */
export function withPolicy<D extends { viewer: object }>(dashboard: D, policy: PolicyStatus): D {
  return { ...dashboard, viewer: { ...dashboard.viewer, policy } };
}
