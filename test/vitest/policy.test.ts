// Privacy-policy acceptance (migration 0110, ADR-0019) against REAL D1: the columns exist after the
// migrations, `IS NOT ?` with a bound text keeps the first acceptance time, and the row goes with
// the account. The route itself is covered in test/policy.test.ts.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { getOrCreateUser } from "../../src/adapters/d1/v2Users";
import { acceptPolicy, getPolicyAcceptance } from "../../src/adapters/d1/v2Policy";
import { PRIVACY_POLICY_VERSION } from "../../src/domain/policy";

describe("v2Policy: acceptance on the account row", () => {
  it("starts empty, records version and time, keeps the first time on a repeat, moves on a new version", async () => {
    await getOrCreateUser(env.DB, 910, 910, "en");
    expect(await getPolicyAcceptance(env.DB, 910)).toEqual({ version: null, at: null });

    await acceptPolicy(env.DB, 910, PRIVACY_POLICY_VERSION);
    const first = await getPolicyAcceptance(env.DB, 910);
    expect(first?.version).toBe(PRIVACY_POLICY_VERSION);
    expect(Number.isNaN(Date.parse(first?.at ?? ""))).toBe(false);

    await env.DB.prepare("UPDATE v2_accounts SET policyAcceptedAt = '2026-01-01T00:00:00.000Z' WHERE id = 910").run();
    await acceptPolicy(env.DB, 910, PRIVACY_POLICY_VERSION);
    expect((await getPolicyAcceptance(env.DB, 910))?.at).toBe("2026-01-01T00:00:00.000Z");

    await acceptPolicy(env.DB, 910, "2099-01-01");
    const next = await getPolicyAcceptance(env.DB, 910);
    expect(next?.version).toBe("2099-01-01");
    expect(next?.at).not.toBe("2026-01-01T00:00:00.000Z");
  });

  it("is null for an account that does not exist", async () => {
    expect(await getPolicyAcceptance(env.DB, 919)).toBeNull();
  });
});
