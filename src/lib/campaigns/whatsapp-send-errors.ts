/**
 * WhatsApp / Zernio send failure codes for campaign recipients.
 * Codes from https://zernio.com/whatsapp/errors and message.failed webhooks.
 */

export type WaSendError = { code: string | null; message: string };

const CODE_PREFIX = /^([0-9]{2,6}|receiver_incapable)(?::(.*))?$/s;

/** Persist as `code:message` when we have a Meta/Zernio code. */
export function packWaSendError(code: string | null | undefined, message: string): string {
  const msg = message.replace(/^Zernio \d+:\s*/i, "").trim().slice(0, 450);
  const c = (code ?? "").trim();
  if (c && msg) return `${c}:${msg}`.slice(0, 500);
  if (c) return c.slice(0, 500);
  return msg.slice(0, 500);
}

export function unpackWaSendError(raw: string): WaSendError {
  const t = raw.trim();
  if (!t) return { code: null, message: "" };
  const m = CODE_PREFIX.exec(t);
  if (m) return { code: m[1]!, message: (m[2] ?? "").trim() };
  return { code: null, message: t };
}

/** Pull a WhatsApp error code out of a thrown Zernio/API error when present. */
export function waCodeFromUnknown(err: unknown): string | null {
  if (!err || typeof err !== "object") return null;
  const any = err as { code?: unknown; metaCode?: unknown; details?: unknown };
  for (const v of [any.metaCode, any.code]) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  const details = any.details;
  if (details && typeof details === "object") {
    const d = details as Record<string, unknown>;
    const nested = d.code ?? d.error_code ?? (d.error && typeof d.error === "object" ? (d.error as Record<string, unknown>).code : null);
    if (typeof nested === "string" && nested.trim()) return nested.trim();
    if (typeof nested === "number" && Number.isFinite(nested)) return String(nested);
  }
  return null;
}

export function packWaSendErrorFromUnknown(err: unknown): string {
  const code = waCodeFromUnknown(err);
  const message = err instanceof Error ? err.message : String(err);
  return packWaSendError(code, message);
}

export type ZernioMessageFailed = {
  conversationId: string;
  accountId: string;
  code: string | null;
  message: string;
};

function asTrimmedString(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function codeFromError(error: unknown): { code: string | null; message: string } {
  if (!error) return { code: null, message: "" };
  if (typeof error === "string") return { code: null, message: error.trim() };
  if (typeof error !== "object") return { code: null, message: String(error) };
  const e = error as Record<string, unknown>;
  const codeRaw = e.code ?? e.error_code;
  const code =
    typeof codeRaw === "number" && Number.isFinite(codeRaw)
      ? String(codeRaw)
      : typeof codeRaw === "string" && codeRaw.trim()
        ? codeRaw.trim()
        : null;
  const message =
    asTrimmedString(e.message) ||
    asTrimmedString(e.title) ||
    asTrimmedString(e.details) ||
    (code ? "" : JSON.stringify(error));
  return { code, message };
}

function conversationAndAccount(payload: Record<string, unknown>): {
  conversationId: string;
  accountId: string;
} {
  const conversation = (payload.conversation as Record<string, unknown> | undefined) ?? {};
  const message = (payload.message as Record<string, unknown> | undefined) ?? {};
  const account = (payload.account as Record<string, unknown> | undefined) ?? {};
  const conversationId =
    asTrimmedString(conversation.id) ||
    asTrimmedString(message.conversationId) ||
    asTrimmedString(message.conversation_id);
  const accountId =
    asTrimmedString(account.id) ||
    asTrimmedString(account.accountId) ||
    asTrimmedString(account._id);
  return { conversationId, accountId };
}

/** Async delivery failure from Zernio (`message.failed`). Null when the payload is another event. */
export function parseZernioMessageFailed(payload: unknown): ZernioMessageFailed | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root.event !== "message.failed") return null;
  const { conversationId, accountId } = conversationAndAccount(root);
  if (!conversationId) return null;
  const message = (root.message as Record<string, unknown> | undefined) ?? {};
  const { code, message: errMsg } = codeFromError(root.error);
  return {
    conversationId,
    accountId,
    code,
    message: errMsg || asTrimmedString(message.text) || "delivery_failed",
  };
}

/** Async delivery confirmation (`message.delivered`). */
export function parseZernioMessageDelivered(payload: unknown): { conversationId: string; accountId: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  if (root.event !== "message.delivered") return null;
  const { conversationId, accountId } = conversationAndAccount(root);
  if (!conversationId) return null;
  return { conversationId, accountId };
}

/** Codes we ship UI copy for (https://zernio.com/whatsapp/errors). */
export const WA_ERROR_CODES = [
  "10",
  "190",
  "500",
  "131021",
  "131026",
  "131030",
  "131031",
  "131047",
  "131048",
  "131049",
  "131051",
  "131052",
  "131053",
  "132000",
  "132001",
  "132007",
  "132015",
  "132016",
  "receiver_incapable",
] as const;

export type WaErrorCode = (typeof WA_ERROR_CODES)[number];

export function isWaErrorCode(value: string): value is WaErrorCode {
  return (WA_ERROR_CODES as readonly string[]).includes(value);
}

export type WaErrorUiCopy = {
  unknown: string;
  codes: Partial<Record<WaErrorCode, { title: string; tip: string }>> &
    Record<string, { title: string; tip: string } | undefined>;
};

/** Localized title + tooltip for a packed `CampaignSend.error`. */
export function resolveWaSendErrorUi(raw: string, copy: WaErrorUiCopy): { title: string; tip: string } | null {
  const { code, message } = unpackWaSendError(raw);
  if (!code && !message) return null;
  if (code && isWaErrorCode(code)) {
    const mapped = copy.codes[code];
    if (mapped) return { title: mapped.title, tip: mapped.tip };
  }
  const tipParts = [copy.unknown];
  if (message) tipParts.push(message);
  else if (code) tipParts.push(code);
  return {
    title: message ? message.slice(0, 80) : code || copy.unknown,
    tip: tipParts.join(" "),
  };
}
