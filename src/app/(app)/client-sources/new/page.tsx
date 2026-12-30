import Link from "next/link";
import { NewClientSource } from "@/components/client-sources/NewClientSource";
import { PageHeader } from "@/components/PageHeader";
import { crmConnectorOptions } from "@/lib/client-sources/connector-options";
import { CSV_STANDARD_FIELDS, csvConnector } from "@/lib/client-sources/csv";
import { getUiLang } from "@/lib/cookies";
import { requireTenantRoleForPage } from "@/lib/tenant-role";
import { uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

export default async function NewClientSourcePage() {
  await requireTenantRoleForPage("manager");
  const lang = await getUiLang();
  const copy = uiCopy(lang).clientSources;
  return (
    <>
      <PageHeader title={copy.screens.newTitle} />
      <p>
        <Link href="/client-sources" className="btn-ghost">
          {copy.screens.backToList}
        </Link>
      </p>
      <NewClientSource
        copy={copy}
        lang={lang}
        csvLabel={csvConnector.label[lang]}
        fields={CSV_STANDARD_FIELDS.map((f) => ({ key: f.key, label: f.label[lang] }))}
        connectors={crmConnectorOptions(lang)}
      />
    </>
  );
}
