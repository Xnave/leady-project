import Link from "next/link";
import { notFound } from "next/navigation";
import { CrmMapping } from "@/components/client-sources/CrmMapping";
import { PendingReviews } from "@/components/client-sources/PendingReviews";
import { SourceActions } from "@/components/client-sources/SourceActions";
import { SourceClients } from "@/components/client-sources/SourceClients";
import { SourceMapping } from "@/components/client-sources/SourceMapping";
import { UploadVersion } from "@/components/client-sources/UploadVersion";
import { absTime } from "@/components/crm/format";
import { PageHeader } from "@/components/PageHeader";
import { campaignsUsingSource } from "@/lib/campaigns/manage";
import { editableKeys } from "@/lib/client-sources/client-edit";
import {
  CLIENT_STATUSES,
  CLIENTS_PAGE,
  clientsQuery,
  countClients,
  listClients,
  listReviews,
  loadTableSource,
  parseClientFilters,
  tableFields,
  type ClientStatus,
} from "@/lib/client-sources/clients-table";
import { crmConnectorOptions } from "@/lib/client-sources/connector-options";
import { CRM_STANDARD_FIELDS, crmColumns } from "@/lib/client-sources/crm-columns";
import { CSV_KIND, CSV_STANDARD_FIELDS, csvFieldCatalog, parseCsvConfig } from "@/lib/client-sources/csv";
import { listCsvVersions } from "@/lib/client-sources/csv-store";
import { getConnector } from "@/lib/client-sources/registry";
import { getClientSource } from "@/lib/client-sources/store";
import type { ClientFieldDef } from "@/lib/client-sources/types";
import { getUiLang } from "@/lib/cookies";
import { requireTenantRoleForPage } from "@/lib/tenant-role";
import { fillUi, uiCopy } from "@/lib/ui";

export const dynamic = "force-dynamic";

/** The second row of counts: shown only when there are any. */
const ONLY_SOME: ClientStatus[] = ["no_phone", "invalid_phone", "shared_phone", "contacted", "removed"];
const PROBLEMS = ["duplicate", "missing_phone", "invalid_phone", "missing_identity"] as const;

export default async function ClientSourcePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { tenantId } = await requireTenantRoleForPage("manager");
  const { id } = await params;
  const query = await searchParams;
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
  const connector = config ? null : getConnector(source.kind);
  const knownNames: Record<string, string> = Object.fromEntries((connector?.fieldCatalog ?? []).map((f: ClientFieldDef) => [f.key, f.label[lang]]));
  const labels = new Map((config ? csvFieldCatalog(config) : []).map((f) => [f.key, f.label[lang]]));

  if (config && query.upload === "1") {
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

  const tableSource = await loadTableSource(tenantId, id);
  if (!tableSource) notFound();
  const filters = parseClientFilters(query);
  const [versions, campaigns, counts, clients, reviews] = await Promise.all([
    config ? listCsvVersions(tenantId, id) : Promise.resolve([]),
    campaignsUsingSource(tenantId, id),
    countClients(tenantId, tableSource),
    listClients(tenantId, tableSource, filters),
    listReviews(tenantId, tableSource),
  ]);
  const open = versions.some((v) => v.status === "applying" || v.status === "synced");
  const working = source.status === "syncing" || (open && source.status !== "error");

  const c = t.clients;
  const statusLabel = (s: ClientStatus) => (s === "skipped" && config ? c.unchanged : c.statuses[s]);
  const lastSync: ClientStatus[] = config ? ["new", "updated", "skipped"] : ["synced", "new", "updated", "skipped"];
  const some = ONLY_SOME.filter((s) => counts[s]);
  const statuses = CLIENT_STATUSES.filter((s) => lastSync.includes(s) || some.includes(s) || s === filters.status);
  // Syncs from before clients were marked as seen only have the number, so it cannot open a list.
  const saved = source.lastSyncStats;
  const oldSkipped = !config && saved.notStored === undefined ? saved.skipped : undefined;
  const tile = (status: ClientStatus | "", label: string, value: number) => (
    <Link
      key={status || "all"}
      href={`${clientsQuery(filters, { q: "", version: 0, field: "", value: "", status }) || "?"}#clients`}
      className="source-count"
      aria-current={filters.status === status ? "true" : undefined}
    >
      <span>{label}</span>
      <strong>{n(value)}</strong>
    </Link>
  );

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

      {reviews.total && !working ? <PendingReviews copy={t} lang={lang} sourceId={id} items={reviews} /> : null}

      <section className="card source-counts">
        <div className="source-stats">
          {tile("", t.contactsInSource, counts.all)}
          {lastSync.map((s) =>
            s === "skipped" && oldSkipped !== undefined ? (
              <div key={s} className="source-count">
                <span>{statusLabel(s)}</span>
                <strong>{n(oldSkipped)}</strong>
              </div>
            ) : (
              tile(s, statusLabel(s), counts[s])
            ),
          )}
        </div>
        {some.length ? <div className="source-stats">{some.map((s) => tile(s, statusLabel(s), counts[s]))}</div> : null}
        {!config && saved.notStored ? <p className="muted">{fillUi(c.notStored, { n: n(saved.notStored) })}</p> : null}
      </section>

      {config ? (
        <SourceMapping
          copy={t}
          sourceId={id}
          columns={config.columns}
          identity={config.identity}
          fields={CSV_STANDARD_FIELDS.map((f) => ({ key: f.key, label: f.label[lang] }))}
        />
      ) : connector?.clientRow ? (
        <CrmMapping
          copy={t}
          sourceId={id}
          columns={crmColumns(connector.fieldCatalog, source.config).map((m) =>
            CRM_STANDARD_FIELDS.some((f) => f.key === m.key)
              ? { ...m, label: "" }
              : { ...m, key: "custom", label: m.label || knownNames[m.column] || m.column },
          )}
          fields={CRM_STANDARD_FIELDS.map((f) => ({ key: f.key, label: f.label[lang] }))}
          builtIn={[
            { columns: connector.builtIn?.name ?? [], label: c.nameLabel },
            { columns: connector.builtIn?.phone ?? [], label: c.phoneLabel },
          ]}
          knownNames={knownNames}
          startOpen={query.match === "1"}
        />
      ) : null}

      <SourceClients
        ui={ui}
        lang={lang}
        sourceId={id}
        rows={clients.rows}
        total={clients.total}
        pageSize={CLIENTS_PAGE}
        filters={{ ...filters, page: clients.page }}
        statuses={statuses.map((value) => ({ value, label: statusLabel(value) }))}
        versions={versions.map((v) => v.number)}
        columns={tableFields(source).map((f) => ({ key: f.key, label: f.label[lang], flag: f.type === "flag" }))}
        editable={[...editableKeys(source)]}
      />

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
    </>
  );
}
