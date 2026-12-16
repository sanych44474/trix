// The owner report's AI cost roll-up (src/domain/aiCost.ts): totals, cost per active user, per
// trainer (the trainer plus their clients), the top accounts without ids, and the unknown share.
import { test } from "node:test";
import assert from "node:assert/strict";
import { summarizeAiCost, type AiCostRow } from "../src/domain/aiCost";

const rows: AiCostRow[] = [
  { accountId: 1, role: "trainer", trainerId: null, calls: 4, costMicroUsd: 100, unknownCalls: 0 },
  { accountId: 2, role: "client", trainerId: 1, calls: 6, costMicroUsd: 300, unknownCalls: 2 },
  { accountId: 3, role: "solo", trainerId: null, calls: 5, costMicroUsd: 900, unknownCalls: 0 },
  { accountId: null, role: null, trainerId: null, calls: 5, costMicroUsd: 0, unknownCalls: 5 },
];

test("totals, unknown share and cost per active user", () => {
  const s = summarizeAiCost(rows, 4);
  assert.equal(s.totalMicroUsd, 1300);
  assert.equal(s.calls, 20);
  assert.equal(s.unknownCalls, 7);
  assert.equal(s.unknownShare, 7 / 20);
  assert.equal(s.perActiveUserMicroUsd, 325);
  assert.equal(summarizeAiCost(rows, 0).perActiveUserMicroUsd, null, "no active users: no per-user figure");
});

test("a trainer's cost includes their clients", () => {
  const s = summarizeAiCost(rows, 4);
  assert.deepEqual(s.trainers, [{ trainerId: 1, people: 2, calls: 10, costMicroUsd: 400, unknownCalls: 2 }]);
});

test("top accounts are ranked by cost, carry no account id, and skip calls with no account", () => {
  const s = summarizeAiCost(rows, 4);
  assert.deepEqual(s.top.map((r) => [r.rank, r.role, r.costMicroUsd]), [[1, "solo", 900], [2, "client", 300], [3, "trainer", 100]]);
  assert.ok(s.top.every((r) => !("accountId" in r)));
  const many = Array.from({ length: 15 }, (_, i): AiCostRow => ({ accountId: i + 10, role: "solo", trainerId: null, calls: 1, costMicroUsd: i, unknownCalls: 0 }));
  assert.equal(summarizeAiCost(many, 1).top.length, 10);
});

test("an empty window", () => {
  const s = summarizeAiCost([], 3);
  assert.deepEqual([s.totalMicroUsd, s.calls, s.unknownShare, s.top.length, s.trainers.length], [0, 0, 0, 0, 0]);
});
