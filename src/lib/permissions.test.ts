import { describe, expect, it } from "vitest";
import { permissionsForBuiltin, sanitizePermissions } from "./permissions";

describe("permission catalog", () => {
  it("gives members CRM screens and leaves management to admin", () => {
    const member = permissionsForBuiltin("member");
    expect(member).toContain("inbox");
    expect(member).toContain("crm.reply");
    expect(member).not.toContain("channels");
    expect(member).not.toContain("team.roles");
    expect(permissionsForBuiltin("admin")).toContain("team.roles");
    expect(permissionsForBuiltin("owner")).toEqual(permissionsForBuiltin("admin"));
  });

  it("drops unknown permission keys", () => {
    expect(sanitizePermissions(["inbox", "nope", "inbox", "campaigns.send"])).toEqual([
      "inbox",
      "campaigns.send",
    ]);
  });
});
