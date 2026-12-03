"use client";

import { useState } from "react";

export function ReplyPauses({
  initialPhones,
  title,
  hint,
  placeholder,
  addLabel,
  removeLabel,
  invalidLabel,
  emptyLabel,
}: {
  initialPhones: string[];
  title: string;
  hint: string;
  placeholder: string;
  addLabel: string;
  removeLabel: string;
  invalidLabel: string;
  emptyLabel: string;
}) {
  const [phones, setPhones] = useState(initialPhones);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(phone: string, method: "POST" | "DELETE") {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/channels/reply-pauses", {
        method,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ phone }),
      });
      const data = (await res.json().catch(() => ({}))) as { phones?: string[]; error?: string };
      if (!res.ok) {
        setError(data.error === "invalid_phone" ? invalidLabel : invalidLabel);
        return;
      }
      setPhones(data.phones ?? []);
      if (method === "POST") setDraft("");
    } catch {
      setError(invalidLabel);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="reply-setting reply-pauses">
      <div>
        <strong>{title}</strong>
        <small>{hint}</small>
      </div>
      <form
        className="reply-pause-form"
        onSubmit={(event) => {
          event.preventDefault();
          const phone = draft.trim();
          if (!phone || saving) return;
          void submit(phone, "POST");
        }}
      >
        <input
          value={draft}
          inputMode="tel"
          placeholder={placeholder}
          aria-label={title}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="btn-secondary" disabled={saving || !draft.trim()}>
          {addLabel}
        </button>
      </form>
      {phones.length === 0 ? <p className="muted">{emptyLabel}</p> : null}
      {phones.length > 0 ? (
        <ul className="reply-pause-list">
          {phones.map((phone) => (
            <li key={phone}>
              <span dir="ltr">+{phone}</span>
              <button type="button" className="btn-secondary" disabled={saving} onClick={() => void submit(phone, "DELETE")}>
                {removeLabel}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className="muted">{error}</p> : null}
    </div>
  );
}
