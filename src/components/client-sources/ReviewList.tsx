"use client";

import type { ClientConflict, RemovedClient } from "@/lib/client-sources/csv-store";
import type { Decisions, Side } from "@/lib/client-sources/owner-changes";
import type { UiCopy, UiLang } from "@/lib/ui";

type Items = { conflicts: ClientConflict[]; removed: RemovedClient[] };

/** The owner's value stays and a removed client stays removed, unless they chose otherwise. */
export function withDefaults(answers: Decisions, items: Items): Decisions {
  return {
    fields: Object.fromEntries(
      items.conflicts.map((c) => [c.externalId, Object.fromEntries(c.fields.map((f) => [f.key, answers.fields[c.externalId]?.[f.key] ?? "mine"]))]),
    ),
    readd: Object.fromEntries(items.removed.map((r) => [r.externalId, answers.readd[r.externalId] ?? false])),
  };
}

/** Conflicts with hand edits, and removed clients that are still in the source. */
export function ReviewList({
  copy: t,
  lang,
  items,
  answers,
  disabled,
  onChange,
}: {
  copy: UiCopy["clientSources"]["screens"]["review"];
  lang: UiLang;
  items: Items;
  answers: Decisions;
  disabled: boolean;
  onChange: (next: Decisions) => void;
}) {
  const all = withDefaults(answers, items);
  const choose = (externalId: string, key: string, side: Side) =>
    onChange({ ...all, fields: { ...all.fields, [externalId]: { ...all.fields[externalId], [key]: side } } });
  const chooseAll = (side: Side) =>
    onChange({ ...all, fields: Object.fromEntries(items.conflicts.map((c) => [c.externalId, Object.fromEntries(c.fields.map((f) => [f.key, side]))])) });

  return (
    <>
      {items.conflicts.length ? (
        <section className="source-review">
          <h3>{t.conflictsTitle}</h3>
          <p className="muted">{t.conflictsHint}</p>
          {items.conflicts.length > 1 ? (
            <div className="source-review-all">
              <button type="button" className="btn-ghost" disabled={disabled} onClick={() => chooseAll("mine")}>
                {t.allMine}
              </button>
              <button type="button" className="btn-ghost" disabled={disabled} onClick={() => chooseAll("source")}>
                {t.allSource}
              </button>
            </div>
          ) : null}
          <ul className="source-review-list">
            {items.conflicts.map((c) => (
              <li key={c.externalId}>
                <p>
                  <strong dir="auto">{c.name || c.phone}</strong>{" "}
                  <bdi className="muted" dir="ltr">
                    {c.phone}
                  </bdi>
                </p>
                {c.fields.map((f) => (
                  <fieldset key={f.key} className="source-conflict" disabled={disabled}>
                    <legend>{f.label[lang]}</legend>
                    {(["mine", "source"] as const).map((side) => (
                      <label key={side} className="source-check">
                        <input
                          type="radio"
                          name={`${c.externalId}:${f.key}`}
                          checked={all.fields[c.externalId][f.key] === side}
                          onChange={() => choose(c.externalId, f.key, side)}
                        />
                        <span>
                          <small className="muted">{t[side]}</small>
                          <bdi>{f[side] || t.emptyValue}</bdi>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {items.removed.length ? (
        <section className="source-review">
          <h3>{t.removedTitle}</h3>
          <p className="muted">{t.removedHint}</p>
          <ul className="source-review-list">
            {items.removed.map((r) => (
              <li key={r.externalId}>
                <label className="source-check">
                  <input
                    type="checkbox"
                    disabled={disabled}
                    checked={all.readd[r.externalId]}
                    onChange={(e) => onChange({ ...all, readd: { ...all.readd, [r.externalId]: e.target.checked } })}
                  />
                  <span>
                    <bdi>{r.name || r.phone}</bdi>
                    <bdi className="muted" dir="ltr">
                      {r.phone}
                    </bdi>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
