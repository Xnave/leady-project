"use client";

import type { UiCopy } from "@/lib/ui";
import type { FieldOption } from "./CsvWizard";

/** What a column fills: a standard field's key, "custom" with a name, or "" when it is not used. */
export type Pick = { key: string; label: string };

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
/** Two picks with the same id would write to the same field. */
export const pickId = (p: Pick) => (p.key === "custom" ? `custom:${norm(p.label)}` : p.key);

export function pickProblem(picks: Pick[], errors: UiCopy["clientSources"]["screens"]["errors"]): string {
  const used = picks.filter((p) => p.key).map(pickId);
  if (used.includes("custom:")) return errors.bad_custom_field;
  return new Set(used).size !== used.length ? errors.duplicate_field : "";
}

export function FieldPick({
  copy,
  column,
  pick,
  fields,
  taken,
  customLabel,
  disabled,
  onChange,
}: {
  copy: UiCopy["clientSources"]["screens"];
  column: string;
  pick: Pick;
  fields: FieldOption[];
  /** Standard fields another column already fills. */
  taken: Set<string>;
  /** Name to start from when "another field" is chosen. */
  customLabel: string;
  disabled: boolean;
  onChange: (pick: Pick) => void;
}) {
  return (
    <div className="source-field-pick">
      <select
        value={pick.key}
        disabled={disabled}
        aria-label={`${copy.colField}: ${column}`}
        onChange={(e) => onChange({ key: e.target.value, label: e.target.value === "custom" ? customLabel : "" })}
      >
        <option value="">{copy.notUsed}</option>
        {fields.map((f) => (
          <option key={f.key} value={f.key} disabled={f.key !== pick.key && taken.has(f.key)}>
            {f.label}
          </option>
        ))}
        <option value="custom">{copy.customField}</option>
      </select>
      {pick.key === "custom" ? (
        <input
          value={pick.label}
          maxLength={80}
          dir="auto"
          disabled={disabled}
          placeholder={copy.customName}
          aria-label={`${copy.customName}: ${column}`}
          onChange={(e) => onChange({ key: "custom", label: e.target.value })}
        />
      ) : null}
    </div>
  );
}

type Sent = { column: string; key: string; label: string; type?: string };

/** Save the matching. Returns "" when it worked, or what to tell the owner. */
export async function saveColumns(copy: UiCopy["clientSources"]["screens"], sourceId: string, columns: Sent[], fill: (text: string, vars: { names: string }) => string): Promise<string> {
  const res = await fetch(`/api/client-sources/${encodeURIComponent(sourceId)}/mapping`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ columns }),
  }).catch(() => null);
  if (res?.ok) return "";
  const { error, detail } = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; detail?: string[] };
  if (error === "field_in_use") return fill(copy.mapping.fieldInUse, { names: (detail ?? []).join(", ") });
  if (error === "column_locked") return copy.mapping.columnLocked;
  if (error === "busy") return copy.clients.errors.busy;
  return copy.errors[error as keyof typeof copy.errors] ?? copy.errors.failed;
}
