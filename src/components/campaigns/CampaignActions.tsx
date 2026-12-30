"use client";

import { Pause, Play, X, Zap } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { UiCopy } from "@/lib/ui";

type Copy = UiCopy["campaigns"]["run"];

export function CampaignActions({ id, status, copy }: { id: string; status: string; copy: Copy }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [sure, setSure] = useState(false);

  async function act(action: "pause" | "resume" | "cancel") {
    setSure(false);
    setBusy(action);
    setError("");
    try {
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(id)}/action`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(copy.errors[(out.error ?? "failed") as keyof Copy["errors"]] ?? copy.errors.failed);
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  async function runNow() {
    setBusy("run");
    setError("");
    try {
      const res = await fetch(`/api/campaigns/runs/${encodeURIComponent(id)}/run`, { method: "POST" });
      const out = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) setError(copy.errors[(out.error ?? "failed") as keyof Copy["errors"]] ?? copy.errors.failed);
      router.refresh();
    } finally {
      setBusy("");
    }
  }

  const canPause = status === "scheduled" || status === "sending";
  const canResume = status === "paused";
  const canCancel = ["draft", "scheduled", "sending", "paused"].includes(status);
  const canRun = status === "scheduled" || status === "sending";
  return (
    <>
      {canPause ? (
        <button type="button" className="btn-secondary" disabled={busy !== ""} onClick={() => void act("pause")}>
          <Pause size={16} aria-hidden="true" /> {copy.actions.pause}
        </button>
      ) : null}
      {canResume ? (
        <button type="button" className="btn-secondary" disabled={busy !== ""} onClick={() => void act("resume")}>
          <Play size={16} aria-hidden="true" /> {copy.actions.resume}
        </button>
      ) : null}
      {canRun ? (
        <button type="button" className="btn-secondary" disabled={busy !== ""} onClick={() => void runNow()}>
          <Zap size={16} aria-hidden="true" /> {busy === "run" ? copy.actions.running : copy.actions.runNow}
        </button>
      ) : null}
      {canCancel ? (
        <button
          type="button"
          className={`btn-secondary cmp-cancel${sure ? " sure" : ""}`}
          disabled={busy !== ""}
          onClick={(e) => {
            // A double click must not both ask and answer.
            if (sure && e.detail < 2) void act("cancel");
            else setSure(true);
          }}
          onBlur={() => setSure(false)}
        >
          <X size={16} aria-hidden="true" /> {sure ? copy.actions.cancelSure : copy.actions.cancel}
        </button>
      ) : null}
      {sure || error ? (
        <p className={`cmp-actions-note${error ? " bad" : ""}`} role="status">
          {error || copy.actions.cancelConfirm}
        </p>
      ) : null}
    </>
  );
}
