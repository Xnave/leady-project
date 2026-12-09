import fs from "node:fs";
import path from "node:path";
import { ZERNIO_UPLOAD_BYTES } from "@/lib/documents/file-types";

const API = "https://zernio.com/api/v1";

function hydrateZerinoEnv() {
  const file = path.join(process.cwd(), ".env");
  let text = "";
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!value) continue;
    if (
      key === "zerino_api_key" ||
      key === "ZERNIO_API_KEY" ||
      key === "zerino_sandbox_number" ||
      key === "ZERNIO_SANDBOX_NUMBER" ||
      key === "ZERNIO_WEBHOOK_SECRET"
    ) {
      process.env[key] = value;
    }
  }
}

function env(...names: string[]): string {
  hydrateZerinoEnv();
  for (const name of names) {
    const v = (process.env[name] ?? "").trim();
    if (v) return v;
  }
  return "";
}

export function zernioApiKey(): string {
  return env("ZERNIO_API_KEY", "zerino_api_key");
}

export function zernioSandboxNumber(): string {
  const raw = env("ZERNIO_SANDBOX_NUMBER", "zerino_sandbox_number");
  if (!raw) return "";
  const digits = raw.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) return digits;
  return `+${digits.replace(/^\+/, "")}`;
}

export function zernioConfigured(): boolean {
  return zernioApiKey().startsWith("sk_");
}

export function zernioWebhookSecret(): string {
  return env("ZERNIO_WEBHOOK_SECRET");
}

/** True for Zernio-hosted WhatsApp/Instagram media URLs that require the API key. */
export function isZernioMediaUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "zernio.com" || host.endsWith(".zernio.com");
  } catch {
    return false;
  }
}

/**
 * Authenticated GET for Zernio media. Bare `fetch(url)` returns 401 — WhatsApp
 * attachment downloads must send `Authorization: Bearer <ZERNIO_API_KEY>`.
 */
export async function fetchZernioMedia(url: string): Promise<Response> {
  const key = zernioApiKey();
  if (!key) throw new Error("Set ZERNIO_API_KEY or zerino_api_key in .env");
  const headers = new Headers();
  headers.set("Authorization", `Bearer ${key}`);
  return fetch(url, { headers });
}

export class ZernioApiError extends Error {
  status: number;
  code?: string;
  /** WhatsApp / Meta error code when present on the body (e.g. 131026). */
  metaCode?: string;
  details?: Record<string, unknown>;

  constructor(status: number, body: unknown) {
    const record =
      body && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
    const nestedError =
      record?.error && typeof record.error === "object" ? (record.error as Record<string, unknown>) : undefined;
    const message =
      (typeof record?.error === "string" && record.error) ||
      (typeof nestedError?.message === "string" && nestedError.message) ||
      (typeof record?.message === "string" && record.message) ||
      JSON.stringify(body);
    super(`Zernio ${status}: ${message}`);
    this.name = "ZernioApiError";
    this.status = status;
    this.code = typeof record?.code === "string" ? record.code : undefined;
    this.details =
      record?.details && typeof record.details === "object"
        ? (record.details as Record<string, unknown>)
        : undefined;
    const meta =
      nestedError?.code ??
      record?.error_code ??
      this.details?.code ??
      (typeof record?.code === "number" ? record.code : undefined);
    if (typeof meta === "number" && Number.isFinite(meta)) this.metaCode = String(meta);
    else if (typeof meta === "string" && meta.trim()) this.metaCode = meta.trim();
  }
}

async function zernio<T>(path: string, init: RequestInit = {}): Promise<T> {
  const key = zernioApiKey();
  if (!key) throw new Error("Set ZERNIO_API_KEY or zerino_api_key in .env");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${key}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const text = await res.text();
  let body: unknown = text;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* raw */
  }
  if (!res.ok) {
    throw new ZernioApiError(res.status, body);
  }
  return body as T;
}

export type ZernioSandbox = {
  accountId: string;
  phoneNumber: string;
  template?: { name: string; language: string };
};

export async function fetchZernioSandbox(): Promise<ZernioSandbox | null> {
  const data = await zernio<{
    sandbox?: ZernioSandbox | null;
  }>("/whatsapp/phone-numbers");
  return data.sandbox ?? null;
}

function profileIdFrom(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const root = body as Record<string, unknown>;
  const nested = (root.profile ?? root.data) as Record<string, unknown> | undefined;
  const id =
    (typeof root._id === "string" && root._id) ||
    (typeof root.id === "string" && root.id) ||
    (typeof nested?._id === "string" && nested._id) ||
    (typeof nested?.id === "string" && nested.id) ||
    "";
  return id;
}

export function zernioProfileName(tenantName: string, tenantId: string): string {
  const suffix = tenantId.slice(0, 8);
  const base = tenantName.trim() || "tenant";
  return `${base} · ${suffix}`;
}

export async function createZernioProfile(name: string): Promise<string> {
  try {
    const body = await zernio<unknown>("/profiles", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
    const id = profileIdFrom(body);
    if (!id) throw new Error("Zernio profile create returned no id");
    return id;
  } catch (err) {
    if (
      err instanceof ZernioApiError &&
      err.status === 409 &&
      err.code === "profile_name_conflict"
    ) {
      const existingProfileId =
        typeof err.details?.existingProfileId === "string"
          ? err.details.existingProfileId
          : "";
      if (existingProfileId) return existingProfileId;
    }
    throw err;
  }
}

export type ZernioPlatform = "whatsapp" | "instagram" | "facebook";

export async function zernioConnectUrl(opts: {
  platform: ZernioPlatform;
  profileId: string;
  redirectUrl: string;
}): Promise<string> {
  const qs = new URLSearchParams({
    profileId: opts.profileId,
    redirect_url: opts.redirectUrl,
  });
  const data = await zernio<{ authUrl?: string; auth_url?: string }>(
    `/connect/${opts.platform}?${qs.toString()}`,
  );
  const url = data.authUrl || data.auth_url || "";
  if (!url) throw new Error("Zernio did not return an auth URL");
  return url;
}

export async function zernioWhatsAppConnectUrl(opts: {
  profileId: string;
  redirectUrl: string;
}): Promise<string> {
  return zernioConnectUrl({ ...opts, platform: "whatsapp" });
}

export type FacebookPageChoice = {
  id: string;
  name: string;
  username: string;
};

export type FacebookAccount = {
  accountId: string;
  identity: string;
};

/** Pages returned by GET /connect/facebook/select-page. Tokens stay server-side. */
export function facebookPagesFrom(body: unknown): FacebookPageChoice[] {
  if (!body || typeof body !== "object") return [];
  const pages = (body as { pages?: unknown }).pages;
  if (!Array.isArray(pages)) return [];
  const out: FacebookPageChoice[] = [];
  for (const page of pages) {
    if (!page || typeof page !== "object") continue;
    const row = page as { id?: unknown; name?: unknown; username?: unknown };
    const id = typeof row.id === "string" ? row.id.trim() : "";
    if (!id) continue;
    out.push({
      id,
      name: typeof row.name === "string" ? row.name.trim() : "",
      username: typeof row.username === "string" ? row.username.trim() : "",
    });
  }
  return out;
}

/** Account created by POST /connect/facebook/select-page. */
export function facebookAccountFrom(body: unknown): FacebookAccount | null {
  if (!body || typeof body !== "object") return null;
  const root = body as { account?: unknown; accounts?: unknown };
  const first = Array.isArray(root.accounts) ? root.accounts[0] : undefined;
  const account = (root.account && typeof root.account === "object" ? root.account : first) as
    | { accountId?: unknown; username?: unknown; displayName?: unknown; selectedPageName?: unknown }
    | undefined;
  if (!account) return null;
  const accountId = typeof account.accountId === "string" ? account.accountId.trim() : "";
  if (!accountId) return null;
  const identity =
    (typeof account.displayName === "string" && account.displayName.trim()) ||
    (typeof account.selectedPageName === "string" && account.selectedPageName.trim()) ||
    (typeof account.username === "string" && account.username.trim()) ||
    accountId;
  return { accountId, identity };
}

export async function listFacebookPages(opts: {
  profileId: string;
  tempToken: string;
}): Promise<FacebookPageChoice[]> {
  const qs = new URLSearchParams({ profileId: opts.profileId });
  const body = await zernio<unknown>(`/connect/facebook/select-page?${qs.toString()}`, {
    headers: { "X-Temp-Token": opts.tempToken },
  });
  return facebookPagesFrom(body);
}

export async function selectFacebookPage(opts: {
  profileId: string;
  pageId: string;
  tempToken: string;
  userProfile?: Record<string, unknown>;
}): Promise<FacebookAccount> {
  const body = await zernio<unknown>("/connect/facebook/select-page", {
    method: "POST",
    headers: { "X-Temp-Token": opts.tempToken },
    body: JSON.stringify({
      profileId: opts.profileId,
      pageId: opts.pageId,
      tempToken: opts.tempToken,
      userProfile: opts.userProfile ?? {},
    }),
  });
  const account = facebookAccountFrom(body);
  if (!account) throw new Error("Zernio did not return a Facebook account");
  return account;
}

export type ZernioWebhookSettings = {
  _id: string;
  name: string;
  url: string;
  events: string[];
  isActive?: boolean;
};

/** Events Zapidly needs on every webhook endpoint (local + production). */
export const ZERNIO_WEBHOOK_EVENTS = [
  "message.received",
  "message.delivered",
  "message.failed",
  "whatsapp.template.status_updated",
] as const;

//for local scripts
export async function createZernioWebhookSettings(opts: {
  name: string;
  url: string;
  events: string[];
  secret?: string;
  isActive?: boolean;
}): Promise<ZernioWebhookSettings> {
  const data = await zernio<{ webhook?: ZernioWebhookSettings; success?: boolean }>(
    "/webhooks/settings",
    {
      method: "POST",
      body: JSON.stringify({
        name: opts.name,
        url: opts.url,
        events: opts.events,
        ...(opts.secret ? { secret: opts.secret } : {}),
        isActive: opts.isActive ?? true,
      }),
    },
  );
  const webhook = data.webhook;
  if (!webhook?._id) throw new Error("Zernio webhook create returned no webhook");
  return webhook;
}

//for local scripts
export async function updateZernioWebhookSettings(opts: {
  webhookId: string;
  name?: string;
  url?: string;
  events?: string[];
  secret?: string;
  isActive?: boolean;
}): Promise<ZernioWebhookSettings> {
  const data = await zernio<{ webhook?: ZernioWebhookSettings; success?: boolean }>(
    "/webhooks/settings",
    {
      method: "PUT",
      body: JSON.stringify({
        webhookId: opts.webhookId,
        ...(opts.name ? { name: opts.name } : {}),
        ...(opts.url ? { url: opts.url } : {}),
        ...(opts.events ? { events: opts.events } : {}),
        ...(opts.secret ? { secret: opts.secret } : {}),
        ...(opts.isActive !== undefined ? { isActive: opts.isActive } : {}),
      }),
    },
  );
  const webhook = data.webhook;
  if (!webhook?._id) throw new Error("Zernio webhook update returned no webhook");
  return webhook;
}

//for local scripts
export async function listZernioWebhookSettings(): Promise<ZernioWebhookSettings[]> {
  const data = await zernio<{ webhooks?: ZernioWebhookSettings[] }>("/webhooks/settings");
  return data.webhooks ?? [];
}

/**
 * Opens (or continues) a WhatsApp conversation with an approved template.
 * `participantId` is the phone as digits with country code and no `+`;
 * `templateParams` is one flat array in the order the variables appear
 * (header, then body, then dynamic URL buttons).
 * Docs: https://docs.zernio.com/platforms/whatsapp/templates
 */
export async function sendWhatsAppTemplate(opts: {
  accountId: string;
  phone: string;
  template: { name: string; language: string };
  params: string[];
}): Promise<{ conversationId: string }> {
  try {
    const res = await zernio<{ data?: { conversationId?: string } }>("/inbox/conversations", {
      method: "POST",
      body: JSON.stringify({
        accountId: opts.accountId,
        participantId: opts.phone.replace(/\D/g, ""),
        templateName: opts.template.name,
        templateLanguage: opts.template.language,
        templateParams: opts.params,
      }),
    });
    void noteTemplateBilling(opts.accountId, "active", opts.template.name);
    return { conversationId: res.data?.conversationId ?? "" };
  } catch (err) {
    const { noteChannelTemplateAttempt, whatsAppPaymentSignal } = await import("@/lib/channels/whatsapp-payment");
    const signal = whatsAppPaymentSignal(err);
    const raw = (signal?.detail || (err instanceof Error ? err.message : String(err))).replace(/^Zernio \d+:\s*/, "").trim();
    void noteChannelTemplateAttempt(opts.accountId, raw ? `${opts.template.name}: ${raw}` : opts.template.name, signal?.status ?? "missing").catch(() => undefined);
    throw err;
  }
}

/** Records the billing result on the channel. A bookkeeping failure never changes the send. */
function noteTemplateBilling(accountId: string, status: "active" | "missing" | "unpaid", detail: string): void {
  void import("@/lib/channels/whatsapp-payment")
    .then((mod) => mod.rememberWhatsAppPayment(accountId, status, detail))
    .catch(() => undefined);
}

export type ZernioWhatsAppTemplate = {
  id: string;
  name: string;
  language: string;
  status: string;
  category: string;
  rejectedReason?: string;
};

/** Every template on the account's WABA, read live from Meta (one entry per name + language). */
export async function listWhatsAppTemplates(accountId: string): Promise<ZernioWhatsAppTemplate[]> {
  const qs = new URLSearchParams({ accountId });
  const res = await zernio<{ templates?: ZernioWhatsAppTemplate[] }>(`/whatsapp/templates?${qs.toString()}`);
  return res.templates ?? [];
}

/** Submits a template for Meta review. Comes back `PENDING`. */
export async function createWhatsAppTemplate(body: unknown): Promise<ZernioWhatsAppTemplate | null> {
  const res = await zernio<{ template?: ZernioWhatsAppTemplate }>("/whatsapp/templates", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return res.template ?? null;
}

export async function sendZernioInboxMessage(opts: {
  accountId: string;
  conversationId: string;
  text: string;
  file?: { filename: string; mime: string; bytes: Buffer };
}): Promise<void> {
  const route = `/inbox/conversations/${encodeURIComponent(opts.conversationId)}/messages`;
  if (!opts.file) {
    await zernio(route, {
      method: "POST",
      body: JSON.stringify({ accountId: opts.accountId, message: opts.text }),
    });
    return;
  }
  const form = new FormData();
  form.append("accountId", opts.accountId);
  form.append("message", opts.text);
  form.append(
    "file",
    new Blob([new Uint8Array(opts.file.bytes)], { type: opts.file.mime || "application/pdf" }),
    opts.file.filename,
  );
  await zernio(route, { method: "POST", body: form });
}

function asTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** WhatsApp media kinds Zernio puts on attachments when mime/filename are missing. */
const ZERNIO_TYPE_MIME: Record<string, string> = {
  image: "image/jpeg",
  sticker: "image/webp",
  audio: "audio/ogg",
  video: "video/mp4",
  // Webhooks often send type=file with no mime; inbox later shows application/pdf + name.
  file: "application/octet-stream",
  document: "application/octet-stream",
};

const MIME_DEFAULT_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

function absoluteZernioUrl(url: string): string {
  if (!url) return "";
  if (url.startsWith("https://") || url.startsWith("http://")) return url;
  if (url.startsWith("/")) return `https://zernio.com${url}`;
  return url;
}

function attachmentFrom(raw: unknown): ZernioAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const mediaType = asTrimmedString(item.type).toLowerCase();
  const url = absoluteZernioUrl(
    asTrimmedString(item.url) || asTrimmedString(item.link) || asTrimmedString(item.downloadUrl),
  );
  let filename =
    asTrimmedString(item.filename) ||
    asTrimmedString(item.fileName) ||
    asTrimmedString(item.file_name) ||
    asTrimmedString(item.name) ||
    "";
  const ext = filename.includes(".") && !filename.endsWith(".")
    ? filename.slice(filename.lastIndexOf(".") + 1).toLowerCase()
    : "";
  let mime =
    asTrimmedString(item.mime) ||
    asTrimmedString(item.mimeType) ||
    asTrimmedString(item.mime_type) ||
    asTrimmedString(item.contentType) ||
    asTrimmedString(item.content_type) ||
    "";
  if (!mime || mime.toLowerCase() === "application/octet-stream") {
    mime = (ext && EXT_MIME[ext]) || ZERNIO_TYPE_MIME[mediaType] || "application/octet-stream";
  }
  const hasExt = Boolean(ext);
  if (!filename || filename === "file" || !hasExt) {
    const fallbackExt = MIME_DEFAULT_EXT[mime.toLowerCase()] || (mediaType === "image" ? "jpg" : "");
    if (fallbackExt) filename = `${filename && filename !== "file" ? filename : "file"}.${fallbackExt}`;
    else if (!filename) filename = "file";
  }
  const size = asFileSize(item.size ?? item.fileSize ?? item.file_size ?? item.bytes ?? item.contentLength);
  if (!url) {
    if (!size || size <= ZERNIO_UPLOAD_BYTES) return null;
    return { url: "", mime, filename, size };
  }
  return { url, mime, filename, ...(size ? { size } : {}) };
}

function asFileSize(value: unknown): number | undefined {
  const size = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(size) || size <= 0) return undefined;
  return size;
}

/** Read every file on a Zernio message. Text-only messages return an empty list. */
export function parseZernioAttachments(message: Record<string, unknown>): ZernioAttachment[] {
  const found: ZernioAttachment[] = [];
  const push = (raw: unknown) => {
    const attachment = attachmentFrom(raw);
    if (attachment) found.push(attachment);
  };
  if (Array.isArray(message.attachments)) message.attachments.forEach(push);
  if (Array.isArray(message.files)) message.files.forEach(push);
  if (message.media && typeof message.media === "object") push(message.media);
  return found;
}

export type ZernioAttachment = {
  url: string;
  mime: string;
  filename: string;
  size?: number;
};

export type ZernioInbound = {
  eventId: string;
  platformMessageId: string;
  accountId: string;
  conversationId: string;
  from: string;
  text: string;
  platform?: string;
  senderName?: string;
  senderUsername?: string;
  attachments: ZernioAttachment[];
};

export type ZernioInboxContact = {
  name: string;
  username: string;
  participantId: string;
};

export function parseZernioInboxContact(payload: unknown): ZernioInboxContact {
  const root =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data =
    root.data && typeof root.data === "object"
      ? (root.data as Record<string, unknown>)
      : root;
  const profile =
    data.instagramProfile && typeof data.instagramProfile === "object"
      ? (data.instagramProfile as Record<string, unknown>)
      : {};
  const participants = Array.isArray(data.participants) ? data.participants : [];
  const firstParticipant =
    participants[0] && typeof participants[0] === "object"
      ? (participants[0] as Record<string, unknown>)
      : {};
  const url =
    asTrimmedString(data.url) ||
    asTrimmedString(data.profileUrl) ||
    asTrimmedString(profile.url);
  const usernameFromUrl = url.match(/instagram\.com\/([^/?#]+)/i)?.[1] ?? "";
  const username = (
    asTrimmedString(data.participantUsername) ||
    asTrimmedString(data.username) ||
    asTrimmedString(profile.username) ||
    asTrimmedString(firstParticipant.username) ||
    usernameFromUrl
  ).replace(/^@/, "");
  const name =
    asTrimmedString(data.participantName) ||
    asTrimmedString(data.name) ||
    asTrimmedString(firstParticipant.name);
  const participantId =
    asTrimmedString(data.participantId) || asTrimmedString(firstParticipant.id);
  return { name, username, participantId };
}

export async function fetchZernioInboxContact(opts: {
  accountId: string;
  conversationId: string;
}): Promise<ZernioInboxContact | null> {
  const qs = new URLSearchParams({ accountId: opts.accountId });
  try {
    const body = await zernio<unknown>(
      `/inbox/conversations/${encodeURIComponent(opts.conversationId)}?${qs.toString()}`,
    );
    const contact = parseZernioInboxContact(body);
    if (!contact.name && !contact.username && !contact.participantId) return null;
    return contact;
  } catch {
    return null;
  }
}

export function parseZernioMessageReceived(payload: unknown): ZernioInbound | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root.event !== "message.received") return null;
  const message = root.message as Record<string, unknown> | undefined;
  if (!message) return null;
  if (message.direction !== "incoming") return null;
  const account = (root.account as Record<string, unknown> | undefined) ?? {};
  const sender = (message.sender as Record<string, unknown> | undefined) ?? {};
  const conversation = (root.conversation as Record<string, unknown> | undefined) ?? {};
  const senderUsername = (
    asTrimmedString(sender.username) || asTrimmedString(conversation.participantUsername)
  ).replace(/^@/, "");
  const senderName =
    asTrimmedString(sender.name) || asTrimmedString(conversation.participantName);
  const from =
    asTrimmedString(sender.phoneNumber) ||
    asTrimmedString(sender.id) ||
    asTrimmedString(sender._id) ||
    senderUsername;
  const conversationId =
    asTrimmedString(message.conversationId) || asTrimmedString(conversation.id);
  const accountId = asTrimmedString(account.id);
  const platformMessageId =
    asTrimmedString(message.platformMessageId) ||
    asTrimmedString(message.id) ||
    asTrimmedString(root.id);
  const platform =
    asTrimmedString(message.platform) || asTrimmedString(account.platform) || undefined;
  if (!from || !platformMessageId || !conversationId) return null;
  return {
    eventId: asTrimmedString(root.id) || platformMessageId,
    platformMessageId,
    accountId,
    conversationId,
    from,
    text: typeof message.text === "string" ? message.text : "",
    platform,
    senderName: senderName || undefined,
    senderUsername: senderUsername || undefined,
    attachments: parseZernioAttachments(message),
  };
}
