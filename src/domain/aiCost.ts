// AI cost roll-up for the owner report: totals, cost per active user, per trainer (the trainer
// plus their active clients), the top accounts and the share of calls whose cost is unknown.
// Top accounts carry a rank and a role, never an account id (as in domain/activityMetrics.ts).
// Costs are micro-USD estimates from domain/aiPrices.ts; unknown-cost calls add nothing to them.

export interface AiCostRow {
  accountId: number | null;
  role: string | null;
  trainerId: number | null; // the account's active trainer, for a client
  calls: number;
  costMicroUsd: number; // sum of the known costs
  unknownCalls: number; // calls with no cost estimate
}

export interface AiCostSummary {
  totalMicroUsd: number;
  calls: number;
  unknownCalls: number;
  unknownShare: number;
  perActiveUserMicroUsd: number | null;
  trainers: Array<{ trainerId: number; people: number; calls: number; costMicroUsd: number; unknownCalls: number }>;
  top: Array<{ rank: number; role: string; calls: number; costMicroUsd: number; unknownCalls: number }>;
}

export function summarizeAiCost(rows: AiCostRow[], activeUsers: number, topN = 10): AiCostSummary {
  const totalMicroUsd = rows.reduce((s, r) => s + r.costMicroUsd, 0);
  const calls = rows.reduce((s, r) => s + r.calls, 0);
  const unknownCalls = rows.reduce((s, r) => s + r.unknownCalls, 0);
  const groups = new Map<number, AiCostSummary["trainers"][number]>();
  for (const r of rows) {
    const trainerId = r.role === "trainer" && r.accountId != null ? r.accountId : r.trainerId;
    if (trainerId == null) continue;
    const g = groups.get(trainerId) ?? { trainerId, people: 0, calls: 0, costMicroUsd: 0, unknownCalls: 0 };
    g.people++;
    g.calls += r.calls;
    g.costMicroUsd += r.costMicroUsd;
    g.unknownCalls += r.unknownCalls;
    groups.set(trainerId, g);
  }
  const top = rows
    .filter((r) => r.accountId != null)
    .sort((a, b) => b.costMicroUsd - a.costMicroUsd || b.calls - a.calls)
    .slice(0, topN)
    .map((r, i) => ({ rank: i + 1, role: r.role ?? "", calls: r.calls, costMicroUsd: r.costMicroUsd, unknownCalls: r.unknownCalls }));
  return {
    totalMicroUsd,
    calls,
    unknownCalls,
    unknownShare: calls ? unknownCalls / calls : 0,
    perActiveUserMicroUsd: activeUsers > 0 ? totalMicroUsd / activeUsers : null,
    trainers: [...groups.values()].sort((a, b) => b.costMicroUsd - a.costMicroUsd || b.calls - a.calls),
    top,
  };
}
