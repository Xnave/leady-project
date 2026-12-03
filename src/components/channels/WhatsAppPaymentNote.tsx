"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import type { WhatsAppPaymentSnapshot } from "@/lib/channels/whatsapp-payment";
import { fillUi, type UiCopy, type UiLang } from "@/lib/ui";

/**
 * Green when the last template send went through, red when Meta refused it
 * for billing, yellow until a send has been checked. Hover shows that send.
 */
function attemptWhen(iso: string, lang: UiLang): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "he" ? "he-IL" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jerusalem",
  }).format(date);
}

export function WhatsAppPaymentDot({
  payment,
  copy,
  lang,
}: {
  payment: WhatsAppPaymentSnapshot | null;
  copy: UiCopy["whatsappPayment"];
  lang: UiLang;
}) {
  const status = payment?.status ?? "";
  const label = status === "active"
    ? copy.active
    : status === "unpaid"
      ? copy.unpaid
      : status === "missing"
        ? copy.missing
        : status === "failed"
          ? copy.failed
          : copy.unknown;
  const tone = status === "active" ? "" : status === "" ? " pending" : " warn";
  const hover = payment?.detail?.trim() || copy.noAttempt;
  const splitAt = hover.indexOf(": ");
  const attemptTitle = splitAt > 0 ? hover.slice(0, splitAt) : hover;
  const attemptReason = splitAt > 0 ? hover.slice(splitAt + 2) : "";
  const when = payment?.checkedAt ? attemptWhen(payment.checkedAt, lang) : "";
  const whenLabel = when ? fillUi(copy.attemptAt, { when }) : "";
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);

  function show(target: HTMLElement) {
    const rect = target.getBoundingClientRect();
    setTip({ x: rect.left, y: rect.bottom + 8 });
  }

  return (
    <span
      className="wa-pay-dot"
      tabIndex={0}
      aria-label={whenLabel ? `${label}. ${hover}. ${whenLabel}` : `${label}. ${hover}`}
      onMouseEnter={(event) => show(event.currentTarget)}
      onMouseLeave={() => setTip(null)}
      onFocus={(event) => show(event.currentTarget)}
      onBlur={() => setTip(null)}
    >
      <i className={`agent-channel-dot${tone}`} aria-hidden="true" />
      <span className="wa-pay-label">{label}</span>
      {tip && typeof document !== "undefined"
        ? createPortal(
            <span className="wa-pay-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
              <span>{attemptTitle}</span>
              {attemptReason ? <span dir="ltr">{attemptReason}</span> : null}
              {whenLabel ? <span className="wa-pay-when">{whenLabel}</span> : null}
            </span>,
            document.body,
          )
        : null}
    </span>
  );
}
