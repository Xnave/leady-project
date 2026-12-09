# Campaign + HTTP CRM readiness (production-shaped)

End-to-end check: mock CRM drip → Inngest client sync → existing campaign wake → send. No special local Sync-now wake path; Admin Sync now remains inline-only.

## Prerequisites

1. `npm run dev`
2. `npm run inngest:start` (Inngest Dev at `http://127.0.0.1:8288`). For the hourly cron locally, set `INNGEST_CRONS=1` in `.env` and restart **`npm run dev`** (crons register in the Next serve process, not the CLI).
3. Mock CRM:

```bash
MOCK_CRM_DRIP_MS=30000 MOCK_CRM_TOKEN=dev MOCK_CRM_PORT=4099 npm run mock-crm
```

On boot the mock seeds two clients with **random** `externalId`s (`drip-<hex>`) and unused fake `049xxxxxxx` phones (always non-deliverable test numbers). Extra clients drip on `/clients` requests only after `MOCK_CRM_DRIP_MS` (default 5 minutes). Use a shorter value for a quick pass. Restarting the mock mints new ids/phones so sync can create contacts again (ordered `drip-1`…n would collide with freeze). After restarting, run a real Inngest sync (not Admin Sync now) to wake following campaigns.

4. In Admin → Client Sources for the test tenant, add connector **HTTP (JSON)**:
   - Base URL: `http://127.0.0.1:4099`
   - Token: `dev` (or your `MOCK_CRM_TOKEN`)
   - Config can stay at defaults (`path`: `/clients`)

5. Campaigns addon on, approved WhatsApp template, terms accepted.
6. Create a **clients** campaign with this HTTP source (`sourceId` = that source, or `all` if appropriate). Confirm it so it freezes / runs, then let the queue drain until `waiting_for_clients` (following-source campaigns stay open).

7. Allowlist test phones when running locally (`CAMPAIGN_ALLOWLIST` and/or campaign allow-list UI). Without a Zernio `sk_` key, sends are dry-run (`error: dry_run`) and **do not** create leads/threads.

## Known vs unknown

| Case | Setup | Expect after a **real** (non–dry-run) send |
|---|---|---|
| Unknown | Phone has no `Lead` | New lead + conversation `lifecycleReason: "campaign"` |
| Known | `Lead.externalUserId` = normalized phone (WhatsApp digits) | Same lead reused; `Contact.leadId` linked |

Outbound campaign template is the same today; the split is thread/lead attachment (and later agent replies on inbound).

## Production-shaped sync (required for wake)

Do **not** use Admin Sync now for this check (local inline sync does not wake campaigns).

Either:

```bash
# After drip is due — smoke helper (see below)
npm run campaign-crm:e2e -- --sync
```

Or wait for `client-sources-hourly`, or send `client-sources/sync.requested` yourself via Inngest (same event prod uses).

**Do not** use Inngest Dev **Functions → Invoke** with an empty body — that leaves `sourceId` undefined and the job fails. Use **Events** (or the helper) with:

```json
{
  "name": "client-sources/sync.requested",
  "data": {
    "tenantId": "<tenant id>",
    "sourceId": "<client source id>",
    "mode": "incremental"
  }
}
```

Watch Inngest: `client-source-sync` with `created > 0` → `campaigns/run.requested` → `campaign-run`.

## Assert

1. New `Contact` for the dripped `externalId` / phone.
2. `CampaignSend` row for that contact (queued then sent/skipped under allowlist/dry-run rules).
3. Known vs unknown (manual, non–dry-run):
   - **Unknown:** wipe any lead with that phone; after send, one new lead + open conversation with `lifecycleReason: "campaign"`.
   - **Known:** create a WhatsApp lead whose `externalUserId` is the normalized digits phone; after send, `CampaignSend.leadId` and `Contact.leadId` point at that lead (no second lead). Optional: inbound reply on that conversation stays on the same lead.

## Helper script

```bash
# Poll mock CRM + DB after you have env vars set
CAMPAIGN_CRM_TENANT_ID=... CAMPAIGN_CRM_SOURCE_ID=... CAMPAIGN_CRM_CAMPAIGN_ID=... \
  npm run campaign-crm:e2e -- --sync --wait-ms 120000
```

`--sync` sends the Inngest sync event. `--wait-ms` polls for a new contact and a campaign send. See `scripts/campaign-crm-e2e.ts`.
