// Privacy-policy acceptance on the account row (v2_accounts.policyVersion / policyAcceptedAt,
// migration 0110, ADR-0019). Removed with the account by deleteUserData.
import { nowIso, type DB } from "./shared";

export async function getPolicyAcceptance(db: DB, userId: number): Promise<{ version: string | null; at: string | null } | null> {
  const r = await db
    .prepare("SELECT policyVersion AS version, policyAcceptedAt AS at FROM v2_accounts WHERE id = ?")
    .bind(userId)
    .first<{ version: string | null; at: string | null }>();
  return r ?? null;
}

/** Record that the account accepted `version` now. Accepting the version already stored changes
 *  nothing, so the first acceptance time stays (a retried or repeated tap is not a new consent). */
export async function acceptPolicy(db: DB, userId: number, version: string): Promise<void> {
  await db
    .prepare("UPDATE v2_accounts SET policyVersion = ?, policyAcceptedAt = ? WHERE id = ? AND policyVersion IS NOT ?")
    .bind(version, nowIso(), userId, version)
    .run();
}
