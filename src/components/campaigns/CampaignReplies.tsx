"use client";

import { Plus, X } from "lucide-react";
import { BUILTIN_OUTCOMES, isBuiltinOutcome, MAX_OUTCOMES, outcomeStage, outcomeText, type ReplyOutcome } from "@/lib/campaigns/outcomes";
import { fillUi, type UiCopy } from "@/lib/ui";
import { Switch } from "./Switch";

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
    <div className="card cmp-card">
      <div className="cmp-switch-row">
        <Switch
          checked={agentReplies}
          label={f.agentReplies}
          onChange={(on) =>
            onChange({
              agentReplies: on,
              // Without the agent, sorting the replies is what is left to do with them.
              outcomes: !on && !outcomes.length ? defaultOutcomes(copy) : outcomes,
            })
          }
        />
        {agentReplies ? null : <p className="cmp-hint">{f.agentRepliesOff}</p>}
      </div>
      <div className="cmp-switch-row">
        <Switch checked={outcomes.length > 0} label={f.classify} onChange={(on) => onChange({ ...value, outcomes: on ? defaultOutcomes(copy) : [] })} />
        {outcomes.length ? <p className="cmp-hint">{f.classifyHint}</p> : null}
      </div>
      {outcomes.length ? (
        <>
          <ul className="cmp-labels">
            {outcomes.map((o, index) => {
              const label = outcomeText(o.key, o.label, copy.outcomes);
              const stage = outcomeStage(o.key);
              return (
                <li key={o.key} className="cmp-map">
                  <div className="cmp-label-name">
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
                    {stage ? <small className="cmp-hint">{fillUi(f.outcomeStage, { stage: stages[stage] })}</small> : null}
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
                    className="btn-icon"
                    aria-label={`${f.reminderRemove}: ${label}`}
                    title={f.reminderRemove}
                    onClick={() => onChange({ ...value, outcomes: outcomes.filter((_, i) => i !== index) })}
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="cmp-tags">
            {unused.map((key) => (
              <button
                key={key}
                type="button"
                className="crm-fchip"
                onClick={() => onChange({ ...value, outcomes: [...outcomes, { key, label: copy.outcomes[key], description: copy.outcomeDescriptions[key] }] })}
              >
                <Plus size={14} aria-hidden="true" /> {copy.outcomes[key]}
              </button>
            ))}
            {outcomes.length < MAX_OUTCOMES ? (
              <button type="button" className="crm-fchip" onClick={addOwn}>
                <Plus size={14} aria-hidden="true" /> {f.outcomeAdd}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
