import { describe, expect, it } from "vitest";
import { composeTemplate, validateTemplate, type TemplateDraft } from "@/lib/campaigns/templates";
import {
  DOCUMENT_REQUEST_BODY,
  DOCUMENT_REQUEST_EXAMPLES,
  documentRequestParams,
  documentRequestText,
  isDocumentRequestTemplate,
  whatsAppWindowClosed,
} from "./request-template";

const biz = { adPrefixEnabled: true, businessName: "ליאור משכנתאות", businessPhone: "050-1234567" };

describe("document request template", () => {
  const draft: TemplateDraft = {
    title: "בקשת מסמכים",
    category: "MARKETING",
    language: "he",
    body: DOCUMENT_REQUEST_BODY,
    examples: [...DOCUMENT_REQUEST_EXAMPLES],
  };

  it("keeps the preset valid, with the document list in {{2}}", () => {
    expect(isDocumentRequestTemplate(DOCUMENT_REQUEST_BODY)).toBe(true);
    expect(validateTemplate(draft, composeTemplate(draft, biz), { requireDocumentList: true })).toEqual([]);
  });

  it("fills the name and the chosen documents", () => {
    expect(documentRequestParams(DOCUMENT_REQUEST_BODY, "נועה ברק", "תלוש משכורת, תעודת זהות")).toEqual([
      "נועה ברק",
      "תלוש משכורת, תעודת זהות",
    ]);
    expect(documentRequestText("שלום {{1}}. המסמכים: {{2}}.", DOCUMENT_REQUEST_BODY, "נועה", "נסח טאבו")).toBe(
      "שלום נועה. המסמכים: נסח טאבו.",
    );
  });

  it("rejects a template that dropped {{2}} or added another variable", () => {
    expect(isDocumentRequestTemplate("שלום {{1}}, שלחו מסמך.")).toBe(false);
    expect(isDocumentRequestTemplate("שלחו את {{2}} כאן בבקשה.")).toBe(false);
    expect(isDocumentRequestTemplate("שלום {{1}}. המסמכים: {{2}}. ועוד {{3}}.")).toBe(false);
    const bare = { ...draft, body: "שלחו את המסמך כאן.", examples: [] as string[] };
    expect(validateTemplate(bare, composeTemplate(bare, biz), { requireDocumentList: true })).toContain(
      "document_list_required",
    );
  });

  it("treats a lead who has been quiet for 24 hours as a closed window", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(whatsAppWindowClosed(null, now)).toBe(true);
    expect(whatsAppWindowClosed(new Date(now - 23 * 60 * 60 * 1000), now)).toBe(false);
    expect(whatsAppWindowClosed(new Date(now - 24 * 60 * 60 * 1000), now)).toBe(true);
  });
});
