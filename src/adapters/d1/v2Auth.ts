// Sign-in storage: the v2_auth_* tables (sessions, email codes, Google nonces, Telegram login
// challenges, email and provider identity mappings). webapp/appSessions.ts, emailAuth.ts and
// providerAuth.ts hold the protocol (hashing, comparing, expiry policy); every statement lives here.
// Moved out of those files verbatim: same SQL, same binds, same db.batch groupings.
import type { Lang } from "../../types";
import { newAppAccount } from "./v2AppAccount";
import type { DB } from "./shared";

type AuthMethod = "email" | "google" | "telegram";

// ---- sessions (v2_auth_sessions) ----

export async function findSessionByHash(db: DB, tokenHash: string, now: string): Promise<{ accountId: number; authMethod: AuthMethod } | null> {
  return db.prepare(
    "SELECT accountId, authMethod FROM v2_auth_sessions WHERE tokenHash = ? AND expiresAt > ?",
  ).bind(tokenHash, now).first<{ accountId: number; authMethod: AuthMethod }>();
}

export async function insertSession(db: DB, tokenHash: string, accountId: number, method: AuthMethod, createdAt: string, expiresAt: string): Promise<void> {
  await db.prepare(
    "INSERT INTO v2_auth_sessions (tokenHash, accountId, authMethod, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)",
  ).bind(tokenHash, accountId, method, createdAt, expiresAt).run();
}

export async function deleteSessionByHash(db: DB, tokenHash: string): Promise<void> {
  await db.prepare("DELETE FROM v2_auth_sessions WHERE tokenHash = ?").bind(tokenHash).run();
}

export async function deleteExpiredSessions(db: DB, now: string): Promise<void> {
  await db.prepare("DELETE FROM v2_auth_sessions WHERE expiresAt <= ?").bind(now).run();
}

// ---- email mapping (v2_auth_emails) ----

export async function accountIdForEmail(db: DB, email: string): Promise<number | null> {
  const row = await db.prepare("SELECT accountId FROM v2_auth_emails WHERE email = ? COLLATE NOCASE").bind(email).first<{ accountId: number }>();
  return row ? row.accountId : null;
}

export async function firstEmailOfAccount(db: DB, accountId: number): Promise<string | null> {
  const row = await db.prepare("SELECT email FROM v2_auth_emails WHERE accountId = ? ORDER BY createdAt LIMIT 1").bind(accountId).first<{ email: string }>();
  return row?.email ?? null;
}

export async function anyEmailOfAccount(db: DB, accountId: number): Promise<string | null> {
  const row = await db.prepare("SELECT email FROM v2_auth_emails WHERE accountId = ? LIMIT 1").bind(accountId).first<{ email: string }>();
  return row?.email ?? null;
}

/** Throws on a unique-constraint race; the caller decides how to recover. */
export async function insertEmailMapping(db: DB, email: string, accountId: number, now: string): Promise<void> {
  await db.prepare("INSERT INTO v2_auth_emails (email, accountId, createdAt) VALUES (?, ?, ?)").bind(email, accountId, now).run();
}

export async function hasGoogleIdentity(db: DB, accountId: number): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS linked FROM v2_auth_identities WHERE provider = 'google' AND accountId = ? LIMIT 1").bind(accountId).first<{ linked: number }>();
  return !!row;
}

// ---- email challenges (v2_auth_email_challenges) ----

export interface EmailChallenge { id: string; codeHash: string; linkAccountId: number | null; attempts: number }

export async function deleteStaleEmailChallenges(db: DB, olderThan: string): Promise<void> {
  await db.prepare("DELETE FROM v2_auth_email_challenges WHERE createdAt < ?").bind(olderThan).run();
}

export async function countEmailChallengesSince(db: DB, email: string, since: string): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM v2_auth_email_challenges WHERE email = ? COLLATE NOCASE AND createdAt > ?")
    .bind(email, since).first<{ n: number }>();
  return row?.n ?? 0;
}

/** Inserts only when no unconsumed challenge for the email was created after `recentSince`. False means one exists. */
export async function insertEmailChallengeUnlessRecent(
  db: DB,
  c: { id: string; email: string; codeHash: string; linkAccountId: number | null; createdAt: string; expiresAt: string },
  recentSince: string,
): Promise<boolean> {
  const inserted = await db.prepare(
    `INSERT INTO v2_auth_email_challenges (id, email, codeHash, linkAccountId, createdAt, expiresAt)
     SELECT ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM v2_auth_email_challenges WHERE email = ? AND createdAt > ? AND consumedAt IS NULL)`,
  ).bind(c.id, c.email, c.codeHash, c.linkAccountId, c.createdAt, c.expiresAt, c.email, recentSince).run();
  return !!inserted.meta.changes;
}

export async function consumeEmailChallengeById(db: DB, id: string, consumedAt: string): Promise<void> {
  await db.prepare("UPDATE v2_auth_email_challenges SET consumedAt = ? WHERE id = ?").bind(consumedAt, id).run();
}

export async function findOpenEmailChallenge(db: DB, id: string, email: string, now: string): Promise<EmailChallenge | null> {
  return db.prepare(
    "SELECT id, codeHash, linkAccountId, attempts FROM v2_auth_email_challenges WHERE id = ? AND email = ? COLLATE NOCASE AND expiresAt > ? AND consumedAt IS NULL",
  ).bind(id, email, now).first<EmailChallenge>();
}

export async function bumpEmailChallengeAttempts(db: DB, id: string, maxAttempts: number): Promise<void> {
  await db.prepare("UPDATE v2_auth_email_challenges SET attempts = attempts + 1 WHERE id = ? AND consumedAt IS NULL AND attempts < ?").bind(id, maxAttempts).run();
}

/** Atomic single-use claim: true only for the one caller that flips consumedAt. */
export async function claimEmailChallenge(db: DB, id: string, now: string, maxAttempts: number): Promise<boolean> {
  const consumed = await db.prepare(
    "UPDATE v2_auth_email_challenges SET consumedAt = ? WHERE id = ? AND consumedAt IS NULL AND expiresAt > ? AND attempts < ? RETURNING id",
  ).bind(now, id, now, maxAttempts).first<{ id: string }>();
  return !!consumed;
}

// ---- Google nonces (v2_auth_google_challenges) and identities (v2_auth_identities) ----

export async function deleteExpiredGoogleChallenges(db: DB, now: string): Promise<void> {
  await db.prepare("DELETE FROM v2_auth_google_challenges WHERE expiresAt <= ?").bind(now).run();
}

export async function insertGoogleChallenge(db: DB, c: { id: string; nonceHash: string; linkAccountId: number | null; createdAt: string; expiresAt: string }): Promise<void> {
  await db.prepare("INSERT INTO v2_auth_google_challenges (id, nonceHash, linkAccountId, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)")
    .bind(c.id, c.nonceHash, c.linkAccountId, c.createdAt, c.expiresAt).run();
}

export async function findOpenGoogleChallenge(db: DB, id: string, now: string): Promise<{ id: string; nonceHash: string; linkAccountId: number | null } | null> {
  return db.prepare("SELECT id, nonceHash, linkAccountId FROM v2_auth_google_challenges WHERE id = ? AND expiresAt > ? AND consumedAt IS NULL")
    .bind(id, now).first<{ id: string; nonceHash: string; linkAccountId: number | null }>();
}

export async function claimGoogleChallenge(db: DB, id: string, now: string): Promise<boolean> {
  const consumed = await db.prepare("UPDATE v2_auth_google_challenges SET consumedAt = ? WHERE id = ? AND consumedAt IS NULL AND expiresAt > ? RETURNING id")
    .bind(now, id, now).first<{ id: string }>();
  return !!consumed;
}

export async function accountIdForGoogleSubject(db: DB, subject: string): Promise<number | null> {
  const row = await db.prepare("SELECT accountId FROM v2_auth_identities WHERE provider = 'google' AND subject = ?").bind(subject).first<{ accountId: number }>();
  return row ? row.accountId : null;
}

const insertGoogleIdentityStmt = (db: DB, subject: string, accountId: number, email: string | null, now: string) =>
  db.prepare("INSERT INTO v2_auth_identities (provider, subject, accountId, email, createdAt) VALUES ('google', ?, ?, ?, ?)").bind(subject, accountId, email, now);
const insertEmailStmt = (db: DB, email: string, accountId: number, now: string) =>
  db.prepare("INSERT INTO v2_auth_emails (email, accountId, createdAt) VALUES (?, ?, ?)").bind(email, accountId, now);

/** Creates a fresh app account plus its Google identity (and email mapping) in one db.batch, retrying a lost race. */
export async function createGoogleAccount(db: DB, subject: string, email: string | null, now: string, accountLang: Lang): Promise<number> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { accountId, statements } = newAppAccount(db, accountLang, now);
    statements.push(insertGoogleIdentityStmt(db, subject, accountId, email, now));
    if (email) statements.push(insertEmailStmt(db, email, accountId, now));
    try {
      await db.batch(statements);
      return accountId;
    } catch (err) {
      const existingIdentity = await db.prepare("SELECT accountId FROM v2_auth_identities WHERE provider = 'google' AND subject = ?").bind(subject).first<{ accountId: number }>().catch(() => null);
      if (existingIdentity) return existingIdentity.accountId;
      const existingEmail = email ? await db.prepare("SELECT accountId FROM v2_auth_emails WHERE email = ? COLLATE NOCASE").bind(email).first<{ accountId: number }>().catch(() => null) : null;
      if (existingEmail) return existingEmail.accountId;
      if (attempt === 4) throw err;
    }
  }
  throw new Error("Google account creation failed");
}

/** Links a Google identity (and its verified email) to an account. False when either belongs to another account. */
export async function attachGoogleIdentity(db: DB, subject: string, email: string | null, accountId: number, now: string): Promise<boolean> {
  const existing = await db.prepare("SELECT accountId FROM v2_auth_identities WHERE provider = 'google' AND subject = ?").bind(subject).first<{ accountId: number }>();
  if (existing && existing.accountId !== accountId) return false;
  let emailIsMapped = false;
  if (email) {
    const mappedEmail = await db.prepare("SELECT accountId FROM v2_auth_emails WHERE email = ? COLLATE NOCASE").bind(email).first<{ accountId: number }>();
    if (mappedEmail && mappedEmail.accountId !== accountId) return false;
    emailIsMapped = !!mappedEmail;
  }
  const statements = existing ? [] : [insertGoogleIdentityStmt(db, subject, accountId, email, now)];
  if (email && !emailIsMapped) statements.push(insertEmailStmt(db, email, accountId, now));
  if (!statements.length) return true;
  try {
    await db.batch(statements);
  } catch {
    const raced = await db.prepare("SELECT accountId FROM v2_auth_identities WHERE provider = 'google' AND subject = ?").bind(subject).first<{ accountId: number }>();
    const mappedEmail = email ? await db.prepare("SELECT accountId FROM v2_auth_emails WHERE email = ? COLLATE NOCASE").bind(email).first<{ accountId: number }>() : null;
    if (raced?.accountId === accountId && (!mappedEmail || mappedEmail.accountId === accountId)) return true;
    if (!raced && mappedEmail?.accountId === accountId) {
      try {
        await insertGoogleIdentityStmt(db, subject, accountId, email, now).run();
        return true;
      } catch {
        const retry = await db.prepare("SELECT accountId FROM v2_auth_identities WHERE provider = 'google' AND subject = ?").bind(subject).first<{ accountId: number }>();
        return retry?.accountId === accountId;
      }
    }
    return false;
  }
  return true;
}

/** Creates a fresh app account plus its email mapping in one db.batch, retrying a lost race. */
export async function createEmailAccount(db: DB, email: string, lang: Lang, now: string): Promise<number> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { accountId, statements } = newAppAccount(db, lang, now);
    try {
      await db.batch([...statements, insertEmailStmt(db, email, accountId, now)]);
      return accountId;
    } catch (err) {
      const raced = await db.prepare("SELECT accountId FROM v2_auth_emails WHERE email = ? COLLATE NOCASE").bind(email).first<{ accountId: number }>().catch(() => null);
      if (raced) return raced.accountId;
      if (attempt === 3) throw err;
    }
  }
  throw new Error("account creation failed");
}

// ---- Telegram login challenges (v2_auth_telegram_challenges); the bot side is v2TelegramLogin.ts ----

export async function deleteExpiredTelegramChallenges(db: DB, now: string): Promise<void> {
  await db.prepare("DELETE FROM v2_auth_telegram_challenges WHERE expiresAt <= ?").bind(now).run();
}

export async function insertTelegramChallenge(db: DB, c: { id: string; completionHash: string; matchCode: string; createdAt: string; expiresAt: string }): Promise<void> {
  await db.prepare("INSERT INTO v2_auth_telegram_challenges (id, completionHash, matchCode, createdAt, expiresAt) VALUES (?, ?, ?, ?, ?)")
    .bind(c.id, c.completionHash, c.matchCode, c.createdAt, c.expiresAt).run();
}

export async function telegramChallengeVerifiedAccount(db: DB, id: string, now: string): Promise<{ verifiedAccountId: number | null } | null> {
  return db.prepare("SELECT verifiedAccountId FROM v2_auth_telegram_challenges WHERE id = ? AND expiresAt > ? AND consumedAt IS NULL")
    .bind(id, now).first<{ verifiedAccountId: number | null }>();
}

export async function findOpenTelegramChallenge(db: DB, id: string, now: string): Promise<{ verifiedAccountId: number | null; completionHash: string } | null> {
  return db.prepare("SELECT verifiedAccountId, completionHash FROM v2_auth_telegram_challenges WHERE id = ? AND expiresAt > ? AND consumedAt IS NULL")
    .bind(id, now).first<{ verifiedAccountId: number | null; completionHash: string }>();
}

/** Atomic single-use claim of a confirmed Telegram login; returns the account it was confirmed for, or null. */
export async function claimTelegramChallenge(db: DB, id: string, completionHash: string, now: string, verifiedAccountId: number): Promise<number | null> {
  const consumed = await db.prepare("UPDATE v2_auth_telegram_challenges SET consumedAt = ? WHERE id = ? AND completionHash = ? AND consumedAt IS NULL AND expiresAt > ? AND verifiedAccountId = ? RETURNING verifiedAccountId")
    .bind(now, id, completionHash, now, verifiedAccountId).first<{ verifiedAccountId: number }>();
  return consumed ? consumed.verifiedAccountId : null;
}
