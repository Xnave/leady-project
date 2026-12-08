import { describe, expect, it } from "vitest";
import { createHttpConnector, mapHttpClient } from "./http";
import { ConnectorAuthError } from "./types";

describe("mapHttpClient", () => {
  it("maps a valid row and parses updatedAt", () => {
    const rec = mapHttpClient({
      externalId: "c1",
      phone: "050-1234567",
      name: "Dana",
      fields: { signed_at: "2019-03-10" },
      updatedAt: "2026-11-04T08:00:00.000Z",
    });
    expect(rec).toMatchObject({
      externalId: "c1",
      phone: "050-1234567",
      name: "Dana",
      fields: { signed_at: "2019-03-10" },
    });
    expect(rec?.updatedAt?.toISOString()).toBe("2026-11-04T08:00:00.000Z");
  });

  it("drops rows without externalId", () => {
    expect(mapHttpClient({ phone: "050", name: "x" })).toBeNull();
  });
});

describe("http connector", () => {
  it("pages with Bearer auth and query params", async () => {
    const calls: { url: URL; auth: string | null }[] = [];
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      calls.push({ url, auth: new Headers(init?.headers).get("Authorization") });
      if (!url.searchParams.get("cursor")) {
        return new Response(
          JSON.stringify({
            clients: [{ externalId: "a", phone: "0501111111", name: "A", fields: {}, updatedAt: null }],
            nextCursor: "1",
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ clients: [], nextCursor: null }), { status: 200 });
    }) as typeof fetch;

    const c = createHttpConnector({ fetchImpl });
    const config = c.parseConfig({ pageSize: 1 });
    const session = await c.authenticate({ baseUrl: "http://crm.test/", token: "secret" }, config);
    const first = await c.fetchClients(session, config, {
      cursor: null,
      updatedSince: new Date("2026-11-04T08:00:00Z"),
      syncSince: new Date("2026-01-01T00:00:00Z"),
    });
    expect(first.clients).toHaveLength(1);
    expect(first.nextCursor).toBe("1");
    expect(calls[0].auth).toBe("Bearer secret");
    expect(calls[0].url.pathname).toBe("/clients");
    expect(calls[0].url.searchParams.get("updatedSince")).toBe("2026-11-04T08:00:00.000Z");
    expect(calls[0].url.searchParams.get("syncSince")).toBe("2026-01-01T00:00:00.000Z");
    expect(calls[0].url.searchParams.get("limit")).toBe("1");

    const second = await c.fetchClients(session, config, { cursor: "1", updatedSince: null });
    expect(second.clients).toHaveLength(0);
    expect(second.nextCursor).toBeNull();
  });

  it("maps 401 to ConnectorAuthError", async () => {
    const fetchImpl = (async () => new Response("nope", { status: 401 })) as typeof fetch;
    const c = createHttpConnector({ fetchImpl });
    const config = c.parseConfig({});
    const session = await c.authenticate({ baseUrl: "http://crm.test", token: "t" }, config);
    await expect(c.fetchClients(session, config, { cursor: null, updatedSince: null })).rejects.toBeInstanceOf(ConnectorAuthError);
  });

  it("rejects empty credentials", async () => {
    const c = createHttpConnector();
    const config = c.parseConfig({});
    await expect(c.authenticate({ baseUrl: "", token: "" }, config)).rejects.toBeInstanceOf(ConnectorAuthError);
  });
});
