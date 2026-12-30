# Client sources

Client campaigns PR 2 (ClickUp `z8rp3ff7x5`). A tenant's **own CRM** is synced into `Contact` rows so later PRs can pick campaign audiences from it. Contacts are not leads: a sync never creates a `Lead`, never changes lead counts or digest items, and never touches the pipeline.

## Pieces

| Piece | Where |
| --- | --- |
| Connector interface | `src/lib/client-sources/types.ts` |
| Registered connectors | `src/lib/client-sources/registry.ts` (Smart NPV, HTTP JSON, CSV; plus `fake` outside production) |
| Smart NPV connector | `src/lib/client-sources/smartnpv.ts` (field catalog, paging, deal date). HTTP goes through `fetchSmartClientList` in `src/lib/documents/smart-npv.ts`, the one module that talks to Smart NPV and only to `www.snpv.co.il`. |
| HTTP JSON connector | `src/lib/client-sources/http.ts` — `GET {baseUrl}/clients` with Bearer token. Same contract as the mock CRM (`npm run mock-crm`). |
| Generic sync (pure, store injected) | `src/lib/client-sources/sync.ts` |
| Prisma store, encryption, public view | `src/lib/client-sources/store.ts` |
| Inngest | `client-source-sync` (event `client-sources/sync.requested`, one step per page, one run per source) and `client-sources-hourly` (`0 * * * *`, same minute as the digest) in `src/inngest/functions.ts`. See [scheduled-jobs.md](scheduled-jobs.md). |
| CSV files | `csv-parse.ts` (reading), `csv.ts` (mapping, connector), `csv-delta.ts` (what changed), `csv-store.ts` (versions, preview, apply). See [CSV files](#csv-files). |
| Hand edits | `owner-changes.ts` (rules, pure), `owner-store.ts` (applies them in a sync), `client-edit.ts` (edit, remove, restore, answers), `mapping.ts` (change a CSV mapping), `clients-table.ts` (table, filters, counts). See [Hand edits and removals](#hand-edits-and-removals). |
| CRM field matching | `crm-columns.ts` (rules, pure), `crm-mapping.ts` (list, save, fill stored clients). See [Matching CRM fields](#matching-crm-fields). |
| Fields in messages | `message-fields.ts` (which fields a campaign can use and how a value reads). See [Fields in campaign messages](#fields-in-campaign-messages). |
| Tenant screens | `/client-sources` (list), `/client-sources/new` (choose a type, then the CSV wizard or the CRM form), `/client-sources/[id]` (open questions, counts, mapping, clients table, versions, campaigns, actions; `?upload=1` adds a CSV version, `?match=1` opens the matching section). Owners/admins. Nav: מקורות לקוחות. Multiple sources per tenant are allowed, including several of the same connector kind. |
| Admin screen | `/admin/client-sources/[tenantId]` (one screen for CRM sources, no CSV upload; link on each tenant row in `/admin`) |
| Clients tab | Not here: `/clients` is the documents screen and lists document files only ([documents.md](documents.md#clients-screen)). Contacts are a campaign audience. |

A tenant may connect more than one CRM (e.g. two HTTP sources, or Smart NPV plus HTTP). Campaigns pick a specific `sourceId` or `all`. Document upload still uses the **oldest** Smart NPV source for credentials until a source is chosen explicitly.

## Adding a CRM

Write a connector (`kind`, `credentialsSchema`, `credentialFields`, `parseConfig`, `authenticate`, `fetchClients`, `fieldCatalog`, `derive`) and add it to `CONNECTORS` in `registry.ts`. `Contact.mapped` is what readers use. `Contact.raw` is the CRM row when `storeRaw` is on. Mark phone keys with `phoneKey`. Add `clientRow` (one client as a flat row of what the CRM sent) and `builtIn` (the fields that become the name and phone) so managers can match its fields. Test it with a fake `fetch`, like `smartnpv.test.ts`.

## CSV files

Kind `csv`. No credentials. An upload goes `POST /api/client-sources/csv/preview` (writes nothing) then `POST /api/client-sources/csv`.

- **File:** up to 4 MB, 20,000 rows and 100 columns. Comma, semicolon or tab. UTF-8, UTF-16 or Windows-1255 (Hebrew Excel).
- **Mapping:** phone and name are required. Other columns map to a standard field or a named custom field. A custom key is a hash of its name, so the same name keeps the same template variable. Unmapped columns are not stored.
- **Identity:** the phone, or another mapped field chosen when the source is created. It is locked after that, because changing it would duplicate everyone.
- **Versions:** each upload is a `ClientSourceVersion` with its rows in `ClientSourceChunk` (200 per chunk). The normal sync job reads the chunks as pages. Status goes `applying` → `synced` → `active`, and the version before it becomes `superseded` and loses its rows. An interrupted sync leaves the version open, and "Resume" or the same upload again continues it.
- **What changes:** new people are added. Existing people are updated only when their row differs (`Contact.contentHash`) and "also update" is on. An empty cell keeps the saved value. People missing from a version stay.
- **Same file twice:** no new version.
- **Campaigns:** a finished version wakes campaigns that follow this source, including ones waiting on a reminder. The hourly job skips CSV sources.

- **Changing the mapping later:** `PUT /api/client-sources/[sourceId]/mapping`. A column can move to another field, get a new name, or stop being used, and every stored client moves with it. Phone, name and the identity stay. A column that was never mapped needs a new upload, because its values were not stored. A field used in a campaign's messages is refused (`field_in_use`) until the campaign changes.

## Matching CRM fields

HTTP and Smart NPV sources have the same matching section as a CSV. A manager picks which CRM fields become columns in the clients table and variables in campaigns. The choice is saved as `columns` in `ClientSource.config`. Until the first save, a source uses its connector's default fields, so nothing changes.

- **What is listed:** `GET /api/client-sources/[sourceId]/fields` reads up to 2,000 stored clients. `POST` also reads one page from the CRM and saves no clients. Lists and nested objects are not offered.
- **Sensitive fields** (`isSensitive`, by name) are listed apart. Their values are not sent to the screen.
- **Keys:** a field in the connector's catalog keeps its own key even when renamed, because documents and the start date read it. Any other field gets a standard key or a key made from its name, the same as in a CSV.
- **Saving** (`PUT .../mapping`) fills stored clients from the CRM data we kept (`mapped`, `raw`). Values already saved and hand edits stay. A key used in a campaign is refused (`field_in_use`).
- **Frozen sources:** a full sync adds only the missing matched fields to stored clients. This covers the clients the CRM returns, which means from `syncSince`. Clients stored without `raw` stay empty until then.
- **Editing the connection** keeps the matching. The connection form cannot change it.

## Fields in campaign messages

The variable list, the preview and the send all read `message-fields.ts`. It offers every matched field except phone and yes/no fields. Names have their own variables. Dates read `DD/MM/YYYY` and line breaks become spaces. Codes, such as the Smart NPV bank, are sent as the CRM stores them. Saving a campaign with a field its source does not have is refused (`unknown_field`) unless there is fallback text.

## Hand edits and removals

Owners and admins can edit or remove one client on the source page (`PATCH /api/client-sources/[sourceId]/clients/[contactId]`). This holds for every connector.

- **What can be edited:** name, phone and the mapped fields in the table. Not the field that identifies people in a CSV (often the phone), computed fields, or flags.
- **Edits survive a sync.** `Contact.edits` holds what the source said when the field was edited. A sync asks only when the source has changed that same field since. Until then the owner's value stays, and other fields update as usual.
- **Removing is soft** (`removedAt`). The client leaves audiences and counts, queued campaign messages are skipped as `removed_client`, and reminders stop. The "removed" filter can put them back. A sync that still finds them asks, with "no" as the default.
- **Where the question appears:** a CSV upload asks in its review step, and the answers are stored in `ClientSourceVersion.decisions` until that version is active. A CRM syncs by itself, so its questions wait on the source page (`Contact.needsReview`, `Contact.review`), answered with `POST /api/client-sources/[sourceId]/review`. A CSV question left unanswered waits there too.
- **Not asked twice:** keeping your own value moves the edit's base to the source's new value. Leaving a removed client out stores `reviewedHash`, so a CRM asks again only when their details change. A new CSV upload lists them every time.
- **Counts** on the page use the same `where` as the table they open. `syncStartedAt` marks the last sync: `syncedAt` after it means written, `seenAt` after it means only seen.

## HTTP JSON connector

Kind `http`. Credentials: `baseUrl` + `token` (Bearer). Default path `/clients`.

Response shape:

```json
{ "clients": [{ "externalId": "c1", "phone": "0501234567", "name": "Dana", "fields": { "signed_at": "2020-01-15" }, "updatedAt": "2026-11-04T08:00:00.000Z" }], "nextCursor": null }
```

Query params: `cursor`, `updatedSince`, `syncSince`, `limit`. Local mock: `npm run mock-crm` (`scripts/mock-crm/`). Campaign readiness checklist: [campaign-crm-e2e.md](./campaign-crm-e2e.md).

## Credentials

Stored AES-256-GCM encrypted (`src/lib/crypto.ts`) on `ClientSource.credentialsEnc`. They are decrypted only inside `store.ts` to call the connector. The Smart NPV key lives on that source. Document upload reads it from there. API responses carry `credentialKeys` (names) only. Error text is masked with `safeErrorMessage` before it is stored or returned.

The Documents capability uses the tenant's Smart NPV client-source credentials for lookup and upload. Manage the connection from **Client sources** (`/client-sources`) or Admin → Client Sources; Documents settings contain document rules and test-phone behavior, not connector credentials.

## Smart NPV settings (per tenant, JSON on the admin screen)

```json
{
  "defaultCountryCode": "972",
  "skip": [{ "field": "archive", "in": ["1"] }],
  "keep": {
    "startedYearsAgo": { "min": 3, "max": 7 },
    "fields": [{ "field": "status_id", "in": ["<relevant status ids>"] }]
  },
  "pageSize": 100,
  "startedAt": [
    { "field": "last_date_execution", "offsetMonths": 0, "confidence": "high" },
    { "field": "archive_time", "offsetMonths": 0, "confidence": "medium_high", "whenField": "status_id", "whenIn": ["<completed status ids>"] },
    { "field": "client_contract_date", "offsetMonths": 3, "confidence": "medium" },
    { "field": "last_documentation", "offsetMonths": 0, "confidence": "medium" },
    { "field": "created", "offsetMonths": 3, "confidence": "low" }
  ]
}
```

`keep` limits the sync to clients relevant for campaigns. Every part that is set must match: the start date is `min` to `max` years ago (a client with no start date fails), and each field rule's value is in its list (an empty list is ignored). Both are off by default. A **new** client that fails is not stored and is counted as `outOfScope`. A client **already stored** is never removed when it stops matching. With `freezeAfterFirstSync` off it keeps updating. Smart NPV turns that flag on, so a stored contact stays as first synced. `storeRaw` defaults on. The status ids are tenant-specific; read them from the admin "test" result (`status_id`, `status_title`). A saved config may still say `dealYearsAgo`; it is read as `startedYearsAgo`.

`ClientSource.syncSince` is set to now on the first connect. It means "sync contacts from this moment." Smart NPV uses the Asia/Jerusalem calendar day and asks the list from the start of that day. Moving `syncSince` earlier and running a full sync is how older contacts get stored.

`skip` works the same way for stored clients: a **new** client matching a skip rule is not stored (counted as skipped), and a client **already stored** keeps updating with `skipped = true`, so audiences leave it out while its history stays. It flips back when the rule stops matching.

A contact's `leadId` (the "also a lead" link, matched by phone) is kept while the phone is unchanged. When the phone changes, the link is set from the new phone, or cleared when no lead has it.

Sessions are cached per source while a process is warm, keyed on a hash of the credentials, so a newly saved key is used on the next test or sync. A rejected key (`ConnectorAuthError` during a fetch) drops the session and retries once, like an expired session.

`startedAt` is a ladder: the first rung with a usable date wins, and the contact keeps the source field and confidence. A saved config may still say `dealDate`. A rung with `whenField` and an empty `whenIn` never matches, so the `archive_time` rung is off until the tenant's "completed" status ids are known (PR 0 still-open item 2).

## Sync modes

- **full** (admin "sync now"): clients from `syncSince`. It does not move that timestamp. With no `syncSince`, Smart NPV falls back to 1 January 2000.
- **incremental** (hourly cron, minute 0): clients modified since the last successful sync, minus one day, and not before `syncSince`. When that sync inserts contacts, it queues any campaign waiting on an empty audience. An empty sync does not.
- **test** (admin): first page only, writes nothing, returns counts and field names.

Connector setup, connection tests, and manual syncs are managed from `/client-sources` (tenant) or Admin → Client Sources. The Clients tab is read-only. Local manual syncs run inline so failures appear in the `npm run dev` terminal. Production manual syncs are queued through Inngest.

## Known gaps

- A client deleted in the CRM stays as a `Contact` (incremental sync sees changes, not deletions).
