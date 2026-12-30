"use client";

import type { EditorTemplate, MappedTag } from "@/lib/campaigns/page-data";
import { MAX_REMINDERS, parseFollowUps, type FollowUpStep, type ParamSpec } from "@/lib/campaigns/rules";
import { fillUi, type UiCopy } from "@/lib/ui";
import { specsFor, TemplateVariables } from "./TemplateVariables";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURS = 24 * 30;
const DEFAULT_HOURS = "48";

type ReminderDraft = { templateId: string; hours: string; params: ParamSpec[] };
export type FollowUpDraft = { reminders: ReminderDraft[]; task: boolean; taskHours: string };

/** `openerParams` fills reminders saved before each one had its own variables. */
export function followUpDraft(raw: unknown, openerParams: ParamSpec[]): FollowUpDraft {
  const steps = parseFollowUps(raw);
  const hours = (step: FollowUpStep) => String(Math.max(1, Math.round(step.delayMs / HOUR_MS)));
  const task = steps.find((step) => step.onSilence === "escalate");
  return {
    reminders: steps.flatMap((step) =>
      step.onSilence === "send" && step.templateId ? [{ templateId: step.templateId, hours: hours(step), params: step.params ?? openerParams }] : [],
    ),
    // On by default. A saved campaign keeps what it has.
    task: steps.length === 0 || Boolean(task),
    taskHours: task ? hours(task) : DEFAULT_HOURS,
  };
}

function delayMs(hours: string): number {
  const n = Math.round(Number(hours));
  return (n >= 1 && n <= MAX_HOURS ? n : Number(DEFAULT_HOURS)) * HOUR_MS;
}

/** The task follows a reminder. A campaign with no reminder is a single send. */
export function followUpSteps(draft: FollowUpDraft, templates: EditorTemplate[]): FollowUpStep[] {
  if (!draft.reminders.length) return [];
  return [
    ...draft.reminders.map((r) => ({
      templateId: r.templateId,
      delayMs: delayMs(r.hours),
      onSilence: "send" as const,
      params: specsFor(
        templates.find((t) => t.id === r.templateId),
        r.params,
      ),
    })),
    ...(draft.task ? [{ templateId: null, delayMs: delayMs(draft.taskHours), onSilence: "escalate" as const }] : []),
  ];
}

export function CampaignReminders({
  copy: f,
  templates,
  sourceTags,
  openerParams,
  value,
  onChange,
}: {
  copy: FormCopy;
  templates: EditorTemplate[];
  sourceTags: MappedTag[];
  openerParams: ParamSpec[];
  value: FollowUpDraft;
  onChange: (next: FollowUpDraft) => void;
}) {
  const { reminders } = value;

  function setReminder(index: number, patch: Partial<ReminderDraft>) {
    onChange({ ...value, reminders: reminders.map((r, i) => (i === index ? { ...r, ...patch } : r)) });
  }

  function add() {
    onChange({ ...value, reminders: [...reminders, { templateId: templates[0]?.id ?? "", hours: DEFAULT_HOURS, params: openerParams }] });
  }

  return (
    <fieldset className="campaign-reminders">
      <legend>{f.followUp}</legend>
      <p className="muted campaign-hint">{f.followUpHint}</p>
      {reminders.map((reminder, index) => {
        const template = templates.find((t) => t.id === reminder.templateId);
        const title = fillUi(f.reminderTitle, { n: index + 1 });
        return (
          <section key={index} className="campaign-reminder" aria-label={title}>
            <header>
              <h3>{title}</h3>
              <button
                type="button"
                className="btn-ghost"
                aria-label={`${f.reminderRemove}: ${title}`}
                onClick={() => onChange({ ...value, reminders: reminders.filter((_, i) => i !== index) })}
              >
                {f.reminderRemove}
              </button>
            </header>
            <div className="campaign-follow">
              <label>
                {f.template}
                <select value={reminder.templateId} onChange={(e) => setReminder(index, { templateId: e.target.value, params: openerParams })}>
                  {template ? null : <option value={reminder.templateId}>{f.reminderTemplateGone}</option>}
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {index === 0 ? f.reminderAfterOpener : f.reminderAfterPrevious}
                <input
                  type="number"
                  required
                  min={1}
                  max={MAX_HOURS}
                  step={1}
                  value={reminder.hours}
                  onChange={(e) => setReminder(index, { hours: e.target.value })}
                />
              </label>
            </div>
            {template ? (
              <TemplateVariables
                key={template.id}
                copy={f}
                template={template}
                specs={specsFor(template, reminder.params)}
                sourceTags={sourceTags}
                onChange={(params) => setReminder(index, { params })}
              />
            ) : null}
          </section>
        );
      })}
      {reminders.length < MAX_REMINDERS ? (
        <button type="button" className="btn-secondary campaign-reminder-add" onClick={add}>
          {reminders.length ? f.reminderAddSecond : f.reminderAdd}
        </button>
      ) : null}
      {reminders.length ? (
        <div className="campaign-follow">
          <label className="choice">
            <input type="checkbox" checked={value.task} onChange={(e) => onChange({ ...value, task: e.target.checked })} />
            {f.followUpTask}
          </label>
          {value.task ? (
            <label>
              {f.followUpTaskAfter}
              <input
                type="number"
                required
                min={1}
                max={MAX_HOURS}
                step={1}
                value={value.taskHours}
                onChange={(e) => onChange({ ...value, taskHours: e.target.value })}
              />
            </label>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}
