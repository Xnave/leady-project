/**
 * Local mock CRM for the HTTP client-source connector.
 *
 *   MOCK_CRM_PORT=4099 MOCK_CRM_DRIP_MS=300000 MOCK_CRM_TOKEN=dev npm run mock-crm
 *
 * Seeds two random clients on boot; adds another random client on GET /clients
 * only after MOCK_CRM_DRIP_MS (default 5m). Restart → new ids/phones.
 *
 * Contract: GET /clients?cursor=&updatedSince=&syncSince=&limit=
 * Auth: Authorization: Bearer <token>
 * Body: { clients: [...], nextCursor: string | null }
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createDripState, listClients, resetDrip } from "./drip";

const port = Number(process.env.MOCK_CRM_PORT ?? 4099);
const dripMs = Number(process.env.MOCK_CRM_DRIP_MS ?? 5 * 60_000);
const token = process.env.MOCK_CRM_TOKEN ?? "dev";

const state = createDripState({ dripMs });

function readUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(json),
  });
  res.end(json);
}

function unauthorized(res: ServerResponse): void {
  send(res, 401, { error: "unauthorized" });
}

function checkAuth(req: IncomingMessage): boolean {
  const header = req.headers.authorization ?? "";
  return header === `Bearer ${token}`;
}

const server = createServer((req, res) => {
  const url = readUrl(req);
  if (req.method === "GET" && url.pathname === "/health") {
    send(res, 200, { ok: true, clients: state.clients.length, nextDripAt: state.nextDripAt, dripMs: state.dripMs });
    return;
  }

  if (req.method === "POST" && url.pathname === "/reset") {
    if (!checkAuth(req)) return unauthorized(res);
    resetDrip(state);
    send(res, 200, { ok: true, clients: state.clients.length });
    return;
  }

  if (req.method === "GET" && url.pathname === "/clients") {
    if (!checkAuth(req)) return unauthorized(res);
    const limit = Number(url.searchParams.get("limit") ?? "100");
    const page = listClients(state, {
      cursor: url.searchParams.get("cursor"),
      updatedSince: url.searchParams.get("updatedSince"),
      limit: Number.isFinite(limit) ? limit : 100,
    });
    send(res, 200, page);
    return;
  }

  send(res, 404, { error: "not_found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    JSON.stringify({
      msg: "mock_crm.listening",
      url: `http://127.0.0.1:${port}`,
      dripMs,
      tokenSet: Boolean(token),
    }),
  );
});
