# Scheduled jobs

Production runs two Inngest crons, both at minute 0. Campaigns do not poll. A sleeping wait does not call Vercel or Neon. A cron that cannot reach the database fails once and waits for the next hour.

Code: [`src/inngest/functions.ts`](../src/inngest/functions.ts), [`src/inngest/db-down.ts`](../src/inngest/db-down.ts), [`src/lib/campaigns/engine.ts`](../src/lib/campaigns/engine.ts) (`nextCampaignWake`), [`src/lib/campaigns/run-event.ts`](../src/lib/campaigns/run-event.ts).

## Why the schedule is shaped this way

Neon’s free compute suspends after 5 minutes idle. One query keeps the endpoint billed for that whole window, and production and staging share 100 CU-hours a month. Vercel Hobby shares 4 Active CPU hours across the team. Each cron boot is a few hundred milliseconds of CPU, and Inngest counts every run and every retry toward 50,000 executions a month.

A poll that fires while nothing is due still wakes Neon. A second environment on its own cron does it again. Retries against a suspended database multiply both.

## Crons

Both are registered only when `VERCEL_ENV=production`, or when `INNGEST_CRONS=1`. Leave that variable unset on Preview, including the `develop` branch. Preview may still have Inngest keys so turns and nudges run. It must not register these crons.

Locally, put `INNGEST_CRONS=1` in `.env` and restart Next (`npm run dev`). The flag must be on the app that serves `/api/inngest`; `npm run inngest:start` alone does not register crons.

| Function | Cron | What it does |
|---|---|---|
| `crm-digest` | `0 * * * *` | Sends the owner digest for tenants whose local hour is `digestHour`. |
| `client-sources-hourly` | `0 * * * *` | Queues an incremental sync for every connected CRM. CSV sources are skipped; they change only when a file is uploaded. |

They share minute 0 so both fit one Neon wake. A new hourly job belongs on that same minute. `documents-invites-hourly` is `:30` on the deploy that still has it, and that function is not in this tree. When it lands here, move it to `:00`.

The digest and the hourly source list run through `cronStep`. If Prisma reports `P1001` or “Can't reach database server”, the step throws Inngest `NonRetriableError`. The next scheduled hour tries again. A send failure or a short network blip still retries.

## Campaigns

There is no `campaigns-tick`. Confirm and resume send `campaigns/run.requested`. The event id is one per campaign per 15-minute slot, so a second kick in the same window is the same run.

`campaign-run` holds `concurrency` of 1 per tenant. It does not sleep inside that lock. When the run should continue later, it sends `campaigns/wait.requested`. `campaign-wait` sleeps, then sends the run event. The wait id is `campaign-wait-${campaignId}-${at}`, so a second schedule for the same moment collapses.

| Stop reason | Next wake |
|---|---|
| `not_due` | `scheduledAt`, snapped into the send window |
| `quiet_hours` | Next open slot in the send window |
| `daily_ceiling` | Tomorrow’s window |
| `waiting_follow_up` | The sooner of the next reminder, the next escalate step, or a soon retry when a thread or an unknown claim is still open |
| `continue` (`sending`, rows still queued) | Next 15-minute slot inside the window |
| `waiting_for_clients` | No timer |

`waiting_for_clients` starts only from `client-source-sync`, and only when that sync added clients or activated a new CSV version, and the tenant has a scheduled campaign with that wait reason. An empty audience and no scheduled campaign produce no campaign execution. Local readiness with the HTTP mock CRM: [campaign-crm-e2e.md](./campaign-crm-e2e.md) (Inngest sync only — Admin Sync now does not wake campaigns).

A row left in `sending` for 15 minutes is marked `unknown` on the next run that actually starts. That run is the next scheduled wake, not a poll.

## Campaign replies

No timer and no poll: both functions start from an event.

| Function | Event | Timing |
|---|---|---|
| `campaign-reply-classify` | `campaigns/reply.received`, one per inbound message to a campaign that sorts replies | Debounced per recipient: two quiet minutes, 15 at most, so a burst is one run |
| `campaign-reply-reclassify` | `campaigns/reply.reclassify`, when the owner asks | Right away, up to 5 at a time |

Each holds a `concurrency` of 1 per recipient. How a reply is sorted: [client-campaigns-sending.md](./client-campaigns-sending.md#sorting-replies).

## When the database is down

Pause `client-sources-hourly` in the Inngest dashboard until Neon accepts connections again. The read-only API key cannot pause a function. `crm-digest` can keep running if the digest flag is off or no tenant is due, but a dead database still fails that cron once per hour instead of retrying inside the hour.
