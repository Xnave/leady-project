"use client";

import { CircleAlert, Eye } from "lucide-react";
import { useState } from "react";
import { messageWithExamples, specProblem } from "@/lib/campaigns/display";
import type { EditorTemplate, MappedTag } from "@/lib/campaigns/page-data";
import { PARAM_SOURCES, type ParamSpec } from "@/lib/campaigns/rules";
import { fillUi, type UiCopy } from "@/lib/ui";
import { WhatsAppTag } from "./parts";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
type Builtin = Exclude<(typeof PARAM_SOURCES)[number], "mapped">;
const BUILTIN: Builtin[] = ["first_name", "full_name", "borrower_first_name", "business_name", "text"];
const FIELD = "field:";

/** One mapping per variable of the template. New variables start as the first name, then the business name. */
export function specsFor(template: EditorTemplate | undefined, params: ParamSpec[]): ParamSpec[] {
  return Array.from(
    { length: template?.paramCount ?? 0 },
    (_, i) => params[i] ?? { source: i === 0 ? "first_name" : "business_name", value: "", fallback: "", key: "" },
  );
}

export function variableCount(n: number, f: FormCopy): string {
  return n === 0 ? f.variables.none : n === 1 ? f.variables.one : fillUi(f.variables.many, { n });
}

/** The template's text, and one row per variable for what goes into it. */
export function TemplateVariables({
  copy: f,
  template,
  specs,
  sourceTags,
  showErrors,
  onChange,
}: {
  copy: FormCopy;
  template: EditorTemplate;
  specs: ParamSpec[];
  /** Fields of the chosen client source. */
  sourceTags: MappedTag[];
  showErrors: boolean;
  onChange: (specs: ParamSpec[]) => void;
}) {
  const [marked, setMarked] = useState<number | null>(null);
  const fieldKeys = sourceTags.map((t) => t.key);

  function setSpec(index: number, patch: Partial<ParamSpec>) {
    onChange(specs.map((spec, i) => (i === index ? { ...spec, ...patch } : spec)));
  }

  function token(spec: ParamSpec | undefined): string {
    if (!spec) return "";
    if (spec.source === "mapped") return sourceTags.find((t) => t.key === spec.key)?.label ?? f.mappedGone;
    return f.paramSources[spec.source];
  }

  return (
    <>
      <div className="cmp-message">
        <div className="cmp-message-head">
          <span className="cmp-label">
            <Eye size={15} aria-hidden="true" /> {f.templateView}
          </span>
          <span className="cmp-tags">
            <WhatsAppTag />
            <span className="cmp-tag ok">{f.templateApproved}</span>
          </span>
        </div>
        <p className="cmp-blueprint" dir="auto">
          {messageWithExamples(template.body || template.text, []).map((part, i) =>
            part.kind === "text" ? (
              <span key={i}>{part.text}</span>
            ) : (
              <button
                key={i}
                type="button"
                className="cmp-chip"
                aria-pressed={marked === part.index}
                onClick={() => setMarked((current) => (current === part.index ? null : part.index))}
              >
                {token(specs[part.index])}
              </button>
            ),
          )}
        </p>
        {specs.length ? <p className="cmp-hint">{f.templateFoot}</p> : null}
      </div>

      {specs.length ? (
        <div className="cmp-values">
          <div className="cmp-values-head">
            <div>
              <h3>{f.valuesTitle}</h3>
              <p className="cmp-hint">{f.valuesHint}</p>
            </div>
            <span className="cmp-tag">{variableCount(specs.length, f)}</span>
          </div>
          {specs.map((spec, i) => {
            const name = fillUi(f.variableN, { n: i + 1 });
            const gone = spec.source === "mapped" && !fieldKeys.includes(spec.key);
            const bad = showErrors && specProblem(spec, fieldKeys);
            return (
              <div key={i} className={`cmp-map${marked === i ? " marked" : ""}${bad ? " bad" : ""}`}>
                <div className="cmp-map-name">
                  <code dir="ltr">{`{{${i + 1}}}`}</code>
                  <small>{name}</small>
                </div>
                <label>
                  {f.valueFor}
                  <select
                    aria-label={`${f.valueFor}: ${name}`}
                    value={spec.source === "mapped" ? `${FIELD}${spec.key}` : spec.source}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSpec(i, v.startsWith(FIELD) ? { source: "mapped", key: v.slice(FIELD.length) } : { source: v as Builtin, key: "" });
                    }}
                  >
                    {BUILTIN.map((source) => (
                      <option key={source} value={source}>
                        {f.paramSources[source]}
                      </option>
                    ))}
                    {gone ? <option value={`${FIELD}${spec.key}`}>{f.mappedGone}</option> : null}
                    {sourceTags.length ? (
                      <optgroup label={f.sourceFields}>
                        {sourceTags.map((tag) => (
                          <option key={tag.key} value={`${FIELD}${tag.key}`}>
                            {tag.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
                {spec.source === "text" ? (
                  <label>
                    {f.paramValue}
                    <input value={spec.value} maxLength={200} aria-invalid={bad} onChange={(e) => setSpec(i, { value: e.target.value })} />
                  </label>
                ) : null}
                {spec.source !== "business_name" && spec.source !== "text" ? (
                  <label>
                    {f.paramFallback}
                    <input value={spec.fallback} maxLength={200} aria-invalid={bad} onChange={(e) => setSpec(i, { fallback: e.target.value })} />
                  </label>
                ) : null}
              </div>
            );
          })}
          {showErrors && specs.some((s) => specProblem(s, fieldKeys)) ? (
            <p className="cmp-error">
              <CircleAlert size={14} aria-hidden="true" /> {f.valueMissing}
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
