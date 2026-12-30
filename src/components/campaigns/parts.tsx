import { ArrowRight, MessageCircle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { initials } from "@/lib/campaigns/display";

/** Shared pieces of the campaign editor and the campaign page. No state, so both can use them. */

export function CampaignHead({
  back,
  backLabel,
  root,
  crumb,
  title,
  children,
  actions,
}: {
  back: string;
  backLabel: string;
  root: string;
  crumb: string;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="cmp-head">
      <div className="cmp-heading">
        <Link href={back} className="cmp-back" aria-label={backLabel}>
          <ArrowRight size={18} aria-hidden="true" />
        </Link>
        <div>
          <span className="cmp-eyebrow">
            {root} <span aria-hidden="true">/</span> {crumb}
          </span>
          <h1><bdi>{title}</bdi></h1>
          {children}
        </div>
      </div>
      <div className="cmp-actions">{actions}</div>
    </header>
  );
}

export function SectionHead({ icon, id, title, hint }: { icon: ReactNode; id: string; title: string; hint: string }) {
  return (
    <div className="cmp-section-head">
      <span className="cmp-icon">{icon}</span>
      <div>
        <h2 id={id}>{title}</h2>
        <p>{hint}</p>
      </div>
    </div>
  );
}

const TONES = 4;

export function Avatar({ name }: { name: string }) {
  const tone = [...name].reduce((sum, ch) => sum + (ch.codePointAt(0) ?? 0), 0) % TONES;
  return (
    <span className={`cmp-avatar tone-${tone}`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export function WhatsAppTag() {
  return (
    <span className="cmp-tag">
      <MessageCircle size={13} aria-hidden="true" /> WhatsApp
    </span>
  );
}

export function Note({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="cmp-note">
      {icon}
      <p>{children}</p>
    </div>
  );
}

export function Bubble({ children, time }: { children: ReactNode; time?: string }) {
  return (
    <div className="cmp-bubble">
      <p dir="auto">{children}</p>
      {time ? <time>{time}</time> : null}
    </div>
  );
}
