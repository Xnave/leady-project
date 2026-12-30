import Link from "next/link";
import { notFound } from "next/navigation";
import { STAT_KEYS } from "@/components/client-sources/stat-keys";
import { SourceActions } from "@/components/client-sources/SourceActions";
import { UploadVersion } from "@/components/client-sources/UploadVersion";
import { absTime } from "@/components/crm/format";
import { PageHeader } from "@/components/PageHeader";
import { campaignsUsingSource } from "@/lib/campaigns/manage";
import { crmConnectorOptions } from "@/lib/client-sources/connector-options";
import { CSV_KIND, CSV_STANDARD_FIELDS, csvFieldCatalog, parseCsvConfig } from "@/lib/client-sources/csv";
import { listCsvVersions } from "@/lib/client-sources/csv-store";
import { getClientSource } from "@/lib/client-sources/store";
import { getUiLang } from "@/lib/cookies";
import { requireTenantRoleForPage } from "@/lib/tenant-role";
import { fillUi, uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

const PROBLEMS = ["duplicate", "missing_phone", "invalid_phone", "missing_identity"] as const;

export default async function ClientSourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ upload?: string }>;
}) {
  const { tenantId } = await requireTenantRoleForPage("manager");
  const { id } = await params;
  const { upload } = await searchParams;
  const source = await getClientSource(tenantId, id);
  if (!source) notFound();
  const lang = await getUiLang();
  const ui = uiCopy(lang);
  const copy = ui.clientSources;
  const t = copy.screens;
  const a = copy.admin;
  const name = source.label || source.kindLabel[lang];
  const n = (value: number | undefined) => (value ?? 0).toLocaleString(lang);

  const config = source.kind === CSV_KIND ? parseCsvConfig(source.config) : null;
  const labels = new Map((config ? csvFieldCatalog(config) : []).map((f) => [f.key, f.label[lang]]));

  if (config && upload === "1") {
    const custom = !CSV_STANDARD_FIELDS.some((f) => f.key === config.identity);
    return (
      <>
        <PageHeader title={fillUi(t.uploadTitle, { name })} />
        <p>
          <Link href={`/client-sources/${encodeURIComponent(id)}`} className="btn-ghost">
            {t.backToSource}
          </Link>
        </p>
        <UploadVersion
          copy={t}
          lang={lang}
          fields={CSV_STANDARD_FIELDS.map((f) => ({ key: f.key, label: f.label[lang] }))}
          source={{ id, identity: custom ? { key: "custom", label: labels.get(config.identity) ?? "" } : { key: config.identity, label: "" } }}
        />
      </>
    );
  }

  const [versions, campaigns] = await Promise.all([
    config ? listCsvVersions(tenantId, id) : Promise.resolve([]),
    campaignsUsingSource(tenantId, id),
  ]);
  const active = versions.find((v) => v.status === "active");
  const open = versions.some((v) => v.status === "applying" || v.status === "synced");
  const working = source.status === "syncing" || (open && source.status !== "error");
  const stats = config
    ? [
        [t.contactsInSource, source.contactCount],
        [t.mappedFields, config.columns.length],
        [t.lastAdded, active?.stats.created],
        [t.lastUpdated, active?.stats.updated],
      ]
    : [
        [t.contactsInSource, source.contactCount],
        ...STAT_KEYS.filter((k) => source.lastSyncStats[k] != null).map((k) => [copy.stats[k], source.lastSyncStats[k]]),
      ];

  return (
    <>
      <PageHeader title={name} />
      <p>
        <Link href="/client-sources" className="btn-ghost">
          {t.backToList}
        </Link>
      </p>
      <div className="source-meta">
        <span className={`badge${source.status === "error" ? " badge-warn" : ""}`}>
          {copy.statuses[source.status as keyof typeof copy.statuses] ?? source.status}
        </span>
        <span className="muted">{source.kindLabel[lang]}</span>
        <span className="muted">
          {t.colUpdated}: {source.lastSyncAt ? absTime(source.lastSyncAt, lang) : a.never}
        </span>
      </div>
      <SourceActions
        copy={copy}
        lang={lang}
        source={source}
        connectors={crmConnectorOptions(lang)}
        working={working}
        unfinished={open && source.status !== "syncing"}
      />
      {config && working ? <p className="source-note">{t.applying}</p> : null}
      {source.lastError ? (
        <p className="client-source-error" dir="ltr">
          {source.lastError}
        </p>
      ) : null}

      <section className="card">
        {config ? null : <h2>{t.lastSyncTitle}</h2>}
        <dl className="source-stats">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{n(value as number | undefined)}</dd>
            </div>
          ))}
        </dl>
      </section>

      {config ? (
        <section className="card">
          <h2>{t.mappingTitle}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t.colColumn}</th>
                  <th>{t.colField}</th>
                </tr>
              </thead>
              <tbody>
                {config.columns.map((c) => (
                  <tr key={c.column}>
                    <td>
                      <bdi>{c.column}</bdi>
                    </td>
                    <td>{labels.get(c.key) ?? c.key}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">
            {fillUi(t.identityFixed, { field: labels.get(config.identity) ?? config.identity })} {t.mappingChangeHint}
          </p>
        </section>
      ) : null}

      {versions.length ? (
        <section className="card">
          <h2>{t.versionsTitle}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t.colVersion}</th>
                  <th>{t.colFile}</th>
                  <th>{t.colUploaded}</th>
                  <th>{t.colRows}</th>
                  <th>{t.colAdded}</th>
                  <th>{t.colUpdatedCount}</th>
                  <th>{t.colSkipped}</th>
                  <th>{a.status}</th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v) => (
                  <tr key={v.id}>
                    <td>{v.number}</td>
                    <td>
                      <bdi>{v.fileName}</bdi>
                    </td>
                    <td className="muted">
                      {absTime(v.createdAt, lang)} · {v.createdBy}
                    </td>
                    <td>{n(v.rowCount)}</td>
                    <td>{v.appliedAt ? n(v.stats.created) : "-"}</td>
                    <td>{v.appliedAt ? n(v.stats.updated) : "-"}</td>
                    <td>{n(PROBLEMS.reduce((sum, k) => sum + (v.stats[k] ?? 0), 0))}</td>
                    <td>
                      <span className="badge">{t.versionStatuses[v.status as keyof typeof t.versionStatuses] ?? v.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <section className="card">
        <h2>{t.campaignsTitle}</h2>
        {campaigns.length ? (
          <ul className="source-campaigns">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link href={`/campaigns/${encodeURIComponent(c.id)}`}>{c.name}</Link>
                <span className="badge">{ui.campaigns.run.statuses[c.status as keyof typeof ui.campaigns.run.statuses] ?? c.status}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">{t.noCampaigns}</p>
        )}
      </section>

      {source.sampleContacts.length ? (
        <section className="card">
          <h2>{a.sampleTitle}</h2>
          <ul className="source-campaigns">
            {source.sampleContacts.map((c) => (
              <li key={c.id}>
                {c.name || "-"}
                <bdi className="muted" dir="ltr">
                  {c.phone || "-"}
                </bdi>
                {c.phoneStatus === "ok" ? null : (
                  <span className="client-source-error">{c.phoneStatus === "missing" ? a.phoneMissing : a.phoneBad}</span>
                )}
              </li>
            ))}
          </ul>
          {source.contactCount > source.sampleContacts.length ? (
            <p className="muted">{fillUi(a.sampleMore, { n: n(source.contactCount - source.sampleContacts.length) })}</p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
