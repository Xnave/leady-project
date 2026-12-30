"use client";

import { useState } from "react";
import type { LeadViewDTO } from "@/lib/crm/view";
import { isClosedStage, RANKED_STAGES, type PipelineStage } from "@/lib/crm/types";
import type { UiCopy } from "@/lib/ui";
import { Icon } from "./Icon";
import { autoReasonKey, manualStageActor } from "./lead-view";
import { isColdNow } from "./rows";
import { StageMenu, stageLabel } from "./StageMenu";

/** "Auto · bot is talking" or "Manual · Snir · Price". */
export function stageWhy(dto: Pick<LeadViewDTO, "stage" | "stageSource" | "stageReason" | "timeline">, ui: UiCopy): string {
  if (dto.stageSource === "manual") {
    return [ui.crm.manual, manualStageActor(dto), dto.stageReason.trim()].filter(Boolean).join(" · ");
  }
  const key = autoReasonKey(dto.stageReason);
  const why = key ? ui.crm.autoReasons[key] : "";
  return why ? `${ui.crm.auto} · ${why}` : ui.crm.auto;
}

/**
 * Points for the open pipeline (`link_sent` only while the lead is on it). A lead off the pipeline (lost / not relevant / postponed) shows every
 * point dashed and none current; its stage is on the chip below. The chip opens the
 * same `StageMenu` as the list.
 */
export function StageStepper({
  dto,
  ui,
  wonLabel,
  onPick,
}: {
  dto: LeadViewDTO;
  ui: UiCopy;
  wonLabel: string;
  onPick: (stage: PipelineStage, reason: string) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closed = isClosedStage(dto.stage) || dto.stage === "postponed";
  const steps = RANKED_STAGES.filter((s) => s !== "link_sent" || dto.stage === "link_sent");
  const cur = (steps as readonly PipelineStage[]).indexOf(dto.stage);
  const label = stageLabel(ui, wonLabel, dto.stage);

  return (
    <div className="crm-stepper">
      <div className={["crm-steps", closed && "closed", isColdNow(dto) && "cold"].filter(Boolean).join(" ")} aria-hidden="true">
        {steps.map((s, i) => {
          const cls = closed ? "" : i < cur ? " done" : i === cur ? " cur" : "";
          return (
            <span key={s} className={`crm-st${cls}`}>
              <span className="crm-st-pt" />
              {i < steps.length - 1 ? <span className="crm-st-ln" /> : null}
            </span>
          );
        })}
      </div>
      <div className="crm-step-labels" aria-hidden="true">
        {steps.map((s) => (
          <span key={s} className={s === dto.stage ? "cur" : undefined}>
            {stageLabel(ui, wonLabel, s)}
          </span>
        ))}
      </div>
      <div className="crm-stage-row">
        <button
          type="button"
          className={`crm-stage crm-s-${dto.stage}`}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          aria-label={`${ui.crm.cols.stage}: ${label}`}
          onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
        >
          <span className="crm-sdot" />
          {label}
          <Icon name="down" small />
        </button>
        <span className="crm-src">{stageWhy(dto, ui)}</span>
      </div>
      {anchor ? (
        <StageMenu
          anchor={anchor}
          current={dto.stage}
          ui={ui}
          wonLabel={wonLabel}
          onPick={onPick}
          onClose={() => setAnchor(null)}
        />
      ) : null}
    </div>
  );
}
