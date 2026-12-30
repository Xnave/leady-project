"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { CsvColumn } from "@/lib/client-sources/csv";
import { fillUi, type UiCopy } from "@/lib/ui";
import type { FieldOption } from "./CsvWizard";
import { FieldPick, pickProblem, saveColumns, type Pick } from "./FieldPick";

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
  const changed = columns.filter((c) => {
    const [was, now] = [initial(c), pickOf(c)];
    return was.key !== now.key || was.label !== now.label.trim();
  });
  const dropped = columns.filter((c) => !pickOf(c).key);
  const problem = pickProblem(columns.map(pickOf), copy.errors);
  const taken = new Set(columns.map((c) => pickOf(c).key));

  async function save() {
    setBusy(true);
    setMessage(null);
    const body = columns.flatMap((c) => {
      const p = pickOf(c);
      return p.key ? [{ column: c.column, key: p.key, label: p.key === "custom" ? p.label.trim() : "" }] : [];
    });
    const failed = await saveColumns(copy, sourceId, body, fillUi);
    setBusy(false);
    setMessage({ ok: !failed, text: failed || t.saved });
    if (failed) return;
    setPicks({});
    router.refresh();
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
            {columns.map((c) => (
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
                    <FieldPick
                      copy={copy}
                      column={c.column}
                      pick={pickOf(c)}
                      fields={fields}
                      taken={taken}
                      customLabel={initial(c).label || c.column.slice(0, 80)}
                      disabled={busy}
                      onChange={(pick) => {
                        setMessage(null);
                        setPicks((all) => ({ ...all, [c.column]: pick }));
                      }}
                    />
                  )}
                </td>
              </tr>
            ))}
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
