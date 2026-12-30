"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { Icon } from "@/components/crm/Icon";
import type { CsvPreview } from "@/lib/client-sources/csv-store";
import type { Decisions } from "@/lib/client-sources/owner-changes";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { ReviewList, withDefaults } from "./ReviewList";

type Copy = UiCopy["clientSources"]["screens"];
export type FieldOption = { key: string; label: string };
type Pick = { key: string; label: string };
type Mapping = Record<string, Pick>;

const MAX_BYTES = 4 * 1024 * 1024;
const DELTA_KEYS = ["created", "updated", "unchanged", "kept", "missing"] as const;
const PROBLEM_KEYS = ["duplicate", "missing_phone", "invalid_phone", "missing_identity"] as const;

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/** File, column matching, review. Creates a CSV source, or adds a version to `source`. */
export function CsvWizard({
  copy: t,
  lang,
  fields,
  source,
  onCancel,
}: {
  copy: Copy;
  lang: UiLang;
  /** Standard fields, phone and name included. */
  fields: FieldOption[];
  /** Existing source: its identity is fixed, and the wizard starts from its saved mapping. */
  source?: { id: string; identity: Pick };
  onCancel: () => void;
}) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<File | null>(null);
  const [table, setTable] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [identity, setIdentity] = useState("");
  const [name, setName] = useState("");
  const [updateExisting, setUpdateExisting] = useState(true);
  const [review, setReview] = useState<CsvPreview | null>(null);
  const [answers, setAnswers] = useState<Decisions>({ fields: {}, readd: {} });
  const [busy, setBusy] = useState<"read" | "check" | "save" | null>(null);
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);
  const request = useRef(0);

  const standard = new Set(fields.map((f) => f.key));
  const errorText = (code?: string) => t.errors[code as keyof Copy["errors"]] ?? t.errors.failed;
  const used = Object.entries(mapping).filter(([, p]) => p.key);
  const fieldName = (p: Pick) => (p.key === "custom" ? p.label.trim() : (fields.find((f) => f.key === p.key)?.label ?? p.key));
  const isIdentity = (p: Pick) =>
    source ? p.key === source.identity.key && (p.key !== "custom" || norm(p.label) === norm(source.identity.label)) : false;
  const identityColumn = source ? used.find(([, p]) => isIdentity(p))?.[0] : used.some(([c]) => c === identity) ? identity : used.find(([, p]) => p.key === "phone")?.[0];

  function mappingError(): string {
    const keys = used.map(([, p]) => (p.key === "custom" ? `custom:${norm(p.label)}` : p.key));
    if (!keys.includes("phone")) return t.errors.phone_required;
    if (!keys.includes("name")) return t.errors.name_required;
    if (keys.includes("custom:")) return t.errors.bad_custom_field;
    if (new Set(keys).size !== keys.length) return t.errors.duplicate_field;
    if (!identityColumn) return source ? t.errors.identity_locked : t.errors.identity_not_mapped;
    return "";
  }

  function form(chosen: File, withMapping: boolean, update: boolean): FormData {
    const body = new FormData();
    body.set("file", chosen);
    if (source) body.set("sourceId", source.id);
    body.set("updateExisting", String(update));
    if (withMapping) {
      const columns = used.map(([column, p]) => ({ column, key: p.key, label: p.key === "custom" ? p.label.trim() : "" }));
      body.set("config", JSON.stringify({ columns, identity: `column:${identityColumn}` }));
    }
    return body;
  }

  async function preview(body: FormData): Promise<CsvPreview | null> {
    const mine = ++request.current;
    const res = await fetch("/api/client-sources/csv/preview", { method: "POST", body }).catch(() => null);
    const data = res ? ((await res.json().catch(() => ({ error: "failed" }))) as CsvPreview | { error: string }) : { error: "failed" };
    // A newer file or setting was chosen while this one was being checked.
    if (mine !== request.current) return null;
    setBusy(null);
    if ("error" in data) {
      setError(errorText(data.error));
      return null;
    }
    return data;
  }

  async function readFile(chosen: File | undefined) {
    if (!chosen) return;
    setError("");
    setTable(null);
    setReview(null);
    setFile(chosen);
    if (chosen.size > MAX_BYTES) {
      setError(t.errors.too_large);
      return;
    }
    setBusy("read");
    const data = await preview(form(chosen, false, true));
    if (!data) return;
    const picks = new Map(data.columns.map((c) => [c.column, standard.has(c.key) ? { key: c.key, label: "" } : { key: "custom", label: c.label }]));
    setMapping(Object.fromEntries(data.headers.map((h) => [h, picks.get(h) ?? { key: "", label: "" }])));
    setIdentity(data.columns.find((c) => c.key === data.identity)?.column ?? "");
    if (!name) setName(chosen.name.replace(/\.[^.]+$/, "").slice(0, 80));
    setTable(data);
  }

  async function check(update: boolean) {
    if (!file) return;
    setError("");
    setBusy("check");
    const data = await preview(form(file, true, update));
    if (!data) return;
    if (!data.delta) {
      setError(errorText(data.mappingErrors[0] ?? "missing_columns"));
      return;
    }
    setReview(data);
    setStep(2);
  }

  async function save() {
    if (!file) return;
    setError("");
    setBusy("save");
    const body = form(file, true, updateExisting);
    if (!source) body.set("label", name);
    else if (review) body.set("decisions", JSON.stringify(withDefaults(answers, review)));
    const res = await fetch("/api/client-sources/csv", { method: "POST", body }).catch(() => null);
    const data = ((await res?.json().catch(() => null)) ?? {}) as { sourceId?: string; error?: string };
    // Once a source id comes back the file is stored, so its page shows the rest, a failed start included.
    if (data.sourceId) {
      router.push(`/client-sources/${encodeURIComponent(data.sourceId)}`);
      router.refresh();
      return;
    }
    setBusy(null);
    setError(errorText(data.error));
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (busy !== "save") void readFile(e.dataTransfer.files[0]);
  }

  const steps = [t.steps.file, t.steps.mapping, t.steps.review];
  const problem = step === 1 ? mappingError() : "";
  const delta = review?.delta;
  const nothing = Boolean(
    source && delta && !delta.created && !delta.updated && !review.conflicts.length && !review.removed.some((r) => answers.readd[r.externalId]),
  );

  return (
    <section className="card source-wizard">
      <ol className="source-steps">
        {steps.map((label, i) => (
          <li key={label} className={i < step ? "done" : i === step ? "current" : ""} aria-current={i === step ? "step" : undefined}>
            <span>{i + 1}</span>
            {label}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <>
          <label
            className={`source-drop${dragging ? " dragging" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
          >
            <Icon name="file" />
            <span>
              <strong dir="auto">{file ? file.name : t.dropTitle}</strong>
              <small className="muted">
                {busy === "read"
                  ? t.reading
                  : table
                    ? fillUi(t.fileFacts, { rows: table.rowCount.toLocaleString(lang), columns: table.headers.length })
                    : t.dropHint}
              </small>
            </span>
            {file ? <span className="source-drop-change">{t.changeFile}</span> : null}
            <input
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(e) => {
                void readFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          {table ? (
            <div>
              <p className="muted">{t.previewTitle}</p>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      {table.headers.map((h) => (
                        <th key={h} dir="auto">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.sample.slice(0, 3).map((row, i) => (
                      <tr key={i}>
                        {row.map((cell, j) => (
                          <td key={j}>
                            <bdi className="source-cell">{cell || "-"}</bdi>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {step === 1 && table ? (
        <>
          <p className="muted">{t.mappingHint}</p>
          {table.missingColumns.length ? (
            <p className="source-note warn">{fillUi(t.missingColumns, { columns: table.missingColumns.join(", ") })}</p>
          ) : null}
          <div className="table-wrap">
            <table className="source-mapping">
              <thead>
                <tr>
                  <th>{t.colColumn}</th>
                  <th>{t.colExample}</th>
                  <th>{t.colField}</th>
                </tr>
              </thead>
              <tbody>
                {table.headers.map((h, i) => {
                  const pick = mapping[h] ?? { key: "", label: "" };
                  const set = (next: Pick) => setMapping((m) => ({ ...m, [h]: next }));
                  return (
                    <tr key={h}>
                      <td>
                        <bdi>{h}</bdi>
                      </td>
                      <td className="muted">
                        <bdi className="source-cell">{table.sample.map((r) => r[i]).find((v) => v?.trim()) ?? "-"}</bdi>
                      </td>
                      <td>
                        <div className="source-field-pick">
                          <select
                            value={pick.key}
                            aria-label={`${t.colField}: ${h}`}
                            onChange={(e) => set({ key: e.target.value, label: e.target.value === "custom" ? pick.label || h.slice(0, 80) : "" })}
                          >
                            <option value="">{t.notUsed}</option>
                            {fields.map((f) => (
                              <option key={f.key} value={f.key} disabled={used.some(([c, p]) => c !== h && p.key === f.key)}>
                                {f.label}
                              </option>
                            ))}
                            <option value="custom">{t.customField}</option>
                          </select>
                          {pick.key === "custom" ? (
                            <input
                              value={pick.label}
                              maxLength={80}
                              dir="auto"
                              placeholder={t.customName}
                              aria-label={`${t.customName}: ${h}`}
                              onChange={(e) => set({ key: "custom", label: e.target.value })}
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {source ? (
            <p className="muted">{fillUi(t.identityFixed, { field: fieldName(source.identity) })}</p>
          ) : (
            <label>
              {t.identity}
              <select value={identityColumn ?? ""} onChange={(e) => setIdentity(e.target.value)} disabled={!used.length}>
                {used.map(([column, p]) => (
                  <option key={column} value={column}>
                    {fieldName(p) || column}
                  </option>
                ))}
              </select>
              <small className="muted">{t.identityHint}</small>
            </label>
          )}
          {problem ? <p className="source-note warn">{problem}</p> : null}
        </>
      ) : null}

      {step === 2 && review && delta ? (
        <>
          {source ? (
            <label className="source-check">
              <input
                type="checkbox"
                checked={updateExisting}
                disabled={busy !== null}
                onChange={(e) => {
                  setUpdateExisting(e.target.checked);
                  void check(e.target.checked);
                }}
              />
              <span>
                {t.updateExisting}
                <small className="muted">{t.updateExistingHint}</small>
              </span>
            </label>
          ) : (
            <label>
              {t.name}
              <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
              <small className="muted">{t.nameHint}</small>
            </label>
          )}
          <dl className="source-stats" aria-busy={busy === "check"}>
            {DELTA_KEYS.filter((k) => k === "created" || delta[k]).map((k) => (
              <div key={k}>
                <dt>{t.delta[k]}</dt>
                <dd>{delta[k].toLocaleString(lang)}</dd>
              </div>
            ))}
            {PROBLEM_KEYS.filter((k) => review.problems?.[k]).map((k) => (
              <div key={k} className="warn">
                <dt>{t.delta[k]}</dt>
                <dd>{review.problems![k].toLocaleString(lang)}</dd>
              </div>
            ))}
          </dl>
          {review.examples.length ? (
            <details>
              <summary>{t.skippedRows}</summary>
              <ul className="campaign-issues">
                {review.examples.map((x) => (
                  <li key={x.row}>{fillUi(t.skippedRow, { n: x.row + 1, problem: t.problems[x.problem] })}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <ReviewList copy={t.review} lang={lang} items={review} answers={answers} disabled={busy !== null} onChange={setAnswers} />
          {nothing ? <p className="source-note">{t.nothingToSave}</p> : source ? <p className="source-note">{t.campaignNote}</p> : null}
        </>
      ) : null}

      {error ? (
        <p className="client-source-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="source-wizard-actions">
        <button
          type="button"
          className="btn-ghost"
          disabled={busy === "save"}
          onClick={() => {
            setError("");
            if (step === 0) onCancel();
            else setStep(step - 1);
          }}
        >
          {step === 0 ? t.cancel : t.previous}
        </button>
        {step === 0 ? (
          <button type="button" className="btn" disabled={!table || busy !== null} onClick={() => setStep(1)}>
            {t.next}
          </button>
        ) : step === 1 ? (
          <button type="button" className="btn" disabled={Boolean(problem) || busy !== null} aria-busy={busy === "check"} onClick={() => void check(updateExisting)}>
            {busy === "check" ? t.checking : t.next}
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={busy !== null || nothing || (!source && !name.trim())}
            aria-busy={busy === "save"}
            onClick={() => void save()}
          >
            {busy === "save" ? t.saving : source ? t.saveVersion : t.saveNew}
          </button>
        )}
      </div>
    </section>
  );
}
