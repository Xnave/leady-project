/**
 * Register or update a Zernio webhook pointing at local dev (ngrok).
 * Usage: pnpm exec tsx scripts/zernio-register-dev-webhook.ts
 */
import fs from "node:fs";
import path from "node:path";
import {
  createZernioWebhookSettings,
  listZernioWebhookSettings,
  updateZernioWebhookSettings,
  zernioWebhookSecret,
  ZERNIO_WEBHOOK_EVENTS,
} from "../src/lib/zernio";

function loadDotEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return out;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    out[key] = value;
  }
  return out;
}

function eventsMatch(have: string[] | undefined): boolean {
  const want = new Set(ZERNIO_WEBHOOK_EVENTS);
  const got = new Set(have ?? []);
  if (want.size !== got.size) return false;
  for (const e of want) if (!got.has(e)) return false;
  return true;
}

async function liveNgrokUrl(): Promise<string> {
  try {
    const res = await fetch("http://127.0.0.1:4040/api/tunnels");
    if (!res.ok) return "";
    const data = (await res.json()) as { tunnels?: { public_url?: string }[] };
    for (const t of data.tunnels ?? []) {
      const u = (t.public_url ?? "").trim().replace(/\/$/, "");
      if (u.startsWith("https://")) return u;
    }
  } catch {
    /* ngrok inspector down */
  }
  return "";
}

async function main() {
  const root = path.join(import.meta.dirname, "..");
  const env = loadDotEnv(path.join(root, ".env"));
  for (const [k, v] of Object.entries(env)) {
    if (v && !process.env[k]) process.env[k] = v;
  }

  let appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim().replace(/\/$/, "");
  const live = await liveNgrokUrl();
  if (live && appUrl && live !== appUrl) {
    console.warn(`NEXT_PUBLIC_APP_URL is stale (${appUrl}).`);
    console.warn(`Live ngrok is ${live} — using that and updating the webhook.`);
    appUrl = live;
  } else if (!appUrl && live) {
    appUrl = live;
  }
  if (!appUrl.startsWith("https://")) {
    console.error("Set NEXT_PUBLIC_APP_URL to your ngrok https URL in .env (or start npm run proxy), then retry.");
    process.exit(1);
  }

  const webhookUrl = `${appUrl}/api/webhooks/zernio`;
  const events = [...ZERNIO_WEBHOOK_EVENTS];
  const secret = zernioWebhookSecret();
  const existing = await listZernioWebhookSettings();
  // Prefer an exact URL match; otherwise reuse the active local-dev webhook and retarget it.
  const dup =
    existing.find((w) => w.url === webhookUrl) ||
    existing.find((w) => w.isActive !== false && /zapidly local dev/i.test(w.name ?? ""));

  if (dup) {
    const needsUrl = dup.url !== webhookUrl;
    const needsEvents = !eventsMatch(dup.events);
    if (!needsUrl && !needsEvents) {
      console.log("Webhook already registered with delivery events:", dup.name, dup.url, dup._id);
      console.log("  events:", (dup.events ?? []).join(", "));
      console.log("  note: undeliverable templates emit message.failed (not message.delivered).");
      return;
    }
    const updated = await updateZernioWebhookSettings({
      webhookId: dup._id,
      ...(needsUrl ? { url: webhookUrl } : {}),
      ...(needsEvents ? { events } : {}),
      ...(secret ? { secret } : {}),
    });
    const listed = (await listZernioWebhookSettings()).find((w) => w._id === dup._id);
    console.log(needsUrl ? "Retargeted webhook to live ngrok:" : "Updated webhook events:", updated.name);
    console.log("  url:", listed?.url ?? updated.url);
    console.log("  id:", updated._id);
    console.log("  events:", (listed?.events ?? updated.events ?? events).join(", "));
    if ((listed?.url ?? "") !== webhookUrl || !eventsMatch(listed?.events)) {
      console.error("  WARNING: webhook list does not match the live URL/events. Check the Zernio dashboard.");
      process.exit(1);
    }
    console.log("  note: undeliverable templates emit message.failed (not message.delivered).");
    return;
  }

  const webhook = await createZernioWebhookSettings({
    name: `Zapidly local dev ${new Date().toISOString().slice(0, 10)}`,
    url: webhookUrl,
    events,
    ...(secret ? { secret } : {}),
  });

  console.log("Created webhook:", webhook.name);
  console.log("  url:", webhook.url);
  console.log("  id:", webhook._id);
  console.log("  events:", events.join(", "));
  if (!secret) {
    console.log("  (no ZERNIO_WEBHOOK_SECRET - signature verification disabled locally)");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
