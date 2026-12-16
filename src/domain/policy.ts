// The privacy policy version the apps ask people to accept (ADR-0019). The one source: the server
// compares the account's accepted version with it, and the "Last updated" date in
// public/privacy.html must equal it (test/policy.test.ts). Change both together, whenever the
// policy changes in a way people should agree to again: every account is then asked once more.
// Pure.

export const PRIVACY_POLICY_VERSION = "2026-12-15";
export const PRIVACY_POLICY_PATH = "/privacy.html";

export interface PolicyStatus {
  version: string;
  acceptedVersion: string | null;
  acceptedAt: string | null;
  url: string;
}

/** What the dashboard tells the apps; they ask while acceptedVersion !== version. */
export function policyStatus(accepted: { version: string | null; at: string | null } | null, origin: string): PolicyStatus {
  return {
    version: PRIVACY_POLICY_VERSION,
    acceptedVersion: accepted?.version ?? null,
    acceptedAt: accepted?.at ?? null,
    url: `${origin}${PRIVACY_POLICY_PATH}`,
  };
}
