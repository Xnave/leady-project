import { describe, expect, it } from "vitest";
import { facebookAccountFrom, facebookPagesFrom } from "@/lib/zernio";
import { decodeFacebookConnectGrant, encodeFacebookConnectGrant } from "@/lib/channels/facebook-connect";

describe("facebook page connect", () => {
  it("reads page names and drops page tokens", () => {
    expect(
      facebookPagesFrom({
        pages: [
          { id: "p1", name: "Northstar", username: "northstar", access_token: "secret" },
          { id: "", name: "skip" },
        ],
      }),
    ).toEqual([{ id: "p1", name: "Northstar", username: "northstar" }]);
  });

  it("reads the connected account id and display name", () => {
    expect(
      facebookAccountFrom({
        account: { accountId: "acc_fb", displayName: "Northstar Studio", username: "northstar" },
      }),
    ).toEqual({ accountId: "acc_fb", identity: "Northstar Studio" });
  });

  it("round-trips the OAuth grant without exposing it as a query string", () => {
    const grant = { profileId: "prof", tempToken: "tmp.with.dots", userProfile: { id: "u1" } };
    expect(decodeFacebookConnectGrant(encodeFacebookConnectGrant(grant))).toEqual(grant);
    expect(decodeFacebookConnectGrant("not-json")).toBeNull();
  });
});
