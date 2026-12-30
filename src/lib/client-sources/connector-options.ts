import type { UiLang } from "@/lib/ui";
import { CSV_KIND } from "./csv";
import { listConnectors } from "./registry";

export type ConnectorOption = {
  kind: string;
  label: string;
  credentialFields: { key: string; label: string; secret: boolean }[];
  defaultConfig: string;
};

/** CRMs that connect with credentials. CSV is not one of them: it starts from a file. */
export function crmConnectorOptions(lang: UiLang): ConnectorOption[] {
  return listConnectors()
    .filter((c) => c.kind !== CSV_KIND)
    .map((c) => ({
      kind: c.kind,
      label: c.label[lang],
      credentialFields: c.credentialFields.map((f) => ({ key: f.key, label: f.label[lang], secret: f.secret })),
      defaultConfig: JSON.stringify(c.parseConfig({}), null, 2),
    }));
}
