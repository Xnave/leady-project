/** Pure text and layout helpers for the campaign screens. */
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";
import { resolveParam, type ParamSpec, type ParamWho, type SendWindow } from "./rules";

export const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export type WeekdayNames = Record<(typeof WEEKDAYS)[number], string>;

export function minutesToTime(minutes: number): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(Math.floor(minutes / 60))}:${p(minutes % 60)}`;
}

/** "2 days", "5 hours". Whole days are shown as days. */
export function waitText(hours: number, lang: UiLang): string {
  const days = hours > 0 && hours % 24 === 0;
  // Hebrew says "an hour", not "1 hour".
  if (lang === "he" && (hours === 1 || hours === 24)) return days ? "יום" : "שעה";
  return new Intl.NumberFormat(lang, { style: "unit", unit: days ? "day" : "hour", unitDisplay: "long" }).format(days ? hours / 24 : hours);
}

/** What happens to someone who never replies. `taskHours` is null when no task opens. */
export function silenceNote(
  notes: UiCopy["campaigns"]["run"]["form"]["followNote"],
  reminders: number,
  taskHours: number | null,
  lang: UiLang,
): string {
  if (taskHours == null) return reminders ? notes.stop : notes.none;
  return fillUi(reminders ? notes.task : notes.taskOnly, { wait: waitText(taskHours, lang) });
}

/** "Sunday–Thursday 09:00–20:00, Friday 09:00–13:00, Saturday closed". */
export function windowSummary(window: SendWindow, names: WeekdayNames, closed: string): string {
  const byDay = new Map(window.days.map((d) => [d.weekday, d]));
  const parts: string[] = [];
  let i = 0;
  while (i < WEEKDAYS.length) {
    const day = byDay.get(i);
    const name = names[WEEKDAYS[i]];
    if (!day) {
      parts.push(`${name} ${closed}`);
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < WEEKDAYS.length) {
      const next = byDay.get(j + 1);
      if (!next || next.startMinute !== day.startMinute || next.endMinute !== day.endMinute) break;
      j += 1;
    }
    const label = i === j ? name : `${name}–${names[WEEKDAYS[j]]}`;
    parts.push(`${label} ${minutesToTime(day.startMinute)}–${minutesToTime(day.endMinute)}`);
    i = j + 1;
  }
  return parts.join(", ");
}

export type MessagePart = { kind: "text"; text: string } | { kind: "var"; index: number; text: string; missing: boolean; fallback: boolean };

/** A template split at its variables. `value` gives each one its text, or "" when there is none. */
function split(text: string, value: (index: number) => { value: string; fallback: boolean }): MessagePart[] {
  return text.split(/(\{\{\s*\d+\s*\}\})/g).flatMap((part): MessagePart[] => {
    if (!part) return [];
    const match = /^\{\{\s*(\d+)\s*\}\}$/.exec(part);
    if (!match) return [{ kind: "text", text: part }];
    const index = Number(match[1]) - 1;
    const filled = value(index);
    return [{ kind: "var", index, text: filled.value || part, missing: !filled.value, fallback: filled.fallback }];
  });
}

/** The template as one person would read it. */
export function messageFor(text: string, specs: ParamSpec[], who: ParamWho): MessagePart[] {
  return split(text, (i) => (specs[i] ? resolveParam(specs[i], who) : { value: "", fallback: false }));
}

/** The template with its example values, for when there is nobody to show it for. */
export function messageWithExamples(text: string, examples: string[]): MessagePart[] {
  return split(text, (i) => ({ value: examples[i]?.trim() ?? "", fallback: false }));
}

/** Nobody can get the message with this mapping, so it is not ready to send. */
export function specProblem(spec: ParamSpec, fieldKeys: string[]): boolean {
  if (spec.fallback.trim()) return false;
  if (spec.source === "text") return !spec.value.trim();
  return spec.source === "mapped" && !fieldKeys.includes(spec.key);
}

/** Keeps a name's own direction inside plain text such as an <option>, where <bdi> is not allowed. */
export function isolate(text: string): string {
  return `\u2068${text}\u2069`;
}

export function initials(name: string): string {
  const [first = "", second = ""] = name.trim().split(/\s+/);
  return ([...first][0] ?? "") + ([...second][0] ?? "") || "?";
}
