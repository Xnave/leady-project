import { Prisma } from "@prisma/client";
import { NonRetriableError } from "inngest";
import { describe, expect, it } from "vitest";
import { cronStep, databaseUnreachable } from "./db-down";

describe("databaseUnreachable", () => {
  it("matches a Prisma P1001 and the unreachable message", () => {
    const known = new Prisma.PrismaClientKnownRequestError("Can't reach database server at host:5432", {
      code: "P1001",
      clientVersion: "test",
    });
    expect(databaseUnreachable(known)).toBe(true);
    expect(databaseUnreachable(new Error("Can't reach database server"))).toBe(true);
    expect(databaseUnreachable(new Error("timeout"))).toBe(false);
  });
});

describe("cronStep", () => {
  it("turns a dead database into one non-retriable failure", async () => {
    await expect(cronStep(async () => {
      throw new Error("Can't reach database server at ep-db");
    })).rejects.toBeInstanceOf(NonRetriableError);
  });

  it("lets a short blip retry", async () => {
    await expect(cronStep(async () => {
      throw new Error("socket hang up");
    })).rejects.toThrow("socket hang up");
  });
});
