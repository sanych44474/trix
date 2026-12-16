// Asks once per policy version to accept the privacy policy before the app opens (ADR-0019). The
// server records who accepted which version and when; a changed version asks again.
import { useState } from "react";
import { api, typedBody } from "./api";
import { t, type Lang } from "./i18n";
import { acceptFailure, type PolicyStatus } from "./logic/policyGate";
import { openExternal } from "./telegram";

export function PolicyGate({ lang, policy, onAccepted, onReload, onDefer }: { lang: Lang; policy: PolicyStatus; onAccepted: (policy: PolicyStatus) => void; onReload: () => void; onDefer: () => void }) {
  const [busy, setBusy] = useState(false);
  const accept = () => {
    setBusy(true);
    api<{ ok: true; policy: PolicyStatus }>("/api/v2/policy/accept", { method: "POST", idempotencyKey: true, body: typedBody<"acceptPolicy">({ version: policy.version }) })
      .then((r) => onAccepted(r.policy))
      .catch((err: unknown) => {
        setBusy(false);
        // A changed version reloads; offline or a server error never locks the person out.
        if (acceptFailure(err) === "reload") onReload();
        else onDefer();
      });
  };
  return (
    <main className="app-shell">
      <header className="topbar"><div className="brand-mark">H</div><div><span className="eyebrow">{t(lang, "brand_title")}</span><strong>{t(lang, "brand_subtitle")}</strong></div></header>
      <div className="view-stack">
        <div className="hero">
          <div>
            <span className="eyebrow hero-eyebrow">{t(lang, "policy_eyebrow")}</span>
            <h1>{t(lang, "policy_title")}</h1>
            <p>{t(lang, policy.acceptedVersion ? "policy_body_updated" : "policy_body")}</p>
          </div>
          <div className="button-row">
            <button className="button button-light" disabled={busy} onClick={accept}>{t(lang, "policy_accept")}</button>
            <button className="button button-ghost" onClick={() => openExternal(policy.url)}>{t(lang, "policy_read")}</button>
          </div>
        </div>
      </div>
    </main>
  );
}
