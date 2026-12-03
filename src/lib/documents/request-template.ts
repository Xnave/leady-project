import { previewText, templateVariables } from "@/lib/campaigns/templates";

/** WhatsApp customer-care window. A closed window can only take a template. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

/** {{1}} is the client's name. {{2}} is the document list and stays that variable. */
export const DOCUMENT_NAME_VAR = 1;
export const DOCUMENT_LIST_VAR = 2;

export const DOCUMENT_REQUEST_BODY = `שלום {{1}} 👋
כדי להתקדם בתהליך נאסוף כאן
בווטסאפ את המסמכים הדרושים.
בבקשה שלח את המסמכים הבאים: {{2}}.
אפשר לשלוח את המסמך כאן.`;

export const DOCUMENT_REQUEST_EXAMPLES = ["נועה", "תלוש משכורת, תעודת זהות"];

export function whatsAppWindowClosed(
  lastLeadMessageAt: Date | string | null | undefined,
  now = Date.now(),
): boolean {
  if (!lastLeadMessageAt) return true;
  const at = lastLeadMessageAt instanceof Date ? lastLeadMessageAt.getTime() : new Date(lastLeadMessageAt).getTime();
  if (!Number.isFinite(at)) return true;
  return now - at >= WHATSAPP_WINDOW_MS;
}

/** A template this dialog can send: {{1}} then {{2}}, and the document list stays in {{2}}. */
export function isDocumentRequestTemplate(body: string): boolean {
  const vars = templateVariables(body);
  return vars.includes(DOCUMENT_LIST_VAR)
    && vars.every((n, i) => n === i + 1)
    && vars.every((n) => n === DOCUMENT_NAME_VAR || n === DOCUMENT_LIST_VAR);
}

/**
 * Values in variable order. {{1}} is the name when the template has it.
 * {{2}} is always the document list. Null when the template is not one of these.
 */
export function documentRequestParams(body: string, name: string, documents: string): string[] | null {
  if (!isDocumentRequestTemplate(body)) return null;
  const docs = documents.trim();
  if (!docs) return null;
  const who = name.trim() || "—";
  const params = templateVariables(body).map((n) => (n === DOCUMENT_LIST_VAR ? docs : who));
  return params.every((value) => value.trim()) ? params : null;
}

/** The message the client receives, with the name and the document list filled in. */
export function documentRequestText(templateText: string, body: string, name: string, documents: string): string {
  const params = documentRequestParams(body, name, documents) ?? [];
  return previewText(templateText || body, params);
}
