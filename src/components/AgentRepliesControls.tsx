"use client";

import { createContext, useContext, useState, type ReactNode } from "react";

type Labels = {
  agentRepliesTitle: string;
  agentRepliesHint: string;
  agentRepliesSwitch: string;
  agentRepliesOn: string;
  agentRepliesOff: string;
  channelAgentReplies: string;
  repliesEyebrow: string;
  saveFailed: string;
};

const TenantReplyContext = createContext<{
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
} | null>(null);

const ChannelReplyContext = createContext<{
  enabled: boolean;
  saving: boolean;
  error: string;
  toggle: () => void;
} | null>(null);

export function ChannelsReplyState({
  initialTenantEnabled,
  children,
}: {
  initialTenantEnabled: boolean;
  children: ReactNode;
}) {
  const [enabled, setEnabled] = useState(initialTenantEnabled);
  return (
    <TenantReplyContext.Provider value={{ enabled, setEnabled }}>{children}</TenantReplyContext.Provider>
  );
}

export function ChannelReplyScope({
  channelId,
  initialEnabled,
  labels,
  children,
}: {
  channelId: string;
  initialEnabled: boolean;
  labels: Pick<Labels, "saveFailed">;
  children: ReactNode;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/channels/agent-replies", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channelId, agentRepliesEnabled: next }),
      });
      if (!res.ok) {
        setEnabled(!next);
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? labels.saveFailed);
      }
    } catch {
      setEnabled(!next);
      setError(labels.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <ChannelReplyContext.Provider value={{ enabled, saving, error, toggle }}>
      {children}
    </ChannelReplyContext.Provider>
  );
}

export function ChannelStatusMark({
  connected,
  channelPaused,
  connectedLabel,
  disconnectedLabel,
}: {
  connected: boolean;
  channelPaused: boolean;
  connectedLabel: string;
  disconnectedLabel: string;
}) {
  const tenant = useContext(TenantReplyContext);
  const channel = useContext(ChannelReplyContext);
  const paused = connected && ((tenant ? !tenant.enabled : false) || (channel ? !channel.enabled : channelPaused));
  const tone = !connected ? " idle" : paused ? " pending" : "";
  return (
    <span className="channel-status">
      <i className={`agent-channel-dot${tone}`} aria-hidden="true" />
      <span className={`badge${connected ? "" : " badge-warn"}`}>
        {connected ? connectedLabel : disconnectedLabel}
      </span>
    </span>
  );
}

export function TenantAgentRepliesToggle({
  initialEnabled,
  labels,
  children,
}: {
  initialEnabled: boolean;
  labels: Labels;
  children?: ReactNode;
}) {
  const tenant = useContext(TenantReplyContext);
  const [localEnabled, setLocalEnabled] = useState(initialEnabled);
  const enabled = tenant?.enabled ?? localEnabled;
  const setEnabled = tenant?.setEnabled ?? setLocalEnabled;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    const next = !enabled;
    setEnabled(next);
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/channels/agent-replies", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tenantAgentRepliesEnabled: next }),
      });
      if (!res.ok) {
        setEnabled(!next);
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error ?? labels.saveFailed);
      }
    } catch {
      setEnabled(!next);
      setError(labels.saveFailed);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="channel-replies">
      <div className="channel-replies-heading">
        <span className="channel-replies-icon" aria-hidden="true">✉</span>
        <div>
          <span className="channel-eyebrow">{labels.repliesEyebrow}</span>
          <h2>{labels.agentRepliesTitle}</h2>
          <p>{labels.agentRepliesHint}</p>
        </div>
      </div>
      <div className="reply-setting">
        <div>
          <strong>{labels.agentRepliesSwitch}</strong>
          <small>{enabled ? labels.agentRepliesOn : labels.agentRepliesOff}</small>
        </div>
        <label className="channel-switch">
          <input
            type="checkbox"
            checked={enabled}
            disabled={saving}
            aria-label={labels.agentRepliesSwitch}
            onChange={() => void toggle()}
          />
          <span />
        </label>
      </div>
      {error ? <p className="muted">{error}</p> : null}
      {children}
    </section>
  );
}

export function ChannelAgentRepliesToggle({
  labels,
}: {
  labels: Pick<Labels, "channelAgentReplies" | "agentRepliesOn" | "agentRepliesOff">;
}) {
  const channel = useContext(ChannelReplyContext);
  if (!channel) return null;
  return (
    <div className="channel-reply-row">
      <small>{channel.enabled ? labels.agentRepliesOn : labels.agentRepliesOff}</small>
      <label className="channel-switch">
        <input
          type="checkbox"
          checked={channel.enabled}
          disabled={channel.saving}
          aria-label={labels.channelAgentReplies}
          onChange={() => void channel.toggle()}
        />
        <span />
      </label>
      {channel.error ? <p className="muted">{channel.error}</p> : null}
    </div>
  );
}
