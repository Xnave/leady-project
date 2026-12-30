import { beforeEach, describe, expect, it, vi } from "vitest";
import { DECLARATION_VERSION } from "./rules";

const campaignRow = {
  id: "c1",
  tenantId: "t1",
  name: "Refinance",
  templateId: "tpl",
  status: "draft",
  scheduledAt: null as Date | null,
  materializedAt: null as Date | null,
  confirmedAt: null as Date | null,
  confirmedBy: "",
  waitReason: "",
  batchStartAt: 0,
  audience: { kind: "leads", leadIds: ["l1"] } as unknown,
  params: [{ source: "first_name", value: "", fallback: "שלום" }] as unknown,
  template: { status: "APPROVED", body: "היי {{1}}", category: "MARKETING" },
  tenant: { name: "Biz" },
};
const declarations: Record<string, unknown>[] = [];
const updates: Record<string, unknown>[] = [];
const sends: { phone?: string; status?: string }[] = [];
const deleted: Record<string, unknown>[] = [];
const order: string[] = [];
let enabled = true;
let freezeResult: "audience_too_large" | null = null;
let stealDraft = false;

vi.mock("@/lib/db", () => {
  const campaign = {
    findFirst: async ({ where }: { where: { id: string; tenantId: string } }) => {
      if (where.id !== campaignRow.id || where.tenantId !== campaignRow.tenantId) return null;
      const snap = { ...campaignRow };
      if (stealDraft) campaignRow.status = "scheduled";
      return snap;
    },
    updateMany: async (a: { where: { status: string }; data: Record<string, unknown> }) => {
      if (campaignRow.status !== a.where.status) return { count: 0 };
      updates.push(a.data);
      Object.assign(campaignRow, a.data);
      return { count: 1 };
    },
  };
  const ownerDeclaration = {
    create: async (a: { data: Record<string, unknown> }) => {
      order.push("decl");
      declarations.push(a.data);
    },
    upsert: async (a: { create: Record<string, unknown>; update: Record<string, unknown> }) => {
      order.push("decl");
      declarations.push({ ...a.create });
    },
  };
  const campaignSend = {
    createMany: async (a: { data: { phone?: string; status?: string }[] }) => {
      sends.push(...a.data);
      return { count: a.data.length };
    },
    count: async () => sends.length,
    deleteMany: async (a: { where: Record<string, unknown> }) => {
      deleted.push(a.where);
      const before = sends.length;
      for (let i = sends.length - 1; i >= 0; i--) {
        if (sends[i].status === "queued" || sends[i].status === "skipped") sends.splice(i, 1);
      }
      return { count: before - sends.length };
    },
  };
  const clientSource = {
    count: async ({ where }: { where: { id: string; tenantId: string } }) => (where.tenantId === "t1" && where.id === "src-1" ? 1 : 0),
    findMany: async ({ where }: { where: { id?: string; tenantId: string } }) =>
      where.tenantId === "t1" && (!where.id || where.id === "src-1") ? [{ kind: "smartnpv", config: {} }] : [],
  };
  const whatsAppTemplate = {
    findFirst: async ({ where }: { where: { id: string; tenantId: string } }) =>
      where.id === "tpl" && where.tenantId === "t1"
        ? { id: "tpl", status: "APPROVED", body: "היי {{1}}" }
        : where.id === "tpl2" && where.tenantId === "t1"
          ? { id: "tpl2", status: "APPROVED", body: "היי {{1}}" }
          : null,
  };
  return {
    prisma: {
      campaign,
      ownerDeclaration,
      campaignSend,
      whatsAppTemplate,
      clientSource,
      $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ campaign, ownerDeclaration, campaignSend }),
    },
  };
});
vi.mock("./store", () => ({
  loadCampaignSettings: async () => ({ enabled, termsVersion: "2026-11-03", termsAcceptedAt: new Date().toISOString() }),
}));
vi.mock("./engine", () => ({
  parseAudience: (a: unknown) => a,
  parseParamSpecs: (p: unknown) => p,
  previewCampaign: async () => ({
    total: 1,
    eligible: 1,
    skipped: {},
    sample: ["Dana · 972501234567"],
    people: [{ label: "Dana", phone: "972501234567", skipReason: null }],
    costUsd: 0.04,
  }),
  freezeAudience: async (tx: { campaignSend: { createMany: (a: { data: unknown[] }) => Promise<unknown> } }) => {
    if (freezeResult) return freezeResult;
    await tx.campaignSend.createMany({ data: [{ phone: "972501111111", status: "queued" }] });
    order.push("rows");
    return null;
  },
}));

const { actOnCampaign, campaignInputSchema, confirmCampaign, updateCampaign } = await import("./manage");
const actor = { actorUserId: "owner@x", actorLabel: "owner@x" };

const draftBody = {
  name: "Refinance",
  templateId: "tpl",
  audience: { kind: "leads", leadIds: ["l1"] },
  params: [{ source: "first_name", value: "", fallback: "שלום" }],
};

beforeEach(() => {
  campaignRow.status = "draft";
  campaignRow.name = "Refinance";
  campaignRow.templateId = "tpl";
  campaignRow.materializedAt = null;
  campaignRow.confirmedAt = null;
  campaignRow.confirmedBy = "";
  campaignRow.waitReason = "";
  campaignRow.batchStartAt = 0;
  campaignRow.audience = { kind: "leads", leadIds: ["l1"] };
  campaignRow.params = [{ source: "first_name", value: "", fallback: "שלום" }];
  declarations.length = 0;
  updates.length = 0;
  sends.length = 0;
  deleted.length = 0;
  order.length = 0;
  enabled = true;
  freezeResult = null;
  stealDraft = false;
});

describe("confirmCampaign", () => {
  it("refuses without the ticked declaration of the current version", async () => {
    expect(await confirmCampaign("t1", "c1", actor, {})).toEqual({ error: "declaration_required" });
    expect(await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: "old" })).toEqual({
      error: "declaration_required",
    });
    expect(campaignRow.status).toBe("draft");
    expect(declarations).toHaveLength(0);
  });

  it("stores the declaration text, version and actor with the schedule", async () => {
    const res = await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: DECLARATION_VERSION, language: "he" });
    expect(res).toMatchObject({ ok: true, recipients: 1 });
    expect(campaignRow.status).toBe("scheduled");
    expect(campaignRow.materializedAt).toBeInstanceOf(Date);
    expect(sends).toEqual([expect.objectContaining({ phone: "972501111111", status: "queued" })]);
    expect(order).toEqual(["rows", "decl"]);
    expect(declarations).toHaveLength(1);
    expect(declarations[0]).toMatchObject({
      tenantId: "t1",
      campaignId: "c1",
      actorLabel: "owner@x",
      textVersion: DECLARATION_VERSION,
      language: "he",
      recipientCount: 1,
    });
    expect(String(declarations[0].text)).toContain("אחריות מלאה");
  });

  it("cannot confirm twice or confirm another tenant's campaign", async () => {
    const body = { declarationAccepted: true, declarationVersion: DECLARATION_VERSION };
    await confirmCampaign("t1", "c1", actor, body);
    expect(await confirmCampaign("t1", "c1", actor, body)).toEqual({ error: "not_draft" });
    campaignRow.status = "draft";
    expect(await confirmCampaign("t2", "c1", actor, body)).toEqual({ error: "not_found" });
  });

  it("is blocked when the add-on is off", async () => {
    enabled = false;
    expect(await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: DECLARATION_VERSION })).toEqual({
      error: "not_enabled",
    });
  });

  it("does not schedule an audience over the cap", async () => {
    freezeResult = "audience_too_large";
    expect(await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: DECLARATION_VERSION })).toEqual({
      error: "audience_too_large",
    });
    expect(campaignRow.status).toBe("draft");
    expect(declarations).toHaveLength(0);
    expect(sends).toHaveLength(0);
  });

  it("does not change a campaign that left draft during the save", async () => {
    stealDraft = true;
    const res = await updateCampaign("t1", "c1", draftBody);
    expect(res).toEqual({ error: "not_draft" });
    expect(campaignRow.name).toBe("Refinance");
    expect(campaignRow.status).toBe("scheduled");
  });

  it("upserts the declaration on a second confirm after demotion", async () => {
    await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: DECLARATION_VERSION, language: "he" });
    campaignRow.status = "draft";
    campaignRow.materializedAt = null;
    const res = await confirmCampaign("t1", "c1", actor, { declarationAccepted: true, declarationVersion: DECLARATION_VERSION, language: "en" });
    expect(res).toMatchObject({ ok: true });
    expect(declarations).toHaveLength(2);
    expect(declarations[1]).toMatchObject({ language: "en", recipientCount: 1 });
  });
});

describe("campaignInputSchema", () => {
  it("accepts the simple composer payload and fills the hidden defaults", () => {
    const parsed = campaignInputSchema.parse({
      name: "Docs",
      templateId: "tpl",
      audience: {
        kind: "clients",
        sourceId: "all",
        startedYearsAgoMin: null,
        startedYearsAgoMax: null,
        confidence: [],
        includeNoStartedAt: true,
      },
      params: [{ source: "first_name" }, { source: "mapped", key: "transaction_bank" }],
    });
    expect(parsed.goal).toBe("handoff");
    expect(parsed.brief).toBe("");
    expect(parsed.batchSize).toBeNull();
    expect(parsed.sendWindow).toBeNull();
    expect(parsed.followUps).toEqual([]);
    expect(parsed.sendGapMs).toBe(30_000);
    expect(parsed.audience).toMatchObject({ includeNoStartedAt: true, startedYearsAgoMin: null, confidence: [] });
    expect(parsed.params[1]).toMatchObject({ source: "mapped", key: "transaction_bank", value: "", fallback: "" });
  });
});

describe("reminders", () => {
  const send = (over: Record<string, unknown> = {}) => ({ templateId: "tpl2", delayMs: 48 * 3600_000, onSilence: "send", ...over });

  it("accepts two reminders with their own variables, and refuses a third", async () => {
    const own = [{ source: "business_name", value: "", fallback: "", key: "" }];
    expect(await updateCampaign("t1", "c1", { ...draftBody, followUps: [send(), send({ params: own })] })).toEqual({ ok: true });
    expect((campaignRow as Record<string, unknown>).followUps).toEqual([send(), send({ params: own })]);
    expect(await updateCampaign("t1", "c1", { ...draftBody, followUps: [send(), send(), send()] })).toMatchObject({ error: "invalid" });
  });

  it("checks the reminder's own variables against its own template", async () => {
    expect(await updateCampaign("t1", "c1", { ...draftBody, followUps: [send({ params: [] })] })).toEqual({ error: "params_mismatch" });
  });

  it("asks for a run when a waiting campaign's delays change", async () => {
    Object.assign(campaignRow, { status: "scheduled", materializedAt: new Date(), audience: draftBody.audience, followUps: [send()] });
    expect(await updateCampaign("t1", "c1", { ...draftBody, followUps: [send({ delayMs: 3600_000 })] })).toEqual({ ok: true, wake: true });
    expect(await updateCampaign("t1", "c1", { ...draftBody, followUps: [send({ delayMs: 3600_000 })] })).toEqual({ ok: true });
  });
});

describe("updateCampaign audience", () => {
  const base = {
    name: "Changed",
    templateId: "tpl",
    params: [{ source: "first_name", value: "", fallback: "שלום" }],
  };
  const clients = {
    kind: "clients" as const,
    startedYearsAgoMin: null,
    startedYearsAgoMax: null,
    confidence: [] as string[],
    includeNoStartedAt: false,
  };

  it("keeps a source that belongs to this tenant and refuses another", async () => {
    expect(await updateCampaign("t1", "c1", { ...base, audience: { ...clients, sourceId: "src-1" } })).toEqual({ ok: true });
    campaignRow.status = "draft";
    expect(await updateCampaign("t1", "c1", { ...base, audience: { ...clients, sourceId: "other" } })).toEqual({ error: "invalid" });
    campaignRow.status = "draft";
    expect(await updateCampaign("t1", "c1", { ...base, audience: { ...clients, sourceId: "all" } })).toEqual({ ok: true });
  });
});

describe("updateCampaign source fields", () => {
  const clients = { kind: "clients", sourceId: "src-1", startedYearsAgoMin: null, startedYearsAgoMax: null, confidence: [], includeNoStartedAt: true };
  const field = (key: string, fallback = "") => ({ source: "mapped", value: "", fallback, key });
  const save = (over: Record<string, unknown>) => {
    campaignRow.status = "draft";
    return updateCampaign("t1", "c1", { ...draftBody, audience: clients, ...over });
  };

  it("refuses a field the source does not have, unless there is text to use instead", async () => {
    expect(await save({ params: [field("transaction_bank")] })).toEqual({ ok: true });
    expect(await save({ params: [field("city")] })).toEqual({ error: "unknown_field" });
    expect(await save({ params: [field("city", "here")] })).toEqual({ ok: true });
    expect(await save({ params: [field("transaction_bank")], audience: draftBody.audience })).toEqual({ error: "unknown_field" });
  });

  it("checks the reminders too", async () => {
    const reminder = { templateId: "tpl2", delayMs: 3600_000, onSilence: "send", params: [field("city")] };
    expect(await save({ followUps: [reminder] })).toEqual({ error: "unknown_field" });
  });
});

describe("updateCampaign reconfirm", () => {
  beforeEach(() => {
    campaignRow.status = "scheduled";
    campaignRow.materializedAt = new Date("2026-11-01T00:00:00Z");
    campaignRow.confirmedAt = new Date("2026-11-01T00:00:00Z");
    campaignRow.confirmedBy = "owner@x";
    campaignRow.waitReason = "waiting_for_clients";
    sends.push(
      { phone: "972501111111", status: "queued" },
      { phone: "972502222222", status: "skipped" },
      { phone: "972503333333", status: "sent" },
    );
  });

  it("keeps schedule and freeze when only sendGapMs changes", async () => {
    const res = await updateCampaign("t1", "c1", { ...draftBody, sendGapMs: 45_000 });
    expect(res).toEqual({ ok: true });
    expect(campaignRow.status).toBe("scheduled");
    expect(campaignRow.materializedAt).toBeInstanceOf(Date);
    expect(campaignRow.waitReason).toBe("waiting_for_clients");
    expect(deleted).toHaveLength(0);
    expect(sends).toHaveLength(3);
  });

  it("demotes to draft and clears queued rows when audience changes", async () => {
    const res = await updateCampaign("t1", "c1", {
      ...draftBody,
      audience: { kind: "leads", leadIds: ["l1", "l2"] },
    });
    expect(res).toEqual({ ok: true, needsReconfirm: true });
    expect(campaignRow.status).toBe("draft");
    expect(campaignRow.materializedAt).toBeNull();
    expect(campaignRow.confirmedAt).toBeNull();
    expect(campaignRow.confirmedBy).toBe("");
    expect(campaignRow.waitReason).toBe("");
    expect(deleted).toHaveLength(1);
    expect(sends).toEqual([{ phone: "972503333333", status: "sent" }]);
  });

  it("keeps freeze when params or template change", async () => {
    expect(
      await updateCampaign("t1", "c1", {
        ...draftBody,
        params: [{ source: "first_name", value: "", fallback: "Hi" }],
      }),
    ).toEqual({ ok: true });
    expect(campaignRow.status).toBe("scheduled");
    expect(campaignRow.materializedAt).toBeInstanceOf(Date);
    expect(deleted).toHaveLength(0);

    expect(await updateCampaign("t1", "c1", { ...draftBody, templateId: "tpl2", name: "Refinance" })).toEqual({ ok: true });
    expect(campaignRow.status).toBe("scheduled");
    expect(campaignRow.materializedAt).toBeInstanceOf(Date);
    expect(sends).toHaveLength(3);
  });
});

describe("actOnCampaign", () => {
  it("asks the next run to sample the batch and does not sample it now", async () => {
    campaignRow.status = "paused";
    campaignRow.batchStartAt = 4;
    expect(await actOnCampaign("t1", "c1", "resume")).toMatchObject({ status: "scheduled" });
    expect(updates.at(-1)).toMatchObject({ resetBatch: true, status: "scheduled" });
    expect(updates.at(-1)).not.toHaveProperty("batchStartAt");
    expect(campaignRow.batchStartAt).toBe(4);
  });
});
