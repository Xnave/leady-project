import { zonedInstant } from "@/lib/crm/input";

/** The optional next step the classifier suggests when someone asks to talk later. Pure. */
export type SuggestedStep = { text: string; date: string; time: string | null; quote: string };

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TIME = "09:00";

const squash = (s: string) => s.replace(/["'״׳“”‘’]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Text and time to save, or null when the date cannot be used: malformed, already
 * passed, or more than a year ahead. The quote is kept only when the person wrote it.
 */
export function resolveStep(step: SuggestedStep | null, personTexts: string[], now: Date, tz: string): { text: string; at: Date } | null {
  if (!step?.text.trim()) return null;
  const day = new Date(`${step.date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(step.date) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== step.date) return null;
  const time = step.time && /^([01]\d|2[0-3]):[0-5]\d$/.test(step.time) ? step.time : DEFAULT_TIME;
  const at = zonedInstant(step.date, time, tz);
  if (at.getTime() <= now.getTime() || at.getTime() > now.getTime() + 366 * DAY_MS) return null;
  const quote = step.quote.trim();
  const said = quote && personTexts.some((text) => squash(text).includes(squash(quote)));
  return { text: `${step.text.trim().slice(0, 150)}${said ? ` ("${quote.slice(0, 120)}")` : ""}`, at };
}

const HOLIDAYS: Record<string, string> = {
  "Tishri 1": "Rosh Hashanah",
  "Tishri 10": "Yom Kippur",
  "Tishri 15": "Sukkot begins",
  "Tishri 22": "Simchat Torah",
  "Tishri 23": "first day after the Tishri holidays (אחרי החגים)",
  "Kislev 25": "Hanukkah begins",
  "Adar 14": "Purim",
  "Adar II 14": "Purim",
  "Nisan 15": "Passover begins",
  "Nisan 22": "first day after Passover (אחרי פסח)",
  "Sivan 6": "Shavuot",
};

/** Jewish holidays in the 13 months after `from`, computed from the Hebrew calendar. */
export function upcomingHolidays(from: string): { date: string; name: string }[] {
  const fmt = new Intl.DateTimeFormat("en-u-ca-hebrew", { timeZone: "UTC", day: "numeric", month: "long" });
  const start = Date.parse(`${from}T12:00:00Z`);
  const out: { date: string; name: string }[] = [];
  for (let i = 0; i < 400; i++) {
    const day = new Date(start + i * DAY_MS);
    const parts = Object.fromEntries(fmt.formatToParts(day).map((p) => [p.type, p.value]));
    const name = HOLIDAYS[`${parts.month} ${parts.day}`];
    if (name) out.push({ date: day.toISOString().slice(0, 10), name });
  }
  return out;
}
