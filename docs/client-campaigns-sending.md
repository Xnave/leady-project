# Client campaigns: sending

Client campaigns PR 3 (ClickUp `z8rp3ff7x6`). It builds on PR 1 (templates, add-on settings) and PR 2 (client sources). **It ships together with PR 4 (reply handling).** No real client should get a campaign until replies are handled.

## Flow

1. **Draft** (`/campaigns/new`): name, approved template, audience, a value for each template variable, goal, optional brief, optional batch size, optional send time, optional sending hours. The side of the editor shows the messages as a real person from the chosen source would read them, reminders included (`GET /api/campaigns/preview-people`, which works before the first save). It warns when that person has no value for a variable.
2. **Check** (`POST /api/campaigns/runs/[id]/preview`): who gets it after the skip rules, skip counts by reason, a sample, the estimated Meta cost and the message preview. Nothing is written. It opens from the Schedule button, which saves the draft first.
3. **Confirm** (`POST /api/campaigns/runs/[id]/confirm`): the owner ticks the declaration. In one transaction the campaign stores `OwnerDeclaration` (text as shown, language, `DECLARATION_VERSION`, actor, recipient count), moves to `scheduled`, and writes one `CampaignSend` per recipient. No phone, an invalid phone, or an empty template value is a skipped row. Everyone else is queued. An audience over 20,000 is refused and the campaign stays a draft. Without the declaration, nothing is sent.
4. **Send:**
   - Confirm and resume queue `campaigns/run.requested`. The event id is one per campaign per 15-minute slot, so a second kick in the same window does not start a second run. When a run stops for quiet hours, the daily ceiling, a future send time, a follow-up that is not due, or a queue that still has rows, `campaign-wait` sleeps until that moment and then queues the run. The sleep is outside the per-tenant lock. It does not call the app or the database. A campaign with an empty audience stays `scheduled` (`waiting_for_clients`) with no timer; the hourly client sync queues a run only after it inserted contacts for that tenant. Details: [scheduled-jobs.md](scheduled-jobs.md).
   - `campaign-run` runs one tenant at a time. A campaign saved without a source does not rebuild its audience once `materializedAt` is set. A clients campaign that names a source (one source, or every connected source) adds contacts that source has synced since the last run, up to 20,000 new people per run. People already on the campaign stay as they are. When nobody is left to send, it stays `scheduled` (`waiting_for_clients`) until the owner cancels it. A campaign confirmed before rows were frozen still gets them on its first run.
   - Each chunk is a durable step. Inside it, every queued row is checked against the skip rules again. If the campaign is no longer `sending`, the rest stay queued. Otherwise the row is claimed (`queued → sending`), sent through Zernio from the template's account, and marked `sent` (with `sentAt`) or `failed`.

## Rules (`src/lib/campaigns/rules.ts`)

- **One message per person per campaign:** `CampaignSend` is unique on campaign + phone. A row left in `sending` does not count toward the 7-day cap, the daily ceiling, or the batch. If it is still `sending` after 15 minutes, the next run marks it `unknown`, does not send it again, and opens one advisor task.
- **Follow-up:** a campaign can store steps after the opener: up to two reminders, then an optional advisor task. Each reminder has its own template, variables and delay in hours. Every delay counts from the previous message, and a step that falls outside the send window waits for the next open slot. `CampaignSend.remindersSent` counts the reminders that went out; `reminderClaimedAt` is set only while one is being sent. Just before a reminder goes out the engine also looks for a lead message newer than the opener, in case recording the reply failed. A reminder whose variables have no value ends the sequence for that person. The opener and the reminders are saved to the conversation with their variables filled in. Any inbound ends the sequence. A whole-message opt-out (`הסר`, `הסרה`, `stop`, `unsubscribe`) also writes `Suppression`. A normal reply such as "די" does not. A stop word also writes `Suppression`. A campaign with no steps is a single send. The follow-up delay is the clock: the run sleeps until the next step is due. Utility templates are sent as approved: no "פרסומת" prefix and no forced הסרה button. Marketing templates are unchanged.
- **Replies without the agent:** `Campaign.agentReplies` (on by default). When it is off, the agent does not answer anyone whose last campaign message, opener or reminder, came from this campaign, for 30 days after that message. A later campaign to the same phone takes over with its own setting (`src/lib/campaigns/outreach.ts`). `run-turn.ts` checks it before any LLM work and `nudgeIfSilent` checks it before a nudge. The message is still saved and the lead still refreshes. The interpreter knows nothing about it.
- **Reply labels:** `Campaign.replyOutcomes` holds the labels replies are sorted into, each with a description the model reads. An empty list means replies are not sorted. Turning the agent off in the editor fills in the three built-in labels. `unclear` is always available and is never listed. See [Sorting replies](#sorting-replies).
- **Skips:**
  - no or invalid phone (a WhatsApp id is used when it is a usable number; otherwise the lead's phone field, normalized as an Israeli number)
  - suppressed (opted out)
  - not on the allow-list
  - got another campaign in the last 7 days (`sent` rows only)
  - open conversation in the last 3 days
  - open task or upcoming request
  - lead marked lost or not relevant
  - archived client (the connector's `archivedField`), checked again at send time
  - a template value would be empty
- **Sending hours** in the tenant's timezone. A window is a list of open days, each `{ weekday, startMinute, endMinute }` from local midnight. A weekday that is missing is closed. Null uses the Israeli default: Sunday to Thursday 09:00-20:00, Friday 09:00-13:00, Saturday closed. Outside the window the campaign waits. It is not paused.
- **Budget:** the smallest of:
  - the tenant's daily ceiling, counting `sent` rows from every campaign today
  - what is left of the batch, counting `sent` rows
  - the tenant's sends per run (default 300, at most 1000)

  The pause between two sends is the tenant's `sendGapMs` (default 250, allowed 0-5000). The campaign stores how long the last run took, how long the send itself took (including those pauses), and the average work per recipient (excluding the pauses).

  When the batch is used up, the campaign pauses (`batch_done`) until the owner resumes it. Resume marks the campaign to start a new batch. The next run samples the sent count, after the previous run has finished, and kicks when the campaign is due.
- **Template:** its status is re-read from Meta before each run. If it is no longer approved, the campaign pauses.
- **Allow-list:** always on outside production. In production it applies only while `CAMPAIGN_ALLOWLIST_ONLY=1`.
- **Local dev:** when Zernio is not configured, outside production, sends are recorded as `sent` with `error: "dry_run"`.

Status changes during a run (`pause`, `cancel`, the move to `sending` or `done`) match on `scheduled` or `sending`. A cancel or pause that lands first is not overwritten.

## Screens

- `/campaigns`: campaigns list (default) and the templates tab from PR 1.
- `/campaigns/[id]`: the editor and confirm step while a draft. After that: status, why it paused or is waiting, pause / resume / cancel, how it goes out (source, first message, reminders), counts, skip reasons, recipients, and the messages for a sample person. Recipients can be searched by name or phone, and filtered by progress (sent, reminder 1, reminder 2, answered) and by reply label, each with a count. The owner can change a label, send one person back to automatic, or sort everyone again; that last one keeps labels set by hand.
- Leads page: with campaigns on, an owner or admin sees "Send campaign" for the selected leads.
- Lead timeline: shows each campaign template sent to that lead.

## Sorting replies

Code: `src/lib/campaigns/classify.ts`, `outcomes.ts`, `next-step.ts`, `reply.ts`.

An inbound message is recorded on the campaign that messaged that phone last (`repliedAt`, `lastReplyAt`). If that campaign sorts replies, `campaigns/reply.received` is sent and `campaign-reply-classify` waits for two quiet minutes, 15 at most. Each run reads the whole exchange again, from the opener to the next campaign to that phone, including file names. So "לא" followed by "בעצם כן, שלחתי" is one answer.

- A run saves only if it read at least as far as the saved result (`outcomeThroughAt`), and never over a label set by hand. The recipient row says when newer messages arrived after a manual label.
- If the model fails, the job retries and the old label stays. With no LLM key the label is `unclear`.
- Without the production worker, "Sort again" runs inline.

| Label | Lead stage |
|---|---|
| `not_relevant` | `not_relevant` |
| `details_received` | `qualified` |
| `postponed` | `postponed` |
| `unclear` and the owner's own labels | Unchanged |

The stage goes through `signals.ts`, so `refreshLeadState` is still its only automatic writer. The label counts only while the lead's last message is one recorded on that campaign. Once they write after the 30 days, or answer a newer campaign, the lead follows its other signals again. The label itself stays on the leads list and the lead page with the campaign name.

**Next step.** For `postponed`, the model may also return a date, and often there is none. `resolveStep` drops dates that are invalid, past or more than a year away, and uses 09:00 in the business's time zone when no hour was given. The prompt carries a short calendar and computed Hebrew-calendar holidays, so "אחרי פסח" needs no guessing. `Lead.nextStepSource` is `manual`, `auto` or `done`. An automatic step never replaces one a person set. It follows a new date, goes away when the label changes, and does not come back after the owner marks it done unless the date changes. Nothing is sent to the lead on that date; it is a reminder for the owner.
