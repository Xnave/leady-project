"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Icon } from "@/components/crm/Icon";
import { Sheet } from "@/components/Sheet";
import type { ClientFilters, ClientRow, ClientStatus } from "@/lib/client-sources/clients-table";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

type Copy = UiCopy["clientSources"]["screens"];
export type ClientColumn = { key: string; label: string; flag: boolean };
type Errors = Copy["clients"]["errors"];

const SEARCH_DELAY_MS = 350;
const LONG_TEXT = 60;

/** Same as `clientsQuery` on the server, kept here so this file does not pull in the database. */
function queryOf(filters: ClientFilters, over: Partial<ClientFilters>): string {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...filters, page: 1, ...over })) {
    if (value && !(key === "page" && value === 1)) out.set(key, String(value));
  }
  const text = out.toString();
  return text ? `?${text}` : "";
}

async function patchClient(base: string, id: string, body: unknown): Promise<keyof Errors | null> {
  const res = await fetch(`${base}/clients/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (res?.ok) return null;
  const data = (await res?.json().catch(() => null)) as { error?: keyof Errors } | null;
  return data?.error ?? "failed";
}

function EditClient({
  copy,
  base,
  row,
  columns,
  editable,
  onClose,
  onSaved,
}: {
  copy: Copy;
  base: string;
  row: ClientRow;
  columns: ClientColumn[];
  editable: Set<string>;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = copy.clients;
  const start: Record<string, string> = { ...row.values, name: row.name, phone: row.phone };
  const [values, setValues] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputs = [
    { key: "name", label: t.nameLabel },
    { key: "phone", label: t.phoneLabel },
    ...columns.filter((c) => !c.flag),
  ].filter((c) => editable.has(c.key) || c.key === "name" || c.key === "phone");
  const changed = inputs.filter((c) => values[c.key].trim() !== start[c.key].trim());

  async function save(e: FormEvent) {
    e.preventDefault();
    const { name, phone, ...fields } = Object.fromEntries(changed.map((c) => [c.key, values[c.key].trim()]));
    setBusy(true);
    setError("");
    const failed = await patchClient(base, row.id, { name, phone, fields });
    setBusy(false);
    if (failed) setError(t.errors[failed] ?? t.errors.failed);
    else onSaved();
  }

  return (
    <Sheet
      id="source-client-edit"
      title={fillUi(t.editTitle, { name: row.name || row.phone || t.noName })}
      closeLabel={copy.cancel}
      onClose={onClose}
      foot={
        <button type="submit" form="source-client-form" className="btn" disabled={busy || !changed.length} aria-busy={busy}>
          {busy ? copy.saving : t.save}
        </button>
      }
    >
      <p className="muted cl-sheet-hint">{t.editHint}</p>
      <form id="source-client-form" className="source-client-form" onSubmit={(e) => void save(e)}>
        {inputs.map((c) => {
          const locked = !editable.has(c.key);
          const props = {
            value: values[c.key],
            disabled: locked || busy,
            dir: c.key === "phone" ? "ltr" : "auto",
            onChange: (e: { target: { value: string } }) => setValues((v) => ({ ...v, [c.key]: e.target.value })),
          };
          return (
            <label key={c.key}>
              {c.label}
              {start[c.key].length > LONG_TEXT || c.key === "notes" ? (
                <textarea rows={3} maxLength={2000} {...props} />
              ) : (
                <input type={c.key === "phone" ? "tel" : "text"} maxLength={c.key === "name" ? 200 : c.key === "phone" ? 40 : 2000} {...props} />
              )}
              {locked ? <small className="muted">{t.identityLocked}</small> : row.edited.includes(c.key) ? <small className="muted">{t.edited}</small> : null}
            </label>
          );
        })}
      </form>
      {error ? (
        <p className="client-source-error" role="alert">
          {error}
        </p>
      ) : null}
    </Sheet>
  );
}

/** Every client of the source: filters in the URL, paging, and edit or remove on each row. */
export function SourceClients({
  ui,
  lang,
  sourceId,
  rows,
  total,
  pageSize,
  filters,
  statuses,
  versions,
  columns,
  editable,
}: {
  ui: UiCopy;
  lang: UiLang;
  sourceId: string;
  rows: ClientRow[];
  total: number;
  pageSize: number;
  filters: ClientFilters;
  statuses: { value: ClientStatus; label: string }[];
  /** Version numbers, newest first. Empty on a CRM source. */
  versions: number[];
  columns: ClientColumn[];
  editable: string[];
}) {
  const router = useRouter();
  const path = usePathname();
  const copy = ui.clientSources.screens;
  const t = copy.clients;
  const base = `/api/client-sources/${encodeURIComponent(sourceId)}`;
  const [typed, setTyped] = useState({ q: filters.q, value: filters.value });
  const [field, setField] = useState(filters.field);
  const [editing, setEditing] = useState<ClientRow | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = Boolean(filters.q || filters.status || filters.version || (filters.field && filters.value));

  // A tile, the back button or Clear changes the URL from outside these inputs.
  useEffect(() => {
    setTyped({ q: filters.q, value: filters.value });
    if (filters.field) setField(filters.field);
  }, [filters.q, filters.value, filters.field]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const go = (over: Partial<ClientFilters>) => {
    clearTimeout(timer.current);
    router.replace(`${path}${queryOf(filters, over)}`, { scroll: false });
  };
  const type = (over: Partial<typeof typed>) => {
    const next = { ...typed, ...over };
    setTyped(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => go({ q: next.q.trim(), field: next.value.trim() ? field : "", value: next.value.trim() }), SEARCH_DELAY_MS);
  };

  async function setRemoved(row: ClientRow, removed: boolean) {
    if (removed && !window.confirm(fillUi(t.removeConfirm, { name: row.name || row.phone || t.noName }))) return;
    setBusy(row.id);
    setError("");
    const failed = await patchClient(base, row.id, { removed });
    setBusy("");
    if (failed) setError(t.errors[failed] ?? t.errors.failed);
    router.refresh();
  }

  const mark = (row: ClientRow, key: string) => (row.edited.includes(key) ? <span className="source-edited" title={t.edited} aria-label={t.edited} role="img" /> : null);
  const pageLink = (to: number, label: string, on: boolean) =>
    on ? (
      <Link className="btn-secondary" scroll={false} href={`${path}${queryOf(filters, { page: to })}`}>
        {label}
      </Link>
    ) : (
      <span className="btn-secondary disabled">{label}</span>
    );

  return (
    <section className="card" id="clients">
      <h2>{t.title}</h2>
      <div className="source-toolbar source-filters">
        <label className="crm-search">
          <Icon name="search" />
          <input type="search" value={typed.q} placeholder={t.search} aria-label={t.search} onChange={(e) => type({ q: e.target.value })} />
        </label>
        <select value={filters.status} aria-label={t.status} onChange={(e) => go({ status: e.target.value as ClientStatus | "" })}>
          <option value="">{t.all}</option>
          {statuses.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        {versions.length > 1 ? (
          <select value={filters.version || ""} aria-label={t.version} onChange={(e) => go({ version: Number(e.target.value) })}>
            <option value="">{t.allVersions}</option>
            {versions.map((v) => (
              <option key={v} value={v}>
                {fillUi(t.versionN, { n: v })}
              </option>
            ))}
          </select>
        ) : null}
        {columns.some((c) => !c.flag) ? (
          <>
            <select
              value={field}
              aria-label={t.field}
              onChange={(e) => {
                setField(e.target.value);
                if (filters.value || typed.value) go({ field: e.target.value, value: e.target.value ? typed.value.trim() : "" });
              }}
            >
              <option value="">{t.field}</option>
              {columns
                .filter((c) => !c.flag)
                .map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
            </select>
            {field ? (
              <input className="source-filter-value" value={typed.value} dir="auto" placeholder={t.value} aria-label={t.value} onChange={(e) => type({ value: e.target.value })} />
            ) : null}
          </>
        ) : null}
        {filtered ? (
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              setField("");
              go({ q: "", status: "", version: 0, field: "", value: "" });
            }}
          >
            {t.clear}
          </button>
        ) : null}
      </div>
      {error ? (
        <p className="client-source-error" role="alert">
          {error}
        </p>
      ) : null}
      {rows.length ? (
        <div className="table-wrap">
          <table className="source-clients">
            <thead>
              <tr>
                <th>{t.nameLabel}</th>
                <th>{t.phoneLabel}</th>
                {versions.length ? <th>{t.colVersion}</th> : null}
                {columns.map((c) => (
                  <th key={c.key} dir="auto">
                    {c.label}
                  </th>
                ))}
                <th>
                  <span className="sr-only">{t.edit}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <bdi>{r.name || "-"}</bdi>
                    {mark(r, "name")}
                    {r.leadId ? (
                      <Link href={`/leads/${encodeURIComponent(r.leadId)}`} className="badge badge-client">
                        {t.statuses.contacted}
                      </Link>
                    ) : r.contacted ? (
                      <span className="badge badge-client">{t.statuses.contacted}</span>
                    ) : null}
                  </td>
                  <td className="source-phone">
                    {r.phone ? (
                      <bdi dir="ltr">{r.phone}</bdi>
                    ) : (
                      <span className="client-source-error">{r.phoneStatus === "invalid" ? t.statuses.invalid_phone : t.statuses.no_phone}</span>
                    )}
                    {mark(r, "phone")}
                  </td>
                  {versions.length ? <td>{r.addedVersion ?? "-"}</td> : null}
                  {columns.map((c) => (
                    <td key={c.key}>
                      <bdi className="source-cell" title={c.flag ? undefined : r.values[c.key]}>
                        {(c.flag ? (r.values[c.key] ? t.yes : "") : r.values[c.key]) || "-"}
                      </bdi>
                      {mark(r, c.key)}
                    </td>
                  ))}
                  <td className="table-actions">
                    {r.removed ? (
                      <button type="button" className="btn-secondary" disabled={busy !== ""} onClick={() => void setRemoved(r, false)}>
                        {t.restore}
                      </button>
                    ) : (
                      <>
                        <button type="button" className="btn-secondary" disabled={busy !== ""} onClick={() => setEditing(r)}>
                          {t.edit}
                        </button>
                        <button type="button" className="btn-ghost" disabled={busy !== ""} onClick={() => void setRemoved(r, true)}>
                          {t.remove}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted">{filtered ? t.noMatches : t.empty}</p>
      )}
      {total ? (
        <div className="source-pager">
          <p className="muted">
            {fillUi(ui.pagination.showing, {
              from: ((filters.page - 1) * pageSize + 1).toLocaleString(lang),
              to: Math.min(filters.page * pageSize, total).toLocaleString(lang),
              total: total.toLocaleString(lang),
            })}
          </p>
          {pages > 1 ? (
            <div className="pagination-controls">
              {pageLink(filters.page - 1, ui.pagination.prev, filters.page > 1)}
              <span className="pagination-page">{fillUi(ui.pagination.page, { current: filters.page, total: pages })}</span>
              {pageLink(filters.page + 1, ui.pagination.next, filters.page < pages)}
            </div>
          ) : null}
        </div>
      ) : null}
      {editing ? (
        <EditClient
          copy={copy}
          base={base}
          row={editing}
          columns={columns}
          editable={new Set(editable)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
    </section>
  );
}
