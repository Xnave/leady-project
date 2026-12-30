"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { PendingReview } from "@/lib/client-sources/clients-table";
import type { Decisions } from "@/lib/client-sources/owner-changes";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { ReviewList, withDefaults } from "./ReviewList";

const NONE: Decisions = { fields: {}, readd: {} };

/** What the last syncs left open. Nothing here is applied until the owner presses Continue. */
export function PendingReviews({ copy, lang, sourceId, items }: { copy: UiCopy["clientSources"]["screens"]; lang: UiLang; sourceId: string; items: PendingReview }) {
  const router = useRouter();
  const t = copy.review;
  const [answers, setAnswers] = useState(NONE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shown = items.conflicts.length + items.removed.length;

  async function apply() {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/client-sources/${encodeURIComponent(sourceId)}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(withDefaults(answers, items)),
    }).catch(() => null);
    setBusy(false);
    if (res?.ok) {
      setAnswers(NONE);
      router.refresh();
      return;
    }
    const data = (await res?.json().catch(() => null)) as { error?: string } | null;
    setError(data?.error === "busy" ? copy.clients.errors.busy : copy.errors.failed);
  }

  return (
    <section className="card source-pending">
      <h2>{t.title}</h2>
      <p className="muted">{t.hint}</p>
      <ReviewList copy={t} lang={lang} items={items} answers={answers} disabled={busy} onChange={setAnswers} />
      {items.total > shown ? <p className="muted">{fillUi(t.more, { n: shown, total: items.total })}</p> : null}
      {error ? (
        <p className="client-source-error" role="alert">
          {error}
        </p>
      ) : null}
      <button type="button" className="btn" disabled={busy} aria-busy={busy} onClick={() => void apply()}>
        {busy ? copy.saving : t.apply}
      </button>
    </section>
  );
}
