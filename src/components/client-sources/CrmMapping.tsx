"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CrmField } from "@/lib/client-sources/crm-columns";
import type { ClientFieldType } from "@/lib/client-sources/types";
import { fillUi, type UiCopy } from "@/lib/ui";
import type { FieldOption } from "./CsvWizard";
import { FieldPick, pickProblem, saveColumns, type Pick } from "./FieldPick";

/** A matched field as the screen edits it: `key` is a standard field or "custom". */
export type MatchedColumn = Pick & { column: string; type: ClientFieldType };
type Row = Pick & { type: ClientFieldType };
type Loaded = { fields: CrmField[]; clients: number };

const SEARCH_FROM = 15;
const TYPES = ["text", "date", "number"] as const;

/** Which of the CRM's fields are used, and as what. The list comes from the clients themselves. */
export function CrmMapping({
  copy,
  sourceId,
  columns,
  fields,
  builtIn,
  knownNames,
  startOpen,
}: {
  copy: UiCopy["clientSources"]["screens"];
  sourceId: string;
  /** What is matched now. */
  columns: MatchedColumn[];
  /** Standard fields, without phone and name. */
  fields: FieldOption[];
  /** Fields that always fill the name and the phone. */
  builtIn: { columns: string[]; label: string }[];
  /** Readable names of fields the connector knows. */
  knownNames: Record<string, string>;
  startOpen: boolean;
}) {
  const router = useRouter();
  const t = copy.mapping;
  const c = copy.crmMapping;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(false);
  const [edits, setEdits] = useState<Record<string, Row>>({});
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const asked = useRef(false);

  async function load(live: boolean) {
    asked.current = true;
    setLoading(true);
    if (live) setMessage(null);
    const res = await fetch(`/api/client-sources/${encodeURIComponent(sourceId)}/fields`, { method: live ? "POST" : "GET" }).catch(() => null);
    const out = (await res?.json().catch(() => null)) as (Loaded & { detail?: string }) | null;
    setLoading(false);
    if (res?.ok && out) setLoaded(out);
    else setMessage({ ok: false, text: fillUi(c.loadFailed, { detail: out?.detail ?? "" }).trim() });
  }

  useEffect(() => {
    if (startOpen && !asked.current) void load(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page opens on this section
  }, [startOpen]);

  const saved = new Map(columns.map((m) => [m.column, m]));
  const found = new Map((loaded?.fields ?? []).map((f) => [f.column, f]));
  // A matched field that no client has right now still has to be visible.
  const all: CrmField[] = [
    ...columns.map((m) => found.get(m.column) ?? { column: m.column, type: m.type, sensitive: false, filled: 0, samples: [] }),
    // Fields nobody has a value in go last.
    ...(loaded?.fields ?? []).filter((f) => !saved.has(f.column)).sort((a, b) => Number(!a.filled) - Number(!b.filled)),
  ];
  const before = (f: CrmField): Row => saved.get(f.column) ?? { key: "", label: "", type: f.type };
  const now = (f: CrmField): Row => edits[f.column] ?? before(f);
  const changed = all.filter((f) => {
    const [was, is] = [before(f), now(f)];
    return was.key !== is.key || was.label !== is.label.trim() || (is.key !== "" && was.type !== is.type);
  });
  const nameOf = (m: MatchedColumn) => m.label || fields.find((f) => f.key === m.key)?.label || m.column;
  // A field the connector knows is stored anyway, so only the others lose their values.
  const dropped = columns.filter((m) => edits[m.column]?.key === "" && !knownNames[m.column]);
  const picks = all.map(now);
  const problem = pickProblem(picks, copy.errors);
  const taken = new Set(picks.map((p) => p.key));

  const wanted = query.trim().toLowerCase();
  const shown = all.filter((f) => !wanted || `${f.column} ${knownNames[f.column] ?? ""} ${now(f).label}`.toLowerCase().includes(wanted));
  const usual = shown.filter((f) => !f.sensitive || saved.has(f.column));
  const sensitive = shown.filter((f) => f.sensitive && !saved.has(f.column));

  function set(f: CrmField, patch: Partial<Row>) {
    setMessage(null);
    setEdits((e) => ({ ...e, [f.column]: { ...now(f), ...patch } }));
  }

  async function save() {
    setBusy(true);
    setMessage(null);
    const body = all.flatMap((f) => {
      const p = now(f);
      return p.key ? [{ column: f.column, key: p.key, label: p.key === "custom" ? p.label.trim() : "", type: p.type }] : [];
    });
    const failed = await saveColumns(copy, sourceId, body, fillUi);
    setBusy(false);
    setMessage({ ok: !failed, text: failed || c.saved });
    if (failed) return;
    setEdits({});
    router.refresh();
  }

  const table = (rows: CrmField[], locked: boolean) => (
    <div className="table-wrap">
      <table className="source-mapping crm">
        <thead>
          <tr>
            <th>{c.colColumn}</th>
            <th>{c.colSamples}</th>
            <th>{c.colFilled}</th>
            <th>{copy.colField}</th>
            <th>{c.colType}</th>
          </tr>
        </thead>
        <tbody>
          {locked
            ? builtIn.map((b) => (
                <tr key={b.label}>
                  <td>
                    <bdi dir="ltr">{b.columns.join(" + ")}</bdi>
                  </td>
                  <td />
                  <td />
                  <td colSpan={2}>
                    {b.label} <span className="muted">· {t.locked}</span>
                  </td>
                </tr>
              ))
            : null}
          {rows.map((f) => {
            const row = now(f);
            return (
              <tr key={f.column}>
                <td>
                  <bdi dir="auto">{f.column}</bdi>
                  {knownNames[f.column] ? <small className="muted"> · {knownNames[f.column]}</small> : null}
                </td>
                <td>
                  {f.sensitive ? (
                    <span className="muted">{c.hidden}</span>
                  ) : (
                    <span className="source-cell" title={f.samples.join(" · ")}>
                      {f.samples.map((s, i) => (
                        <span key={s}>
                          {i ? " · " : ""}
                          <bdi>{s}</bdi>
                        </span>
                      ))}
                    </span>
                  )}
                </td>
                <td className="muted">{loaded ? fillUi(c.filledOf, { n: f.filled, total: loaded.clients }) : ""}</td>
                <td>
                  <FieldPick
                    copy={copy}
                    column={f.column}
                    pick={row}
                    fields={fields}
                    taken={taken}
                    customLabel={saved.get(f.column)?.label || knownNames[f.column] || f.column.slice(0, 80)}
                    disabled={busy}
                    onChange={(pick) => set(f, pick)}
                  />
                </td>
                <td>
                  {row.key !== "custom" ? null : row.type === "flag" ? (
                    c.types.flag
                  ) : (
                    <select value={row.type} disabled={busy} aria-label={`${c.colType}: ${f.column}`} onChange={(e) => set(f, { type: e.target.value as ClientFieldType })}>
                      {TYPES.map((type) => (
                        <option key={type} value={type}>
                          {c.types[type]}
                        </option>
                      ))}
                    </select>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <details
      id="mapping"
      className="card source-fold"
      open={startOpen || undefined}
      onToggle={(e) => {
        // The sensitive group inside opens and closes too.
        if (e.target === e.currentTarget && e.currentTarget.open && !asked.current) void load(false);
      }}
    >
      <summary>
        <h2>{copy.mappingTitle}</h2>
        <span className="muted">{fillUi(copy.mappedFields, { n: columns.length })}</span>
      </summary>
      <p className="muted">{c.intro}</p>
      <div className="source-actions crm-fields-bar">
        <button type="button" className="btn-secondary" disabled={loading || busy} aria-busy={loading} onClick={() => void load(true)}>
          {loading ? c.loading : c.load}
        </button>
        {all.length > SEARCH_FROM ? <input type="search" value={query} placeholder={c.search} aria-label={c.search} onChange={(e) => setQuery(e.target.value)} /> : null}
      </div>
      <p className="muted">{c.loadHint}</p>
      {table(usual, !wanted)}
      {loaded && !loaded.fields.length ? <p className="muted">{c.empty}</p> : null}
      {sensitive.length ? (
        <details className="crm-sensitive" open={wanted ? true : undefined}>
          <summary>{fillUi(c.sensitive, { n: sensitive.length })}</summary>
          <p className="muted">{c.sensitiveHint}</p>
          {table(sensitive, false)}
        </details>
      ) : null}
      {dropped.length ? <p className="source-note warn">{fillUi(c.dropWarning, { fields: dropped.map(nameOf).join(", ") })}</p> : null}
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
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setEdits({})}>
            {copy.cancel}
          </button>
        </div>
      ) : null}
    </details>
  );
}
