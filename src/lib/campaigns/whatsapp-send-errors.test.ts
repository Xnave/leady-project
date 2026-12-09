import { describe, expect, it } from "vitest";
import { ZernioApiError } from "@/lib/zernio";
import {
  packWaSendError,
  packWaSendErrorFromUnknown,
  parseZernioMessageFailed,
  resolveWaSendErrorUi,
  unpackWaSendError,
} from "./whatsapp-send-errors";

const copy = {
  unknown: "Unknown provider error.",
  codes: {
    "131026": { title: "Could not deliver", tip: "Number may not be on WhatsApp or marketing is limited." },
    "131049": { title: "Marketing blocked", tip: "Meta limited marketing delivery." },
  },
};

describe("packWaSendError / unpackWaSendError", () => {
  it("packs code and message", () => {
    expect(packWaSendError("131026", "WhatsApp could not deliver this message.")).toBe(
      "131026:WhatsApp could not deliver this message.",
    );
  });

  it("strips Zernio status prefix from messages", () => {
    expect(packWaSendError("132001", "Zernio 400: Message template not found.")).toBe(
      "132001:Message template not found.",
    );
  });

  it("unpacks packed and plain errors", () => {
    expect(unpackWaSendError("131049:Marketing limited")).toEqual({
      code: "131049",
      message: "Marketing limited",
    });
    expect(unpackWaSendError("receiver_incapable:no wa")).toEqual({
      code: "receiver_incapable",
      message: "no wa",
    });
    expect(unpackWaSendError("plain text failure")).toEqual({
      code: null,
      message: "plain text failure",
    });
  });
});

describe("packWaSendErrorFromUnknown", () => {
  it("reads metaCode from ZernioApiError", () => {
    const err = new ZernioApiError(400, {
      error: { code: 131026, message: "WhatsApp could not deliver this message." },
    });
    expect(packWaSendErrorFromUnknown(err)).toBe("131026:WhatsApp could not deliver this message.");
  });
});

describe("parseZernioMessageFailed", () => {
  it("parses message.failed with conversation and error code", () => {
    expect(
      parseZernioMessageFailed({
        event: "message.failed",
        conversation: { id: "conv_1" },
        account: { id: "acc_1" },
        error: {
          code: 131026,
          title: "Undeliverable",
          message:
            "WhatsApp could not deliver this message. If other messages to this contact deliver normally, the recipient has likely turned off marketing messages.",
        },
      }),
    ).toEqual({
      conversationId: "conv_1",
      accountId: "acc_1",
      code: "131026",
      message:
        "WhatsApp could not deliver this message. If other messages to this contact deliver normally, the recipient has likely turned off marketing messages.",
    });
  });

  it("returns null for other events", () => {
    expect(parseZernioMessageFailed({ event: "message.received" })).toBeNull();
  });
});

describe("parseZernioMessageDelivered", () => {
  it("parses message.delivered", async () => {
    const { parseZernioMessageDelivered } = await import("./whatsapp-send-errors");
    expect(
      parseZernioMessageDelivered({
        event: "message.delivered",
        conversation: { id: "conv_2" },
        account: { id: "acc_1" },
      }),
    ).toEqual({ conversationId: "conv_2", accountId: "acc_1" });
  });
});

describe("resolveWaSendErrorUi", () => {
  it("maps known codes to localized copy", () => {
    expect(resolveWaSendErrorUi("131026:anything", copy)).toEqual({
      title: "Could not deliver",
      tip: "Number may not be on WhatsApp or marketing is limited.",
    });
  });

  it("falls back to unknown + raw message", () => {
    expect(resolveWaSendErrorUi("999:Weird provider failure", copy)).toEqual({
      title: "Weird provider failure",
      tip: "Unknown provider error. Weird provider failure",
    });
  });

  it("returns null for empty error", () => {
    expect(resolveWaSendErrorUi("", copy)).toBeNull();
  });
});
