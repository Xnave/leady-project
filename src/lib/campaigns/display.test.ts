import { describe, expect, it } from "vitest";
import { initials, messageFor, messageWithExamples, minutesToTime, specProblem, waitText, windowSummary } from "./display";
import { resolveParam, type ParamSpec, type SendWindow } from "./rules";

const spec = (over: Partial<ParamSpec>): ParamSpec => ({ source: "first_name", key: "", value: "", fallback: "", ...over });
const who = { name: "דנה לוי", businessName: "Zapidly", mapped: { city: "חיפה", empty: "" } };

describe("waitText", () => {
  it("shows whole days as days and the rest as hours", () => {
    expect(waitText(5, "en")).toBe("5 hours");
    expect(waitText(24, "en")).toBe("1 day");
    expect(waitText(30, "en")).toBe("30 hours");
    expect(waitText(72, "en")).toBe("3 days");
  });

  it("says one hour and one day the Hebrew way", () => {
    expect(waitText(1, "he")).toBe("שעה");
    expect(waitText(24, "he")).toBe("יום");
  });
});

describe("windowSummary", () => {
  const names = { sun: "Sun", mon: "Mon", tue: "Tue", wed: "Wed", thu: "Thu", fri: "Fri", sat: "Sat" };
  const day = (weekday: number, startMinute = 540, endMinute = 1200) => ({ weekday, startMinute, endMinute });

  it("joins neighbouring days with the same hours and names the closed ones", () => {
    const window = { days: [0, 1, 2, 3, 4].map((d) => day(d)).concat(day(5, 540, 780)) } as SendWindow;
    expect(windowSummary(window, names, "closed")).toBe("Sun–Thu 09:00–20:00, Fri 09:00–13:00, Sat closed");
  });

  it("does not join days across a closed one", () => {
    const window = { days: [day(0), day(2)] } as SendWindow;
    expect(windowSummary(window, names, "closed")).toMatch(/^Sun 09:00–20:00, Mon closed, Tue 09:00–20:00, Wed closed/);
  });

  it("pads times", () => expect(minutesToTime(65)).toBe("01:05"));
});

describe("resolveParam", () => {
  it("prefers the person's value and says when the fallback was used", () => {
    expect(resolveParam(spec({ source: "mapped", key: "city", fallback: "x" }), who)).toEqual({ value: "חיפה", fallback: false });
    expect(resolveParam(spec({ source: "mapped", key: "empty", fallback: "x" }), who)).toEqual({ value: "x", fallback: true });
    expect(resolveParam(spec({ source: "mapped", key: "empty" }), who)).toEqual({ value: "", fallback: false });
  });
});

describe("messageFor", () => {
  it("fills each variable by its number, not by its place in the text", () => {
    const parts = messageFor("{{2}}: hi {{ 1 }}!", [spec({}), spec({ source: "business_name" })], who);
    expect(parts.map((p) => p.text).join("")).toBe("Zapidly: hi דנה!");
  });

  it("marks a variable with no value and leaves its placeholder", () => {
    const [part] = messageFor("{{1}}", [spec({ source: "mapped", key: "empty" })], who);
    expect(part).toMatchObject({ kind: "var", text: "{{1}}", missing: true });
    expect(messageFor("{{3}}", [spec({})], who)[0]).toMatchObject({ missing: true });
  });

  it("uses the examples when there is nobody to show", () => {
    expect(messageWithExamples("hi {{1}} {{2}}", ["Dana"]).map((p) => p.text).join("")).toBe("hi Dana {{2}}");
  });
});

describe("specProblem", () => {
  it("flags empty text and fields the source does not have, unless there is a fallback", () => {
    expect(specProblem(spec({ source: "text", value: " " }), [])).toBe(true);
    expect(specProblem(spec({ source: "mapped", key: "city" }), ["bank"])).toBe(true);
    expect(specProblem(spec({ source: "mapped", key: "city" }), ["city"])).toBe(false);
    expect(specProblem(spec({ source: "mapped", key: "city", fallback: "x" }), [])).toBe(false);
    expect(specProblem(spec({}), [])).toBe(false);
  });
});

it("takes initials from the first two names", () => {
  expect(initials("דנה לוי כהן")).toBe("דל");
  expect(initials("  ")).toBe("?");
});
