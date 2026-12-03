import { cookies } from "next/headers";
import type { PermissionKey } from "@/lib/permissions";

export const ROLE_PREVIEW_COOKIE = "zapidly_role_preview";

export async function readRolePreviewId(): Promise<string | null> {
  const jar = await cookies();
  const raw = jar.get(ROLE_PREVIEW_COOKIE)?.value?.trim() ?? "";
  return raw || null;
}

/** Preview can only narrow access. A permission the person does not have stays off. */
export function permissionsUnderPreview(
  real: ReadonlySet<PermissionKey>,
  preview: readonly PermissionKey[] | null,
): Set<PermissionKey> {
  if (!preview) return new Set(real);
  return new Set(preview.filter((key) => real.has(key)));
}
