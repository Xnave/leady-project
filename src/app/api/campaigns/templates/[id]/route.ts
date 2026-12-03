import { NextResponse } from "next/server";
import { deleteFailedTemplate, retryFailedTemplate } from "@/lib/campaigns/store";
import { whatsAppPaymentForTenant } from "@/lib/channels/whatsapp-payment";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

async function gate() {
  return tenantPermissionOr403("campaigns.send");
}

const ERROR_STATUS = {
  not_enabled: 403,
  not_found: 404,
  not_failed: 409,
  in_use: 409,
  terms_required: 403,
  no_whatsapp: 409,
  provider_unavailable: 503,
  invalid: 400,
  submit_failed: 502,
} as const;

type Params = { params: Promise<{ id: string }> };

/** Sends a template that never reached Meta again. */
export async function POST(_req: Request, { params }: Params) {
  const access = await gate();
  if (access instanceof Response) return access;
  const { id } = await params;
  const result = await retryFailedTemplate({ tenantId: access.tenantId, templateId: id });
  const payment = await whatsAppPaymentForTenant(access.tenantId);
  if (!result.ok) {
    const body =
      result.error === "invalid"
        ? { error: "invalid", issues: result.issues, payment }
        : result.error === "submit_failed"
          ? { error: "submit_failed", template: result.template, payment }
          : { error: result.error, payment };
    return NextResponse.json(body, { status: ERROR_STATUS[result.error] });
  }
  return NextResponse.json({ template: result.template, payment });
}

/** Deletes a template that never reached Meta. */
export async function DELETE(_req: Request, { params }: Params) {
  const access = await gate();
  if (access instanceof Response) return access;
  const { id } = await params;
  const result = await deleteFailedTemplate(access.tenantId, id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: ERROR_STATUS[result.error] });
  return NextResponse.json({ ok: true });
}
