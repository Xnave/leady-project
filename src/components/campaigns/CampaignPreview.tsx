"use client";

import { BellRing, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { messageFor, messageWithExamples, waitText, type MessagePart } from "@/lib/campaigns/display";
import type { EditorTemplate } from "@/lib/campaigns/page-data";
import type { SamplePerson } from "@/lib/campaigns/sample-people";
import type { ParamSpec } from "@/lib/campaigns/rules";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { Avatar, Bubble, WhatsAppTag } from "./parts";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
export type PreviewStep = { template: EditorTemplate | undefined; specs: ParamSpec[]; hours: number };

function Parts({ parts }: { parts: MessagePart[] }) {
  return parts.map((part, i) =>
    part.kind === "text" ? (
      <span key={i}>{part.text}</span>
    ) : (
      <span key={i} className={part.missing ? "cmp-missing" : part.fallback ? "cmp-fallback" : undefined}>
        {part.text}
      </span>
    ),
  );
}

/** The whole sequence as one person would get it, updated while the owner edits. */
export function CampaignPreview({
  copy: f,
  lang,
  businessName,
  people,
  searchIn,
  opener,
  openerTime,
  reminders,
  taskHours,
}: {
  copy: FormCopy;
  lang: UiLang;
  businessName: string;
  people: SamplePerson[];
  /** Client source to search, or null when the people were picked by hand. */
  searchIn: string | null;
  opener: PreviewStep;
  openerTime: string;
  reminders: PreviewStep[];
  taskHours: number | null;
}) {
  const [picked, setPicked] = useState<SamplePerson | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<SamplePerson[] | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (!q || !searchIn) {
      setFound(null);
      return;
    }
    const abort = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/campaigns/preview-people?${new URLSearchParams({ source: searchIn, q })}`, { signal: abort.signal });
        const out = (await res.json()) as { people?: SamplePerson[] };
        if (res.ok) setFound(out.people ?? []);
      } catch {
        // Replaced by a newer search, or offline: the people already shown stay.
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [query, searchIn]);

  const shown = found ?? people;
  const person = picked ?? people[0] ?? null;
  const fill = ({ template, specs }: PreviewStep): MessagePart[] => {
    if (!template) return [];
    const text = template.text || template.body;
    return person ? messageFor(text, specs, { name: person.name, businessName, mapped: person.mapped }) : messageWithExamples(text, template.examples);
  };
  const messages = [opener, ...reminders].map(fill);
  const missing = person !== null && messages.flat().some((part) => part.kind === "var" && part.missing);

  return (
    <section className="card cmp-card cmp-preview-card" aria-labelledby="cmp-preview">
      <div className="cmp-preview-head">
        <div>
          <span className="cmp-eyebrow">{f.previewEyebrow}</span>
          <h2 id="cmp-preview">{f.previewTitle}</h2>
        </div>
        <WhatsAppTag />
      </div>

      {people.length ? (
        <>
          {searchIn ? (
            <input
              type="search"
              value={query}
              placeholder={f.previewSearch}
              aria-label={f.previewSearch}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                // Inside the campaign form, Enter would save it.
                if (e.key === "Enter") e.preventDefault();
              }}
            />
          ) : null}
          <div className="cmp-people" role="group" aria-label={f.previewEyebrow}>
            {shown.map((p) => (
              <button key={p.id} type="button" className="cmp-person" aria-pressed={p.id === person?.id} onClick={() => setPicked(p)}>
                <Avatar name={p.name} />
                <span dir="auto">{p.name || p.phone}</span>
              </button>
            ))}
            {shown.length ? null : <p className="cmp-hint">{f.previewNoMatch}</p>}
          </div>
        </>
      ) : (
        <p className="cmp-hint">{f.previewNobody}</p>
      )}

      <div className="cmp-phone">
        <div className="cmp-phone-bar">
          <Avatar name={person?.name ?? ""} />
          <div>
            <strong><bdi>{person ? person.name || person.phone : f.previewSample}</bdi></strong>
            {person?.phone ? <small dir="ltr">{person.phone}</small> : null}
          </div>
          {person ? <small>{f.previewSample}</small> : null}
        </div>
        <div className="cmp-thread">
          {messages.map((parts, i) => (
            <div key={i} className="cmp-step">
              <span className="cmp-when">{i === 0 ? f.previewFirst : fillUi(f.previewAfter, { wait: waitText(reminders[i - 1].hours, lang) })}</span>
              <Bubble time={i === 0 ? openerTime : undefined}>{parts.length ? <Parts parts={parts} /> : f.reminderTemplateGone}</Bubble>
            </div>
          ))}
          {taskHours != null ? (
            <div className="cmp-task">
              <BellRing size={15} aria-hidden="true" />
              <span>
                <strong>{f.previewTask}</strong>
                <small>{fillUi(f.previewAfter, { wait: waitText(taskHours, lang) })}</small>
              </span>
            </div>
          ) : null}
        </div>
      </div>

      {missing ? (
        <p className="cmp-warning" role="status">
          <CircleAlert size={15} aria-hidden="true" />
          {fillUi(f.previewMissing, { name: person?.name || person?.phone || "" })}
        </p>
      ) : null}
    </section>
  );
}
