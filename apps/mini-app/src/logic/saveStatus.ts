// The logger's save indicator: Saving… / Waiting for connection / Needs attention / Saved, read
// from the existing offline queue (./offlineSaves.ts) and the save in flight -- no second
// mechanism. Also the save-outcome event names, so failure rates can be counted
// (POST /api/v2/event). Pure; test/mini-app-save-status.test.ts.
import type { QueuedSave } from "./offlineSaves";

export type SaveStatus = "saving" | "queued" | "attention" | "saved";

/**
 * `failed`: the server refused this day's save (online, or when the offline queue sent it).
 * `queued`: the day's save is still in the offline queue. `saved`: what is shown is what was
 * saved (on the server or in the queue). null: nothing to report (unsaved edits, not started).
 */
export function saveStatus(s: { saving: boolean; failed: boolean; queued: boolean; saved: boolean }): SaveStatus | null {
  if (s.saving) return "saving";
  if (s.failed) return "attention";
  if (!s.saved) return null;
  return s.queued ? "queued" : "saved";
}

export function isQueuedFor(queue: QueuedSave[], date: string): boolean {
  return queue.some((q) => q.date === date);
}

/** Events for one flush of the offline queue: a queued save that got through, or one refused for good. */
export function flushEvents(r: { sentDates: string[]; droppedDates: string[] }): string[] {
  return [...r.sentDates.map(() => "app_save_recovered"), ...r.droppedDates.map(() => "app_save_dropped")];
}
