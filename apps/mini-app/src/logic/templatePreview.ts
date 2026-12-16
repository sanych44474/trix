// The trainer's template preview (GET /api/v2/trainer/templates/:id): what a client will get, read
// before the template is assigned. Days arrive in the plan view's shape.

/** Feature events for the "template to assigned" funnel (POST /api/v2/event via track.ts). */
export const TEMPLATE_EVENTS = {
  previewOpen: "app_template_preview_open",
  assignDone: "app_template_assign_done",
} as const;

export function previewTotals(days: ReadonlyArray<{ exercises: ReadonlyArray<unknown> }>): { days: number; exercises: number } {
  return { days: days.length, exercises: days.reduce((n, d) => n + d.exercises.length, 0) };
}

/** "3x8-10" + "60 kg" -> "3×8-10 · 60 kg". A missing or "—" weight is left out. */
export function exerciseMeta(ex: { sets: string; startWeight: string }): string {
  const sets = ex.sets.trim().replace(/^(\d+)\s*[xх×*]\s*/i, "$1×");
  const weight = ex.startWeight.trim();
  return weight && weight !== "—" ? `${sets} · ${weight}` : sets;
}
