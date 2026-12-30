"use client";

import { useRouter } from "next/navigation";
import type { ComponentProps } from "react";
import { CsvWizard } from "./CsvWizard";

/** The wizard on an existing source; leaving it returns to the source's page. */
export function UploadVersion(props: Omit<ComponentProps<typeof CsvWizard>, "onCancel" | "source"> & { source: NonNullable<ComponentProps<typeof CsvWizard>["source"]> }) {
  const router = useRouter();
  return <CsvWizard {...props} onCancel={() => router.push(`/client-sources/${encodeURIComponent(props.source.id)}`)} />;
}
