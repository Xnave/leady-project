import { expect, it } from "vitest";
import { outcomeText, parseReplyOutcomes } from "./outcomes";
import { countRecipients, progressOf } from "./progress";

it("shows an answer over the reminder that led to it, and leaves other statuses alone", () => {
  expect(progressOf({ status: "sent", remindersSent: 0, answered: false })).toBe("sent");
  expect(progressOf({ status: "sent", remindersSent: 2, answered: false })).toBe("reminder_2");
  expect(progressOf({ status: "sent", remindersSent: 1, answered: true })).toBe("answered");
  expect(progressOf({ status: "skipped", remindersSent: 0, answered: false })).toBe("skipped");
});

it("counts progress and labels", () => {
  const g = { status: "sent", remindersSent: 0, answered: true, outcome: "", count: 2 };
  const counts = countRecipients([g, { ...g, outcome: "postponed", count: 3 }, { ...g, answered: false, remindersSent: 1, count: 4 }]);
  expect(counts.progress).toMatchObject({ answered: 5, reminder_1: 4, sent: 0 });
  expect(counts.outcomes).toEqual({ none: 2, postponed: 3 });
});

it("reads stored labels, and refuses duplicates and the reserved one", () => {
  const own = { key: "c_1", label: "Price", description: "" };
  expect(parseReplyOutcomes([own])).toEqual([own]);
  expect(parseReplyOutcomes([own, own])).toEqual([]);
  expect(parseReplyOutcomes([{ ...own, key: "unclear" }])).toEqual([]);
  const labels = { not_relevant: "N", details_received: "D", postponed: "P", unclear: "U" };
  expect(outcomeText("postponed", "נדחה", labels)).toBe("P");
  expect(outcomeText("c_1", "Price", labels)).toBe("Price");
});
