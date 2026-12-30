"use client";

import { ChevronDown, CircleAlert, Clock3 } from "lucide-react";
import { minutesToTime, WEEKDAYS, windowSummary } from "@/lib/campaigns/display";
import { CAMPAIGN_SEND_GAP_MAX_MS, CAMPAIGN_SEND_GAP_MIN_MS, type SendWindow } from "@/lib/campaigns/rules";
import type { UiCopy } from "@/lib/ui";
import { Switch } from "./Switch";

type FormCopy = UiCopy["campaigns"]["run"]["form"];
export type DayDraft = { weekday: number; open: boolean; start: string; end: string };

function timeToMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 24 || m > 59 || (h === 24 && m !== 0)) return null;
  return h * 60 + m;
}

export function daysFromWindow(window: SendWindow): DayDraft[] {
  return WEEKDAYS.map((_, weekday) => {
    const day = window.days.find((d) => d.weekday === weekday);
    return {
      weekday,
      open: Boolean(day),
      start: minutesToTime(day?.startMinute ?? 9 * 60),
      end: minutesToTime(day?.endMinute ?? 20 * 60),
    };
  });
}

function range(d: DayDraft): { startMinute: number; endMinute: number } | null {
  const startMinute = timeToMinutes(d.start);
  const endMinute = timeToMinutes(d.end);
  return startMinute != null && endMinute != null && startMinute < endMinute ? { startMinute, endMinute } : null;
}

/** The open days with a usable range. Check `windowProblem` before saving. */
export function windowFromDays(days: DayDraft[]): SendWindow {
  return {
    days: days.flatMap((d) => {
      const hours = d.open ? range(d) : null;
      return hours ? [{ weekday: d.weekday, ...hours }] : [];
    }),
  };
}

export function windowProblem(days: DayDraft[]): "windowNone" | "windowInvalid" | null {
  const open = days.filter((d) => d.open);
  if (!open.length) return "windowNone";
  return open.every(range) ? null : "windowInvalid";
}

/** Start date, sending hours and pace. Closed until someone needs it. */
export function CampaignSchedule({
  copy: f,
  schedule,
  days,
  gapSeconds,
  onSchedule,
  onDays,
  onGap,
}: {
  copy: FormCopy;
  schedule: string;
  days: DayDraft[];
  gapSeconds: string;
  onSchedule: (value: string) => void;
  onDays: (days: DayDraft[]) => void;
  onGap: (value: string) => void;
}) {
  const problem = windowProblem(days);
  const setDay = (weekday: number, patch: Partial<DayDraft>) => onDays(days.map((d) => (d.weekday === weekday ? { ...d, ...patch } : d)));

  return (
    <details className="cmp-advanced">
      <summary>
        <span className="cmp-icon">
          <Clock3 size={17} aria-hidden="true" />
        </span>
        <span className="cmp-advanced-copy">
          <strong>{f.advanced}</strong>
          {problem ? <small className="cmp-error">{f[problem]}</small> : <small>{windowSummary(windowFromDays(days), f.weekdays, f.dayClosed)}</small>}
        </span>
        <span className="cmp-tag when-closed">{f.expand}</span>
        <span className="cmp-tag when-open">{f.close}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="card cmp-card">
        <div className="cmp-fields">
          <label>
            {f.schedule}
            <input type="datetime-local" value={schedule} onChange={(e) => onSchedule(e.target.value)} />
            <small className="cmp-hint">{f.scheduleHint}</small>
          </label>
          <label>
            {f.sendGap}
            <input
              type="number"
              min={CAMPAIGN_SEND_GAP_MIN_MS / 1000}
              max={CAMPAIGN_SEND_GAP_MAX_MS / 1000}
              step={1}
              value={gapSeconds}
              onChange={(e) => onGap(e.target.value)}
            />
          </label>
        </div>
        <div>
          <h3>{f.hours}</h3>
          <p className="cmp-hint">{f.hoursHint}</p>
          {days.map((d) => {
            const name = f.weekdays[WEEKDAYS[d.weekday]];
            return (
              <div key={d.weekday} className="cmp-day">
                <Switch checked={d.open} onChange={(open) => setDay(d.weekday, { open })} label={name} />
                {d.open ? (
                  <span className="cmp-times">
                    <input type="time" aria-label={`${name}: ${f.from}`} value={d.start} onChange={(e) => setDay(d.weekday, { start: e.target.value })} />
                    {f.until}
                    <input type="time" aria-label={`${name}: ${f.until}`} value={d.end} onChange={(e) => setDay(d.weekday, { end: e.target.value })} />
                  </span>
                ) : (
                  <span className="cmp-tag">{f.dayClosed}</span>
                )}
              </div>
            );
          })}
          {problem ? (
            <p className="cmp-error">
              <CircleAlert size={14} aria-hidden="true" /> {f[problem]}
            </p>
          ) : null}
        </div>
      </div>
    </details>
  );
}
