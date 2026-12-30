"use client";

import { useEffect, useRef, useState } from "react";
import type { LeadViewDTO, LeadViewScope } from "@/lib/crm/view";
import { fillUi, type UiCopy } from "@/lib/ui";
import { DocumentChecklist } from "./DocumentChecklist";
import { FollowUpBar } from "./FollowUpBar";
import { initials } from "./format";
import { LeadChat } from "./LeadChat";
import { LeadDetails } from "./LeadDetails";
import { LeadNotes } from "./LeadNotes";
import { LeadTabs, type LeadTab } from "./LeadTabs";
import { LeadTimeline } from "./LeadTimeline";
import { NextStepEditor } from "./NextStepEditor";
import { StageStepper } from "./StageStepper";
import { TaskCard } from "./TaskCard";
import { useClock } from "./useClock";
import { avatarDotClass, type PeekReport } from "./rows";
import { useLeadView } from "./useLeadView";
import { crmApi } from "./crm-client";

type Props = {
  dto: LeadViewDTO;
  ui: UiCopy;
  lang: "he" | "en";
  variant: "peek" | "page";
  /** Row fields changed by an action here: optimistic, then confirmed (or failed, to roll back). */
  onChanged?: (report: PeekReport) => void;
  wonLabel: string;
  /** Controlled tab, so the peek keeps the tab while j/k moves between leads. */
  tab?: LeadTab;
  onTab?: (t: LeadTab) => void;
  /** Id for the name heading (the peek's `aria-labelledby`). */
  headingId?: string;
  /** Reload scope after mutations (peek stays lite until Activity/Details loads full). */
  viewScope?: LeadViewScope;
  /** Instant peek: lite fetch still in flight; chat shows skeletons. */
  chatLoading?: boolean;
};

/**
 * One lead: header with the stage stepper, the follow-up bar (the view's only primary
 * action), next step, internal notes, and the Conversation / Activity / Details tabs.
 * `peek` stacks everything in one column; `page` puts next step, notes and details in
 * a side column.
 */
export function LeadView({ dto, ui, lang, variant, onChanged, wonLabel, tab: tabProp, onTab, headingId, viewScope = "full", chatLoading = false }: Props) {
  const lv = useLeadView({ dto, ui, lang, wonLabel, onChanged, viewScope });
  const d = lv.d;
  const clock = useClock();
  const [ownTab, setOwnTab] = useState<LeadTab>("chat");
  const tab = tabProp ?? ownTab;
  const setTab = onTab ?? setOwnTab;
  const rootRef = useRef<HTMLDivElement>(null);
  const [focusComposer, setFocusComposer] = useState(0);

  // "Send message" on a cold lead: open the chat and put the cursor in the composer.
  useEffect(() => {
    if (!focusComposer) return;
    const input = rootRef.current?.querySelector<HTMLInputElement>(".crm-lv-chat .composer input");
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "nearest" });
  }, [focusComposer]);

  const head = (
    <header className="crm-lv-head">
      <div className="crm-lv-id">
        <span className="crm-av lg" aria-hidden="true">
          {initials(d.name)}
          <span className={`crm-av-ch ${avatarDotClass(d)}`} />
        </span>
        <div className="crm-lv-who">
          <h2 id={headingId}>
            <bdi>{d.name}</bdi>
            {d.demo ? <span className="badge badge-demo">{ui.common.demo}</span> : null}
          </h2>
          <div className="crm-lv-meta">
            <span className="ltr-isolate">{d.handle}</span>
            {d.intent ? (
              <span>
                {ui.common.intent}: <bdi>{d.intent}</bdi>
              </span>
            ) : null}
            {d.replyLabel ? (
              <span title={d.replyReason || undefined}>
                {fillUi(ui.crm.campaignReply, { campaign: d.replyCampaign ?? "" })}: <bdi>{d.replyLabel}</bdi>
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <StageStepper dto={d} ui={ui} wonLabel={wonLabel} onPick={lv.setStage} />
    </header>
  );

  const fubar = (
    <FollowUpBar
      dto={d}
      ui={ui}
      lang={lang}
      clock={clock}
      onDone={() => void lv.markDone()}
      onChat={() => {
        setTab("chat");
        setFocusComposer((n) => n + 1);
      }}
    />
  );

  // The open handoff / approval, acted on here. It replaces the follow-up bar's CTA for those reasons.
  const task = d.openTask ? (
    <TaskCard
      key={d.openTask.id}
      task={d.openTask}
      ui={ui}
      lang={lang}
      clock={clock}
      onDecide={(requestId, form) => lv.runTask(() => crmApi.decideRequest(requestId, form))}
      onComplete={(taskId, form) => lv.runTask(() => crmApi.completeTask(taskId, form))}
      documents={
        d.openTask?.code === "document_checklist_complete"
          ? (d.documents?.slots ?? [])
              .filter((slot) => slot.status === "uploaded" && slot.slotIds.length > 0)
              .map((slot) => ({ id: slot.id, label: slot.label, slotIds: slot.slotIds }))
          : undefined
      }
    />
  ) : null;

  const reviewTaskId = d.openTask?.code === "document_checklist_complete" ? d.openTask.id : "";
  const documents = (
    <DocumentChecklist
      leadId={d.id}
      checklist={d.documents}
      ui={ui}
      lang={lang}
      onReturn={reviewTaskId ? (form) => lv.runTask(() => crmApi.completeTask(reviewTaskId, form)) : undefined}
    />
  );

  const next = (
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
  );

  // The list's "Where it stands" cell is one truncated line; here it is shown in full.
  // Skipped when it is just the next step, which the editor below already shows.
  const standText = d.stand.trim();
  const stand =
    standText && standText !== d.nextStepText?.trim() ? (
      <section className="crm-sec" aria-label={ui.crm.cols.stand}>
        <div className="crm-sec-h">{ui.crm.cols.stand}</div>
        <p className="crm-stand-full">
          <bdi>{standText}</bdi>
        </p>
      </section>
    ) : null;

  const notes = <LeadNotes notes={d.notes} ui={ui} lang={lang} clock={clock} onAdd={lv.addNote} onPin={lv.pinNote} />;

  const tabs = (
    <LeadTabs
      tab={tab}
      onTab={setTab}
      ui={ui}
      hide={variant === "page" ? ["details"] : undefined}
      panels={{
        chat: () => <LeadChat dto={d} ui={ui} lang={lang} chatLoading={chatLoading} onSent={() => void lv.reload()} />,
        activity: () => <LeadTimeline timeline={d.timeline} ui={ui} lang={lang} clock={clock} wonLabel={wonLabel} />,
        details: () => <LeadDetails dto={d} ui={ui} />,
      }}
    />
  );

  if (variant === "page") {
    return (
      <div ref={rootRef} className="crm-full">
        <div className="crm-full-main">
          {head}
          {task}
          {documents}
          {fubar}
          {tabs}
        </div>
        <aside className="crm-full-side">
          {stand}
          {next}
          {notes}
          <LeadDetails dto={d} ui={ui} />
        </aside>
      </div>
    );
  }

  return (
    <div ref={rootRef} className="crm-lv">
      {head}
      {task}
      {documents}
      {fubar}
      {stand}
      {next}
      {notes}
      <div className="crm-lv-tabwrap">{tabs}</div>
    </div>
  );
}
