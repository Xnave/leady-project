import type { EditorSource } from "./page-data";
import type { ParamSpec } from "./rules";

/** What the editor offers for a template variable, for the source chosen as the audience. Pure. */

export type VariableFields = {
  /** Null for people picked by hand, or before a source is chosen. */
  source: { id: string; name: string } | null;
  /** `filled` is how many people with a phone have a value. */
  tags: EditorSource["tags"];
  /** People with a phone, and how many of them have a name. */
  total: number;
  named: number;
  /** A document source, where a file has borrowers. */
  borrower: boolean;
};

export function variableFields(source: EditorSource | undefined): VariableFields {
  if (!source) return { source: null, tags: [], total: 0, named: 0, borrower: false };
  const { id, label, kind, tags, reachable, named } = source;
  return { source: { id, name: label || kind }, tags, total: reachable, named, borrower: kind === "smartnpv" };
}

/** How many people would be skipped because of this variable. 0 when there is text for them, or when it cannot be known. */
export function missingCount(spec: ParamSpec, fields: VariableFields): number {
  if (spec.fallback.trim()) return 0;
  if (spec.source === "first_name" || spec.source === "full_name") return fields.total - fields.named;
  if (spec.source !== "mapped") return 0;
  const tag = fields.tags.find((t) => t.key === spec.key);
  return tag ? fields.total - tag.filled : 0;
}
