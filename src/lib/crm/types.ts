/**
 * CRM pipeline vocabulary. Pure: no Prisma, no business domain names.
 * Stage ids are fixed for every tenant; labels vary per vertical in UI copy.
 */
export const PIPELINE_STAGES = [
  "new",
  "talking",
  "qualified",
  "link_sent",
  "pending",
  "won",
  "postponed",
  "lost",
  "not_relevant",
] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

/**
 * Open pipeline in rank order. Closed stages sit outside the ranking.
 * `link_sent`: the bot sent a self-serve booking link and the customer completes it on
 * their own; only tenants that send links ever reach it, so the UI hides it until used.
 */
export const RANKED_STAGES = ["new", "talking", "qualified", "link_sent", "pending", "won"] as const;
/**
 * Open leads, for the Active tab. `postponed` is one of them but has no rank: the person
 * asked to talk later, so it is a pause beside the pipeline and not a step in it.
 */
export const ACTIVE_STAGES = ["new", "talking", "qualified", "link_sent", "pending", "postponed"] as const;
export const CLOSED_STAGES = ["lost", "not_relevant"] as const;

export type StageSource = "auto" | "manual";

/** A source's claim about where a lead is. `reason` is shown as "Auto · why". */
export type StageSignal = { stage: PipelineStage; reason: string };

export type FollowUpReason = "handoff" | "approval" | "reminder" | "cold";
export const FOLLOW_UP_PRIORITY: readonly FollowUpReason[] = [
  "handoff",
  "approval",
  "reminder",
  "cold",
];

/** The leads list tabs. */
export type CrmTab = "needs" | "cold" | "active" | "won" | "closed" | "all";

/** Queue tabs: one un-paginated list (capped), most urgent first. */
export function isQueueTab(tab: CrmTab): boolean {
  return tab === "needs" || tab === "cold";
}

/**
 * Reasons that put a lead in "Needs you": a task the owner has to act on. Cold is a
 * time signal, not a task, so it has its own tab ("Gone cold").
 */
export const NEEDS_REASONS: readonly FollowUpReason[] = ["handoff", "approval", "reminder"];

/** Our last message + this many hours without a reply = cold (leaves ~4h of the WhatsApp window). */
export const COLD_AFTER_HOURS = 20;

export function isPipelineStage(v: unknown): v is PipelineStage {
  return typeof v === "string" && (PIPELINE_STAGES as readonly string[]).includes(v);
}

export function isActiveStage(v: string): boolean {
  return (ACTIVE_STAGES as readonly string[]).includes(v);
}

/** Whether silence means the lead went cold. Someone who asked to talk later is expected to be silent. */
export function canGoCold(v: string): boolean {
  return isActiveStage(v) && v !== "postponed";
}

export function isClosedStage(v: string): boolean {
  return (CLOSED_STAGES as readonly string[]).includes(v);
}

/** Index in the open pipeline; -1 for closed stages and `postponed`. */
export function stageRank(stage: PipelineStage): number {
  return (RANKED_STAGES as readonly string[]).indexOf(stage);
}

export function isFollowUpReason(v: unknown): v is FollowUpReason {
  return typeof v === "string" && (FOLLOW_UP_PRIORITY as readonly string[]).includes(v);
}
