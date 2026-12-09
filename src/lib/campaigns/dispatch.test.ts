import { beforeEach, describe, expect, it, vi } from "vitest";

const campaign = {
  id: "c1",
  tenantId: "t1",
  status: "scheduled",
  lastKickAt: null as Date | null,
};

const sends: { tenantId: string; status: string; providerConversationId?: string }[] = [];

vi.mock("@/lib/db", () => ({
  prisma: {
    campaign: {
      findFirst: async ({ where }: { where: { id: string; tenantId: string } }) =>
        where.id === campaign.id && where.tenantId === campaign.tenantId
          ? { status: campaign.status, lastKickAt: campaign.lastKickAt }
          : null,
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; tenantId: string; status?: { in: string[] }; OR?: unknown[] };
        data: { lastKickAt: Date };
      }) => {
        if (where.id !== campaign.id || where.tenantId !== campaign.tenantId) return { count: 0 };
        if (where.status && !where.status.in.includes(campaign.status)) return { count: 0 };
        if (where.OR && campaign.lastKickAt) {
          const min = (where.OR[1] as { lastKickAt: { lte: Date } }).lastKickAt.lte;
          if (campaign.lastKickAt > min) return { count: 0 };
        }
        campaign.lastKickAt = data.lastKickAt;
        return { count: 1 };
      },
    },
    campaignSend: {
      count: async ({
        where,
      }: {
        where: { tenantId: string; status: string; providerConversationId?: string };
      }) =>
        sends.filter((s) => {
          if (s.tenantId !== where.tenantId || s.status !== where.status) return false;
          if (where.providerConversationId !== undefined && (s.providerConversationId ?? "") !== where.providerConversationId) {
            return false;
          }
          return true;
        }).length,
    },
  },
}));

vi.mock("@/inngest/client", () => ({ inngest: { send: vi.fn(async () => undefined) } }));
vi.mock("@/lib/dev-auth-bypass", () => ({ isProductionRuntime: () => true }));
vi.mock("./engine", () => ({
  prepareCampaignRun: vi.fn(),
  sendCampaignChunk: vi.fn(),
  finishCampaignRun: vi.fn(),
}));

describe("claimCampaignKick", () => {
  beforeEach(() => {
    campaign.status = "scheduled";
    campaign.lastKickAt = null;
    sends.length = 0;
  });

  it("claims a runnable campaign", async () => {
    const { claimCampaignKick } = await import("./dispatch");
    const now = new Date("2026-12-07T12:00:00Z");
    await expect(claimCampaignKick("t1", "c1", now)).resolves.toEqual({ ok: true });
    expect(campaign.lastKickAt).toEqual(now);
  });

  it("rejects when a claim without conversation id is in flight", async () => {
    sends.push({ tenantId: "t1", status: "sending", providerConversationId: "" });
    const { claimCampaignKick } = await import("./dispatch");
    await expect(claimCampaignKick("t1", "c1", new Date())).resolves.toEqual({ error: "busy" });
  });

  it("allows a kick while accepted sends await delivery webhooks", async () => {
    sends.push({ tenantId: "t1", status: "sending", providerConversationId: "conv_1" });
    const { claimCampaignKick } = await import("./dispatch");
    await expect(claimCampaignKick("t1", "c1", new Date("2026-12-07T12:00:00Z"))).resolves.toEqual({ ok: true });
  });

  it("rejects kicks inside the min delay", async () => {
    const { claimCampaignKick, CAMPAIGN_KICK_MIN_MS } = await import("./dispatch");
    const first = new Date("2026-12-07T12:00:00Z");
    await claimCampaignKick("t1", "c1", first);
    await expect(claimCampaignKick("t1", "c1", new Date(first.getTime() + CAMPAIGN_KICK_MIN_MS - 1))).resolves.toEqual({
      error: "too_soon",
    });
  });

  it("rejects non-runnable statuses", async () => {
    campaign.status = "paused";
    const { claimCampaignKick } = await import("./dispatch");
    await expect(claimCampaignKick("t1", "c1", new Date())).resolves.toEqual({ error: "not_runnable" });
  });
});
