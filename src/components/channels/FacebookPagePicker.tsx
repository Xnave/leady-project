"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type PageChoice = { id: string; name: string; username: string };

export function FacebookPagePicker({
  title,
  hint,
  empty,
  submit,
  failed,
  expired,
}: {
  title: string;
  hint: string;
  empty: string;
  submit: string;
  failed: string;
  expired: string;
}) {
  const router = useRouter();
  const [pages, setPages] = useState<PageChoice[] | null>(null);
  const [pageId, setPageId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/channels/facebook/pages")
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { pages?: PageChoice[]; error?: string };
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error === "expired" ? expired : failed);
          setPages([]);
          return;
        }
        const list = data.pages ?? [];
        setPages(list);
        setPageId(list[0]?.id ?? "");
      })
      .catch(() => {
        if (!cancelled) {
          setError(failed);
          setPages([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [expired, failed]);

  async function connect() {
    if (!pageId) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/channels/facebook/pages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pageId }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error === "expired" ? expired : failed);
        return;
      }
      router.replace("/channels?connected=facebook");
      router.refresh();
    } catch {
      setError(failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card channel-pages">
      <h2>{title}</h2>
      <p className="muted">{hint}</p>
      {pages === null ? <p className="muted">…</p> : null}
      {pages && pages.length === 0 && !error ? <p className="muted">{empty}</p> : null}
      {pages && pages.length > 0 ? (
        <ul className="channel-page-list">
          {pages.map((page) => (
            <li key={page.id}>
              <label>
                <input
                  type="radio"
                  name="facebook-page"
                  value={page.id}
                  checked={pageId === page.id}
                  onChange={() => setPageId(page.id)}
                />
                <span>
                  {page.name || page.username || page.id}
                  {page.username ? <small dir="ltr">@{page.username}</small> : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      {pages && pages.length > 0 ? (
        <button type="button" className="btn" disabled={busy || !pageId} onClick={() => void connect()}>
          {busy ? "…" : submit}
        </button>
      ) : null}
      {error ? <p className="muted">{error}</p> : null}
    </section>
  );
}
