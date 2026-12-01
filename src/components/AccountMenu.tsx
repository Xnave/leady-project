"use client";

import Link from "next/link";
import { useClerk, useUser } from "@clerk/nextjs";
import { useEffect, useId, useRef, useState } from "react";

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

export function AccountMenu({
  accountLabel,
  signOutLabel,
  legalLabel,
}: {
  accountLabel: string;
  signOutLabel: string;
  /** Extra item in the avatar menu: the legal documents page (/legal). */
  legalLabel: string;
}) {
  const { user, isLoaded } = useUser();
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const displayName =
    user?.firstName?.trim() ||
    user?.fullName?.trim() ||
    user?.primaryEmailAddress?.emailAddress ||
    accountLabel;
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const imageUrl = user?.imageUrl;

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className={`sidebar-account${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="sidebar-account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="sidebar-account-avatar" aria-hidden="true">
          {imageUrl ? (
            // Clerk CDN avatars; next/image domains vary by instance.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt="" width={36} height={36} />
          ) : (
            <span>{initials(displayName)}</span>
          )}
        </span>
        <span className="sidebar-account-meta">
          <span className="sidebar-account-label">{isLoaded ? displayName : accountLabel}</span>
          <span className="sidebar-account-hint">{email || signOutLabel}</span>
        </span>
        <svg className="sidebar-account-caret" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div className="sidebar-account-menu" role="menu" id={menuId}>
          <Link
            href="/legal"
            role="menuitem"
            className="sidebar-account-item"
            onClick={() => setOpen(false)}
          >
            {legalLabel}
          </Link>
          <button
            type="button"
            role="menuitem"
            className="sidebar-account-item is-danger"
            onClick={() => {
              setOpen(false);
              void signOut({ redirectUrl: "/sign-in" });
            }}
          >
            {signOutLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
