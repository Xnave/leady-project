"use client";

import { useState } from "react";

export function RolePreviewBar({
  viewing,
  exitLabel,
}: {
  viewing: string;
  exitLabel: string;
}) {
  const [busy, setBusy] = useState(false);

  async function exit() {
    setBusy(true);
    await fetch("/api/team/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roleId: null }),
    });
    window.location.assign("/settings/team");
  }

  return (
    <div className="role-preview-bar">
      <span>{viewing}</span>
      <button type="button" className="btn-secondary" disabled={busy} onClick={() => void exit()}>
        {exitLabel}
      </button>
    </div>
  );
}
