import { describe, expect, it } from "vitest";
import { resolveStep, upcomingHolidays } from "./next-step";

const TZ = "Asia/Jerusalem";
const NOW = new Date("2027-03-20T10:00:00Z");
const step = (over = {}) => ({ text: "לחזור לגבי המסמכים", date: "2027-04-20", time: null, quote: "דברו איתי בעוד חודש", ...over });
const said = ["היי, דברו איתי בעוד חודש בבקשה"];

describe("resolveStep", () => {
  it("uses 09:00 local when no hour was given, also across the clock change", () => {
    // Israel moves to summer time on 26 March 2027: 09:00 is 07:00Z before it and 06:00Z after.
    expect(resolveStep(step({ date: "2027-03-22" }), said, NOW, TZ)?.at.toISOString()).toBe("2027-03-22T07:00:00.000Z");
    expect(resolveStep(step(), said, NOW, TZ)?.at.toISOString()).toBe("2027-04-20T06:00:00.000Z");
    expect(resolveStep(step({ time: "10:30" }), said, NOW, TZ)?.at.toISOString()).toBe("2027-04-20T07:30:00.000Z");
  });

  it("adds the person's words only when they wrote them", () => {
    expect(resolveStep(step(), said, NOW, TZ)?.text).toBe('לחזור לגבי המסמכים ("דברו איתי בעוד חודש")');
    expect(resolveStep(step({ quote: "אחרי פסח" }), said, NOW, TZ)?.text).toBe("לחזור לגבי המסמכים");
  });

  it("drops dates that are invalid, past or more than a year away", () => {
    for (const date of ["2027-02-30", "soon", "2027-03-19", "2028-06-01"]) expect(resolveStep(step({ date }), said, NOW, TZ)).toBeNull();
    expect(resolveStep(step({ date: "2027-03-20", time: "11:00" }), said, NOW, TZ)).toBeNull();
    expect(resolveStep(null, said, NOW, TZ)).toBeNull();
  });
});

describe("upcomingHolidays", () => {
  it("computes the dates, including a leap year's second Adar", () => {
    const list = Object.fromEntries(upcomingHolidays("2027-01-10").map((h) => [h.name, h.date]));
    expect(list.Purim).toBe("2027-03-23");
    expect(list["Passover begins"]).toBe("2027-04-22");
    expect(list["Rosh Hashanah"]).toBe("2027-10-02");
    expect(list["first day after the Tishri holidays (אחרי החגים)"]).toBe("2027-10-24");
  });
});
