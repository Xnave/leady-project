import { describe, expect, it } from "vitest";
import { canManageMember } from "@/lib/team";

describe("canManageMember", () => {
  it("blocks changing yourself or the owner", () => {
    expect(canManageMember("owner", { isSelf: true, isOwner: false, isAdmin: false })).toBe(false);
    expect(canManageMember("admin", { isSelf: false, isOwner: true, isAdmin: false })).toBe(false);
  });

  it("lets only the owner change another admin", () => {
    expect(canManageMember("admin", { isSelf: false, isOwner: false, isAdmin: true })).toBe(false);
    expect(canManageMember("owner", { isSelf: false, isOwner: false, isAdmin: true })).toBe(true);
  });

  it("lets an admin change a member", () => {
    expect(canManageMember("admin", { isSelf: false, isOwner: false, isAdmin: false })).toBe(true);
  });
});
