"use client";

import { Suspense } from "react";
import { PageHeader } from "@/components/PageHeader";
import { ShowDemoLeadsToggle } from "@/components/ShowDemoLeadsToggle";
import type { UiCopy } from "@/lib/ui";

/** Page title and the legacy "show demo leads" toggle. Search lives in ListBar. */
export function LeadsHeader({ ui }: { ui: UiCopy }) {
  return (
    <PageHeader
      title={ui.page.leadsTitle}
      actions={
        <div className="crm-tools">
          <Suspense fallback={null}>
            <ShowDemoLeadsToggle label={ui.common.showDemoLeads} />
          </Suspense>
        </div>
      }
    />
  );
}
