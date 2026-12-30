"use client";

import { useState, type FormEvent } from "react";
import type { ConnectorOption } from "@/lib/client-sources/connector-options";
import type { PublicClientSource } from "@/lib/client-sources/store";
import type { UiCopy, UiLang } from "@/lib/ui";

type Copy = UiCopy["clientSources"]["admin"];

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

/** The matching has its own section on the source page, so it is not edited here. */
function withoutMatching(config: unknown): string {
  const { columns: _columns, ...rest } = (config ?? {}) as Record<string, unknown>;
  return JSON.stringify(rest, null, 2);
}

/** Connect a CRM with credentials, or change one that is already connected. */
export function SourceForm({
  apiBase,
  copy: a,
  lang,
  connectors,
  existing,
  initialKind,
  onSaved,
  onCancel,
}: {
  /** `/api/client-sources` or `/api/admin/tenants/:id/client-sources` */
  apiBase: string;
  copy: Copy;
  lang: UiLang;
  connectors: ConnectorOption[];
  existing?: PublicClientSource;
  /** The type was already chosen on the screen before. */
  initialKind?: string;
  onSaved: (source: PublicClientSource) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState(existing?.kind ?? initialKind ?? connectors[0]?.kind ?? "");
  const connector = connectors.find((c) => c.kind === kind);
  const [label, setLabel] = useState(existing?.label ?? "");
  const [credentials, setCredentials] = useState<Record<string, string>>({});
  const [config, setConfig] = useState(existing ? withoutMatching(existing.config) : (connector?.defaultConfig ?? "{}"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  function pickKind(next: string) {
    setKind(next);
    setLabel("");
    setCredentials({});
    setConfig(connectors.find((c) => c.kind === next)?.defaultConfig ?? "{}");
    setError("");
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    let parsedConfig: unknown = {};
    try {
      parsedConfig = config.trim() ? JSON.parse(config) : {};
    } catch {
      setError(a.errors.bad_json);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(apiBase, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: existing?.id, kind, label, credentials, config: parsedConfig }),
      });
      const data = (await res.json().catch(() => ({}))) as { source?: PublicClientSource; error?: string; detail?: string };
      if (!res.ok || !data.source) {
        const text = a.errors[(data.error ?? "failed") as keyof Copy["errors"]] ?? a.errors.failed;
        setError(data.detail ? `${text} ${data.detail}` : text);
        return;
      }
      onSaved(data.source);
    } catch {
      setError(a.errors.failed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="card stack" onSubmit={(e) => void save(e)}>
      <h2>{existing ? `${a.edit} · ${existing.label || existing.kindLabel[lang]}` : a.connect}</h2>
      {initialKind ? null : (
        <label>
          {a.kind}
          <select value={kind} onChange={(e) => pickKind(e.target.value)} disabled={Boolean(existing)}>
            {connectors.map((c) => (
              <option key={c.kind} value={c.kind}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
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
      {error ? <p className="client-source-error">{error}</p> : null}
      <div className="field-form-actions">
        <button type="submit" className="btn" disabled={saving || !connector} aria-busy={saving}>
          {saving ? a.saving : a.save}
        </button>
        <button type="button" className="btn-ghost" disabled={saving} onClick={onCancel}>
          {a.cancel}
        </button>
      </div>
    </form>
  );
}
