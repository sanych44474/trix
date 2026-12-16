// Sign-in storage on real D1 (src/adapters/d1/v2Auth.ts): session expiry, single-use claims,
// the recent-challenge guard, and the account-plus-mapping batches (foreign keys enforced).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  accountIdForEmail, accountIdForGoogleSubject, attachGoogleIdentity, bumpEmailChallengeAttempts, claimEmailChallenge,
  claimGoogleChallenge, claimTelegramChallenge, countEmailChallengesSince, createEmailAccount, createGoogleAccount,
  deleteExpiredSessions, deleteSessionByHash, findOpenEmailChallenge, findOpenGoogleChallenge, findOpenTelegramChallenge,
  findSessionByHash, firstEmailOfAccount, hasGoogleIdentity, insertEmailChallengeUnlessRecent, insertEmailMapping,
  insertGoogleChallenge, insertSession, insertTelegramChallenge, telegramChallengeVerifiedAccount,
} from "../../src/adapters/d1/v2Auth";

const DB = env.DB;
const T0 = "2026-12-01T10:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";

describe("v2Auth adapter", () => {
  it("sessions: found until expiry, revoked by hash, expired ones purged", async () => {
    const { accountId } = { accountId: await createEmailAccount(DB, "sess@example.com", "en", T0) };
    await insertSession(DB, "h-live", accountId, "email", T0, FUTURE);
    await insertSession(DB, "h-old", accountId, "google", T0, "2026-12-01T10:00:01.000Z");
    expect(await findSessionByHash(DB, "h-live", T0)).toEqual({ accountId, authMethod: "email" });
    expect(await findSessionByHash(DB, "h-old", "2026-12-02T00:00:00.000Z")).toBeNull();
    await deleteExpiredSessions(DB, "2026-12-02T00:00:00.000Z");
    expect(await DB.prepare("SELECT COUNT(*) AS n FROM v2_auth_sessions WHERE tokenHash = 'h-old'").first<{ n: number }>()).toEqual({ n: 0 });
    await deleteSessionByHash(DB, "h-live");
    expect(await findSessionByHash(DB, "h-live", T0)).toBeNull();
  });

  it("createEmailAccount creates account and mapping in one batch; a taken email resolves to the owner", async () => {
    const id = await createEmailAccount(DB, "mail-a@example.com", "uk", T0);
    expect(await accountIdForEmail(DB, "MAIL-A@example.com")).toBe(id);
    expect(await firstEmailOfAccount(DB, id)).toBe("mail-a@example.com");
    expect(await createEmailAccount(DB, "mail-a@example.com", "uk", T0)).toBe(id);
    await expect(insertEmailMapping(DB, "mail-a@example.com", id, T0)).rejects.toThrow();
  });

  it("email challenges: recent-guard, count, single-use claim, attempt cap", async () => {
    const c = { id: "c".repeat(32), email: "chal@example.com", codeHash: "hash", linkAccountId: null, createdAt: T0, expiresAt: FUTURE };
    expect(await insertEmailChallengeUnlessRecent(DB, c, "2026-12-01T09:59:00.000Z")).toBe(true);
    expect(await insertEmailChallengeUnlessRecent(DB, { ...c, id: "d".repeat(32) }, "2026-12-01T09:59:00.000Z")).toBe(false);
    expect(await countEmailChallengesSince(DB, "CHAL@example.com", "2026-12-01T09:00:00.000Z")).toBe(1);
    expect(await findOpenEmailChallenge(DB, c.id, "CHAL@example.com", T0)).toMatchObject({ id: c.id, codeHash: "hash", attempts: 0 });
    await bumpEmailChallengeAttempts(DB, c.id, 2);
    await bumpEmailChallengeAttempts(DB, c.id, 2);
    await bumpEmailChallengeAttempts(DB, c.id, 2); // capped: no third increment
    expect((await findOpenEmailChallenge(DB, c.id, c.email, T0))?.attempts).toBe(2);
    expect(await claimEmailChallenge(DB, c.id, T0, 2)).toBe(false); // attempts exhausted
    const d = { ...c, id: "e".repeat(32), email: "chal2@example.com" };
    await insertEmailChallengeUnlessRecent(DB, d, "2026-12-01T09:59:00.000Z");
    expect(await claimEmailChallenge(DB, d.id, T0, 5)).toBe(true);
    expect(await claimEmailChallenge(DB, d.id, T0, 5)).toBe(false); // single use
    expect(await findOpenEmailChallenge(DB, d.id, d.email, T0)).toBeNull();
  });

  it("google: challenge single-use, account creation, attach conflicts", async () => {
    await insertGoogleChallenge(DB, { id: "f".repeat(32), nonceHash: "n", linkAccountId: null, createdAt: T0, expiresAt: FUTURE });
    expect(await findOpenGoogleChallenge(DB, "f".repeat(32), T0)).toEqual({ id: "f".repeat(32), nonceHash: "n", linkAccountId: null });
    expect(await claimGoogleChallenge(DB, "f".repeat(32), T0)).toBe(true);
    expect(await claimGoogleChallenge(DB, "f".repeat(32), T0)).toBe(false);

    const a = await createGoogleAccount(DB, "sub-1", "g1@example.com", T0, "en");
    expect(await accountIdForGoogleSubject(DB, "sub-1")).toBe(a);
    expect(await accountIdForEmail(DB, "g1@example.com")).toBe(a);
    expect(await hasGoogleIdentity(DB, a)).toBe(true);
    expect(await createGoogleAccount(DB, "sub-1", "g1@example.com", T0, "en")).toBe(a); // raced: existing identity wins

    const b = await createEmailAccount(DB, "g2@example.com", "en", T0);
    expect(await attachGoogleIdentity(DB, "sub-1", null, b, T0)).toBe(false); // identity belongs to a
    expect(await attachGoogleIdentity(DB, "sub-2", "g1@example.com", b, T0)).toBe(false); // email belongs to a
    expect(await attachGoogleIdentity(DB, "sub-2", "g2@example.com", b, T0)).toBe(true);
    expect(await attachGoogleIdentity(DB, "sub-2", "g2@example.com", b, T0)).toBe(true); // idempotent
    expect(await accountIdForGoogleSubject(DB, "sub-2")).toBe(b);
  });

  it("telegram: status, completion lookup, single-use claim bound to hash and account", async () => {
    const id = "a1".repeat(16);
    await insertTelegramChallenge(DB, { id, completionHash: "ch", matchCode: "1234", createdAt: T0, expiresAt: FUTURE });
    expect(await telegramChallengeVerifiedAccount(DB, id, T0)).toEqual({ verifiedAccountId: null });
    const acct = await createEmailAccount(DB, "tg@example.com", "en", T0);
    await DB.prepare("UPDATE v2_auth_telegram_challenges SET verifiedAccountId = ? WHERE id = ?").bind(acct, id).run();
    expect(await findOpenTelegramChallenge(DB, id, T0)).toEqual({ verifiedAccountId: acct, completionHash: "ch" });
    expect(await claimTelegramChallenge(DB, id, "wrong", T0, acct)).toBeNull();
    expect(await claimTelegramChallenge(DB, id, "ch", T0, acct)).toBe(acct);
    expect(await claimTelegramChallenge(DB, id, "ch", T0, acct)).toBeNull();
    expect(await telegramChallengeVerifiedAccount(DB, id, T0)).toBeNull();
  });
});
