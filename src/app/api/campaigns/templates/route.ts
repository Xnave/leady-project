import { NextResponse } from "next/server";
import { resolveStaffActor } from "@/lib/admin-decisions";
import { listTemplates, refreshPendingTemplates, submitTemplate } from "@/lib/campaigns/store";
import { whatsAppPaymentForTenant } from "@/lib/channels/whatsapp-payment";
import { TEMPLATE_CATEGORIES, TEMPLATE_LANGUAGES, type TemplateLanguage } from "@/lib/campaigns/templates";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

async function gate() {
  const access = await tenantPermissionOr403("campaigns.send");
  return access;
}

export async function GET() {
  const access = await gate();
  if (access instanceof Response) return access;
  await refreshPendingTemplates(access.tenantId);
  const [templates, payment] = await Promise.all([
    listTemplates(access.tenantId),
    whatsAppPaymentForTenant(access.tenantId),
  ]);
  return NextResponse.json({ templates, payment });
}

const ERROR_STATUS = {
  not_enabled: 403,
  terms_required: 403,
  no_whatsapp: 409,
  provider_unavailable: 503,
  invalid: 400,
  submit_failed: 502,
} as const;

export async function POST(req: Request) {
  const access = await gate();
  if (access instanceof Response) return access;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const category = TEMPLATE_CATEGORIES.find((item) => item === body.category) ?? null;
  const language = TEMPLATE_LANGUAGES.includes(body.language as TemplateLanguage) ? (body.language as TemplateLanguage) : null;
  if (!category || !language) return NextResponse.json({ error: "invalid", issues: [] }, { status: 400 });
  const { actorLabel } = await resolveStaffActor();
  const result = await submitTemplate({
    tenantId: access.tenantId,
    actor: actorLabel,
    requireDocumentList: body.purpose === "documents",
    draft: {
      title: typeof body.title === "string" ? body.title : "",
      body: typeof body.body === "string" ? body.body : "",
      examples: Array.isArray(body.examples) ? body.examples.map((e) => (typeof e === "string" ? e : "")) : [],
      category,
      language,
    },
  });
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
