/** Where one recipient stands. Pure, shared by the campaign page and its table. */
export const PROGRESS = ["sent", "reminder_1", "reminder_2", "answered", "queued", "sending", "skipped", "failed", "unknown"] as const;
export type Progress = (typeof PROGRESS)[number];

/** An answer wins over the reminder that led to it. */
export function progressOf(row: { status: string; remindersSent: number; answered: boolean }): Progress {
  if (row.answered) return "answered";
  if (row.status !== "sent") return (PROGRESS as readonly string[]).includes(row.status) ? (row.status as Progress) : "unknown";
  return row.remindersSent >= 2 ? "reminder_2" : row.remindersSent === 1 ? "reminder_1" : "sent";
}

/** Answered, with no label yet. */
export const UNCLASSIFIED = "none";

export type RecipientCounts = { progress: Record<Progress, number>; outcomes: Record<string, number> };

export function countRecipients(groups: { status: string; remindersSent: number; answered: boolean; outcome: string; count: number }[]): RecipientCounts {
  const progress = Object.fromEntries(PROGRESS.map((p) => [p, 0])) as Record<Progress, number>;
  const outcomes: Record<string, number> = {};
  for (const g of groups) {
    progress[progressOf(g)] += g.count;
    if (!g.answered) continue;
    const key = g.outcome || UNCLASSIFIED;
    outcomes[key] = (outcomes[key] ?? 0) + g.count;
  }
  return { progress, outcomes };
}
