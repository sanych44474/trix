import { useEffect, useRef, useState } from "react";
import { canUseMainButton, showMainButton } from "../telegram";
import { t, type Lang } from "../i18n";
import { fmtDuration } from "../logic/rest";
import { sessionElapsedSec, type SessionClock } from "../logic/logger";
import { useTyping } from "../useTyping";
import type { SaveStatus } from "../logic/saveStatus";

export type SyncState = "idle" | "pending" | "synced" | "offline";

export type DockAction =
  | { kind: "finish" } // a day with no saved log yet: ends the session (asks first)
  | { kind: "update" } // an already-saved day with edits
  | { kind: "backfill"; date: string } // logging a past day
  | { kind: "saved" }; // nothing to save

function hhmm(epochMs: number): string {
  const d = new Date(epochMs);
  return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Pinned just above the bottom nav, next to the rest bar: the save state and the one action that
 * matters. The save button used to sit at the very end of a long exercise list while its
 * confirmation rendered at the very top, so a successful save looked like nothing happened --
 * and got tapped three more times.
 */
export function SaveDock({ lang, action, saving, disabled, savedAt, drafted, sync, saveState, clock, filledSets, restBar, onPress, onRetry }: {
  lang: Lang;
  action: DockAction;
  saving: boolean;
  disabled: boolean;
  savedAt: number | undefined;
  drafted: boolean;
  sync: SyncState;
  /** Saving… / Waiting for connection / Needs attention / Saved (logic/saveStatus.ts). */
  saveState: SaveStatus | null;
  clock: SessionClock | undefined;
  filledSets: number;
  restBar: React.ReactNode;
  onPress: () => void;
  onRetry: () => void;
}) {
  // Inside Telegram the action moves to the native bottom button (outside the webview, always
  // visible, looks like Telegram itself); the dock keeps the timer and the save status. The
  // handler goes through a ref so the button isn't re-bound on every render of the timer.
  const [native] = useState(canUseMainButton);
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  const buttonDisabled = disabled || saving || action.kind === "saved";
  // While typing (exercise search, a note, a weight) the dock, the rest bar and Telegram's bottom
  // button would sit on top of the field above the keyboard, so they step aside until it closes.
  const typing = useTyping();

  // Re-render once a second only while the clock is actually running.
  const [now, setNow] = useState(() => Date.now());
  const running = Boolean(clock && !clock.endedAt);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  const elapsed = sessionElapsedSec(clock, running ? now : Date.now());
  const status = saveState === "saving"
    ? t(lang, "saving_ellipsis")
    : saveState === "attention"
      ? t(lang, "save_state_attention")
      : saveState === "queued"
      ? t(lang, "save_state_queued")
      : saveState === "saved" && savedAt
      ? t(lang, "dock_saved_at", { time: hhmm(savedAt) })
      : drafted
        ? sync === "synced" ? t(lang, "dock_draft_synced") : sync === "offline" ? t(lang, "dock_draft_offline") : t(lang, "dock_draft_local")
        : filledSets === 0 ? t(lang, "dock_not_started") : "";
  const label = saving
    ? t(lang, "saving_ellipsis")
    : action.kind === "finish" ? t(lang, "finish_workout_btn")
      : action.kind === "update" ? t(lang, "save_changes_btn")
        : action.kind === "backfill" ? t(lang, "save_for_date", { date: action.date })
          : t(lang, "saved_btn");
  useEffect(() => {
    if (!native || typing) return;
    return showMainButton({ text: label, active: !buttonDisabled, progress: saving }, () => { if (!buttonDisabled) pressRef.current(); });
  }, [native, typing, label, buttonDisabled, saving]);

  return (
    <div className="train-dock" hidden={typing}>
      {restBar}
      <div className={`save-dock${(sync === "offline" && drafted) || saveState === "queued" ? " offline" : ""}`}>
        <div className="save-dock-meta">
          {elapsed > 0 && <strong>⏱ {fmtDuration(elapsed)}</strong>}
          {/* Only the save state is a live region: the ticking clock must not be read out every second. */}
          <div className="save-state" data-state={saveState ?? "none"} role="status" aria-live="polite">
            {status && <small>{status}</small>}
            {saveState === "attention" && <button type="button" className="text-button" onClick={onRetry}>{t(lang, "save_retry_btn")}</button>}
          </div>
        </div>
        {!native && <button type="button" className="button button-primary" disabled={buttonDisabled} onClick={onPress}>{label}</button>}
      </div>
    </div>
  );
}
