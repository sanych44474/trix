// The dashboard the whole app renders from: its load, the offline copy and the wait for a plan being
// built. Moved out of App() unchanged; App keeps only what is about SCREENS.
import { useEffect, useState } from "react";
import { api } from "./api";
import type { Lang } from "./i18n";
import { registerLearnedMuscles } from "./logic/exerciseMuscles";
import { withPolicy, type PolicyStatus } from "./logic/policyGate";
import { useResume } from "./useResume";
import type { Dashboard } from "./types";

/** The last dashboard, kept so the app opens instantly and works offline. Also read for the language. */
export const DASHBOARD_CACHE_KEY = "trix:v2:dashboard";

/** How often to re-check while the plan is being built after onboarding. */
const PLAN_POLL_MS = 4000;

export function useDashboard(setLang: (lang: Lang) => void) {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const [onboardingPending, setOnboardingPending] = useState(false);
  // True once the server answered in this session; the cached copy alone is not (the policy gate
  // only trusts a fresh answer, so offline nobody is locked out).
  const [fresh, setFresh] = useState(false);

  const remember = (data: Dashboard) => {
    try { localStorage.setItem(DASHBOARD_CACHE_KEY, JSON.stringify(data)); } catch { /* cache is optional */ }
  };

  const fetchDashboard = (quiet: boolean) => {
    if (!quiet) setLoading(true);
    setError(null);
    api<Dashboard>("/api/v2/dashboard")
      .then((data) => {
        registerLearnedMuscles(data.calendar?.learnedMuscles ?? []);
        setDashboard(data);
        setFresh(true);
        setLang(data.lang);
        remember(data);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  };

  const load = () => fetchDashboard(false);

  // Show the cached dashboard at once, then refresh it.
  useEffect(() => {
    try {
      const cached = localStorage.getItem(DASHBOARD_CACHE_KEY);
      if (cached) {
        const data = JSON.parse(cached) as Dashboard;
        if (data?.viewer && data?.today) {
          registerLearnedMuscles(data.calendar?.learnedMuscles ?? []);
          setDashboard(data);
          setLang(data.lang);
          setLoading(false);
        }
      }
    } catch {
      try { localStorage.removeItem(DASHBOARD_CACHE_KEY); } catch { /* storage is optional */ }
    }
    load();
  }, []);

  // Back from the background: refresh without a spinner (what is on screen stays until the new data).
  useResume(() => fetchDashboard(true));

  // While the plan is being built, re-check every few seconds and switch over by itself.
  const waitingForPlan = !!dashboard && !dashboard.viewer.onboarded && (onboardingPending || !!dashboard.viewer.planPending);
  useEffect(() => {
    if (!waitingForPlan) return;
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      api<Dashboard>("/api/v2/dashboard")
        .then((data) => { if (data.viewer.onboarded) { setOnboardingPending(false); setDashboard(data); } })
        .catch(() => {});
    }, PLAN_POLL_MS);
    return () => clearInterval(id);
  }, [waitingForPlan]);

  /** The accept reply's policy status, into state and the offline copy. */
  const acceptPolicy = (policy: PolicyStatus) => {
    setDashboard((d) => {
      if (!d) return d;
      const next = withPolicy(d, policy);
      remember(next);
      return next;
    });
  };

  return { dashboard, error, loading, onboardingPending, setOnboardingPending, load, fresh, acceptPolicy };
}
