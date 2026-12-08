/**
 * In-memory client list with a time-gated drip of one new client per interval.
 * Used by the mock CRM HTTP server and its unit tests.
 *
 * Each client gets a random externalId + phone so a process restart still
 * produces contacts that sync as *created* (not skipped as drip-1..n replays).
 */

import { randomBytes } from "node:crypto";

export type MockClient = {
  externalId: string;
  phone: string;
  name: string;
  fields: Record<string, unknown>;
  updatedAt: string | null;
};

export type DripState = {
  clients: MockClient[];
  /** When the next drip is allowed (ms since epoch). */
  nextDripAt: number;
  dripMs: number;
  phonePrefix: string;
};

/**
 * Build a 10-digit local IL number: prefix + zero-padded body.
 * Default prefix is `049` (always-fake test numbers — not real mobiles).
 */
export function dripPhone(prefix: string, bodyNum: number): string {
  const head = prefix.replace(/\D/g, "") || "049";
  const restLen = Math.max(0, 10 - head.length);
  const body = String(bodyNum).padStart(restLen, "0").slice(-restLen || 1);
  const local = `${head}${body}`.slice(0, 10);
  return local.padEnd(10, "0");
}

function randomId(): string {
  return randomBytes(5).toString("hex");
}

function usedPhones(clients: MockClient[]): Set<string> {
  return new Set(clients.map((c) => c.phone));
}

/** Random unused 10-digit local number under the given prefix (default fake `049`). */
export function randomDripPhone(prefix: string, used: Set<string>, rand = Math.random): string {
  const head = prefix.replace(/\D/g, "") || "049";
  const restLen = Math.max(1, 10 - head.length);
  const max = 10 ** restLen;
  for (let i = 0; i < 64; i++) {
    const n = Math.floor(rand() * max);
    const phone = dripPhone(prefix, n);
    if (!used.has(phone)) return phone;
  }
  // Extremely unlikely; still produce something unique-ish for tests.
  return dripPhone(prefix, Date.now() % max);
}

export function makeClient(opts: {
  phonePrefix: string;
  usedPhones: Set<string>;
  now?: number;
  id?: string;
  phone?: string;
  rand?: () => number;
}): MockClient {
  const id = opts.id ?? randomId();
  const phone = opts.phone ?? randomDripPhone(opts.phonePrefix, opts.usedPhones, opts.rand);
  opts.usedPhones.add(phone);
  return {
    externalId: `drip-${id}`,
    phone,
    name: `Drip Client ${id.slice(0, 6)}`,
    fields: { signed_at: "2020-01-15", opened_at: "2020-01-01" },
    updatedAt: new Date(opts.now ?? Date.now()).toISOString(),
  };
}

/** Two random fake `049…` numbers so Sync now works right after boot (before the drip timer). */
export function seedClients(prefix = "049", now = Date.now(), rand = Math.random): MockClient[] {
  const used = new Set<string>();
  return [makeClient({ phonePrefix: prefix, usedPhones: used, now, rand }), makeClient({ phonePrefix: prefix, usedPhones: used, now, rand })];
}

export function createDripState(opts: { dripMs?: number; phonePrefix?: string; now?: number; seed?: MockClient[] } = {}): DripState {
  const now = opts.now ?? Date.now();
  const dripMs = opts.dripMs ?? 5 * 60_000;
  const phonePrefix = opts.phonePrefix ?? "049";
  const seed = opts.seed ?? seedClients(phonePrefix, now);
  return {
    clients: [...seed],
    /** Next *additional* drip after the seed; seed is already available. */
    nextDripAt: now + dripMs,
    dripMs,
    /** Leading digits of a 10-digit local number. Default `049` = always-fake test phones. */
    phonePrefix,
  };
}

export function maybeDrip(state: DripState, now = Date.now(), rand = Math.random): MockClient | null {
  if (now < state.nextDripAt) return null;
  const client = makeClient({
    phonePrefix: state.phonePrefix,
    usedPhones: usedPhones(state.clients),
    now,
    rand,
  });
  state.clients.push(client);
  state.nextDripAt = now + state.dripMs;
  return client;
}

export function listClients(
  state: DripState,
  opts: { cursor?: string | null; limit?: number; updatedSince?: string | null; now?: number } = {},
): { clients: MockClient[]; nextCursor: string | null } {
  maybeDrip(state, opts.now);
  let rows = state.clients;
  if (opts.updatedSince) {
    const since = Date.parse(opts.updatedSince);
    if (!Number.isNaN(since)) {
      rows = rows.filter((c) => c.updatedAt != null && Date.parse(c.updatedAt) >= since);
    }
  }
  const start = opts.cursor ? Number(opts.cursor) : 0;
  const limit = opts.limit && opts.limit > 0 ? opts.limit : 100;
  const page = rows.slice(start, start + limit);
  const next = start + limit;
  return { clients: page, nextCursor: next < rows.length ? String(next) : null };
}

export function resetDrip(state: DripState, now = Date.now()): void {
  const seed = seedClients(state.phonePrefix, now);
  state.clients = seed;
  state.nextDripAt = now + state.dripMs;
}
