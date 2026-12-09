import { describe, expect, it } from "vitest";
import { normalizeClientPhone } from "../../src/lib/client-sources/phone";
import {
  createDripState,
  dripPhone,
  listClients,
  makeClient,
  maybeDrip,
  randomDripPhone,
  resetDrip,
  seedClients,
} from "./drip";

/** Deterministic RNG for tests that need stable phones/ids via makeClient overrides. */
function seqRand(values: number[]): () => number {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)]!;
}

describe("mock CRM drip", () => {
  it("does not drip before the interval", () => {
    const state = createDripState({ dripMs: 5_000, now: 1_000, seed: [] });
    expect(maybeDrip(state, 1_000)).toBeNull();
    expect(maybeDrip(state, 5_999)).toBeNull();
    expect(state.clients).toHaveLength(0);
  });

  it("seeds two random fake 049 clients by default so sync works before the drip timer", () => {
    const state = createDripState({ dripMs: 5_000, now: 0 });
    expect(state.clients).toHaveLength(2);
    for (const c of state.clients) {
      expect(c.externalId).toMatch(/^drip-[a-f0-9]{10}$/);
      expect(c.phone).toMatch(/^049\d{7}$/);
      expect(normalizeClientPhone(c.phone, "972").status).toBe("ok");
    }
    expect(state.clients[0].externalId).not.toBe(state.clients[1].externalId);
    expect(state.clients[0].phone).not.toBe(state.clients[1].phone);
    expect(maybeDrip(state, 0)).toBeNull();
  });

  it("drips one random fake 049 client when due and schedules the next", () => {
    const state = createDripState({ dripMs: 5_000, now: 0, seed: [] });
    const first = maybeDrip(state, 5_000);
    expect(first?.externalId).toMatch(/^drip-[a-f0-9]{10}$/);
    expect(first?.phone).toMatch(/^049\d{7}$/);
    expect(state.clients).toHaveLength(1);
    expect(maybeDrip(state, 5_000)).toBeNull();
    const second = maybeDrip(state, 10_000);
    expect(second?.externalId).toMatch(/^drip-[a-f0-9]{10}$/);
    expect(second?.externalId).not.toBe(first?.externalId);
    expect(second?.phone).not.toBe(first?.phone);
    expect(second?.phone).toMatch(/^049\d{7}$/);
    expect(state.clients).toHaveLength(2);
  });

  it("filters by updatedSince and pages", () => {
    const state = createDripState({ dripMs: 1, now: 0, seed: [] });
    const a = maybeDrip(state, 1)!;
    const b = maybeDrip(state, 2)!;
    const since = b.updatedAt!;
    const filtered = listClients(state, { updatedSince: since, now: 2 });
    expect(filtered.clients.map((c) => c.externalId)).toEqual([b.externalId]);

    const page = listClients(state, { limit: 1, cursor: null, now: 2 });
    expect(page.clients).toHaveLength(1);
    expect(page.clients[0].externalId).toBe(a.externalId);
    expect(page.nextCursor).toBe("1");
    const page2 = listClients(state, { limit: 1, cursor: "1", now: 2 });
    expect(page2.clients).toHaveLength(1);
    expect(page2.clients[0].externalId).toBe(b.externalId);
    expect(page2.nextCursor).toBeNull();
  });

  it("emits fake 049 phones that still normalize as ok under 972", () => {
    for (const n of [1, 2, 99, 1000]) {
      const phone = dripPhone("049", n);
      expect(phone).toMatch(/^049\d{7}$/);
      expect(normalizeClientPhone(phone, "972").status).toBe("ok");
    }
  });

  it("random phones avoid collisions within the used set", () => {
    const used = new Set(["0490000001", "0490000002"]);
    const phone = randomDripPhone("049", used, seqRand([0, 0.0000001, 0.0000003]));
    expect(used.has(phone)).toBe(false);
    expect(phone.startsWith("049")).toBe(true);
    expect(normalizeClientPhone(phone, "972").status).toBe("ok");
  });

  it("makeClient accepts fixed id/phone for fixtures", () => {
    const c = makeClient({
      phonePrefix: "049",
      usedPhones: new Set(),
      now: 0,
      id: "aabbccddee",
      phone: "0491234567",
    });
    expect(c).toMatchObject({
      externalId: "drip-aabbccddee",
      phone: "0491234567",
      name: "Drip Client aabbcc",
    });
  });

  it("reset reseeds two fresh random clients (not drip-1/2)", () => {
    const state = createDripState({ dripMs: 1, now: 0, seed: [] });
    maybeDrip(state, 1);
    const before = state.clients.map((c) => c.externalId);
    resetDrip(state, 10);
    expect(state.clients).toHaveLength(2);
    expect(state.clients.every((c) => c.externalId.startsWith("drip-"))).toBe(true);
    expect(state.clients.map((c) => c.externalId)).not.toEqual(["drip-1", "drip-2"]);
    // New seed should not reuse the pre-reset id when unlucky collision is avoided by random hex.
    expect(state.clients.some((c) => before.includes(c.externalId))).toBe(false);
    expect(maybeDrip(state, 10)).toBeNull();
    expect(maybeDrip(state, 11)?.externalId).toMatch(/^drip-[a-f0-9]{10}$/);
  });

  it("two seed batches do not share externalIds", () => {
    const a = seedClients("049", 0);
    const b = seedClients("049", 0);
    const ids = new Set([...a, ...b].map((c) => c.externalId));
    expect(ids.size).toBe(4);
  });
});
