"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/crm/Icon";
import type { UiCopy } from "@/lib/ui/types";

type Role = {
  id: string;
  key: string;
  name: string;
  builtIn: "owner" | "admin" | "member" | null;
  permissions: string[];
};

type Member = {
  userId: string;
  email: string | null;
  name: string | null;
  role: "owner" | "admin" | "member";
  roleId: string | null;
  roleName: string;
};

type Invite = {
  id: string;
  email: string;
  roleId: string | null;
  roleName: string;
  source: "clerk" | "local";
};

type Payload = {
  members: Member[];
  invites: Invite[];
  roles: Role[];
  canInvite: boolean;
  canEditRoles: boolean;
  actorUserId?: string;
  actorRole?: "owner" | "admin" | "member";
  error?: string;
};

const SCREENS = ["home", "inbox", "leads", "clients", "agent", "campaigns", "setup", "channels", "team", "digest", "documents"] as const;
const ACTIONS = ["crm.reply", "crm.decide", "channels.manage", "team.invite", "team.roles", "campaigns.send", "documents.request", "agent.edit"] as const;

function initials(name: string | null, email: string): string {
  const source = (name ?? "").trim() || email;
  const parts = source.split(/[\s@._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
}

export function TeamClient({
  labels,
  title,
  blurb,
}: {
  labels: UiCopy["team"];
  title: string;
  blurb: string;
}) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [roleId, setRoleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [editingUserId, setEditingUserId] = useState<string | null>(null);
  const [selectedRoleId, setSelectedRoleId] = useState("");
  const [draftName, setDraftName] = useState("");
  const [newPermissions, setNewPermissions] = useState<string[]>([]);
  const [dialogNotice, setDialogNotice] = useState<string | null>(null);
  const manageRef = useRef<HTMLDialogElement>(null);
  const createRef = useRef<HTMLDialogElement>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/team");
    const json = (await res.json()) as Payload;
    if (!res.ok) {
      setError(json.error ?? labels.loadFailed);
      return;
    }
    setData(json);
    setRoleId((current) => current || json.roles.find((role) => role.builtIn === "member")?.id || json.roles[0]?.id || "");
    setSelectedRoleId((current) => current && json.roles.some((role) => role.id === current)
      ? current
      : json.roles.find((role) => role.builtIn === "admin")?.id || json.roles[0]?.id || "");
    setError(null);
  }, [labels.loadFailed]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const roleTitle = useCallback((role: Role) => {
    if (role.builtIn === "owner") return labels.roleOwner;
    if (role.builtIn === "admin" && !role.name) return labels.roleAdmin;
    if (role.builtIn === "member" && !role.name) return labels.roleMember;
    return role.name || role.key;
  }, [labels.roleAdmin, labels.roleMember, labels.roleOwner]);

  const assignable = data?.roles.filter((role) => role.builtIn !== "owner") ?? [];
  const titleForId = (id: string | null, fallback: string) => {
    const role = data?.roles.find((item) => item.id === id);
    return role ? roleTitle(role) : fallback;
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const members = data?.members ?? [];
    if (!needle) return members;
    return members.filter((member) =>
      [member.name, member.email, member.roleName].some((value) => (value ?? "").toLowerCase().includes(needle)),
    );
  }, [data?.members, query]);

  async function invite(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    const res = await fetch("/api/team/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, roleId }),
    });
    const json = (await res.json()) as { error?: string; pending?: boolean; mode?: string };
    setBusy(false);
    if (!res.ok) {
      setNotice(json.error ?? labels.loadFailed);
      return;
    }
    setEmail("");
    if (json.pending || json.mode === "pending_signin") setNotice(labels.inviteClaimOnSignIn);
    await load();
  }

  async function setMemberRole(userId: string, nextRoleId: string) {
    setBusy(true);
    const res = await fetch(`/api/team/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roleId: nextRoleId }),
    });
    setBusy(false);
    if (!res.ok) {
      const json = (await res.json()) as { error?: string };
      setNotice(json.error ?? labels.loadFailed);
      return;
    }
    setEditingUserId(null);
    await load();
  }

  async function remove(userId: string) {
    if (!confirm(labels.remove)) return;
    setBusy(true);
    await fetch(`/api/team/members/${userId}`, { method: "DELETE" });
    setBusy(false);
    await load();
  }

  async function revoke(id: string) {
    setBusy(true);
    await fetch(`/api/team/invites/${id}`, { method: "DELETE" });
    setBusy(false);
    await load();
  }

  async function previewRole(role: Role) {
    setBusy(true);
    setDialogNotice(null);
    const res = await fetch("/api/team/preview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roleId: role.id }),
    });
    if (!res.ok) {
      setBusy(false);
      setDialogNotice(labels.loadFailed);
      return;
    }
    window.location.assign("/");
  }

  function openManage() {
    setDialogNotice(null);
    manageRef.current?.showModal();
  }

  function openCreate() {
    setDraftName("");
    setNewPermissions([]);
    setDialogNotice(null);
    createRef.current?.showModal();
  }

  function toggleNewPermission(key: string) {
    setNewPermissions((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  async function createRole(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setDialogNotice(null);
    const res = await fetch("/api/team/roles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: draftName, permissions: newPermissions }),
    });
    const json = (await res.json()) as { error?: string; role?: Role };
    setBusy(false);
    if (!res.ok || !json.role) {
      setDialogNotice(json.error ?? labels.loadFailed);
      return;
    }
    setDraftName("");
    setNewPermissions([]);
    setSelectedRoleId(json.role.id);
    createRef.current?.close();
    await load();
  }

  async function saveRole(role: Role, permissions: string[], name: string) {
    setBusy(true);
    const res = await fetch(`/api/team/roles/${role.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, permissions }),
    });
    setBusy(false);
    if (!res.ok) {
      const json = (await res.json()) as { error?: string };
      setDialogNotice(json.error ?? labels.roleLocked);
      return;
    }
    setDialogNotice(null);
    await load();
  }

  async function deleteRole(role: Role) {
    setBusy(true);
    setDialogNotice(null);
    const res = await fetch(`/api/team/roles/${role.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setDialogNotice(labels.roleInUse);
      return;
    }
    setSelectedRoleId("");
    await load();
  }

  const members = data?.members ?? [];
  const invites = data?.invites ?? [];

  const shown = labels.shownCount.replace("{n}", String(filtered.length));
  const canPreview = data?.actorRole === "owner" || data?.actorRole === "admin" || Boolean(data?.canEditRoles);
  const builtIns = (data?.roles ?? []).filter((role) => role.builtIn).slice(0, 3);
  const selectedRole = data?.roles.find((role) => role.id === selectedRoleId) ?? null;

  return (
    <div className="team-workspace">
      <header className="team-page-head">
        <div>
          <p className="team-kicker">{labels.pageEyebrow}</p>
          <h1>{title}</h1>
          <p>{blurb}</p>
        </div>
      </header>
      {error ? <p className="error">{error}</p> : null}
      {notice ? <p className="muted">{notice}</p> : null}

      <section className="team-overview" aria-label={labels.overviewEyebrow}>
        <article className="team-overview-primary">
          <div className="team-overview-copy">
            <p className="team-kicker">{labels.overviewEyebrow}</p>
            <h2>{labels.overviewTitle}</h2>
            <p>{labels.overviewBody}</p>
          </div>
          {members.length || invites.length ? (
            <div className="team-presence" aria-label={labels.activeMembers}>
              {members.slice(0, 4).map((member) => (
                <span key={member.userId} className="team-avatar">{initials(member.name, member.email ?? "")}</span>
              ))}
              {invites.length ? <span className="team-presence-more">+{invites.length} {labels.invitedShort}</span> : null}
            </div>
          ) : null}
        </article>
        <article className="team-summary-stat">
          <span>{labels.activeMembers}</span>
          <strong>{members.length}</strong>
          <small>{labels.members}</small>
        </article>
        <article className="team-summary-stat">
          <span>{labels.rolesStat}</span>
          <strong>{data?.roles.length ?? 0}</strong>
          <small>{labels.rolesEyebrow}</small>
        </article>
        <article className="team-summary-stat">
          <span>{labels.pendingStat}</span>
          <strong>{invites.length}</strong>
          <small>{invites.length ? labels.pendingWaiting : labels.pendingReady}</small>
        </article>
      </section>

      {data?.canInvite ? (
        <form className="team-invite" onSubmit={invite} aria-label={labels.inviteTitle}>
          <span className="team-invite-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M4 6h16v12H4zM4 7l8 6 8-6" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
          </span>
          <input id="invite-email" type="email" required placeholder="name@company.com" aria-label={labels.inviteEmail} value={email} onChange={(e) => setEmail(e.target.value)} />
          <select value={roleId} aria-label={labels.inviteRole} onChange={(e) => setRoleId(e.target.value)}>
            {assignable.map((role) => (
              <option key={role.id} value={role.id}>{roleTitle(role)}</option>
            ))}
          </select>
          <button className="btn" disabled={busy}>{labels.inviteSend}</button>
        </form>
      ) : null}

      <section className="team-people">
        <div className="team-people-head">
          <div>
            <p className="team-kicker">{labels.peopleEyebrow}</p>
            <h2>{labels.peopleTitle} <span>{members.length}</span></h2>
            <p>{labels.peopleHint}</p>
          </div>
          <label className="team-search">
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={labels.search} aria-label={labels.search} />
          </label>
        </div>
        <p className="team-shown">{shown}</p>
        <ul className="team-member-list">
          {filtered.map((member) => {
            const roleLabel = member.role === "owner" ? labels.roleOwner : titleForId(member.roleId, member.roleName);
            const manageable = Boolean(data?.canEditRoles)
              && member.role !== "owner"
              && member.userId !== data?.actorUserId
              && (data?.actorRole === "owner" || member.role !== "admin");
            const editing = editingUserId === member.userId;
            return (
            <li key={member.userId} className="team-member-row">
              <span className="team-avatar">{initials(member.name, member.email ?? "")}</span>
              <div className="team-member-identity">
                <strong>{member.name || member.email || labels.roleOwner}</strong>
                <span>{member.email}</span>
              </div>
              <div className="team-member-role">
                <small>{labels.roleColumn}</small>
                {editing ? (
                  <select value={member.roleId ?? ""} aria-label={labels.roleColumn} onChange={(e) => void setMemberRole(member.userId, e.target.value)} disabled={busy}>
                    {assignable.map((role) => (
                      <option key={role.id} value={role.id}>{roleTitle(role)}</option>
                    ))}
                  </select>
                ) : (
                  <strong>{roleLabel}</strong>
                )}
              </div>
              <div className="team-member-actions">
                {editing ? (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditingUserId(null)}>{labels.cancelEdit}</button>
                ) : manageable ? (
                  <>
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => setEditingUserId(member.userId)}>{labels.editMember}</button>
                    <button type="button" className="btn-secondary" disabled={busy} onClick={() => void remove(member.userId)}>{labels.remove}</button>
                  </>
                ) : null}
              </div>
            </li>
            );
          })}
          {!filtered.length ? <li className="team-empty">{query ? labels.noMatches : labels.empty}</li> : null}
        </ul>
        {invites.length ? (
          <div className="team-pending">
            <h3>{labels.pendingInvites} <span>{invites.length}</span></h3>
            <ul>
              {invites.map((invite) => (
                <li key={invite.id}>
                  <span className="team-pending-mark" aria-hidden="true">
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" /><path d="M12 8v5l3 2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  </span>
                  <span>
                    <strong>{invite.email}</strong>
                    <small>{titleForId(invite.roleId, invite.roleName)} · {labels.pendingMark}</small>
                  </span>
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void revoke(invite.id)}>{labels.revoke}</button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="team-role-section">
        <div className="team-role-head">
          <div>
            <p className="team-kicker">{labels.rolesEyebrow}</p>
            <h2>{labels.rolesTitle}</h2>
          </div>
          {data?.canEditRoles ? (
            <button type="button" className="btn-secondary" onClick={openManage}>
              {labels.manageRoles}
            </button>
          ) : null}
        </div>
        <div className="team-role-grid">
          {builtIns.map((role) => {
            const kind = role.builtIn ?? "member";
            const card = labels.roleCards[kind];
            return (
              <article key={role.id} className={`team-role-tile is-${kind}`}>
                <span className="team-role-icon" aria-hidden="true">
                  {kind === "owner" ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z" stroke="currentColor" strokeWidth="1.8" /></svg>
                  ) : kind === "admin" ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M4 6h16v10H7l-3 3z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" /></svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M4 20a5 5 0 0 1 8 0M12 20a5 5 0 0 1 8 0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
                  )}
                </span>
                <strong>{roleTitle(role)}</strong>
                <span>{card.body}</span>
                <small>{card.meta}</small>
                {canPreview ? (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={() => void previewRole(role)}>
                    {labels.viewAsRole}
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
        {data?.canEditRoles ? (
          <>
            <dialog
              ref={manageRef}
              className="cl-sheet team-role-sheet"
              aria-labelledby="team-manage-title"
              onClick={(event) => { if (event.target === manageRef.current) manageRef.current?.close(); }}
            >
              <form className="team-role-form" onSubmit={(event) => event.preventDefault()}>
                <div className="cl-sheet-body">
                  <header className="cl-sheet-head">
                    <h2 id="team-manage-title">{labels.manageRoles}</h2>
                    <button type="button" className="btn-icon" aria-label={labels.closeRoles} onClick={() => manageRef.current?.close()}>
                      <Icon name="x" />
                    </button>
                  </header>
                  <div className="team-role-picks" role="tablist" aria-label={labels.pickRole}>
                    {data.roles.map((role) => (
                      <button
                        key={role.id}
                        type="button"
                        role="tab"
                        aria-selected={role.id === selectedRoleId}
                        className={role.id === selectedRoleId ? "is-active" : ""}
                        onClick={() => { setSelectedRoleId(role.id); setDialogNotice(null); }}
                      >
                        {roleTitle(role)}
                      </button>
                    ))}
                    <button type="button" className="team-role-add" onClick={openCreate}>{labels.createRole}</button>
                  </div>
                  {dialogNotice ? <p className="error">{dialogNotice}</p> : null}
                  {selectedRole ? (
                    <RoleEditor
                      key={`${selectedRole.id}:${selectedRole.permissions.join(",")}:${selectedRole.name}`}
                      role={selectedRole}
                      title={roleTitle(selectedRole)}
                      labels={labels}
                      busy={busy}
                      onSave={(permissions, name) => void saveRole(selectedRole, permissions, name)}
                      onDelete={() => void deleteRole(selectedRole)}
                      onPreview={canPreview ? () => void previewRole(selectedRole) : undefined}
                    />
                  ) : null}
                </div>
              </form>
            </dialog>
            <dialog
              ref={createRef}
              className="cl-sheet team-role-sheet"
              aria-labelledby="team-create-title"
              onClick={(event) => { if (event.target === createRef.current) createRef.current?.close(); }}
            >
              <form className="team-role-form" onSubmit={createRole}>
                <div className="cl-sheet-body">
                  <header className="cl-sheet-head">
                    <h2 id="team-create-title">{labels.createRole}</h2>
                    <button type="button" className="btn-icon" aria-label={labels.closeRoles} onClick={() => createRef.current?.close()}>
                      <Icon name="x" />
                    </button>
                  </header>
                  <p className="cl-sheet-hint">{labels.newRoleHint}</p>
                  {dialogNotice && createRef.current?.open ? <p className="error">{dialogNotice}</p> : null}
                  <input value={draftName} onChange={(e) => setDraftName(e.target.value)} placeholder={labels.roleName} aria-label={labels.roleName} required />
                  <PermissionFields labels={labels} selected={newPermissions} onToggle={toggleNewPermission} />
                </div>
                <div className="cl-sheet-foot">
                  <button type="button" className="btn-secondary" onClick={() => createRef.current?.close()}>{labels.closeRoles}</button>
                  <button className="btn" disabled={busy}>{labels.createRole}</button>
                </div>
              </form>
            </dialog>
          </>
        ) : null}
      </section>
    </div>
  );
}

function PermissionFields({
  labels,
  selected,
  onToggle,
  disabled = false,
}: {
  labels: UiCopy["team"];
  selected: string[];
  onToggle: (key: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="team-perm-grid">
      <fieldset disabled={disabled}>
        <legend>{labels.screensLegend}</legend>
        {SCREENS.map((key) => (
          <label key={key} className={selected.includes(key) ? "cl-pick on" : "cl-pick"}>
            <input type="checkbox" checked={selected.includes(key)} onChange={() => onToggle(key)} />
            <span className="cl-pick-box" aria-hidden="true"><Icon name="check" /></span>
            <span className="cl-pick-label">{labels.screenLabels[key]}</span>
          </label>
        ))}
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>{labels.actionsLegend}</legend>
        {ACTIONS.map((key) => (
          <label key={key} className={selected.includes(key) ? "cl-pick on" : "cl-pick"}>
            <input type="checkbox" checked={selected.includes(key)} onChange={() => onToggle(key)} />
            <span className="cl-pick-box" aria-hidden="true"><Icon name="check" /></span>
            <span className="cl-pick-label">{labels.actionLabels[key]}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function RoleEditor({
  role,
  title,
  labels,
  busy,
  onSave,
  onDelete,
  onPreview,
}: {
  role: Role;
  title: string;
  labels: UiCopy["team"];
  busy: boolean;
  onSave: (permissions: string[], name: string) => void;
  onDelete: () => void;
  onPreview?: () => void;
}) {
  const locked = role.builtIn === "owner";
  const [name, setName] = useState(role.name);
  const [selected, setSelected] = useState<string[]>(role.permissions);

  function toggle(key: string) {
    setSelected((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  }

  return (
    <article className="team-role-card">
      {locked ? <p className="team-role-lock">{labels.roleLocked}</p> : (
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder={title} aria-label={labels.roleName} />
      )}
      <PermissionFields labels={labels} selected={selected} onToggle={toggle} disabled={locked} />
      {onPreview || !locked ? (
        <div className="row-actions">
          {onPreview ? (
            <button type="button" className="btn-secondary" disabled={busy} onClick={onPreview}>{labels.viewAsRole}</button>
          ) : null}
          {locked ? null : (
            <button type="button" className="btn" disabled={busy} onClick={() => onSave(selected, name)}>{labels.saveRole}</button>
          )}
          {locked || role.builtIn ? null : (
            <button type="button" className="btn-secondary" disabled={busy} onClick={onDelete}>{labels.deleteRole}</button>
          )}
        </div>
      ) : null}
    </article>
  );
}
