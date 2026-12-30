"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { absTime } from "@/components/crm/format";
import { resolveWaSendErrorUi, type WaErrorUiCopy } from "@/lib/campaigns/whatsapp-send-errors";
import { formatPhoneDisplay } from "@/lib/leads";
import { outcomeText, UNCLEAR_OUTCOME, type ReplyOutcome } from "@/lib/campaigns/outcomes";
import { PROGRESS, progressOf, UNCLASSIFIED, type RecipientCounts } from "@/lib/campaigns/progress";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

export type RecipientRow = {
  id: string;
  name: string;
  phone: string;
  status: string;
  skipReason: string;
  error: string;
  sentAt: string | null;
  leadId: string | null;
  contactId: string | null;
  remindersSent: number;
  repliedAt: string | null;
  outcome: string;
  outcomeLabel: string;
  outcomeReason: string;
  manual: boolean;
  /** A label set by hand, and the person wrote again since. */
  newerReply: boolean;
  /** The next step suggested for someone who asked to talk later. */
  step: { text: string; at: string } | null;
};

type RunCopy = UiCopy["campaigns"]["run"];
type SortKey = "name" | "phone" | "status" | "sentAt";
type SortDir = "asc" | "desc";

type Saved = { query: string; statuses: string[]; outcomes: string[] };

function storageKey(campaignId: string) {
  return `zapidly.campaignRecipients.${campaignId}`;
}

function readSaved(campaignId: string): Saved {
  try {
    const raw = localStorage.getItem(storageKey(campaignId));
    if (!raw) return { query: "", statuses: [], outcomes: [] };
    const parsed = JSON.parse(raw) as Partial<Saved>;
    const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
    return { query: typeof parsed.query === "string" ? parsed.query : "", statuses: strings(parsed.statuses), outcomes: strings(parsed.outcomes) };
  } catch {
    return { query: "", statuses: [], outcomes: [] };
  }
}

function phoneText(phone: string) {
  return phone.startsWith("none:") ? "" : formatPhoneDisplay(phone);
}

function StatusCell({
  label,
  status,
  error,
  skipReason,
  skipLabels,
  waErrors,
  allowLabel,
  allowBusy,
  onAllow,
}: {
  label: string;
  status: string;
  error: string;
  skipReason: string;
  skipLabels: Record<string, string>;
  waErrors: WaErrorUiCopy;
  allowLabel: string;
  allowBusy: boolean;
  onAllow?: () => void;
}) {
  const skip = skipReason ? ` · ${skipLabels[skipReason] ?? skipReason}` : "";
  const resolved =
    (status === "failed" || status === "unknown") && error ? resolveWaSendErrorUi(error, waErrors) : null;
  return (
    <>
      {resolved ? (
        <span className="campaign-tip" tabIndex={0} data-tip={resolved.tip}>
          {label}
        </span>
      ) : (
        label
      )}
      {skip}
      {resolved?.title ? <span className="muted"> · {resolved.title}</span> : null}
      {onAllow ? (
        <button type="button" className="btn-secondary campaign-allow" disabled={allowBusy} onClick={onAllow}>
          {allowLabel}
        </button>
      ) : null}
    </>
  );
}

/** A row of filter buttons with counts. Empty ones are hidden unless selected. */
function FilterChips({
  label,
  options,
  picked,
  onToggle,
}: {
  label: string;
  options: { key: string; label: string; n: number }[];
  picked: string[];
  onToggle: (key: string) => void;
}) {
  const shown = options.filter((o) => o.n > 0 || picked.includes(o.key));
  if (!shown.length) return null;
  return (
    <div className="campaign-chips" role="group" aria-label={label}>
      <span className="muted">{label}</span>
      {shown.map((o) => (
        <button key={o.key} type="button" className="crm-fchip" aria-pressed={picked.includes(o.key)} onClick={() => onToggle(o.key)}>
          {o.label}
          <span className="crm-fchip-n">{o.n}</span>
        </button>
      ))}
    </div>
  );
}

const AUTOMATIC = "auto";

/** What the person answered: the label, why, and what was suggested. The owner can change the label. */
function AnswerCell({
  row,
  outcomes,
  copy,
  lang,
  busy,
  onPick,
}: {
  row: RecipientRow;
  outcomes: ReplyOutcome[];
  copy: RunCopy;
  lang: UiLang;
  busy: boolean;
  onPick: (value: string) => void;
}) {
  const d = copy.detail;
  if (!row.repliedAt) return null;
  const known = !row.outcome || row.outcome === UNCLEAR_OUTCOME || outcomes.some((o) => o.key === row.outcome);
  const label = row.outcome ? outcomeText(row.outcome, row.outcomeLabel, copy.outcomes) : d.unclassified;
  return (
    <div className="campaign-answer">
      {outcomes.length ? (
        <select value={row.outcome} disabled={busy} aria-label={`${d.changeLabel}: ${row.name || phoneText(row.phone)}`} onChange={(e) => onPick(e.target.value)}>
          {row.outcome ? null : <option value="">{d.unclassified}</option>}
          {known ? null : <option value={row.outcome}>{label}</option>}
          {outcomes.map((o) => (
            <option key={o.key} value={o.key}>
              {outcomeText(o.key, o.label, copy.outcomes)}
            </option>
          ))}
          <option value={UNCLEAR_OUTCOME}>{copy.outcomes.unclear}</option>
          {row.outcome ? <option value={AUTOMATIC}>{d.classifyOne}</option> : null}
        </select>
      ) : row.outcome ? (
        <span>{label}</span>
      ) : null}
      {row.outcomeReason ? (
        <span className="muted" dir="auto">
          {row.outcomeReason}
        </span>
      ) : null}
      {row.manual ? <span className="muted">{row.newerReply ? d.manualNewer : d.manual}</span> : null}
      {row.step ? (
        <span className="muted" dir="auto">
          {fillUi(d.suggestedStep, { text: row.step.text, when: absTime(row.step.at, lang) })}
        </span>
      ) : null}
    </div>
  );
}

/** Recipient table with a name search and filters kept in this browser. */
export function CampaignRecipients({
  campaignId,
  rows,
  counts,
  outcomes,
  lang,
  copy,
}: {
  campaignId: string;
  rows: RecipientRow[];
  counts: RecipientCounts;
  /** The campaign's labels. Empty when replies are not classified. */
  outcomes: ReplyOutcome[];
  lang: UiLang;
  copy: RunCopy;
}) {
  const d = copy.detail;
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [statuses, setStatuses] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(null);
  const [allowBusyId, setAllowBusyId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const progress = (row: RecipientRow) => progressOf({ status: row.status, remindersSent: row.remindersSent, answered: Boolean(row.repliedAt) });
  const progressLabel = (key: string) =>
    key === "answered" || key === "reminder_1" || key === "reminder_2" ? d.progress[key] : key === "sending" ? copy.statuses.sending : copy.sendStatuses[key as keyof RunCopy["sendStatuses"]];

  useEffect(() => {
    const saved = readSaved(campaignId);
    setQuery(saved.query);
    setStatuses(saved.statuses);
    setPicked(saved.outcomes);
    setReady(true);
  }, [campaignId]);

  useEffect(() => {
    if (!ready) return;
    localStorage.setItem(storageKey(campaignId), JSON.stringify({ query, statuses, outcomes: picked }));
  }, [campaignId, query, statuses, picked, ready]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((row) => {
      if (statuses.length && !statuses.includes(progress(row))) return false;
      if (picked.length && !(row.repliedAt && picked.includes(row.outcome || UNCLASSIFIED))) return false;
      if (!q) return true;
      return row.name.toLowerCase().includes(q);
    });
    if (!sort) return filtered;
    const dir = sort.dir === "asc" ? 1 : -1;
    const value = (row: RecipientRow) => {
      if (sort.key === "name") return row.name;
      if (sort.key === "phone") return phoneText(row.phone);
      if (sort.key === "status") return progressLabel(progress(row)) ?? row.status;
      return row.sentAt ?? "";
    };
    return [...filtered].sort((a, b) => {
      const av = value(a);
      const bv = value(b);
      if (!av && bv) return 1;
      if (av && !bv) return -1;
      return av.localeCompare(bv, lang) * dir;
    });
    // The labels come from `copy`, which changes only with the language.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, statuses, picked, sort, copy, lang]);

  const flip = (key: string) => (current: string[]) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]);

  function cycle(key: SortKey) {
    setSort((current) => {
      if (!current || current.key !== key) return { key, dir: "asc" };
      if (current.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  }

  async function allow(sendId: string) {
    setAllowBusyId(sendId);
    try {
      const res = await fetch("/api/campaigns/allowlist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sendId }),
      });
      if (res.ok) router.refresh();
    } finally {
      setAllowBusyId("");
    }
  }

  /** `sendId` empty: everyone who answered, except labels set by hand. */
  async function classify(sendId: string) {
    setBusyId(sendId || "all");
    setNote(null);
    try {
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(campaignId)}/classify`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(sendId ? { sendId } : {}),
      });
      const out = (await res.json().catch(() => ({}))) as { queued?: boolean };
      setNote(res.ok ? { ok: true, text: out.queued ? d.classifyQueued : d.classifyDone } : { ok: false, text: copy.errors.failed });
      if (res.ok) router.refresh();
    } catch {
      setNote({ ok: false, text: copy.errors.failed });
    } finally {
      setBusyId("");
    }
  }

  async function setOutcome(sendId: string, value: string) {
    if (value === AUTOMATIC) return classify(sendId);
    setBusyId(sendId);
    setNote(null);
    try {
      const res = await fetch(`/api/campaigns/sends/${encodeURIComponent(sendId)}/outcome`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outcome: value }),
      });
      if (res.ok) router.refresh();
      else setNote({ ok: false, text: copy.errors.failed });
    } catch {
      setNote({ ok: false, text: copy.errors.failed });
    } finally {
      setBusyId("");
    }
  }

  // Labels removed from the campaign keep their recipients, so they stay in the filter.
  const removed = Object.keys(counts.outcomes).filter((key) => key !== UNCLASSIFIED && key !== UNCLEAR_OUTCOME && !outcomes.some((o) => o.key === key));
  const outcomeOptions = [
    ...outcomes.map((o) => ({ key: o.key, label: outcomeText(o.key, o.label, copy.outcomes) })),
    ...removed.map((key) => ({ key, label: outcomeText(key, rows.find((r) => r.outcome === key)?.outcomeLabel ?? "", copy.outcomes) })),
    { key: UNCLEAR_OUTCOME, label: copy.outcomes.unclear },
    { key: UNCLASSIFIED, label: d.unclassified },
  ].map((o) => ({ ...o, n: counts.outcomes[o.key] ?? 0 }));
  const classified = outcomes.length > 0 || Object.keys(counts.outcomes).some((key) => key !== UNCLASSIFIED);

  return (
    <div className="campaign-recipients">
      <div className="campaign-filters">
        <label>
          {d.filterName}
          <input value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        {outcomes.length && counts.progress.answered > 0 ? (
          <button type="button" className="btn-secondary" disabled={busyId !== ""} aria-busy={busyId === "all"} onClick={() => void classify("")}>
            {busyId === "all" ? d.classifying : d.classifyAgain}
          </button>
        ) : null}
      </div>
      <FilterChips
        label={d.filterStatus}
        options={PROGRESS.map((key) => ({ key, label: progressLabel(key), n: counts.progress[key] }))}
        picked={statuses}
        onToggle={(key) => setStatuses(flip(key))}
      />
      {classified ? <FilterChips label={d.answers} options={outcomeOptions} picked={picked} onToggle={(key) => setPicked(flip(key))} /> : null}
      {note ? (
        <p className={note.ok ? "muted campaign-hint" : "campaign-error"} role="status">
          {note.text}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="muted">{d.noSends}</p>
      ) : shown.length === 0 ? (
        <p className="muted">{d.noMatches}</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{d.cols.n}</th>
                {(["name", "phone", "status", "answers", "sentAt"] as const).map((key) =>
                  key === "answers" ? (
                    classified ? <th key={key}>{d.answers}</th> : null
                  ) : (
                    <th key={key} aria-sort={sort?.key === key ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
                      <button type="button" className="campaign-sort" onClick={() => cycle(key)}>
                        {d.cols[key === "sentAt" ? "when" : key]}
                        {sort?.key === key ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                      </button>
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((s, index) => (
                <tr key={s.id}>
                  <td className="muted">{index + 1}</td>
                  <td>{s.leadId ? <Link href={`/leads/${encodeURIComponent(s.leadId)}`}>{s.name || "-"}</Link> : s.name || "-"}</td>
                  <td dir="ltr" className="muted">
                    {phoneText(s.phone) || "-"}
                  </td>
                  <td>
                    <StatusCell
                      label={progressLabel(progress(s))}
                      status={s.repliedAt ? "" : s.status}
                      error={s.error}
                      skipReason={s.skipReason}
                      skipLabels={copy.skipReasons}
                      waErrors={copy.waErrors}
                      allowLabel={d.allowAdd}
                      allowBusy={allowBusyId === s.id}
                      onAllow={s.status === "skipped" && s.skipReason === "not_allowlisted" ? () => void allow(s.id) : undefined}
                    />
                    {s.repliedAt && s.remindersSent > 0 ? <span className="muted"> · {fillUi(d.afterReminder, { n: s.remindersSent })}</span> : null}
                  </td>
                  {classified ? (
                    <td>
                      <AnswerCell row={s} outcomes={outcomes} copy={copy} lang={lang} busy={busyId !== ""} onPick={(value) => void setOutcome(s.id, value)} />
                    </td>
                  ) : null}
                  <td className="muted">{s.sentAt ? absTime(s.sentAt, lang) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
