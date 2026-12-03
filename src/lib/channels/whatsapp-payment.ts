import { prisma } from "@/lib/db";
import { ZernioApiError } from "@/lib/zernio";

/** "" until a template send tells us. "active" a send was accepted, "missing" / "unpaid" a billing refusal, "failed" Meta rejected the attempt for another reason. */
export type WhatsAppPaymentStatus = "" | "active" | "missing" | "unpaid" | "failed";

export type WhatsAppPaymentSnapshot = {
  status: WhatsAppPaymentStatus;
  checkedAt: string | null;
  detail: string;
};

const KNOWN = new Set<WhatsAppPaymentStatus>(["active", "missing", "unpaid", "failed"]);

/**
 * A 402 is Meta saying the account cannot send template messages.
 * `payment_required` is a failed charge. Every other 402 means no payment method.
 * A sandbox 403 and any other rejection are not a billing result.
 */
export function whatsAppPaymentSignal(err: unknown): { status: "missing" | "unpaid"; detail: string } | null {
  if (!(err instanceof ZernioApiError) || err.status !== 402) return null;
  const blob = `${err.code ?? ""} ${err.message}`.toLowerCase();
  const detail = err.message.replace(/^Zernio \d+:\s*/, "").slice(0, 300);
  if (blob.includes("payment_required") && !blob.includes("payment_method")) {
    return { status: "unpaid", detail };
  }
  return { status: "missing", detail };
}

/**
 * Writes the last template attempt onto the WhatsApp channel.
 * The colored status changes when `status` is set: a paid send, a 402, or a failed attempt.
 * A template Meta accepted stamps the time and the detail and leaves the color as it was.
 */
export async function noteChannelTemplateAttempt(
  accountId: string,
  detail: string,
  status?: Exclude<WhatsAppPaymentStatus, "">,
  now = new Date(),
): Promise<void> {
  const id = accountId.trim();
  if (!id) return;
  await prisma.channelConnection.updateMany({
    where: { provider: "whatsapp", providerExternalId: id },
    data: {
      waPaymentCheckedAt: now,
      waPaymentDetail: detail.slice(0, 300),
      ...(status ? { waPaymentStatus: status } : {}),
    },
  });
}

export async function rememberWhatsAppPayment(
  accountId: string,
  status: Exclude<WhatsAppPaymentStatus, "">,
  detail = "",
  now = new Date(),
): Promise<void> {
  await noteChannelTemplateAttempt(accountId, detail, status, now);
}

/** The live WhatsApp channel's last billing result, or null when no number is connected. */
export async function whatsAppPaymentForTenant(tenantId: string): Promise<WhatsAppPaymentSnapshot | null> {
  const rows = await prisma.channelConnection.findMany({
    where: { tenantId, provider: "whatsapp", enabled: true },
    select: {
      providerExternalId: true,
      providerAccountId: true,
      apiBase: true,
      waPaymentStatus: true,
      waPaymentCheckedAt: true,
      waPaymentDetail: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  const live = rows.find(
    (ch) =>
      ch.providerExternalId
      && !ch.providerExternalId.startsWith("local-")
      && !ch.providerAccountId.startsWith("demo-")
      && ch.apiBase.includes("zernio"),
  );
  if (!live) return null;
  const status = KNOWN.has(live.waPaymentStatus as WhatsAppPaymentStatus)
    ? (live.waPaymentStatus as WhatsAppPaymentStatus)
    : "";
  let detail = live.waPaymentDetail.trim();
  let checkedAt = live.waPaymentCheckedAt ? live.waPaymentCheckedAt.toISOString() : null;
  if ((!detail || !checkedAt) && live.providerExternalId) {
    const latest = await prisma.whatsAppTemplate.findFirst({
      where: { tenantId, accountId: live.providerExternalId },
      orderBy: { updatedAt: "desc" },
      select: { title: true, statusReason: true, updatedAt: true },
    });
    if (latest) {
      if (!detail) detail = latest.statusReason ? `${latest.title}: ${latest.statusReason}` : latest.title;
      if (!checkedAt) checkedAt = latest.updatedAt.toISOString();
    }
  }
  return { status, checkedAt, detail };
}
