"use client";

import Link from "next/link";
import { PhoneContactLink, WhatsAppContactLink } from "@/components/ContactActionIcons";
import { formatPhoneDisplay, whatsappChatUrl } from "@/lib/leads";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/crm/Icon";
import { LeadChat } from "@/components/crm/LeadChat";
import { crmApi } from "@/components/crm/crm-client";
import { absTime, initials, relTime } from "@/components/crm/format";
import type { LeadViewDTO } from "@/lib/crm/view";
import type { CaseDocRow, CaseFileLog, CaseWave, ClientCaseDTO } from "@/lib/documents/clients-view";
import { supportedFileAccept } from "@/lib/documents/file-types";
import { copyFor } from "@/lib/copy";
import { documentRequestText, isDocumentRequestTemplate, whatsAppWindowClosed } from "@/lib/documents/request-template";
import { isSendable } from "@/lib/campaigns/templates";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

type Viewer = { files: { href: string; mime: string; label: string }[]; index: number };

async function post(url: string, body?: unknown): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: body ? { "content-type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    return res.ok;
  } catch {
    return false;
  }
}

function reasonText(reason: string, ui: UiCopy): string {
  if (!reason) return "";
  return ui.documentsUi.reasons[reason] ?? reason;
}

/** Advisor return notes are free text; snake_case keys are system reject reasons. */
function isSystemReasonKey(reason: string): boolean {
  return /^[a-z][a-z0-9_]*$/.test(reason);
}

/* ---------------------------------------------------------------- viewer */

function FileViewer({ viewer, onClose, onStep, ui }: {
  viewer: Viewer;
  onClose: () => void;
  onStep: (delta: number) => void;
  ui: UiCopy;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const current = viewer.files[viewer.index];
  const handlers = useRef({ onClose, onStep });
  handlers.current = { onClose, onStep };
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    function onKey(event: KeyboardEvent) {
      const rtl = getComputedStyle(document.documentElement).direction === "rtl";
      if (event.key === "Escape") handlers.current.onClose();
      if (event.key === "ArrowLeft") handlers.current.onStep(rtl ? 1 : -1);
      if (event.key === "ArrowRight") handlers.current.onStep(rtl ? -1 : 1);
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  if (!current) return null;
  const many = viewer.files.length > 1;
  return createPortal(
    <div
      ref={ref}
      className="crm-doc-preview"
      role="dialog"
      aria-modal="true"
      aria-label={current.label}
      tabIndex={-1}
      onPointerDown={(event) => {
        if (event.target instanceof Element && event.target.closest("button, a, iframe")) return;
        swipe.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const start = swipe.current;
        swipe.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(event.clientY - start.y)) return;
        onStep(dx < 0 ? 1 : -1);
      }}
    >
      <button type="button" className="crm-doc-preview-scrim" aria-label={ui.clientsUi.detail.close} onClick={onClose} />
      <div className={`crm-doc-preview-card${many ? " has-nav" : ""}`}>
        <header>
          <bdi>{current.label}</bdi>
          {many ? (
            <span className="muted">{fillUi(ui.clientsUi.detail.fileOf, { n: viewer.index + 1, total: viewer.files.length })}</span>
          ) : null}
          <button type="button" className="crm-btn-quiet" onClick={onClose}>{ui.clientsUi.detail.close}</button>
        </header>
        {many ? (
          <button type="button" className="crm-doc-arrow" aria-label={ui.documentsUi.previousFile} disabled={viewer.index === 0} onClick={() => onStep(-1)}>‹</button>
        ) : null}
        <div className="crm-doc-preview-view">
          {current.mime.startsWith("image/") ? (
            // The operator opened this stored client document.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={current.href} alt={current.label} />
          ) : (
            <iframe title={current.label} src={`${current.href}#navpanes=0&zoom=page-width`} />
          )}
        </div>
        {many ? (
          <button type="button" className="crm-doc-arrow" aria-label={ui.documentsUi.nextFile} disabled={viewer.index === viewer.files.length - 1} onClick={() => onStep(1)}>›</button>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

/* ----------------------------------------------------------- request sheet */

function RequestSheet({ data, ui, initialDocTypes, onClose, onDone }: {
  data: ClientCaseDTO;
  ui: UiCopy;
  /** Catalog types already checked, such as the row the advisor clicked. */
  initialDocTypes: string[];
  onClose: () => void;
  onDone: (ok: boolean) => void;
}) {
  const t = ui.clientsUi.detail;
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string[]>(initialDocTypes);
  const [draftKey, setDraftKey] = useState(initialDocTypes.join("\0"));
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [templateId, setTemplateId] = useState("");
  const [templates, setTemplates] = useState<{ id: string; title: string; body: string; text: string }[] | null>(null);
  const windowClosed = data.channel === "whatsapp" && whatsAppWindowClosed(data.lastLeadMessageAt);
  const loadTemplates = useCallback(async () => {
    try {
      const res = await fetch("/api/campaigns/templates", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as {
        templates?: { id: string; title: string; body: string; text: string; status: string }[];
      };
      if (!res.ok) {
        setTemplates([]);
        return;
      }
      setTemplates(
        (body.templates ?? [])
          .filter((item) => isSendable(item.status) && isDocumentRequestTemplate(item.body))
          .map((item) => ({ id: item.id, title: item.title, body: item.body, text: item.text })),
      );
    } catch {
      setTemplates([]);
    }
  }, []);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  useEffect(() => { void loadTemplates(); }, [loadTemplates]);
  useEffect(() => {
    ref.current?.querySelector(".cl-pick.on")?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    const onFocus = () => void loadTemplates();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [loadTemplates]);
  const chosen = templates?.find((item) => item.id === templateId) ?? null;
  const labels = picked
    .map((type) => data.catalog.find((item) => item.docType === type)?.ask)
    .filter((label): label is string => Boolean(label));
  const documents = labels.join(", ");
  const generated = labels.length
    ? copyFor(data.replyLang).chat.documents.requestFiles(labels, "")
    : "";
  const pickedKey = picked.join("\0");
  if (draftKey !== pickedKey) {
    setDraftKey(pickedKey);
    setDraft(null);
  }
  const message = draft ?? generated;
  const preview = chosen
    ? documentRequestText(chosen.text || chosen.body, chosen.body, data.name, documents || "…")
    : "";
  const items = data.catalog.filter((item) =>
    !query.trim() || item.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const groups = new Map<string, typeof items>();
  for (const item of items) {
    const list = groups.get(item.topic) ?? [];
    list.push(item);
    groups.set(item.topic, list);
  }
  async function send() {
    if (!picked.length || !data.leadId) return;
    setBusy(true);
    const ok = await post(`/api/leads/${data.leadId}/documents/request`, {
      docTypes: picked,
      ...(templateId ? { templateId } : { text: message.trim() }),
    });
    setBusy(false);
    onDone(ok);
  }
  return (
    <dialog
      ref={ref}
      className="cl-sheet"
      aria-labelledby="cl-request-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close();
      }}
    >
      <div className="cl-sheet-body">
        <span className="cl-sheet-grip" aria-hidden="true" />
        <header className="cl-sheet-head">
          <h2 id="cl-request-title">{t.requestTitle}</h2>
          <button type="button" className="btn-icon" aria-label={t.close} onClick={() => ref.current?.close()}>
            <Icon name="x" />
          </button>
        </header>
        <p className="muted cl-sheet-hint">{t.requestHint}</p>
        {windowClosed ? <p className="cl-sheet-hint">{ui.crm.windowClosedNote}</p> : null}
        <label className="cl-field">
          <span>{t.requestTemplate}</span>
          <select
            value={templateId}
            onChange={(event) => {
              if (event.target.value === "__new__") {
                const tab = window.open("/campaigns?tab=templates&new=documents", "_blank");
                tab?.focus();
                return;
              }
              setTemplateId(event.target.value);
            }}
          >
            <option value="">{windowClosed ? t.requestTemplatePick : t.requestTemplateFree}</option>
            {(templates ?? []).map((item) => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
            <option value="__new__">{t.requestTemplateNew}</option>
          </select>
        </label>
        {templates && templates.length === 0 ? <p className="muted cl-sheet-hint">{t.requestTemplateEmpty}</p> : null}
        {chosen && preview ? (
          <div className="cl-template-preview">
            <p className="muted">{t.requestPreview}</p>
            <p>{preview}</p>
          </div>
        ) : null}
        {!chosen && generated ? (
          <label className="cl-template-preview">
            <span className="muted">{t.requestPreview}</span>
            <textarea
              rows={6}
              value={message}
              maxLength={4000}
              dir={data.replyLang === "he" ? "rtl" : "ltr"}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
        ) : null}
        <label className="cl-search-field">
          <span className="sr-only">{t.requestSearch}</span>
          <Icon name="search" small />
          <input type="search" value={query} placeholder={t.requestSearch} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <div className="cl-catalog">
          {items.length === 0 ? <p className="muted">{t.requestNone}</p> : null}
          {[...groups.entries()].map(([topic, list]) => (
            <fieldset key={topic || "other"} className="cl-catalog-group">
              {topic ? <legend>{topic}</legend> : null}
              {list.map((item) => {
                const on = picked.includes(item.docType);
                return (
                  <label key={item.docType} className={`cl-pick${on ? " on" : ""}${item.open ? " busy" : ""}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={item.open && !initialDocTypes.includes(item.docType)}
                      onChange={() =>
                        setPicked((current) =>
                          current.includes(item.docType)
                            ? current.filter((value) => value !== item.docType)
                            : [...current, item.docType],
                        )
                      }
                    />
                    <span className="cl-pick-box" aria-hidden="true"><Icon name="check" small /></span>
                    <span className="cl-pick-label">
                      {item.label}
                      {item.ask !== item.label ? <span className="cl-pick-ask">{item.ask}</span> : null}
                    </span>
                    {item.open ? <span className="cl-chip idle">{t.requestOpen}</span> : null}
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
      </div>
      <footer className="cl-sheet-foot">
        <button type="button" className="btn-secondary" onClick={() => ref.current?.close()}>{t.cancel}</button>
        <button type="button" className="btn" disabled={!picked.length || busy || (windowClosed && !templateId) || (!templateId && !message.trim())} aria-busy={busy} onClick={() => void send()}>
          {fillUi(t.requestSend, { n: picked.length })}
        </button>
      </footer>
    </dialog>
  );
}

/* -------------------------------------------------------------- chat sheet */

/**
 * The client's conversation inside the file: the same thread and staff composer
 * as the lead page (`LeadChat`), loaded from the lead view API, so the advisor
 * never leaves the Clients screen.
 */
function CaseChat({ leadId, ui, lang }: { leadId: string; ui: UiCopy; lang: UiLang }) {
  const t = ui.clientsUi.detail;
  const [dto, setDto] = useState<LeadViewDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setDto(await crmApi.view(leadId));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [leadId]);
  useEffect(() => { void load(); }, [load]);
  if (dto) return <LeadChat dto={dto} ui={ui} lang={lang} onSent={() => void load()} />;
  if (failed) return <p className="cl-flash err" role="alert">{t.failed}</p>;
  return (
    <div className="crm-lv-chat" aria-busy="true">
      <div className="crm-lv-chat-loading crm-skel-stack" aria-hidden="true">
        <span className="crm-skel w60" />
        <span className="crm-skel w80" />
        <span className="crm-skel w40" />
      </div>
    </div>
  );
}

function ChatSheet({ leadId, name, ui, lang, onClose }: {
  leadId: string;
  name: string;
  ui: UiCopy;
  lang: UiLang;
  onClose: () => void;
}) {
  const t = ui.clientsUi.detail;
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cl-sheet cl-chat-sheet"
      aria-labelledby="cl-chat-title"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close();
      }}
    >
      <div className="cl-sheet-body">
        <span className="cl-sheet-grip" aria-hidden="true" />
        <header className="cl-sheet-head">
          <h2 id="cl-chat-title">{fillUi(t.chatTitle, { name })}</h2>
          <button type="button" className="btn-icon" aria-label={t.close} onClick={() => ref.current?.close()}>
            <Icon name="x" />
          </button>
        </header>
        <CaseChat leadId={leadId} ui={ui} lang={lang} />
      </div>
    </dialog>
  );
}

/* ---------------------------------------------------------------- doc row */

const AVATAR_TONES = ["mint", "clay", "gold", "teal"] as const;

function avatarTone(name: string): (typeof AVATAR_TONES)[number] {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 33 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

function DocRow({ row, ui, when, received, asked, returning, picked, note, busy, onPick, onNote, onView, onReceive, onRequest, onUpload }: {
  row: CaseDocRow;
  ui: UiCopy;
  when: string;
  received: boolean;
  asked: boolean;
  returning: boolean;
  picked: boolean;
  note: string;
  busy: boolean;
  onPick: () => void;
  onNote: (value: string) => void;
  onView: () => void;
  onReceive: () => void;
  onRequest: () => void;
  onUpload: (file: File) => void;
}) {
  const t = ui.clientsUi.detail;
  const issue = Boolean(row.reason) && !received;
  const selectable = returning && received;
  const sub = issue
    ? reasonText(row.reason, ui)
    : received
      ? (when ? `${t.received} ${when}` : t.received)
      : asked ? t.requestSentSub : t.notReceived;
  return (
    <li className={`cl-doc ${received ? "ok" : issue ? "issue" : "missing"}${picked ? " picked" : ""}`}>
      <div className="cl-doc-line">
        {selectable ? (
          <label className="cl-doc-check">
            <input type="checkbox" checked={picked} onChange={onPick} aria-label={fillUi(t.returnPick, { label: row.label })} />
            <span className="cl-pick-box" aria-hidden="true"><Icon name="check" small /></span>
          </label>
        ) : (
          <span className="cl-doc-file" aria-hidden="true">
            <Icon name="file" small />
          </span>
        )}
        <span className="cl-doc-text">
          <bdi className="cl-doc-label">{row.label}</bdi>
          <span className="cl-doc-sub">{sub}</span>
        </span>
        {!returning ? (
          <span className="cl-doc-actions">
            {received ? (
              <>
                <span className="cl-doc-flag"><Icon name="check" small />{t.approvedMark}</span>
                {row.files.length ? (
                  <button type="button" className="cl-doc-view" onClick={onView}>
                    {row.files.length > 1 ? fillUi(t.files, { n: row.files.length }) : t.view}
                  </button>
                ) : (
                  <label className="cl-doc-upload">
                    {t.uploadFile}
                    <input
                      type="file"
                      accept={supportedFileAccept()}
                      disabled={busy}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) onUpload(file);
                      }}
                    />
                  </label>
                )}
                {asked ? null : (
                  <button type="button" className="cl-doc-ask" disabled={busy} onClick={onRequest}>{t.askMark}</button>
                )}
              </>
            ) : (
              <>
                {asked ? <span className="cl-doc-wait"><Icon name="clock" small />{t.askedLabel}</span> : null}
                <button type="button" className="cl-doc-receive" disabled={busy} onClick={onReceive}>{t.markReceived}</button>
              </>
            )}
          </span>
        ) : null}
      </div>
      {picked ? (
        <label className="cl-field cl-doc-note">
          <span>{t.returnNote}</span>
          <textarea rows={2} value={note} maxLength={500} placeholder={t.returnNotePlaceholder} onChange={(event) => onNote(event.target.value)} autoFocus />
        </label>
      ) : null}
    </li>
  );
}

function CaseChip({ data, ui }: { data: ClientCaseDTO; ui: UiCopy }) {
  const t = ui.clientsUi;
  if (data.state === "needs_you") {
    const label =
      data.task?.kind === "advisor" ? t.taskAdvisor
        : data.task?.kind === "invite_no_start" ? t.taskInviteNoStart
          : data.task?.kind === "invite_send_unknown" ? t.taskInviteUnknown
            : t.taskReview;
    return <span className="cl-chip needs">{label}</span>;
  }
  if ((data.state === "invited" || data.state === "stopped") && data.invite) {
    const invite = data.invite;
    const label =
      invite.status === "stopped"
        ? invite.stop === "client_stop" ? t.invite.stoppedClient : t.invite.stoppedRejected
        : t.invite[invite.status];
    return <span className={`cl-chip ${data.state === "stopped" ? "warn" : "idle"}`}>{label}</span>;
  }
  if (data.state === "complete") {
    return data.nextWave
      ? <span className="cl-chip ready">{t.nextWaveReady}</span>
      : <span className="cl-chip done"><Icon name="check" small />{t.states.complete}</span>;
  }
  if ((data.state === "collecting" || data.state === "waiting_id") && data.stuckDays >= 4) {
    return <span className="cl-chip warn">{fillUi(t.stuck, { n: data.stuckDays })}</span>;
  }
  return <span className={`cl-chip ${data.state === "not_started" ? "idle" : ""}`}>{t.states[data.state]}</span>;
}

/* ------------------------------------------------------------------ case */

export function ClientCase({ data, ui, lang, now, backHref }: {
  data: ClientCaseDTO;
  ui: UiCopy;
  lang: UiLang;
  now: string;
  backHref: string;
}) {
  const t = ui.clientsUi;
  const d = t.detail;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [returning, setReturning] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [requestTypes, setRequestTypes] = useState<string[] | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [reply, setReply] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const nowDate = useMemo(() => new Date(now), [now]);

  const current =
    data.waves.find((wave) => wave.state === "current") ??
    [...data.waves].reverse().find((wave) => wave.state === "done");
  const allRows = data.waves.flatMap((wave) => wave.topics.flatMap((topic) => topic.rows));
  const gallery = allRows.flatMap((row) => row.files.map((file) => ({ ...file, label: row.label, rowId: row.id })));
  const pickedIds = Object.keys(notes);
  // Document actions need a file: none before the client starts.
  const canAct = Boolean(data.leadId) && data.waves.length > 0;

  function done(ok: boolean, text: string) {
    setFlash(ok ? { text, tone: "ok" } : { text: d.failed, tone: "err" });
    if (ok) startRefresh(() => router.refresh());
  }

  async function run(name: string, url: string, body: unknown, okText: string, after?: () => void) {
    setBusy(name);
    setFlash(null);
    const ok = await post(url, body);
    setBusy(null);
    if (ok) after?.();
    done(ok, okText);
  }

  async function sendReply() {
    if (!data.task || !reply.trim()) return;
    const form = new FormData();
    form.set("mode", "direct");
    form.set("note", reply.trim());
    setBusy("reply");
    setFlash(null);
    let ok = false;
    try {
      ok = (await fetch(`/api/hitl/${data.task.id}/complete`, { method: "POST", body: form })).ok;
    } catch {
      ok = false;
    }
    setBusy(null);
    if (ok) setReply("");
    done(ok, d.replySent);
  }

  function sendReturn() {
    const groups = allRows
      .filter((row) => row.id in notes)
      .map((row) => ({ slotIds: row.slotIds, note: (notes[row.id] ?? "").trim() }));
    if (!groups.length || groups.some((group) => !group.note)) {
      setFlash({ text: d.returnNeedNote, tone: "err" });
      return;
    }
    void run("return", `/api/leads/${data.leadId}/documents/return`, { groups }, d.returnSent, () => {
      setReturning(false);
      setNotes({});
    });
  }

  function view(row: CaseDocRow) {
    const index = gallery.findIndex((file) => file.rowId === row.id);
    if (index >= 0) setViewer({ files: gallery, index });
  }

  const canChat = Boolean(data.leadId && data.hasConversation);
  const openChat = () => setChatOpen(true);
  const phone = formatPhoneDisplay(data.phone);

  /* ---- banner: the one thing to do now ---- */
  let banner: React.ReactNode = null;
  const gaps = allRows.filter((row) => row.status !== "uploaded").length;
  if (data.task?.kind === "review") {
    const ready = gaps === 0;
    banner = (
      <div className={`cl-callout ${ready ? "ok" : "gap"}`}>
        <span className="cl-callout-icon" aria-hidden="true">
          {ready ? <Icon name="shield" /> : <Icon name="alert" />}
        </span>
        <div className="cl-callout-text">
          <h2>{ready ? d.reviewReadyTitle : d.reviewGapTitle}</h2>
          <p>{ready ? d.reviewReadyBody : fillUi(d.reviewGapBody, { n: gaps })}</p>
        </div>
        {!returning ? (
          <div className="cl-callout-actions">
            {ready ? (
              <button
                type="button"
                className="btn"
                disabled={busy !== null}
                aria-busy={busy === "approve"}
                onClick={() => void run("approve", `/api/leads/${data.leadId}/documents/approve`, undefined, d.approved)}
              >
                <Icon name="shield" small />
                {d.approve}
              </button>
            ) : (
              <button type="button" className="btn-secondary" disabled={busy !== null} onClick={() => setRequestTypes([])}>
                <Icon name="plus" small />
                {d.requestDocs}
              </button>
            )}
          </div>
        ) : null}
      </div>
    );
  } else if (data.task?.kind === "advisor") {
    banner = (
      <div className="cl-callout needs">
        <div className="cl-callout-text">
          <h2>{d.advisorTitle}</h2>
          {data.task.summary ? <p>{data.task.summary}</p> : null}
        </div>
        <label className="cl-field">
          <span>{d.replyLabel}</span>
          <textarea rows={3} value={reply} maxLength={2000} placeholder={d.replyPlaceholder} onChange={(event) => setReply(event.target.value)} />
        </label>
        <div className="cl-callout-actions">
          <button type="button" className="btn" disabled={!reply.trim() || busy !== null} aria-busy={busy === "reply"} onClick={() => void sendReply()}>
            {d.replySend}
          </button>
          {canChat ? <button type="button" className="btn-ghost" onClick={openChat}>{d.openChatInstead}</button> : null}
        </div>
      </div>
    );
  } else if (data.state === "stopped" && data.invite) {
    const byClient = data.invite.stop === "client_stop";
    banner = (
      <div className="cl-callout warn">
        <div className="cl-callout-text">
          <h2>{byClient ? d.stoppedClientTitle : d.stoppedRejectedTitle}</h2>
          <p>{byClient ? d.stoppedClientBody : d.stoppedRejectedBody}</p>
        </div>
      </div>
    );
  } else if (data.state === "invited" && (data.invite?.status === "escalated" || data.invite?.status === "unknown")) {
    banner = (
      <div className="cl-callout info">
        <div className="cl-callout-text">
          <h2>{data.invite.status === "escalated" ? d.inviteNoStartTitle : d.inviteUnknownTitle}</h2>
          <p>{d.inviteHandledBody}</p>
        </div>
      </div>
    );
  } else if (data.state === "invited" && data.invite) {
    const started = data.invite.status === "started";
    banner = (
      <div className="cl-callout info">
        <div className="cl-callout-text">
          <h2>{started ? d.startedTitle : d.invitedTitle}</h2>
          <p>{started ? d.startedBody : data.invite.status === "reminded" ? d.remindedBody : d.invitedBody}</p>
        </div>
      </div>
    );
  } else if (data.state === "waiting_id") {
    banner = (
      <div className="cl-callout info">
        <div className="cl-callout-text"><h2>{d.waitingIdTitle}</h2><p>{d.waitingIdBody}</p></div>
      </div>
    );
  } else if (data.state === "not_started") {
    banner = (
      <div className="cl-callout info">
        <div className="cl-callout-text">
          <h2>{d.notStartedTitle}</h2>
          <p>{d.notStartedBody}</p>
          {!canChat ? <p className="muted">{d.notStartedNoChat}</p> : null}
        </div>
      </div>
    );
  } else if (data.state === "complete" && data.nextWave) {
    banner = (
      <div className="cl-callout ready">
        <div className="cl-callout-text">
          <h2>{d.nextWaveTitle}</h2>
          <p>{fillUi(d.nextWaveBody, { wave: data.nextWave.label })}</p>
        </div>
        <div className="cl-callout-actions">
          <button
            type="button"
            className="btn"
            disabled={busy !== null}
            aria-busy={busy === "next"}
            onClick={() => void run("next", `/api/leads/${data.leadId}/documents/next-stage`, undefined, d.nextWaveSent)}
          >
            {fillUi(d.openNextWave, { wave: data.nextWave.label })}
          </button>
        </div>
      </div>
    );
  } else if (data.state === "complete") {
    banner = (
      <div className="cl-callout ok">
        <div className="cl-callout-text"><h2>{d.completeTitle}</h2><p>{d.completeBody}</p></div>
      </div>
    );
  } else if (data.stuckDays >= 4) {
    banner = (
      <div className="cl-callout warn">
        <div className="cl-callout-text">
          <h2>{fillUi(d.stuckTitle, { n: data.stuckDays })}</h2>
          <p>{d.stuckBody}</p>
        </div>
        {canChat ? (
          <div className="cl-callout-actions"><button type="button" className="btn-secondary" onClick={openChat}>{t.openChat}</button></div>
        ) : null}
      </div>
    );
  }

  function whenOf(row: CaseDocRow): string {
    const hit = data.log.find((item) => item.label === row.label);
    return hit ? relTime(hit.at, lang, nowDate) : "";
  }

  function waveBody(wave: CaseWave) {
    return wave.topics.map((topic) => {
      const uploaded = topic.rows.filter((row) => row.status === "uploaded").length;
      return (
      <div key={topic.id} className="cl-topic">
        <h4>
          <span>{topic.label}</span>
          <span className="cl-count">{fillUi(d.groupApproved, { done: uploaded, total: topic.rows.length })}</span>
        </h4>
        <ul className="cl-docs">
          {topic.rows.map((row) => (
            <DocRow
              key={row.id}
              row={row}
              ui={ui}
              when={whenOf(row)}
              received={row.status === "uploaded"}
              asked={row.requested}
              returning={returning}
              picked={row.id in notes}
              note={notes[row.id] ?? ""}
              busy={busy !== null}
              onPick={() =>
                setNotes((currentNotes) => {
                  const next = { ...currentNotes };
                  if (row.id in next) delete next[row.id];
                  else next[row.id] = "";
                  return next;
                })
              }
              onNote={(value) => setNotes((currentNotes) => ({ ...currentNotes, [row.id]: value }))}
              onView={() => view(row)}
              onReceive={() => {
                if (!data.leadId) return;
                void run("receive", `/api/leads/${data.leadId}/documents/receive`, { slotIds: row.slotIds }, d.journalMarked);
              }}
              onRequest={() => {
                if (!data.leadId || !row.docType) return;
                setRequestTypes([row.docType]);
              }}
              onUpload={(file) => {
                if (!data.leadId) return;
                const body = new FormData();
                for (const id of row.slotIds) body.append("slotIds", id);
                body.set("file", file);
                setBusy("upload");
                setFlash(null);
                void fetch(`/api/leads/${data.leadId}/documents/upload`, { method: "POST", body })
                  .then((res) => res.ok)
                  .catch(() => false)
                  .then((ok) => {
                    setBusy(null);
                    done(ok, d.uploadSaved);
                  });
              }}
            />
          ))}
        </ul>
      </div>
      );
    });
  }

  function fileLog(items: CaseFileLog[]) {
    if (!items.length) return <p className="muted">{d.logEmpty}</p>;
    return (
      <ol>
        {items.map((item) => {
          const status = item.status === "requested" ? d.journalAsked
            : item.status === "received" ? d.journalMarked
              : d.logStatus[item.status as keyof typeof d.logStatus] ?? item.status;
          const returned = !item.reason
            ? ""
            : item.reason in ui.documentsUi.reasons || isSystemReasonKey(item.reason)
              ? reasonText(item.reason, ui)
              : fillUi(d.returnedNote, { note: item.reason });
          return (
            <li key={item.id} className={`cl-log-item ${item.status}`}>
              <span className={`cl-log-ico ${item.status}`} aria-hidden="true">
                <Icon name={item.status === "rejected" ? "alert" : item.status === "requested" || item.status === "stored" ? "clock" : "check"} small />
              </span>
              <span className="cl-log-main">
                <span className="cl-log-top">
                  <bdi>{item.label || item.filename}</bdi>
                  <span className={`cl-log-status ${item.status}`}>{status}</span>
                </span>
                <span className="cl-log-sub">
                  <time dateTime={item.at} title={absTime(item.at, lang)}>{relTime(item.at, lang, nowDate)}</time>
                  {item.status === "rejected" && returned ? <> · {returned}</> : null}
                </span>
              </span>
              {item.href ? (
                <button type="button" className="cl-doc-view" onClick={() => setViewer({ files: [{ href: item.href, mime: item.mime, label: item.label || item.filename }], index: 0 })}>
                  {d.view}
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <article className={`cl-case${refreshing ? " refreshing" : ""}`}>
      <Link className="cl-back" href={backHref} scroll={false}>
        <Icon name="chevron" small />
        {t.back}
      </Link>

      <header className="cl-case-head">
        <span className={`cl-avatar lg ${avatarTone(data.name)}`} aria-hidden="true">{initials(data.name)}</span>
        <div className="cl-case-id">
          <h1>
            <bdi>{data.name}</bdi>
            <CaseChip data={data} ui={ui} />
          </h1>
          <p className="cl-case-meta">
            {phone ? (
              <span className="cl-contact">
                {whatsappChatUrl(data.phone) ? (
                  <WhatsAppContactLink href={whatsappChatUrl(data.phone)} label={ui.common.whatsapp} />
                ) : null}
                <PhoneContactLink href={`tel:${data.phone.replace(/[^\d+]/g, "")}`} label={ui.common.phone} />
                <span dir="ltr" className="ltr-isolate">{phone}</span>
              </span>
            ) : null}
            {data.contact?.dealDate ? (
              <span>
                {new Date(data.contact.dealDate).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { month: "long", year: "numeric" })}
              </span>
            ) : data.lastLeadMessageAt ? (
              <span>{relTime(data.lastLeadMessageAt, lang, nowDate)}</span>
            ) : (
              <span>{t.never}</span>
            )}
            {data.test ? <span className="cl-chip test">{t.testChip}</span> : null}
          </p>
        </div>
        <span className="cl-case-actions">
          {canChat ? (
            <button type="button" className="btn-secondary" onClick={openChat}>
              <Icon name="msg" small />
              {t.openChat}
            </button>
          ) : null}
          {data.leadId ? (
            <Link className="btn-secondary" href={`/inbox?leadId=${data.leadId}`}>
              <Icon name="inbox" small />
              {ui.nav.inbox}
            </Link>
          ) : null}
        </span>
      </header>

      {banner}

      {flash ? (
        <p className={`cl-flash ${flash.tone}`} role={flash.tone === "err" ? "alert" : "status"}>{flash.text}</p>
      ) : null}

      {current && current.total > 0 ? (
        <div className="cl-file-progress">
          <div>
            <span>{d.progressTitle}</span>
            <strong>{fillUi(d.progressApproved, { done: current.done, total: current.total })}</strong>
          </div>
          <div className="cl-file-track" aria-hidden="true">
            <i style={{ width: `${Math.round((100 * current.done) / current.total)}%` }} />
          </div>
        </div>
      ) : null}

      <div className="cl-case-split">
      <div className="cl-case-main">

      {data.waves.length ? (
        <section className="cl-checklist" aria-label={current?.label ?? d.waves}>
          <div className="cl-checklist-head">
            <div>
              <h3>{d.docsHeading}</h3>
              <p>{d.docsHint}</p>
            </div>
            {data.task?.kind === "review" && !returning ? (
              <button type="button" className="btn-ghost" onClick={() => setReturning(true)}>
                {d.returnFiles}
              </button>
            ) : null}
          </div>
          {returning ? <p className="cl-return-hint">{d.returnHint}</p> : null}
          {current ? waveBody(current) : null}
          {data.waves
            .filter((wave) => wave !== current && wave.state !== "locked" && wave.total > 0)
            .map((wave) => (
              <details key={wave.id} className="cl-oldwave">
                <summary>
                  <Icon name="check" small />
                  {wave.label}
                  <span className="cl-count">{fillUi(d.docsCount, { done: wave.done, total: wave.total })}</span>
                </summary>
                {waveBody(wave)}
              </details>
            ))}
          {data.waves.filter((wave) => wave.state === "locked").map((wave) => (
            <p key={wave.id} className="cl-locked">
              <Icon name="lock" small />
              <span><strong>{wave.label}</strong> {d.waveLockedBody}</span>
            </p>
          ))}
        </section>
      ) : null}

      </div>

      <aside className="cl-side" aria-label={d.journal}>
        <div className="cl-side-head">
          <h3>{d.journal}</h3>
          {canAct && !returning ? (
            <button type="button" className="btn-secondary cl-request" onClick={() => setRequestTypes([])}>
              <Icon name="plus" small />
              {d.requestDocs}
            </button>
          ) : null}
        </div>
        {data.invite && (data.invite.openerAt || data.invite.startedAt) ? (
          <p className="cl-invite-line">
            <Icon name="msg" small />
            <span>{d.inviteTimeline}</span>
            {[
              data.invite.openerAt ? { at: data.invite.openerAt, label: d.inviteSentAt } : null,
              data.invite.reminderAt ? { at: data.invite.reminderAt, label: d.inviteReminderAt } : null,
              data.invite.startedAt ? { at: data.invite.startedAt, label: d.inviteStartedAt } : null,
            ]
              .filter((step): step is { at: string; label: string } => step !== null)
              .map((step) => (
                <span key={step.label} className="cl-invite-step">
                  {step.label.split("{date}")[0]}
                  <time dateTime={step.at} title={absTime(step.at, lang)}>{relTime(step.at, lang, nowDate)}</time>
                  {step.label.split("{date}")[1] ?? ""}
                </span>
              ))}
          </p>
        ) : null}
        <section className="cl-log" aria-label={d.journal}>{fileLog(data.log)}</section>
        {data.contact && (data.contact.dealDate || data.contact.fields.length) ? (
          <section className="cl-crm" aria-labelledby="cl-crm-title">
            <h3 id="cl-crm-title">{d.fileDetails}</h3>
            <dl>
              {data.contact.dealDate ? (
                <div><dt>{d.dealDate}</dt><dd>{new Date(data.contact.dealDate).toLocaleDateString(lang === "he" ? "he-IL" : "en-GB", { month: "2-digit", year: "numeric" })}</dd></div>
              ) : null}
              {data.contact.fields.map((field) => (
                <div key={field.key}><dt>{field.label}</dt><dd><bdi>{field.value}</bdi></dd></div>
              ))}
            </dl>
          </section>
        ) : null}
        {canChat ? null : <p className="muted">{d.notStartedNoChat}</p>}
      </aside>
      </div>

      {returning ? (
        <div className="cl-actionbar" role="region" aria-label={d.returnTitle}>
          <span className="cl-actionbar-text">{d.returnTitle}</span>
          <button type="button" className="btn-secondary" onClick={() => { setReturning(false); setNotes({}); setFlash(null); }}>{d.cancel}</button>
          <button type="button" className="btn" disabled={!pickedIds.length || busy !== null} aria-busy={busy === "return"} onClick={sendReturn}>
            {fillUi(d.returnSend, { n: pickedIds.length })}
          </button>
        </div>
      ) : null}

      {requestTypes ? (
        <RequestSheet
          data={data}
          ui={ui}
          initialDocTypes={requestTypes}
          onClose={() => setRequestTypes(null)}
          onDone={(ok) => {
            setRequestTypes(null);
            done(ok, d.requestSent);
          }}
        />
      ) : null}

      {chatOpen && data.leadId ? (
        <ChatSheet
          leadId={data.leadId}
          name={data.name}
          ui={ui}
          lang={lang}
          onClose={() => {
            setChatOpen(false);
            // A message sent from the sheet changes the file's last activity.
            startRefresh(() => router.refresh());
          }}
        />
      ) : null}

      {mounted && viewer ? (
        <FileViewer
          viewer={viewer}
          ui={ui}
          onClose={() => setViewer(null)}
          onStep={(delta) =>
            setViewer((currentViewer) => {
              if (!currentViewer) return currentViewer;
              const index = Math.min(currentViewer.files.length - 1, Math.max(0, currentViewer.index + delta));
              return { ...currentViewer, index };
            })
          }
        />
      ) : null}
    </article>
  );
}
