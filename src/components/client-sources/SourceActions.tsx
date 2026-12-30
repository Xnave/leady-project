"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { ConnectorOption } from "@/lib/client-sources/connector-options";
import type { PublicClientSource } from "@/lib/client-sources/store";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import type { TestResult } from "./AdminClientSources";
import { SourceForm } from "./SourceForm";

const POLL_MS = 4_000;

/** Upload, sync, test, edit and remove for one source, with their messages and forms. */
export function SourceActions({
  copy,
  lang,
  source,
  connectors,
  working,
  unfinished,
}: {
  copy: UiCopy["clientSources"];
  lang: UiLang;
  source: PublicClientSource;
  connectors: ConnectorOption[];
  /** A sync is running, so the page keeps itself fresh. */
  working: boolean;
  /** A stored CSV version whose sync stopped or never started. */
  unfinished: boolean;
}) {
  const router = useRouter();
  const t = copy.screens;
  const a = copy.admin;
  const isCsv = source.kind === "csv";
  const base = `/api/client-sources/${encodeURIComponent(source.id)}`;
  const name = source.label || source.kindLabel[lang];
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(source.label);
  const [busy, setBusy] = useState<"sync" | "test" | "remove" | "rename" | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [working, router]);

  async function call(kind: NonNullable<typeof busy>, run: () => Promise<{ ok: boolean; text: string } | null>) {
    setBusy(kind);
    setMessage(null);
    try {
      setMessage(await run());
    } catch {
      setMessage({ ok: false, text: a.errors.failed });
    } finally {
      setBusy(null);
    }
  }

  const sync = () =>
    call("sync", async () => {
      const res = await fetch(`${base}/sync`, { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as { queued?: boolean; error?: string };
      router.refresh();
      if (!res.ok) return { ok: false, text: data.error ?? a.errors.failed };
      return { ok: true, text: data.queued ? a.syncQueued : a.syncDone };
    });

  const test = () =>
    call("test", async () => {
      const res = await fetch(`${base}/test`, { method: "POST" });
      const data = (await res.json()) as TestResult;
      if (!data.ok) return { ok: false, text: data.error };
      return { ok: true, text: `${fillUi(a.testOk, { n: data.counts.synced })} ${data.morePages ? a.testMore : ""}`.trim() };
    });

  const remove = () => {
    if (!window.confirm(fillUi(a.removeConfirm, { name }))) return;
    void call("remove", async () => {
      const res = await fetch(base, { method: "DELETE" });
      if (!res.ok) return { ok: false, text: a.errors.failed };
      router.push("/client-sources");
      router.refresh();
      return null;
    });
  };

  const rename = (e: FormEvent) => {
    e.preventDefault();
    void call("rename", async () => {
      const res = await fetch("/api/client-sources", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: source.id, kind: source.kind, label }),
      });
      if (!res.ok) return { ok: false, text: a.errors.failed };
      setEditing(false);
      router.refresh();
      return { ok: true, text: a.saved };
    });
  };

  return (
    <>
      <div className="source-actions">
        {isCsv ? (
          <Link className="btn" href={`/client-sources/${encodeURIComponent(source.id)}?upload=1`}>
            {t.upload}
          </Link>
        ) : null}
        {!isCsv || unfinished ? (
          <button type="button" className={isCsv ? "btn-secondary" : "btn"} disabled={busy !== null} onClick={() => void sync()}>
            {busy === "sync" ? a.syncing : isCsv ? t.resume : a.syncNow}
          </button>
        ) : null}
        {!isCsv ? (
          <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => void test()}>
            {busy === "test" ? a.testing : a.test}
          </button>
        ) : null}
        <button type="button" className="btn-secondary" disabled={busy !== null} aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {isCsv ? t.rename : a.edit}
        </button>
        <button type="button" className="btn-ghost" disabled={busy !== null} onClick={remove}>
          {busy === "remove" ? a.removing : a.remove}
        </button>
      </div>
      {message ? (
        <p className={message.ok ? "muted" : "client-source-error"} role="status">
          {message.text}
        </p>
      ) : null}
      {editing && isCsv ? (
        <form className="card source-rename" onSubmit={rename}>
          <label>
            {t.name}
            <input value={label} maxLength={80} required autoFocus onChange={(e) => setLabel(e.target.value)} />
          </label>
          <button type="submit" className="btn" disabled={busy !== null || !label.trim()}>
            {busy === "rename" ? a.saving : a.save}
          </button>
        </form>
      ) : null}
      {editing && !isCsv ? (
        <SourceForm
          apiBase="/api/client-sources"
          copy={a}
          lang={lang}
          connectors={connectors}
          existing={source}
          onSaved={() => {
            setEditing(false);
            setMessage({ ok: true, text: a.saved });
            router.refresh();
          }}
          onCancel={() => setEditing(false)}
        />
      ) : null}
    </>
  );
}
