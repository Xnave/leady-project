import { beforeEach, describe, expect, it, vi } from "vitest";

type SendRow = {
  id: string;
  tenantId: string;
  campaignId: string;
  status: string;
  error: string;
  providerConversationId: string | null;
  accountId?: string;
  threadRecordedAt?: Date | null;
};

const sends: SendRow[] = [];
const campaignStatus = { value: "sending" };
const finishCampaignRun = vi.fn(async (_tenantId: string, _campaignId: string) => "scheduled");

vi.mock("@/lib/db", () => ({
  prisma: {
    campaignSend: {
      findMany: async ({
        where,
        select,
      }: {
        where: Record<string, unknown>;
        select?: Record<string, boolean>;
      }) => {
        const rows = sends.filter((s) => {
          if (where.providerConversationId && s.providerConversationId !== where.providerConversationId) return false;
          if (where.id && Array.isArray((where.id as { in?: string[] }).in)) {
            if (!(where.id as { in: string[] }).in.includes(s.id)) return false;
          }
          if (typeof where.status === "string" && s.status !== where.status) return false;
          const statusIn = (where.status as { in?: string[] } | undefined)?.in;
          if (statusIn && !statusIn.includes(s.status)) return false;
          const campaign = where.campaign as { template?: { accountId?: string } } | undefined;
          if (campaign?.template?.accountId && s.accountId !== campaign.template.accountId) return false;
          return true;
        });
        return rows.map((r) => ({
          id: r.id,
          tenantId: r.tenantId,
          campaignId: r.campaignId,
          phone: "972500000004",
          name: "Drip",
          contactId: null,
          leadId: null,
          threadRecordedAt: r.threadRecordedAt ?? null,
          ...(select?.providerConversationId ? { providerConversationId: r.providerConversationId ?? "" } : {}),
        }));
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] }; status: string | { in: string[] } };
        data: { status: string; error?: string };
      }) => {
        let count = 0;
        for (const row of sends) {
          if (!where.id.in.includes(row.id)) continue;
          if (typeof where.status === "string") {
            if (row.status !== where.status) continue;
          } else if (!where.status.in.includes(row.status)) continue;
          row.status = data.status;
          if (data.error !== undefined) row.error = data.error;
          count += 1;
        }
        return { count };
      },
      count: async ({ where }: { where?: { campaignId?: string; status?: string } } = {}) =>
        sends.filter((s) => {
          if (where?.campaignId && s.campaignId !== where.campaignId) return false;
          if (where?.status && s.status !== where.status) return false;
          return true;
        }).length,
    },
    campaign: {
      findFirst: async () => ({
        id: "c1",
        status: campaignStatus.value,
        template: { text: "hi" },
        audience: { kind: "clients", sourceId: "src-1" },
      }),
      updateMany: async () => ({ count: 1 }),
    },
  },
}));

vi.mock("./engine", () => ({
  ensureCampaignThread: vi.fn(async () => undefined),
  finishCampaignRun: (tenantId: string, campaignId: string) => finishCampaignRun(tenantId, campaignId),
}));

describe("applyCampaignDeliveryFailure", () => {
  beforeEach(() => {
    sends.length = 0;
    campaignStatus.value = "sending";
    finishCampaignRun.mockClear();
  });

  it("marks matching sending rows failed with packed error and parks the campaign", async () => {
    sends.push({
      id: "s1",
      tenantId: "t1",
      campaignId: "c1",
      status: "sending",
      error: "",
      providerConversationId: "conv_1",
      accountId: "acc_1",
    });
    const { applyCampaignDeliveryFailure } = await import("./delivery-failure");
    const n = await applyCampaignDeliveryFailure({
      conversationId: "conv_1",
      accountId: "acc_1",
      code: "131026",
      message: "WhatsApp could not deliver this message.",
    });
    expect(n).toBe(1);
    expect(sends[0]).toMatchObject({
      status: "failed",
      error: "131026:WhatsApp could not deliver this message.",
    });
    expect(finishCampaignRun).toHaveBeenCalledWith("t1", "c1");
  });

  it("returns 0 when no campaign send matches", async () => {
    const { applyCampaignDeliveryFailure } = await import("./delivery-failure");
    const n = await applyCampaignDeliveryFailure({
      conversationId: "missing",
      accountId: "",
      code: "131049",
      message: "marketing limited",
    });
    expect(n).toBe(0);
    expect(finishCampaignRun).not.toHaveBeenCalled();
  });

  it("returns 0 when accountId is present but matches no template", async () => {
    sends.push({
      id: "s1b",
      tenantId: "t1",
      campaignId: "c1",
      status: "sending",
      error: "",
      providerConversationId: "conv_1b",
      accountId: "acc_real",
    });
    const { applyCampaignDeliveryFailure } = await import("./delivery-failure");
    const n = await applyCampaignDeliveryFailure({
      conversationId: "conv_1b",
      accountId: "acc_wrong",
      code: "131026",
      message: "undeliverable",
    });
    expect(n).toBe(0);
    expect(sends[0]).toMatchObject({ status: "sending", error: "" });
    expect(finishCampaignRun).not.toHaveBeenCalled();
  });
});

describe("applyCampaignDeliverySuccess", () => {
  beforeEach(() => {
    sends.length = 0;
    campaignStatus.value = "sending";
    finishCampaignRun.mockClear();
  });

  it("marks matching sending rows sent and parks the campaign", async () => {
    sends.push({
      id: "s2",
      tenantId: "t1",
      campaignId: "c1",
      status: "sending",
      error: "",
      providerConversationId: "conv_2",
      threadRecordedAt: new Date(),
    });
    const { applyCampaignDeliverySuccess } = await import("./delivery-failure");
    const n = await applyCampaignDeliverySuccess({ conversationId: "conv_2", accountId: "" });
    expect(n).toBe(1);
    expect(sends[0]).toMatchObject({ status: "sent", error: "" });
    expect(finishCampaignRun).toHaveBeenCalledWith("t1", "c1");
  });

  it("does not finish when the campaign is already parked", async () => {
    campaignStatus.value = "scheduled";
    sends.push({
      id: "s3",
      tenantId: "t1",
      campaignId: "c1",
      status: "sending",
      error: "",
      providerConversationId: "conv_3",
      threadRecordedAt: new Date(),
    });
    const { applyCampaignDeliverySuccess } = await import("./delivery-failure");
    await applyCampaignDeliverySuccess({ conversationId: "conv_3", accountId: "" });
    expect(finishCampaignRun).not.toHaveBeenCalled();
  });

  it("returns 0 when accountId is present but matches no template", async () => {
    sends.push({
      id: "s4",
      tenantId: "t1",
      campaignId: "c1",
      status: "sending",
      error: "",
      providerConversationId: "conv_4",
      accountId: "acc_real",
      threadRecordedAt: new Date(),
    });
    const { applyCampaignDeliverySuccess } = await import("./delivery-failure");
    const n = await applyCampaignDeliverySuccess({ conversationId: "conv_4", accountId: "acc_wrong" });
    expect(n).toBe(0);
    expect(sends[0]).toMatchObject({ status: "sending" });
    expect(finishCampaignRun).not.toHaveBeenCalled();
  });
});
