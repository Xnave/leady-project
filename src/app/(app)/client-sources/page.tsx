import { AdminClientSources, type ConnectorOption } from "@/components/client-sources/AdminClientSources";
import { listConnectors } from "@/lib/client-sources/registry";
import { listClientSources } from "@/lib/client-sources/store";
import { getUiLang } from "@/lib/cookies";
import { requireTenantRoleForPage } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

/** Current tenant: list, add, edit, and remove CRM client sources. */
export default async function ClientSourcesPage() {
  const { tenantId } = await requireTenantRoleForPage("manager");
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const sources = await listClientSources(tenantId);
  const connectors: ConnectorOption[] = listConnectors().map((c) => ({
    kind: c.kind,
    label: c.label[lang],
    credentialFields: c.credentialFields.map((f) => ({ key: f.key, label: f.label[lang], secret: f.secret })),
    defaultConfig: JSON.stringify(c.parseConfig({}), null, 2),
  }));

  return (
    <AdminClientSources
      apiBase="/api/client-sources"
      copy={ui.clientSources}
      lang={lang}
      connectors={connectors}
      initial={sources}
      title={ui.clientSources.admin.indexTitle}
      blurb={ui.clientSources.admin.indexBlurb}
    />
  );
}
