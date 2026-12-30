import Link from "next/link";
import { ClientSourceList } from "@/components/client-sources/ClientSourceList";
import { PageHeader } from "@/components/PageHeader";
import { listClientSources } from "@/lib/client-sources/store";
import { getUiLang } from "@/lib/cookies";
import { requireTenantRoleForPage } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

/** Current tenant: every client source. Details and actions are on each source's own page. */
export default async function ClientSourcesPage() {
  const { tenantId } = await requireTenantRoleForPage("manager");
  const lang = await getUiLang();
  const copy = uiCopy(lang).clientSources;
  const sources = await listClientSources(tenantId);
  const add = (
    <Link href="/client-sources/new" className="btn">
      {copy.admin.connect}
    </Link>
  );
  return (
    <>
      <PageHeader title={copy.admin.indexTitle} blurb={copy.screens.listBlurb} actions={sources.length ? add : null} />
      {sources.length ? (
        <ClientSourceList copy={copy} lang={lang} sources={sources} />
      ) : (
        <div className="empty-state">
          <p>{copy.screens.empty}</p>
          {add}
        </div>
      )}
    </>
  );
}
