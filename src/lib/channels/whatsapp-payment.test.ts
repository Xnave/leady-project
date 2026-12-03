import { describe, expect, it } from "vitest";
import { ZernioApiError } from "@/lib/zernio";
import { whatsAppPaymentSignal } from "./whatsapp-payment";

describe("whatsAppPaymentSignal", () => {
  it("reads a missing payment method from a 402", () => {
    const err = new ZernioApiError(402, { error: "Add a card", code: "payment_method_required" });
    expect(whatsAppPaymentSignal(err)).toEqual({ status: "missing", detail: "Add a card" });
  });

  it("treats any other 402 as a missing payment method", () => {
    const err = new ZernioApiError(402, { error: "Template messages are blocked until billing is set up" });
    expect(whatsAppPaymentSignal(err)?.status).toBe("missing");
  });

  it("reads a failed charge from a 402", () => {
    const err = new ZernioApiError(402, { message: "payment_required", code: "payment_required" });
    expect(whatsAppPaymentSignal(err)?.status).toBe("unpaid");
  });

  it("ignores a sandbox rejection and any other failure", () => {
    expect(whatsAppPaymentSignal(new ZernioApiError(403, { error: "sandbox only" }))).toBeNull();
    expect(whatsAppPaymentSignal(new Error("Zernio 400: bad number"))).toBeNull();
  });
});
