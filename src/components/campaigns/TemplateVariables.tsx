"use client";

import { useState, type ReactNode } from "react";
import type { EditorTemplate, MappedTag } from "@/lib/campaigns/page-data";
import { PARAM_SOURCES, type ParamSpec } from "@/lib/campaigns/rules";
import type { UiCopy } from "@/lib/ui";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
type Builtin = Exclude<(typeof PARAM_SOURCES)[number], "mapped">;
const BUILTIN: Builtin[] = ["first_name", "full_name", "borrower_first_name", "business_name", "text"];

/** One mapping per variable of the template. New variables start as the first name, then the business name. */
export function specsFor(template: EditorTemplate | undefined, params: ParamSpec[]): ParamSpec[] {
  return Array.from(
    { length: template?.paramCount ?? 0 },
    (_, i) => params[i] ?? { source: i === 0 ? "first_name" : "business_name", value: "", fallback: "", key: "" },
  );
}

function chipName(spec: ParamSpec | undefined): string {
  if (!spec) return "first_name";
  if (spec.source === "mapped") return spec.key || "mapped";
  return spec.source;
}

function MessageBody({
  body,
  specs,
  selected,
  onSelect,
}: {
  body: string;
  specs: ParamSpec[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const parts = body.split(/(\{\{\d+\}\})/g);
  return (
    <p className="campaign-template-text" dir="auto">
      {parts.map((part, index) => {
        const match = /^\{\{(\d+)\}\}$/.exec(part);
        if (!match) return <span key={index}>{part}</span>;
        const slot = Number(match[1]) - 1;
        return (
          <button key={index} type="button" className="campaign-chip" aria-pressed={selected === slot} onClick={() => onSelect(slot)}>
            {`{{${chipName(specs[slot])}}}`}
          </button>
        );
      })}
    </p>
  );
}

/** The template's text, and what goes into each of its variables. */
export function TemplateVariables({
  copy: f,
  template,
  specs,
  sourceTags,
  onChange,
  children,
}: {
  copy: FormCopy;
  template: EditorTemplate;
  specs: ParamSpec[];
  /** Fields of the chosen client source. */
  sourceTags: MappedTag[];
  onChange: (specs: ParamSpec[]) => void;
  children?: ReactNode;
}) {
  const [selected, setSelected] = useState(0);
  const slot = Math.min(selected, Math.max(0, specs.length - 1));
  const active = specs[slot];

  function setSpec(patch: Partial<ParamSpec>) {
    onChange(specs.map((spec, i) => (i === slot ? { ...spec, ...patch } : spec)));
  }

  return (
    <div className="campaign-confirm">
      <MessageBody body={template.body || template.text} specs={specs} selected={slot} onSelect={setSelected} />
      {active ? (
        <>
          <p className="campaign-hint">{f.tags}</p>
          <div className="campaign-tags">
            {BUILTIN.map((source) => (
              <button
                key={source}
                type="button"
                className="campaign-tag"
                aria-pressed={active.source === source}
                onClick={() => setSpec({ source, key: "" })}
              >
                {f.paramSources[source]}
              </button>
            ))}
            {sourceTags.map((tag) => (
              <button
                key={tag.key}
                type="button"
                className="campaign-tag"
                aria-pressed={active.source === "mapped" && active.key === tag.key}
                onClick={() => setSpec({ source: "mapped", key: tag.key })}
              >
                {tag.label}
              </button>
            ))}
          </div>
          {active.source !== "business_name" ? (
            <div className="campaign-row">
              {active.source === "text" ? (
                <label>
                  {f.paramValue}
                  <input value={active.value} maxLength={200} onChange={(e) => setSpec({ value: e.target.value })} />
                </label>
              ) : null}
              <label>
                {f.paramFallback}
                <input value={active.fallback} maxLength={200} onChange={(e) => setSpec({ fallback: e.target.value })} />
              </label>
            </div>
          ) : null}
        </>
      ) : null}
      {children}
    </div>
  );
}
