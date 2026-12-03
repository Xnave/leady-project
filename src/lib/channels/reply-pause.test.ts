import { describe, expect, it } from "vitest";
import { replyPausePhone } from "./reply-pause";

describe("replyPausePhone", () => {
  it("assumes Israel when the country code is missing", () => {
    expect(replyPausePhone("050-123-4567")).toBe("972501234567");
    expect(replyPausePhone("501234567")).toBe("972501234567");
  });

  it("keeps a number that already has a country code", () => {
    expect(replyPausePhone("+972501234567")).toBe("972501234567");
    expect(replyPausePhone("+1 202 908 7457")).toBe("12029087457");
  });

  it("rejects a value that is not a phone", () => {
    expect(replyPausePhone("")).toBe("");
    expect(replyPausePhone("abc")).toBe("");
  });
});
