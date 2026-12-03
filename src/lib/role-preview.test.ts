import { describe, expect, it } from "vitest";
import { permissionsForBuiltin } from "@/lib/permissions";
import { permissionsUnderPreview } from "@/lib/role-preview";

describe("permissionsUnderPreview", () => {
  it("keeps the person's own access when no preview is set", () => {
    const real = new Set(permissionsForBuiltin("admin"));
    expect(permissionsUnderPreview(real, null)).toEqual(real);
  });

  it("narrows an owner to the role being checked", () => {
    const real = new Set(permissionsForBuiltin("owner"));
    const viewed = permissionsUnderPreview(real, permissionsForBuiltin("member"));
    expect(viewed.has("inbox")).toBe(true);
    expect(viewed.has("channels")).toBe(false);
    expect(viewed.has("team.roles")).toBe(false);
  });

  it("does not grant a member a permission they do not already have", () => {
    const real = new Set(permissionsForBuiltin("member"));
    const viewed = permissionsUnderPreview(real, permissionsForBuiltin("admin"));
    expect(viewed.has("channels")).toBe(false);
    expect(viewed.has("inbox")).toBe(true);
  });
});
