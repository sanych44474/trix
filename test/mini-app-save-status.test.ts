import { test } from "node:test";
import assert from "node:assert/strict";
import { flushEvents, isQueuedFor, saveStatus } from "../apps/mini-app/src/logic/saveStatus";
import type { QueuedSave } from "../apps/mini-app/src/logic/offlineSaves";

const base = { saving: false, failed: false, queued: false, saved: false };

test("saveStatus: nothing to report before anything is saved", () => {
  assert.equal(saveStatus(base), null);
});

test("saveStatus: a save in flight is Saving", () => {
  assert.equal(saveStatus({ ...base, saving: true, saved: true, queued: true }), "saving");
});

test("saveStatus: a refused save needs attention, ahead of queued and saved", () => {
  assert.equal(saveStatus({ ...base, failed: true }), "attention");
  assert.equal(saveStatus({ ...base, failed: true, queued: true, saved: true }), "attention");
});

test("saveStatus: kept on the phone is Waiting for connection", () => {
  assert.equal(saveStatus({ ...base, saved: true, queued: true }), "queued");
});

test("saveStatus: on the server is Saved", () => {
  assert.equal(saveStatus({ ...base, saved: true }), "saved");
});

test("saveStatus: a queue entry not shown as saved (edited since) is not reported as waiting", () => {
  assert.equal(saveStatus({ ...base, queued: true }), null);
});

const q = (key: string, date: string): QueuedSave => ({ key, date, body: {}, queuedAt: 1 });

test("isQueuedFor: the day's save is still in the offline queue", () => {
  assert.equal(isQueuedFor([q("a", "2026-12-14"), q("b", "2026-12-15")], "2026-12-15"), true);
  assert.equal(isQueuedFor([q("a", "2026-12-14")], "2026-12-15"), false);
  assert.equal(isQueuedFor([], "2026-12-15"), false);
});

test("flushEvents: one recovered per queued save sent, one dropped per refused", () => {
  assert.deepEqual(flushEvents({ sentDates: ["2026-12-14", "2026-12-15"], droppedDates: ["2026-11-01"] }), ["app_save_recovered", "app_save_recovered", "app_save_dropped"]);
  assert.deepEqual(flushEvents({ sentDates: [], droppedDates: [] }), []);
});

test("flushEvents: every name passes the server's event allowlist", () => {
  for (const name of ["app_save_ok", "app_save_queued", "app_save_failed", ...flushEvents({ sentDates: ["d"], droppedDates: ["d"] })]) {
    assert.match(name, /^app_[a-z0-9_]{2,40}$/);
  }
});
