// Read-only preview of one saved template (GET /api/v2/trainer/templates/:id), shown once the
// trainer picks a template and before they pick clients and assign it. Days start collapsed;
// each opens to its exercises with sets×reps and the start weight.
import { useEffect, useState } from "react";
import { api } from "../api";
import { Icon } from "../icons";
import { t, type Key, type Lang } from "../i18n";
import { exerciseMeta, previewTotals, TEMPLATE_EVENTS } from "../logic/templatePreview";
import { track } from "../logic/track";
import type { TrainerTemplatePreview } from "../types";

const WEEKDAY_KEYS: Key[] = ["weekday_mon", "weekday_tue", "weekday_wed", "weekday_thu", "weekday_fri", "weekday_sat", "weekday_sun"];

export function TemplatePreview({ lang, templateId }: { lang: Lang; templateId: number }) {
  const [preview, setPreview] = useState<TrainerTemplatePreview | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<number[]>([]);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setPreview(null); setError(false); setOpen([]);
    api<TrainerTemplatePreview>(`/api/v2/trainer/templates/${templateId}`)
      .then((r) => { if (!live) return; setPreview(r); track(TEMPLATE_EVENTS.previewOpen); })
      .catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [templateId, attempt]);

  const toggle = (weekday: number) => setOpen((current) => (current.includes(weekday) ? current.filter((d) => d !== weekday) : [...current, weekday]));

  if (error) return <div className="error-state" role="alert">
    <strong>{t(lang, "tpl_preview_error")}</strong>
    <button type="button" className="button button-ghost" onClick={() => setAttempt((n) => n + 1)}>{t(lang, "tpl_preview_retry")}</button>
  </div>;
  if (!preview) return <div className="skeleton" role="status" aria-label={t(lang, "tpl_preview_loading")} />;

  const totals = previewTotals(preview.days);
  return <section className="template-preview" aria-label={t(lang, "tpl_preview_title")}>
    <div className="section-head"><div><span className="eyebrow">{t(lang, "tpl_preview_title")}</span><h2>{preview.name}</h2></div></div>
    {totals.days === 0 ? <p className="muted">{t(lang, "tpl_preview_empty")}</p> : <>
      <small className="muted">{t(lang, "tpl_preview_totals", { d: totals.days, n: totals.exercises })}</small>
      <ol className="list schedule">
        {preview.days.map((day) => {
          const isOpen = open.includes(day.weekday);
          return <li key={day.weekday} className={isOpen ? "open" : undefined}>
            <button type="button" className="list-item" aria-expanded={isOpen} onClick={() => toggle(day.weekday)}>
              <span className="wd on">{t(lang, WEEKDAY_KEYS[day.weekday - 1] ?? "weekday_mon")}</span>
              <span className="grow"><strong>{day.muscleGroup || day.name}</strong><small>{t(lang, "plan_day_meta", { n: day.exercises.length })}</small></span>
              <Icon name="chevron" size={20} className={isOpen ? "row-chevron open" : "row-chevron"} />
            </button>
            {isOpen && <div className="day-body">
              <ol className="day-exercises">
                {day.exercises.map((exercise) => <li key={`${exercise.index}-${exercise.name}`}>
                  <div className="ex-line">
                    <span className="grow"><strong>{exercise.name}{exercise.ssGroup ? <span className="tag">{t(lang, "plan_superset_label", { group: exercise.ssGroup })}</span> : null}</strong><small className="num">{exerciseMeta(exercise)}</small>{exercise.note && <small className="ex-note"><Icon name="chat" size={14} />{exercise.note}</small>}</span>
                  </div>
                </li>)}
              </ol>
            </div>}
          </li>;
        })}
      </ol>
    </>}
    {preview.methodology && <p className="muted"><strong>{t(lang, "tpl_preview_notes")}:</strong> {preview.methodology}</p>}
  </section>;
}
