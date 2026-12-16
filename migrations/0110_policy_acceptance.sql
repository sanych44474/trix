-- Recorded privacy-policy acceptance: which version of public/privacy.html the account accepted,
-- and when (ISO time). NULL = never accepted; the apps ask until the stored version equals the
-- current one (src/domain/policy.ts). On the account row, so deleteUserData removes it with the
-- account (docs/adr/0019-policy-acceptance-and-under-16-rule.md). Schema only.
ALTER TABLE v2_accounts ADD COLUMN policyVersion TEXT;
ALTER TABLE v2_accounts ADD COLUMN policyAcceptedAt TEXT;
