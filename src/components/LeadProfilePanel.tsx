"use client";

import Link from "next/link";
import { useState } from "react";
import { CapturedFieldsBlock } from "@/components/CapturedFieldsBlock";
import { ChannelBadge } from "@/components/ChannelBadge";
import { InstagramContactLink, PhoneContactLink, WhatsAppContactLink } from "@/components/ContactActionIcons";
import { Icon } from "@/components/crm/Icon";
import { stageLabel as pipelineStageLabel } from "@/components/crm/StageMenu";
import { convoStatusLabel, intentLabel } from "@/lib/ui/labels";
import { isPipelineStage } from "@/lib/crm/types";
import { normalizeLeadStatus, type UiCopy, type UiLang } from "@/lib/ui";
import type { LeadFields, LeadSchema } from "@/lib/flow/types";
import type { LeadViewDTO } from "@/lib/crm/view";

type Note = LeadViewDTO["notes"][number];

type Props = {
  lang: UiLang;
  ui: UiCopy;
  leadId: string;
  name: string;
  phone?: string;
  email?: string;
  intent?: string;
  status?: string;
  stage?: string;
  wonLabel?: string;
  convoStatus?: string;
  isDemo?: boolean;
  channel: { provider: string; providerAccountId: string } | null | undefined;
  waitingHuman?: boolean;
  instagramUrl?: string;
  instagramHandle?: string;
  whatsappUrl?: string;
  showOpenFullLead?: boolean;
  /** When set, shows the same captured-data block as the lead detail page. */
  schema?: LeadSchema;
  fields?: LeadFields;
  conversationId?: string;
  telHref?: string;
  notes?: Note[];
  onDeleteNote?: (id: string) => void;
  onUpdateNote?: (id: string, body: string) => void;
};

export function LeadProfilePanel({
  lang,
  ui,
  leadId,
  name,
  phone,
  email,
  intent,
  status,
  stage,
  wonLabel = "",
  convoStatus,
  isDemo,
  channel,
  waitingHuman,
  instagramUrl,
  instagramHandle,
  whatsappUrl,
  showOpenFullLead = true,
  schema,
  fields,
  conversationId,
  telHref,
  notes,
  onDeleteNote,
  onUpdateNote,
}: Props) {
  const statusId = status ? normalizeLeadStatus(status) : undefined;
  const leadHref = conversationId
    ? `/leads/${leadId}?c=${conversationId}`
    : `/leads/${leadId}`;

  return (
    <div className="card lead-profile">
      <div className="lead-profile-header">
        <h2>{ui.demo.leadProfile}</h2>
        {isDemo ? <span className="badge badge-demo">{ui.common.demo}</span> : null}
      </div>
      <p className="lead-profile-name">{name}</p>
      <div className="lead-profile-meta">
        <ChannelBadge lang={lang} channel={channel} />
        {statusId ? (
          <span className="badge">{ui.status[statusId]}</span>
        ) : null}
        {stage && isPipelineStage(stage) ? (
          <span className="badge badge-warn">
            {wonLabel ? pipelineStageLabel(ui, wonLabel, stage) : ui.crm.stages[stage]}
          </span>
        ) : null}
        {convoStatus ? (
          <span className="muted">{convoStatusLabel(ui, convoStatus)}</span>
        ) : null}
      </div>
      <dl className="detail-list">
        {phone ? (
          <>
            <dt>{ui.common.phone}</dt>
            <dd className="lead-profile-phone">
              <span className="lead-profile-phone-links">
                {whatsappUrl ? <WhatsAppContactLink href={whatsappUrl} label={ui.common.whatsapp} /> : null}
                {telHref ? <PhoneContactLink href={telHref} label={ui.common.phone} /> : null}
              </span>
              <span dir="ltr" className="ltr-isolate">
                {phone}
              </span>
            </dd>
          </>
        ) : null}
        {email ? (
          <>
            <dt>{ui.common.email}</dt>
            <dd>
              <span dir="ltr" className="ltr-isolate">
                {email}
              </span>
            </dd>
          </>
        ) : null}
        {channel?.provider === "instagram" && (instagramHandle || instagramUrl) ? (
          <>
            <dt>{ui.common.instagramProfile}</dt>
            <dd className="lead-profile-phone">
              {instagramUrl ? (
                <InstagramContactLink href={instagramUrl} label={ui.common.instagramProfile} />
              ) : null}
              {instagramHandle ? (
                <span dir="ltr" className="ltr-isolate">
                  @{instagramHandle}
                </span>
              ) : instagramUrl ? null : (
                <span>{ui.common.instagramProfile}</span>
              )}
            </dd>
          </>
        ) : null}
        {intent ? (
          <>
            <dt>{ui.common.intent}</dt>
            <dd>{intentLabel(ui, intent)}</dd>
          </>
        ) : null}
      </dl>
      {notes?.length ? (
        <div className="lead-profile-notes">
          <h3>{ui.crm.notes}</h3>
          <ul>
            {notes.map((n) => (
              <LeadProfileNote
                key={n.id}
                note={n}
                ui={ui}
                onDelete={onDeleteNote}
                onUpdate={onUpdateNote}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {schema && fields ? (
        <CapturedFieldsBlock
          ui={ui}
          leadId={leadId}
          schema={schema}
          fields={fields}
          status={status}
        />
      ) : null}
      <div className="row-actions">
        {showOpenFullLead ? (
          <Link href={leadHref} className="btn-secondary">
            {ui.common.openLead}
          </Link>
        ) : null}
        {waitingHuman ? (
          <Link href="/leads?tab=needs" className="btn-secondary">
            {ui.crm.tabs.needs}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function LeadProfileNote({
  note,
  ui,
  onDelete,
  onUpdate,
}: {
  note: Note;
  ui: UiCopy;
  onDelete?: (id: string) => void;
  onUpdate?: (id: string, body: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(note.body);
  if (!editing && draft !== note.body) setDraft(note.body);

  const save = () => {
    const body = draft.trim();
    if (!body || body === note.body) {
      setEditing(false);
      return;
    }
    onUpdate?.(note.id, body);
    setEditing(false);
  };

  const controls =
    note.id.startsWith("tmp-") || editing ? null : (
      <span className="lead-profile-note-actions">
        {onUpdate ? (
          <button type="button" className="crm-ibtn" onClick={() => setEditing(true)} aria-label={ui.crm.saveNote}>
            <Icon name="note" small />
          </button>
        ) : null}
        {onDelete ? (
          <button type="button" className="crm-ibtn" onClick={() => onDelete(note.id)} aria-label={ui.crm.deleteNote}>
            <Icon name="x" small />
          </button>
        ) : null}
      </span>
    );

  return (
    <li className={note.pinned ? "pinned" : undefined}>
      {editing ? (
        <div className="lead-profile-note-row is-edit">
          <textarea value={draft} onChange={(e) => setDraft(e.target.value)} rows={3} />
          <span className="lead-profile-note-actions lead-profile-note-actions-stack">
            <button type="button" className="crm-btn-quiet" onClick={save}>
              {ui.crm.saveNote}
            </button>
            <button type="button" className="crm-btn-quiet" onClick={() => setEditing(false)}>
              {ui.common.back}
            </button>
          </span>
        </div>
      ) : (
        <div className="lead-profile-note-row">
          {controls}
          <p dir="auto">{note.body}</p>
        </div>
      )}
    </li>
  );
}
