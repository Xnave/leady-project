"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Icon } from "@/components/crm/Icon";
import type { ConnectorOption } from "@/lib/client-sources/connector-options";
import type { UiCopy, UiLang } from "@/lib/ui";
import { CsvWizard, type FieldOption } from "./CsvWizard";
import { SourceForm } from "./SourceForm";

/** Choose a type, then the CSV wizard or the CRM's connection form. */
export function NewClientSource({
  copy,
  lang,
  csvLabel,
  fields,
  connectors,
}: {
  copy: UiCopy["clientSources"];
  lang: UiLang;
  csvLabel: string;
  fields: FieldOption[];
  connectors: ConnectorOption[];
}) {
  const router = useRouter();
  const t = copy.screens;
  const [kind, setKind] = useState("");

  if (kind === "csv") return <CsvWizard copy={t} lang={lang} fields={fields} onCancel={() => setKind("")} />;
  if (kind) {
    return (
      <SourceForm
        apiBase="/api/client-sources"
        copy={copy.admin}
        lang={lang}
        connectors={connectors}
        initialKind={kind}
        onSaved={(source) => {
          router.push(`/client-sources/${encodeURIComponent(source.id)}?match=1`);
          router.refresh();
        }}
        onCancel={() => setKind("")}
      />
    );
  }
  const options = [
    { kind: "csv", label: csvLabel, hint: t.csvHint },
    ...connectors.map((c) => ({ kind: c.kind, label: c.label, hint: t.crmHint })),
  ];
  return (
    <section>
      <h2 className="source-pick-title">{t.pickType}</h2>
      <div className="source-types">
        {options.map((o) => (
          <button key={o.kind} type="button" className="card card-interactive source-type" onClick={() => setKind(o.kind)}>
            <Icon name={o.kind === "csv" ? "file" : "inbox"} />
            <strong>{o.label}</strong>
            <span className="muted">{o.hint}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
