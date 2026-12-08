"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/PageHeader";
import { absTime } from "@/components/crm/format";
import type { PublicClientSource } from "@/lib/client-sources/store";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

type Copy = UiCopy["clientSources"];

export type ConnectorOption = {
  kind: string;
  label: string;
  credentialFields: { key: string; label: string; secret: boolean }[];
  defaultConfig: string;
};

type TestResult =
  | { ok: true; counts: { synced: number; noPhone: number; invalidPhone: number; skipped: number }; fieldKeys: string[]; morePages: boolean }
  | { ok: false; error: string };

const STAT_KEYS = ["synced", "created", "updated", "skipped", "outOfScope", "noPhone", "invalidPhone", "duplicatePhone", "linkedLeads"] as const;

function readFlag(config: string, key: string, fallback: boolean): boolean {
  try {
    const parsed = JSON.parse(config) as Record<string, unknown>;
    return typeof parsed[key] === "boolean" ? parsed[key] : fallback;
  } catch {
    return fallback;
  }
}

function writeFlag(config: string, key: string, value: boolean): string {
  let parsed: Record<string, unknown> = {};
  try {
    const current = JSON.parse(config) as unknown;
    if (current && typeof current === "object" && !Array.isArray(current)) parsed = { ...(current as Record<string, unknown>) };
  } catch {
    parsed = {};
  }
  parsed[key] = value;
  return JSON.stringify(parsed, null, 2);
}

export function AdminClientSources({
  apiBase,
  copy,
  lang,
  connectors,
  initial,
  title,
  blurb,
  headerExtra,
}: {
  /** `/api/client-sources` or `/api/admin/tenants/:id/client-sources` */
  apiBase: string;
  copy: Copy;
  lang: UiLang;
  connectors: ConnectorOption[];
  initial: PublicClientSource[];
  title: string;
  blurb: string;
  /** e.g. back link above the list on the admin tenant screen. */
  headerExtra?: ReactNode;
}) {
  const a = copy.admin;
  const [sources, setSources] = useState(initial);
  const [editId, setEditId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState(connectors[0]?.kind ?? "");
  const connector = connectors.find((c) => c.kind === kind);
  const existing = editId ? sources.find((s) => s.id === editId) : undefined;
  const [label, setLabel] = useState("");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [config, setConfig] = useState(connector?.defaultConfig ?? "{}");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});

  function openCreate() {
    const next = connectors[0]?.kind ?? "";
    const conn = connectors.find((c) => c.kind === next);
    setEditId(null);
    setKind(next);
    setLabel("");
    setCredentials({});
    setConfig(conn?.defaultConfig ?? "{}");
    setMessage(null);
    setEditing(true);
  }

  function openEdit(source: PublicClientSource) {
    setEditId(source.id);
    setKind(source.kind);
    setLabel(source.label);
    setCredentials({});
    setConfig(JSON.stringify(source.config, null, 2));
    setMessage(null);
    setEditing(true);
  }

  function closeForm() {
    setEditing(false);
    setEditId(null);
    setMessage(null);
  }

  function pickKind(next: string) {
    if (editId) return;
    const conn = connectors.find((c) => c.kind === next);
    setKind(next);
    setLabel("");
    setCredentials({});
    setConfig(conn?.defaultConfig ?? "{}");
    setMessage(null);
  }

  async function refresh() {
    const res = await fetch(apiBase);
    const data = (await res.json().catch(() => ({}))) as { sources?: PublicClientSource[] };
    if (data.sources) setSources(data.sources);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    let parsedConfig: unknown = {};
    try {
      parsedConfig = config.trim() ? JSON.parse(config) : {};
    } catch {
      setMessage({ ok: false, text: a.errors.bad_json });
      return;
    }
    setBusy("save");
    setMessage(null);
    try {
      const res = await fetch(apiBase, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: editId ?? undefined, kind, label, credentials, config: parsedConfig }),
      });
      const data = (await res.json().catch(() => ({}))) as { source?: PublicClientSource; error?: string; detail?: string };
      if (!res.ok || !data.source) {
        const key = (data.error ?? "failed") as keyof Copy["admin"]["errors"];
        const text = a.errors[key] ?? a.errors.failed;
        setMessage({ ok: false, text: data.detail ? `${text} ${data.detail}` : text });
        return;
      }
      setCredentials({});
      setMessage({ ok: true, text: a.saved });
      closeForm();
      await refresh();
    } catch {
      setMessage({ ok: false, text: a.errors.failed });
    } finally {
      setBusy(null);
    }
  }

  async function runTest(sourceId: string) {
    setBusy(`test:${sourceId}`);
    try {
      const res = await fetch(`${apiBase}/${encodeURIComponent(sourceId)}/test`, { method: "POST" });
      const data = (await res.json().catch(() => ({ ok: false, error: a.errors.failed }))) as TestResult;
      setTests((t) => ({ ...t, [sourceId]: data }));
    } finally {
      setBusy(null);
    }
  }

  async function runSync(sourceId: string) {
    setBusy(`sync:${sourceId}`);
    setMessage(null);
    try {
      const res = await fetch(`${apiBase}/${encodeURIComponent(sourceId)}/sync`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { queued?: boolean; error?: string };
      if (!res.ok) setMessage({ ok: false, text: data.error ?? a.errors.failed });
      else setMessage({ ok: true, text: data.queued ? a.syncQueued : a.syncDone });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function removeSource(source: PublicClientSource) {
    const name = source.label || source.kindLabel[lang];
    if (!window.confirm(fillUi(a.removeConfirm, { name }))) return;
    setBusy(`remove:${source.id}`);
    setMessage(null);
    try {
      const res = await fetch(`${apiBase}/${encodeURIComponent(source.id)}`, { method: "DELETE" });
      if (!res.ok) {
        setMessage({ ok: false, text: a.errors.failed });
        return;
      }
      setTests((t) => {
        const next = { ...t };
        delete next[source.id];
        return next;
      });
      if (editId === source.id) closeForm();
      setMessage({ ok: true, text: a.removed });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title={title}
        blurb={blurb}
        actions={
          !editing ? (
            <button type="button" className="btn" disabled={busy !== null || !connectors.length} onClick={openCreate}>
              {a.connect}
            </button>
          ) : null
        }
      />
      {headerExtra}

      {message && !editing ? <p className={message.ok ? "muted" : "client-source-error"}>{message.text}</p> : null}

      {editing ? (
        <form className="card stack" onSubmit={(e) => void save(e)}>
          <h2>{existing ? `${a.edit} · ${existing.label || existing.kindLabel[lang]}` : a.connect}</h2>
          <label>
            {a.kind}
            <select value={kind} onChange={(e) => pickKind(e.target.value)} disabled={Boolean(editId)}>
              {connectors.map((c) => (
                <option key={c.kind} value={c.kind}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            {a.label}
            <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
          </label>
          <p className="muted">{a.labelHint}</p>
          <fieldset>
            <legend>{a.credentials}</legend>
            {connector?.credentialFields.map((f) => (
              <label key={f.key}>
                {f.label}
                <input
                  type={f.secret ? "password" : "text"}
                  autoComplete="off"
                  dir="ltr"
                  value={credentials[f.key] ?? ""}
                  required={!existing || !existing.hasCredentials}
                  onChange={(e) => setCredentials((c) => ({ ...c, [f.key]: e.target.value }))}
                />
              </label>
            ))}
            {existing?.hasCredentials ? <p className="muted">{a.keepCredentials}</p> : null}
          </fieldset>
          <label className="chip-toggle">
            <input
              type="checkbox"
              checked={readFlag(config, "storeRaw", true)}
              onChange={(e) => setConfig(writeFlag(config, "storeRaw", e.target.checked))}
            />
            {a.storeRaw}
          </label>
          <label className="chip-toggle">
            <input
              type="checkbox"
              checked={readFlag(config, "freezeAfterFirstSync", kind === "smartnpv")}
              onChange={(e) => setConfig(writeFlag(config, "freezeAfterFirstSync", e.target.checked))}
            />
            {a.freezeAfterFirstSync}
          </label>
          <label>
            {a.config}
            <textarea rows={12} dir="ltr" className="mono" value={config} onChange={(e) => setConfig(e.target.value)} />
          </label>
          <p className="muted">{a.configHint}</p>
          {message ? <p className={message.ok ? "muted" : "client-source-error"}>{message.text}</p> : null}
          <div className="field-form-actions">
            <button type="submit" className="btn" disabled={busy !== null || !connector} aria-busy={busy === "save"}>
              {busy === "save" ? a.saving : a.save}
            </button>
            <button type="button" className="btn-ghost" disabled={busy !== null} onClick={closeForm}>
              {a.cancel}
            </button>
          </div>
        </form>
      ) : null}

      {!editing && sources.length === 0 ? (
        <div className="empty-state">
          <p>{a.empty}</p>
          <button type="button" className="btn" disabled={busy !== null || !connectors.length} onClick={openCreate}>
            {a.connect}
          </button>
        </div>
      ) : null}

      {!editing && sources.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{a.colName}</th>
                <th>{a.kind}</th>
                <th>{a.status}</th>
                <th>{a.contacts}</th>
                <th>{a.lastSync}</th>
                <th>{a.edit}</th>
              </tr>
            </thead>
            <tbody>
              {sources.map((s) => {
                const test = tests[s.id];
                return (
                  <tr key={s.id}>
                    <td>
                      <strong>{s.label || s.kindLabel[lang]}</strong>
                      {STAT_KEYS.filter((k) => s.lastSyncStats[k] != null).length ? (
                        <div className="muted">
                          {STAT_KEYS.filter((k) => s.lastSyncStats[k] != null)
                            .map((k) => `${copy.stats[k]} ${s.lastSyncStats[k]}`)
                            .join(" · ")}
                        </div>
                      ) : null}
                      {s.lastError ? (
                        <div className="client-source-error" dir="ltr">
                          {s.lastError}
                        </div>
                      ) : null}
                      {test ? (
                        test.ok ? (
                          <p className="muted">
                            {fillUi(a.testOk, { n: test.counts.synced })} {test.morePages ? a.testMore : ""}
                          </p>
                        ) : (
                          <p className="client-source-error" dir="ltr">
                            {test.error}
                          </p>
                        )
                      ) : null}
                      {s.sampleContacts.length ? (
                        <div className="client-source-sample">
                          <p className="muted campaign-hint">{a.sampleTitle}</p>
                          <ul className="campaign-issues">
                            {s.sampleContacts.map((c) => {
                              const phoneLabel =
                                c.phoneStatus === "ok" ? a.phoneOk : c.phoneStatus === "missing" ? a.phoneMissing : a.phoneBad;
                              return (
                                <li key={c.id}>
                                  {c.name || "—"}
                                  <span className="muted" dir="ltr">
                                    {" "}
                                    · {c.phone || "—"}
                                  </span>
                                  {c.phoneStatus !== "ok" ? (
                                    <span className="client-source-error"> · {phoneLabel}</span>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                          {s.contactCount > s.sampleContacts.length ? (
                            <p className="muted">{fillUi(a.sampleMore, { n: s.contactCount - s.sampleContacts.length })}</p>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td>{s.kindLabel[lang]}</td>
                    <td>
                      <span className={`badge${s.status === "error" ? " badge-warn" : ""}`}>
                        {copy.statuses[s.status as keyof Copy["statuses"]] ?? s.status}
                      </span>
                    </td>
                    <td>{s.contactCount}</td>
                    <td className="muted">{s.lastSyncAt ? absTime(s.lastSyncAt, lang) : a.never}</td>
                    <td className="table-actions">
                      <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => openEdit(s)}>
                        {a.edit}
                      </button>
                      <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => void runTest(s.id)}>
                        {busy === `test:${s.id}` ? a.testing : a.test}
                      </button>
                      <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => void runSync(s.id)}>
                        {busy === `sync:${s.id}` ? a.syncing : a.syncNow}
                      </button>
                      <button type="button" className="btn-ghost" disabled={busy !== null} onClick={() => void removeSource(s)}>
                        {busy === `remove:${s.id}` ? a.removing : a.remove}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}
