import { z } from "zod";
import type { PipelineStage } from "@/lib/crm/types";

/**
 * What a campaign reply can be sorted into. Pure, so the editor can use it too.
 * Three labels are built in and move the lead's stage. Any other label is the
 * owner's own and only shows up as a label. `unclear` is always available and is
 * never listed in the campaign settings.
 */
export const BUILTIN_OUTCOMES = ["not_relevant", "details_received", "postponed"] as const;
export type BuiltinOutcome = (typeof BUILTIN_OUTCOMES)[number];
export const UNCLEAR_OUTCOME = "unclear";
export const MAX_OUTCOMES = 10;

const OUTCOME_STAGE: Record<BuiltinOutcome, PipelineStage> = {
  not_relevant: "not_relevant",
  details_received: "qualified",
  postponed: "postponed",
};

export const replyOutcomeSchema = z.object({
  /** Stable id. A built-in id carries the stage; an owner's label gets a generated one. */
  key: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  label: z.string().trim().min(1).max(40),
  /** When to use it, in the owner's words. The model reads this. */
  description: z.string().trim().max(200).default(""),
});
export type ReplyOutcome = z.infer<typeof replyOutcomeSchema>;

export const replyOutcomesSchema = z
  .array(replyOutcomeSchema)
  .max(MAX_OUTCOMES)
  .refine((list) => new Set(list.map((o) => o.key)).size === list.length && list.every((o) => o.key !== UNCLEAR_OUTCOME));

/** The labels stored on a campaign. Empty means replies are not classified. */
export function parseReplyOutcomes(raw: unknown): ReplyOutcome[] {
  const parsed = replyOutcomesSchema.safeParse(raw);
  return parsed.success ? parsed.data : [];
}

export function isBuiltinOutcome(key: string): key is BuiltinOutcome {
  return (BUILTIN_OUTCOMES as readonly string[]).includes(key);
}

/** The stage a label moves the lead to. Null for the owner's own labels and for `unclear`. */
export function outcomeStage(key: string): PipelineStage | null {
  return isBuiltinOutcome(key) ? OUTCOME_STAGE[key] : null;
}

/** Built-in labels follow the screen's language. The rest show what the owner typed. */
export function outcomeText(key: string, stored: string, labels: Record<BuiltinOutcome | "unclear", string>): string {
  return isBuiltinOutcome(key) || key === UNCLEAR_OUTCOME ? labels[key as BuiltinOutcome | "unclear"] : stored || key;
}
