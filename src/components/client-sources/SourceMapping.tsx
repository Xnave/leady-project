"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CsvColumn } from "@/lib/client-sources/csv";
import { fillUi, type UiCopy } from "@/lib/ui";
import type { FieldOption } from "./CsvWizard";

type Pick = { key: string; label: string };
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** Which field each column fills. Collapsed until opened. */
export function SourceMapping({
  copy,
  sourceId,
  columns,
  identity,
  fields,
}: {
  copy: UiCopy["clientSources"]["screens"];
  sourceId: string;
  columns: CsvColumn[];
  identity: string;
  /** Standard fields, phone and name included. */
  fields: FieldOption[];
}) {
  const router = useRouter();
  const t = copy.mapping;
  const standard = new Map(fields.map((f) => [f.key, f.label]));
  const initial = (c: CsvColumn): Pick => (standard.has(c.key) ? { key: c.key, label: "" } : { key: "custom", label: c.label });
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const pickOf = (c: CsvColumn) => picks[c.column] ?? initial(c);
  const nameOf = (c: CsvColumn) => standard.get(c.key) ?? c.label;
  const locked = (c: CsvColumn) => c.key === "phone" || c.key === "name" || c.key === identity;
  const id = (p: Pick) => (p.key === "custom" ? `custom:${norm(p.label)}` : p.key);
  const changed = columns.filter((c) => {
    const [was, now] = [initial(c), pickOf(c)];
    return was.key !== now.key || was.label !== now.label.trim();
  });
  const dropped = columns.filter((c) => !pickOf(c).key);
  const used = columns.map(pickOf).filter((p) => p.key).map(id);
  const problem = used.includes("custom:") ? copy.errors.bad_custom_field : new Set(used).size !== used.length ? copy.errors.duplicate_field : "";

  function set(column: string, pick: Pick) {
    setMessage(null);
    setPicks((all) => ({ ...all, [column]: pick }));
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const body = columns.flatMap((c) => {
      const p = pickOf(c);
      return p.key ? [{ column: c.column, key: p.key, label: p.key === "custom" ? p.label.trim() : "" }] : [];
    });
    const res = await fetch(`/api/client-sources/${encodeURIComponent(sourceId)}/mapping`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ columns: body }),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      setPicks({});
      setMessage({ ok: true, text: t.saved });
      router.refresh();
      return;
    }
    const { error, detail } = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; detail?: string[] };
    const text =
      error === "field_in_use"
        ? fillUi(t.fieldInUse, { names: (detail ?? []).join(", ") })
        : error === "column_locked"
          ? t.columnLocked
          : error === "busy"
            ? copy.clients.errors.busy
            : (copy.errors[error as keyof typeof copy.errors] ?? copy.errors.failed);
    setMessage({ ok: false, text });
  }

  return (
    <details className="card source-fold">
      <summary>
        <h2>{copy.mappingTitle}</h2>
        <span className="muted">{fillUi(copy.mappedFields, { n: columns.length })}</span>
      </summary>
      <div className="table-wrap">
        <table className="source-mapping">
          <thead>
            <tr>
              <th>{copy.colColumn}</th>
              <th>{copy.colField}</th>
            </tr>
          </thead>
          <tbody>
            {columns.map((c) => {
              const pick = pickOf(c);
              return (
                <tr key={c.column}>
                  <td>
                    <bdi>{c.column}</bdi>
                  </td>
                  <td>
                    {locked(c) ? (
                      <>
                        <bdi>{nameOf(c)}</bdi> <span className="muted">· {c.key === identity ? t.lockedIdentity : t.locked}</span>
                      </>
                    ) : (
                      <div className="source-field-pick">
                        <select
                          value={pick.key}
                          disabled={busy}
                          aria-label={`${copy.colField}: ${c.column}`}
                          onChange={(e) =>
                            set(c.column, { key: e.target.value, label: e.target.value === "custom" ? initial(c).label || c.column.slice(0, 80) : "" })
                          }
                        >
                          <option value="">{copy.notUsed}</option>
                          {fields.map((f) => (
                            <option key={f.key} value={f.key} disabled={columns.some((o) => o !== c && pickOf(o).key === f.key)}>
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
                            disabled={busy}
                            placeholder={copy.customName}
                            aria-label={`${copy.customName}: ${c.column}`}
                            onChange={(e) => set(c.column, { key: "custom", label: e.target.value })}
                          />
                        ) : null}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted">{copy.mappingChangeHint}</p>
      {dropped.length ? <p className="source-note warn">{fillUi(t.dropWarning, { fields: dropped.map(nameOf).join(", ") })}</p> : null}
      {problem ? <p className="source-note warn">{problem}</p> : null}
      {message ? (
        <p className={message.ok ? "muted" : "client-source-error"} role="status">
          {message.text}
        </p>
      ) : null}
      {changed.length ? (
        <div className="source-actions">
          <button type="button" className="btn" disabled={busy || Boolean(problem)} aria-busy={busy} onClick={() => void save()}>
            {busy ? copy.saving : t.save}
          </button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setPicks({})}>
            {copy.cancel}
          </button>
        </div>
      ) : null}
    </details>
  );
}
