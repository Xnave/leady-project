"use client";

import { BUILTIN_OUTCOMES, isBuiltinOutcome, MAX_OUTCOMES, outcomeStage, outcomeText, type ReplyOutcome } from "@/lib/campaigns/outcomes";
import { fillUi, type UiCopy } from "@/lib/ui";

type RunCopy = UiCopy["campaigns"]["run"];
export type RepliesDraft = { agentReplies: boolean; outcomes: ReplyOutcome[] };

export function defaultOutcomes(copy: RunCopy): ReplyOutcome[] {
  return BUILTIN_OUTCOMES.map((key) => ({ key, label: copy.outcomes[key], description: copy.outcomeDescriptions[key] }));
}

/** Whether the agent answers replies to this campaign, and the labels replies are sorted into. */
export function CampaignReplies({
  copy,
  stages,
  value,
  onChange,
}: {
  copy: RunCopy;
  stages: UiCopy["crm"]["stages"];
  value: RepliesDraft;
  onChange: (next: RepliesDraft) => void;
}) {
  const f = copy.form;
  const { agentReplies, outcomes } = value;
  const unused = BUILTIN_OUTCOMES.filter((key) => !outcomes.some((o) => o.key === key));

  function edit(index: number, patch: Partial<ReplyOutcome>) {
    onChange({ ...value, outcomes: outcomes.map((o, i) => (i === index ? { ...o, ...patch } : o)) });
  }

  function addOwn() {
    onChange({ ...value, outcomes: [...outcomes, { key: `c_${Math.random().toString(36).slice(2, 10)}`, label: "", description: "" }] });
  }

  return (
    <fieldset className="campaign-reminders">
      <legend>{f.replies}</legend>
      <label className="choice">
        <input
          type="checkbox"
          checked={agentReplies}
          onChange={(e) =>
            onChange({
              agentReplies: e.target.checked,
              // Without the agent, sorting the replies is what is left to do with them.
              outcomes: !e.target.checked && !outcomes.length ? defaultOutcomes(copy) : outcomes,
            })
          }
        />
        {f.agentReplies}
      </label>
      {agentReplies ? null : <p className="muted campaign-hint">{f.agentRepliesOff}</p>}
      <label className="choice">
        <input type="checkbox" checked={outcomes.length > 0} onChange={(e) => onChange({ ...value, outcomes: e.target.checked ? defaultOutcomes(copy) : [] })} />
        {f.classify}
      </label>
      {outcomes.length ? (
        <>
          <p className="muted campaign-hint">{f.classifyHint}</p>
          <ul className="campaign-outcomes">
            {outcomes.map((o, index) => {
              const label = outcomeText(o.key, o.label, copy.outcomes);
              const stage = outcomeStage(o.key);
              return (
                <li key={o.key}>
                  <div className="campaign-outcome-name">
                    {isBuiltinOutcome(o.key) ? (
                      <b>{label}</b>
                    ) : (
                      <input
                        required
                        maxLength={40}
                        value={o.label}
                        placeholder={f.outcomeLabel}
                        aria-label={f.outcomeLabel}
                        onChange={(e) => edit(index, { label: e.target.value })}
                      />
                    )}
                    {stage ? <span className="muted">{fillUi(f.outcomeStage, { stage: stages[stage] })}</span> : null}
                  </div>
                  <textarea
                    rows={2}
                    maxLength={200}
                    value={o.description}
                    placeholder={f.outcomeDescription}
                    aria-label={`${f.outcomeDescription}: ${label}`}
                    onChange={(e) => edit(index, { description: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn-ghost"
                    aria-label={`${f.reminderRemove}: ${label}`}
                    onClick={() => onChange({ ...value, outcomes: outcomes.filter((_, i) => i !== index) })}
                  >
                    {f.reminderRemove}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="campaign-tags">
            {unused.map((key) => (
              <button
                key={key}
                type="button"
                className="campaign-tag"
                onClick={() => onChange({ ...value, outcomes: [...outcomes, { key, label: copy.outcomes[key], description: copy.outcomeDescriptions[key] }] })}
              >
                + {copy.outcomes[key]}
              </button>
            ))}
            {outcomes.length < MAX_OUTCOMES ? (
              <button type="button" className="campaign-tag" onClick={addOwn}>
                + {f.outcomeAdd}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </fieldset>
  );
}
