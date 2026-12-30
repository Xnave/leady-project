import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AdminClientSources } from "@/components/client-sources/AdminClientSources";
import { isAdminSession } from "@/lib/admin";
import { crmConnectorOptions } from "@/lib/client-sources/connector-options";
import { listClientSources } from "@/lib/client-sources/store";
import { getUiLang } from "@/lib/cookies";
import { prisma } from "@/lib/db";
import { fillUi, uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

/** Platform admins: connect a tenant's own CRM, test it, sync it. */
export default async function AdminClientSourcesPage({ params }: { params: Promise<{ tenantId: string }> }) {
  if (!(await isAdminSession())) redirect("/admin");
  const { tenantId } = await params;
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true } });
  if (!tenant) notFound();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const sources = await listClientSources(tenantId);
  return (
    <AdminClientSources
      apiBase={`/api/admin/tenants/${encodeURIComponent(tenantId)}/client-sources`}
      copy={ui.clientSources}
      lang={lang}
      connectors={crmConnectorOptions(lang)}
      initial={sources}
      title={fillUi(ui.clientSources.admin.title, { name: tenant.name })}
      blurb={ui.clientSources.admin.blurb}
      headerExtra={
        <p>
          <Link href="/admin" className="btn-ghost">
            {ui.clientSources.admin.backAdmin}
          </Link>
        </p>
      }
    />
  );
}
