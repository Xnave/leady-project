import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};

const val = (v: unknown) => (v instanceof Date ? v.getTime() : v);
function match(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === "OR") return (want as Row[]).some((w) => match(row, w));
    if (key === "conversation") return ((want as { leadId: { in: unknown[] } }).leadId.in).includes(db.conversation.find((c) => c.id === row.conversationId)?.leadId);
    const have = val(row[key]) as number | null | undefined;
    if (want && typeof want === "object" && !(want instanceof Date)) {
      return Object.entries(want as Row).every(([op, raw]) => {
        const w = val(raw) as number;
        if (op === "not") return (have ?? null) !== w;
        if (op === "in") return (raw as unknown[]).includes(have);
        if (have == null) return false;
        return op === "lte" ? have <= w : op === "lt" ? have < w : op === "gte" ? have >= w : op === "gt" ? have > w : false;
      });
    }
    return (have ?? null) === ((val(want) as number) ?? null);
  });
}
function table(name: string) {
  const find = (a: { where: Row; orderBy?: Record<string, string>; take?: number }) => {
    const rows = db[name].filter((r) => match(r, a.where));
    const [key, dir] = Object.entries(a.orderBy ?? {})[0] ?? [];
    if (key) rows.sort((x, y) => ((val(x[key]) as number) - (val(y[key]) as number)) * (dir === "desc" ? -1 : 1));
    return rows.slice(0, a.take ?? rows.length).map((r) => ({ ...r }));
  };
  return {
    findMany: async (a: Parameters<typeof find>[0]) => find(a),
    findFirst: async (a: Parameters<typeof find>[0]) => find(a)[0] ?? null,
    create: async (a: { data: Row }) => db[name].push(a.data),
    updateMany: async (a: { where: Row; data: Row }) => {
      const rows = db[name].filter((r) => match(r, a.where));
      for (const r of rows) Object.assign(r, a.data);
      return { count: rows.length };
    },
  };
}
const prisma: Record<string, unknown> = Object.fromEntries(
  ["campaign", "campaignSend", "lead", "conversation", "message", "suppression", "adminDecisionLog"].map((n) => [n, table(n)]),
);
prisma.$transaction = (fn: (tx: unknown) => unknown) => fn(prisma);

const generateObject = vi.hoisted(() => vi.fn());
const llmConfigured = vi.hoisted(() => vi.fn(() => true));
const refresh = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("ai", () => ({ generateObject }));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/flow/model", () => ({ chatModel: () => "model", llmConfigured }));
vi.mock("@/lib/crm/refresh", () => ({ safeRefreshLeadState: refresh }));

const { classifyCampaignReply, sendsToReclassify, setManualOutcome } = await import("./classify");
const { recordCampaignReply } = await import("./reply");
const { isMutedByCampaign } = await import("./outreach");

const PHONE = "972501111111";
const SENT = new Date("2027-01-10T08:00:00Z");
const at = (minutes: number) => new Date(SENT.getTime() + minutes * 60_000);
const NOW = at(60);
const OUTCOMES = [
  { key: "not_relevant", label: "לא רלוונטי", description: "" },
  { key: "details_received", label: "פרטים התקבלו", description: "" },
  { key: "postponed", label: "נדחה להמשך", description: "" },
  { key: "c_price", label: "שאל על מחיר", description: "" },
];

function send(over: Row = {}): Row {
  return {
    id: "s1",
    tenantId: "t1",
    phone: PHONE,
    leadId: null,
    status: "sent",
    sentAt: SENT,
    reminderSentAt: null,
    startedAt: null,
    repliedAt: null,
    outcome: "",
    outcomeSource: "",
    outcomeThroughAt: null,
    suggestedStepAt: null,
    params: ["דנה"],
    campaignId: "c1",
    campaign: { name: "Docs", agentReplies: false, replyOutcomes: OUTCOMES, template: { text: "היי {{1}}, שלחת מסמכים?" } },
    tenant: { name: "Biz", timezone: "Asia/Jerusalem", chatLanguage: "he" },
    ...over,
  };
}
const says = (id: string, minutes: number, text: string, over: Row = {}): Row => ({
  id,
  tenantId: "t1",
  conversationId: "cv",
  role: "lead",
  text,
  metadata: {},
  providerMessageId: id,
  createdAt: at(minutes),
  ...over,
});
const answer = (outcome: string, nextStep: unknown = null) => generateObject.mockResolvedValue({ object: { outcome, reason: "כי", nextStep } });
const later = { text: "לחזור", date: "2027-02-10", time: null, quote: "בעוד חודש" };
const FEB10 = "2027-02-10T07:00:00.000Z";

beforeEach(() => {
  generateObject.mockReset();
  llmConfigured.mockReturnValue(true);
  Object.assign(db, {
    campaign: [{ id: "c1", tenantId: "t1", replyOutcomes: OUTCOMES }],
    campaignSend: [send()],
    lead: [{ id: "l1", tenantId: "t1", externalUserId: `+${PHONE}`, nextStepText: null, nextStepAt: null, nextStepSource: "" }],
    conversation: [{ id: "cv", tenantId: "t1", leadId: "l1" }],
    message: [says("m1", 5, "לא")],
    suppression: [],
    adminDecisionLog: [],
  });
});

describe("classifyCampaignReply", () => {
  it("reads the opener and every message together, with files, and gives one result", async () => {
    db.message = [
      says("old", -60, "הודעה ישנה"),
      says("campaign-s1", 0, "היי {{1}}", { role: "agent" }),
      says("m1", 5, "לא"),
      says("m2", 6, "בעצם כן, שלחתי", { metadata: { attachments: [{ filename: "tlush.pdf", mime: "application/pdf" }] } }),
    ];
    answer("details_received");
    expect(await classifyCampaignReply("t1", "s1", NOW)).toEqual({ outcome: "details_received" });
    expect(generateObject).toHaveBeenCalledTimes(1);
    const { prompt } = generateObject.mock.calls[0][0] as { prompt: string };
    expect(prompt).toContain("Business: היי דנה, שלחת מסמכים?");
    expect(prompt).toContain("Sun 2027-01-10 10:05] Person: לא");
    expect(prompt).toContain("Person: בעצם כן, שלחתי [file: tlush.pdf]");
    expect(prompt).not.toContain("הודעה ישנה");
    expect(prompt).not.toContain("{{1}}");
    expect(db.campaignSend[0]).toMatchObject({ outcome: "details_received", outcomeLabel: "פרטים התקבלו", outcomeSource: "auto", outcomeThroughAt: at(6) });
    expect(refresh).toHaveBeenCalledWith("t1", "l1");
  });

  it("does not let a run that read less replace a newer result", async () => {
    generateObject.mockImplementation(async () => {
      // A later message was read and saved by another run while this one was waiting for the model.
      Object.assign(db.campaignSend[0], { outcome: "details_received", outcomeSource: "auto", outcomeThroughAt: at(9) });
      return { object: { outcome: "not_relevant", reason: "", nextStep: null } };
    });
    expect(await classifyCampaignReply("t1", "s1", NOW)).toEqual({ skipped: "stale_or_manual" });
    expect(db.campaignSend[0].outcome).toBe("details_received");
  });

  it("keeps a label set by hand, and goes back to automatic only when asked for that person", async () => {
    db.campaignSend[0].repliedAt = at(5);
    expect(await setManualOutcome("t1", "s1", "c_price", NOW)).toEqual({ ok: true });
    expect(await setManualOutcome("t1", "s1", "nope", NOW)).toEqual({ error: "invalid" });
    answer("not_relevant");
    expect(await classifyCampaignReply("t1", "s1", NOW)).toEqual({ skipped: "stale_or_manual" });
    expect(db.campaignSend[0]).toMatchObject({ outcome: "c_price", outcomeSource: "manual" });
    expect(await sendsToReclassify("t1", "c1")).toEqual([]);
    expect(await sendsToReclassify("t2", "c1", "s1")).toEqual({ error: "not_found" });
    expect(await sendsToReclassify("t1", "c1", "s1")).toEqual(["s1"]);
    expect(await classifyCampaignReply("t1", "s1", NOW)).toEqual({ outcome: "not_relevant" });
  });

  it("keeps the old result when the model fails, and marks unclear without a key", async () => {
    Object.assign(db.campaignSend[0], { outcome: "postponed", outcomeSource: "auto", outcomeThroughAt: at(1) });
    generateObject.mockRejectedValue(new Error("down"));
    await expect(classifyCampaignReply("t1", "s1", NOW)).rejects.toThrow("down");
    expect(db.campaignSend[0].outcome).toBe("postponed");
    llmConfigured.mockReturnValue(false);
    expect(await classifyCampaignReply("t1", "s1", NOW)).toEqual({ outcome: "unclear" });
  });
});

describe("the automatic next step", () => {
  const run = async (minutes = 60) => classifyCampaignReply("t1", "s1", at(minutes));

  it("is set with the person's words, updated by a new date, and removed by another label", async () => {
    db.message = [says("m1", 5, "דברו איתי בעוד חודש")];
    answer("postponed", later);
    await run();
    expect(db.lead[0]).toMatchObject({ nextStepText: 'לחזור ("בעוד חודש")', nextStepSource: "auto" });
    expect((db.lead[0].nextStepAt as Date).toISOString()).toBe(FEB10);
    answer("postponed", { ...later, date: "2027-02-12", time: "10:00" });
    await run();
    expect((db.lead[0].nextStepAt as Date).toISOString()).toBe("2027-02-12T08:00:00.000Z");
    answer("not_relevant");
    await run();
    expect(db.lead[0]).toMatchObject({ nextStepAt: null, nextStepText: null });
    expect(db.adminDecisionLog.map((d) => d.action)).toEqual(["next_step_auto", "next_step_auto", "next_step_auto_removed"]);
  });

  it("is optional, and ignored for any other label", async () => {
    answer("postponed");
    await run();
    answer("not_relevant", later);
    await run();
    expect(db.lead[0].nextStepAt).toBeNull();
  });

  it("never replaces a step a person set; the suggestion stays on the recipient", async () => {
    const own = new Date("2027-01-20T08:00:00Z");
    for (const source of ["manual", ""]) {
      Object.assign(db.lead[0], { nextStepText: "own", nextStepAt: own, nextStepSource: source });
      answer("postponed", later);
      await run();
      answer("not_relevant");
      await run();
      expect(db.lead[0]).toMatchObject({ nextStepText: "own", nextStepAt: own });
    }
    expect((db.campaignSend[0].suggestedStepAt as Date).toISOString()).toBe(FEB10);
  });

  it("does not come back after the owner marked it done, unless the date changes", async () => {
    answer("postponed", later);
    await run();
    Object.assign(db.lead[0], { nextStepText: null, nextStepAt: null, nextStepSource: "done" });
    await run();
    expect(db.lead[0].nextStepAt).toBeNull();
    answer("postponed", { ...later, date: "2027-03-01" });
    await run();
    expect(db.lead[0].nextStepSource).toBe("auto");
  });
});

describe("replies and the mute", () => {
  const second = (over: Row = {}) => send({ id: "s2", campaignId: "c2", sentAt: at(100), campaign: { agentReplies: true, replyOutcomes: [] }, ...over });

  it("records the reply on the campaign that messaged the phone last", async () => {
    db.campaignSend.push(second());
    expect(await recordCampaignReply("t1", PHONE, "כן", at(200), "l1")).toBeNull();
    expect(db.campaignSend[0].repliedAt).toBeNull();
    expect(db.campaignSend[1]).toMatchObject({ repliedAt: at(200), lastReplyAt: at(200), leadId: "l1" });
    // A reminder of the first campaign, sent later, makes it the last one again.
    db.campaignSend[0].reminderSentAt = at(300);
    expect(await recordCampaignReply("t1", PHONE, "כן", at(400))).toEqual({ classifySendId: "s1" });
  });

  it("asks for a classification only when it is on, not manual, and within 30 days", async () => {
    expect(await recordCampaignReply("t1", PHONE, "כן", at(10))).toEqual({ classifySendId: "s1" });
    expect(await recordCampaignReply("t1", PHONE, "כן", at(31 * 24 * 60))).toBeNull();
    expect(db.campaignSend[0].lastReplyAt).toEqual(at(10));
    db.campaignSend[0].outcomeSource = "manual";
    expect(await recordCampaignReply("t1", PHONE, "עוד", at(20))).toBeNull();
    expect(db.campaignSend[0]).toMatchObject({ repliedAt: at(10), lastReplyAt: at(20) });
  });

  it("mutes while the last campaign message is from a muted campaign, for up to 30 days", async () => {
    expect(await isMutedByCampaign("t1", `+${PHONE}`, NOW)).toBe(true);
    expect(await isMutedByCampaign("t1", PHONE, at(31 * 24 * 60))).toBe(false);
    expect(await isMutedByCampaign("t1", "972502222222", NOW)).toBe(false);
    expect(await isMutedByCampaign("t2", PHONE, NOW)).toBe(false);
    db.campaignSend.push(second());
    expect(await isMutedByCampaign("t1", PHONE, at(200))).toBe(false);
  });
});
