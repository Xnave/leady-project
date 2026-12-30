"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "@/components/crm/Icon";
import { DECLARATION_VERSION } from "@/lib/campaigns/rules";
import { formatPhoneDisplay } from "@/lib/leads";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

type Copy = UiCopy["campaigns"]["run"];
type Preview = {
  total: number;
  eligible: number;
  skipped: Record<string, number>;
  people?: { label: string; phone: string; skipReason: string | null }[];
  costUsd: number;
};
type Person = { id: string; name: string; contactId: string | null; leadId: string | null };

function Sheet({ id, title, closeLabel, onClose, foot, children }: { id: string; title: string; closeLabel: string; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cl-sheet"
      aria-labelledby={id}
      onClose={(event) => {
        // The test list opens inside this one, and its close event reaches here too.
        if (event.target === ref.current) onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close();
      }}
    >
      <div className="cl-sheet-body">
        <header className="cl-sheet-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn-icon" aria-label={closeLabel} onClick={() => ref.current?.close()}>
            <Icon name="x" />
          </button>
        </header>
        {children}
      </div>
      {foot ? <div className="cl-sheet-foot">{foot}</div> : null}
    </dialog>
  );
}

/** People who are left out only because they are not on the test list. */
function TestListSheet({ campaignId, copy, onClose, onAdded }: { campaignId: string; copy: Copy; onClose: () => void; onAdded: () => void }) {
  const c = copy.confirm;
  const [people, setPeople] = useState<Person[] | null>(null);
  const [cursor, setCursor] = useState("");
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function load(from: string) {
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ reason: "not_allowlisted", ...(from ? { cursor: from } : {}) });
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(campaignId)}/audience?${query}`);
      if (!res.ok) throw new Error("audience");
      const out = (await res.json()) as { people?: Person[]; nextCursor?: string | null };
      setPeople(out.people ?? []);
      setCursor(from);
      setNextCursor(out.nextCursor ?? null);
    } catch {
      setError(copy.errors.failed);
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load("");
    // The first page is the initial view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  async function add(person: Person) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/campaigns/allowlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ contactId: person.contactId, leadId: person.leadId }),
      });
      if (!res.ok) throw new Error("allowlist");
      onAdded();
      await load(cursor);
    } catch {
      setError(copy.errors.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet id="cmp-test-list" title={c.allowTitle} closeLabel={copy.form.close} onClose={onClose}>
      <p className="muted cl-sheet-hint">{c.allowHint}</p>
      {error ? <p className="campaign-error">{error}</p> : null}
      {people?.length === 0 ? <p className="muted">{c.allowEmpty}</p> : null}
      <ul className="cmp-pick-list">
        {(people ?? []).map((person) => (
          <li key={person.id}>
            <span dir="auto">{person.name}</span>
            <button type="button" className="btn-secondary" aria-label={`${c.allowAction}: ${person.name}`} disabled={busy} onClick={() => void add(person)}>
              {c.allowAction}
            </button>
          </li>
        ))}
      </ul>
      {nextCursor ? (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => void load(nextCursor)}>
          {copy.form.more}
        </button>
      ) : null}
    </Sheet>
  );
}

/** Last step before the first send: who gets it, what it costs, and the owner's declaration. */
export function CampaignConfirm({
  campaignId,
  copy,
  lang,
  onClose,
  onConfirmed,
}: {
  campaignId: string;
  copy: Copy;
  lang: UiLang;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const c = copy.confirm;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [declared, setDeclared] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testList, setTestList] = useState(false);

  const errorText = (code?: string) => copy.errors[(code ?? "failed") as keyof Copy["errors"]] ?? copy.errors.failed;

  async function check() {
    setError("");
    try {
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(campaignId)}/preview`, { method: "POST" });
      const out = (await res.json().catch(() => ({}))) as Preview & { error?: string };
      if (res.ok) setPreview(out);
      else setError(errorText(out.error));
    } catch {
      setError(copy.errors.failed);
    }
  }

  useEffect(() => {
    void check();
    // Checked once, when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campaignId]);

  async function confirm() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(campaignId)}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ declarationAccepted: true, declarationVersion: DECLARATION_VERSION, language: lang }),
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.ok) return onConfirmed();
      setError(errorText(out.error));
    } catch {
      setError(copy.errors.failed);
    }
    setBusy(false);
  }

  const people = (skipped: boolean) => (preview?.people ?? []).filter((p) => Boolean(p.skipReason) === skipped);
  const reason = (key: string | null) => copy.skipReasons[key as keyof Copy["skipReasons"]] ?? key;

  return (
    <Sheet
      id="cmp-confirm"
      title={c.title}
      closeLabel={copy.form.close}
      onClose={onClose}
      foot={
        <button type="button" className="btn" disabled={busy || !declared || !preview?.eligible} aria-busy={busy} onClick={() => void confirm()}>
          {busy ? c.confirming : c.confirm}
        </button>
      }
    >
      {error ? (
        <p className="campaign-error" role="alert">
          {error}
        </p>
      ) : null}
      {!preview && !error ? (
        <p className="muted" role="status">
          {c.checking}
        </p>
      ) : null}
      {preview ? (
        <>
          <p className="cmp-confirm-count">
            {preview.eligible === preview.total ? fillUi(c.recipients, { n: preview.eligible }) : fillUi(c.recipientsOf, { n: preview.eligible, total: preview.total })}
          </p>
          {Object.keys(preview.skipped).length ? (
            <div>
              <h3>{c.skippedTitle}</h3>
              <ul className="cmp-pick-list">
                {Object.entries(preview.skipped).map(([key, n]) => (
                  <li key={key}>
                    <span>
                      {reason(key)}: <b>{n}</b>
                    </span>
                    {key === "not_allowlisted" ? (
                      <button type="button" className="btn-secondary" onClick={() => setTestList(true)}>
                        {c.allowAdd}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {[false, true].map((skipped) =>
            people(skipped).length ? (
              <div key={String(skipped)}>
                <h3>{skipped ? c.sampleSkipped : c.sampleWillGet}</h3>
                <ul className="cmp-plain-list">
                  {people(skipped).map((p) => (
                    <li key={p.phone || p.label}>
                      <bdi>{p.label}</bdi>
                      {p.phone && p.phone !== p.label ? <bdi className="muted" dir="ltr">{formatPhoneDisplay(p.phone)}</bdi> : null}
                      {skipped ? <span className="muted">· {reason(p.skipReason)}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          <div>
            <h3>{fillUi(c.cost, { usd: preview.costUsd.toFixed(2) })}</h3>
            <p className="cmp-hint">{c.costHint}</p>
            <p className="cmp-hint">{c.rulesNote}</p>
          </div>
          <label className="choice cmp-declaration">
            <input type="checkbox" checked={declared} onChange={(e) => setDeclared(e.target.checked)} />
            {copy.declaration}
          </label>
        </>
      ) : null}
      {testList ? <TestListSheet campaignId={campaignId} copy={copy} onClose={() => setTestList(false)} onAdded={() => void check()} /> : null}
    </Sheet>
  );
}
