"use client";

import { useEffect, useState } from "react";
import { LeadProfilePanel } from "@/components/LeadProfilePanel";
import { FollowUpBar } from "@/components/crm/FollowUpBar";
import { Icon } from "@/components/crm/Icon";
import { LeadNotes } from "@/components/crm/LeadNotes";
import { NextStepEditor } from "@/components/crm/NextStepEditor";
import { TaskCard } from "@/components/crm/TaskCard";
import { crmApi } from "@/components/crm/crm-client";
import { useClock } from "@/components/crm/useClock";
import { useLeadView } from "@/components/crm/useLeadView";
import type { LeadViewDTO } from "@/lib/crm/view";
import type { UiCopy, UiLang } from "@/lib/ui";
import { relTime } from "@/components/crm/format";

type ModalKind = "task" | "reminder" | "next" | "notes";

function telHref(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits ? `tel:+${digits.replace(/^0+/, "")}` : `tel:${phone}`;
}

function ActionCard({
  title,
  detail,
  onClick,
  tone,
  attention,
}: {
  title: string;
  detail?: string;
  onClick: () => void;
  tone?: "warn" | "info" | "accent";
  attention?: boolean;
}) {
  return (
    <button
      type="button"
      className={`mailbox-action card${tone ? ` tone-${tone}` : ""}${attention ? " needs-attention" : ""}`}
      onClick={onClick}
    >
      <span className="mailbox-action-title">
        <Icon name={tone === "warn" ? "hand" : tone === "info" ? "bell" : "calPlus"} small />
        <b>{title}</b>
      </span>
      {detail ? <span className="mailbox-action-detail muted">{detail}</span> : null}
      <Icon name="chevron" small />
    </button>
  );
}

function MailboxModal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="mailbox-modal" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="crm-doc-preview-scrim" aria-label={title} onClick={onClose} />
      <div className="mailbox-modal-card">
        <header className="mailbox-modal-head">
          <b>{title}</b>
          <button type="button" className="crm-ibtn" onClick={onClose} aria-label="Close">
            <Icon name="x" small />
          </button>
        </header>
        <div className="mailbox-modal-body">{children}</div>
      </div>
    </div>
  );
}

export function MailboxContextPanel({
  dto,
  ui,
  lang,
  wonLabel,
  onDtoChange,
}: {
  dto: LeadViewDTO;
  ui: UiCopy;
  lang: UiLang;
  wonLabel: string;
  onDtoChange?: (dto: LeadViewDTO) => void;
}) {
  const lv = useLeadView({ dto, ui, lang, wonLabel, viewScope: "lite" });
  const d = lv.d;
  const clock = useClock();
  const [modal, setModal] = useState<ModalKind | null>(null);

  useEffect(() => {
    onDtoChange?.(d);
  }, [d, onDtoChange]);

  const task = d.openTask;
  const showApproval = task?.kind === "approval";
  const showHandoff = task?.kind === "handoff";
  const showReminder = d.followUpReason === "reminder" && d.due && !task;

  const taskTitle =
    task?.kind === "approval"
      ? ui.crm.reasonsLong.approval
      : task?.kind === "handoff"
        ? ui.crm.reasonsLong.handoff
        : "";

  const taskDetail = task?.request
    ? [task.request.headline, task.request.timeText].filter(Boolean).join(" · ")
    : task?.summary?.trim() || task?.reason || "";

  const reminderDetail = [d.nextStepText?.trim() ? `"${d.nextStepText.trim()}"` : "", clock && d.nextStepAt ? relTime(d.nextStepAt, lang, clock.now) : ""]
    .filter(Boolean)
    .join(" · ");

  const nextDetail =
    d.nextStepText?.trim() ||
    (clock && d.nextStepAt ? relTime(d.nextStepAt, lang, clock.now) : "") ||
    ui.crm.nextPlaceholder;

  const igHandle =
    d.channel === "instagram" && d.handle ? d.handle.replace(/^@/, "") : undefined;

  return (
    <div className="mailbox-context-scroll" aria-label={ui.demo.leadProfile}>
      {(showApproval || showHandoff) && task ? (
        <ActionCard
          title={taskTitle}
          detail={taskDetail}
          tone={showApproval ? "warn" : "accent"}
          attention
          onClick={() => setModal("task")}
        />
      ) : null}
      {showReminder ? (
        <ActionCard
          title={ui.crm.reasonsLong.reminder}
          detail={reminderDetail}
          tone="info"
          attention
          onClick={() => setModal("reminder")}
        />
      ) : null}

      <ActionCard title={ui.crm.nextStep} detail={nextDetail} onClick={() => setModal("next")} />

      <ActionCard
        title={ui.crm.notes}
        detail={d.notes.length ? `${d.notes.length}` : ui.crm.addNote}
        onClick={() => setModal("notes")}
      />

      <LeadProfilePanel
        lang={lang}
        ui={ui}
        leadId={d.id}
        name={d.name}
        phone={d.phone || undefined}
        email={d.email || undefined}
        stage={d.stage}
        wonLabel={wonLabel}
        convoStatus={d.conversationStatus ?? undefined}
        channel={{ provider: d.channel, providerAccountId: "" }}
        waitingHuman={d.conversationStatus === "waiting_human"}
        whatsappUrl={d.waUrl || undefined}
        instagramUrl={d.igUrl || undefined}
        instagramHandle={igHandle}
        telHref={d.phone ? telHref(d.phone) : undefined}
        conversationId={d.conversationId ?? undefined}
        notes={d.notes}
        onDeleteNote={(id) => lv.deleteNote(id)}
        onUpdateNote={(id, body) => lv.updateNote(id, body)}
        showOpenFullLead
      />

      {modal === "task" && task ? (
        <MailboxModal title={taskTitle} onClose={() => setModal(null)}>
          <TaskCard
            key={task.id}
            task={task}
            ui={ui}
            lang={lang}
            clock={clock}
            onDecide={async (requestId, form) => {
              const err = await lv.runTask(() => crmApi.decideRequest(requestId, form));
              if (!err) setModal(null);
              return err;
            }}
            onComplete={async (taskId, form) => {
              const err = await lv.runTask(() => crmApi.completeTask(taskId, form));
              if (!err) setModal(null);
              return err;
            }}
            documents={
              task.code === "document_checklist_complete"
                ? (d.documents?.slots ?? [])
                    .filter((slot) => slot.status === "uploaded" && slot.slotIds.length > 0)
                    .map((slot) => ({ id: slot.id, label: slot.label, slotIds: slot.slotIds }))
                : undefined
            }
          />
        </MailboxModal>
      ) : null}

      {modal === "reminder" ? (
        <MailboxModal title={ui.crm.reasonsLong.reminder} onClose={() => setModal(null)}>
          <FollowUpBar
            dto={d}
            ui={ui}
            lang={lang}
            clock={clock}
            onDone={() => {
              void lv.markDone();
              setModal(null);
            }}
            onChat={() => setModal(null)}
          />
          {d.nextStepText ? (
            <p className="mailbox-reminder-text">
              <bdi>{d.nextStepText}</bdi>
            </p>
          ) : null}
        </MailboxModal>
      ) : null}

      {modal === "next" ? (
        <MailboxModal title={ui.crm.nextStep} onClose={() => setModal(null)}>
          <NextStepEditor
            text={d.nextStepText}
            at={d.nextStepAt}
            auto={d.nextStepAuto}
            ui={ui}
            lang={lang}
            clock={clock}
            onSave={(t, at) => void lv.setNext(t, at)}
            onDone={() => void lv.markDone()}
          />
        </MailboxModal>
      ) : null}

      {modal === "notes" ? (
        <MailboxModal title={ui.crm.notes} onClose={() => setModal(null)}>
          <LeadNotes
            notes={d.notes}
            ui={ui}
            lang={lang}
            clock={clock}
            onAdd={lv.addNote}
            onPin={lv.pinNote}
            onDelete={(id) => lv.deleteNote(id)}
          />
        </MailboxModal>
      ) : null}
    </div>
  );
}