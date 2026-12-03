import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { llmConfigured } from "@/lib/flow/model";
import type { ChatLanguage } from "@/lib/flow/locale";
import type { FlowDefinition, HitlPolicy, LeadSchema } from "@/lib/flow/types";
import { PreviewUnavailableError, previewThrottle, runPersonaPreview } from "@/lib/persona/preview";
import { PREVIEW_SAMPLES, type SampleId } from "@/lib/persona/samples";
import { PersonaConfigError, validatePersona } from "@/lib/persona/validate";
import { tenantPermissionOr403 } from "@/lib/tenant-role";

export async function POST(req: Request) {
  const access = await tenantPermissionOr403("agent.edit");
  if (access instanceof Response) return access;
  if (!llmConfigured()) return NextResponse.json({ error: "no_llm" }, { status: 409 });
  const body = (await req.json().catch(() => null)) as { persona?: unknown; lang?: string; sample?: string } | null;
  const lang = body?.lang === "he" ? "he" : "en";
  const sample = PREVIEW_SAMPLES[lang].find((s) => s.id === body?.sample)?.id as SampleId | undefined;
  let persona;
  try {
    persona = validatePersona(body?.persona);
  } catch (e) {
    if (e instanceof PersonaConfigError) {
      return NextResponse.json({ errors: e.errors, issues: e.issues }, { status: 400 });
    }
    throw e;
  }
  if (!previewThrottle(access.tenantId)) {
    return NextResponse.json({ error: "slow_down" }, { status: 429 });
  }
  const agent = await prisma.agent.findFirst({
    where: { tenantId: access.tenantId },
    orderBy: { createdAt: "asc" },
    include: { tenant: { select: { name: true, phone: true, intro: true, chatLanguage: true } } },
  });
  if (!agent) return NextResponse.json({ error: "no agent" }, { status: 404 });
  try {
    const samples = await runPersonaPreview({
      persona,
      lang,
      sample,
      agent: {
        systemPrompt: agent.systemPrompt,
        knowledgeText: agent.knowledgeText,
        flow: agent.flow as FlowDefinition,
        leadSchema: agent.leadSchema as LeadSchema,
        hitlPolicy: agent.hitlPolicy as HitlPolicy,
      },
      tenant: {
        name: agent.tenant.name,
        phone: agent.tenant.phone,
        intro: agent.tenant.intro,
        chatLanguage: agent.tenant.chatLanguage as ChatLanguage,
      },
    });
    return NextResponse.json({ samples });
  } catch (e) {
    if (e instanceof PreviewUnavailableError) {
      return NextResponse.json({ error: "llm_unavailable" }, { status: 503 });
    }
    throw e;
  }
}
