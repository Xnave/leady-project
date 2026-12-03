import { normalizeClientPhone } from "@/lib/client-sources/phone";
import { prisma } from "@/lib/db";

/** Digits with country code. A local number is treated as Israeli. */
export function replyPausePhone(raw: string): string {
  const normalized = normalizeClientPhone(raw, "972");
  return normalized.status === "ok" ? normalized.phone : "";
}

/** True when this phone is on the tenant suppression list (opt-out or an owner pause). */
export async function isReplyPaused(tenantId: string, raw: string): Promise<boolean> {
  const phone = replyPausePhone(raw);
  if (!phone) return false;
  const row = await prisma.suppression.findFirst({
    where: { tenantId, phone },
    select: { id: true },
  });
  return row != null;
}
