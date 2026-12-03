"use client";

import { useRef } from "react";
import { Icon } from "@/components/crm/Icon";
import {
  WhatsAppPaymentTips,
  type WhatsAppPaymentTipsCopy,
} from "@/components/channels/WhatsAppPaymentTips";

export function WhatsAppPaymentGuideButton({
  label,
  closeLabel,
  copy,
}: {
  label: string;
  closeLabel: string;
  copy: WhatsAppPaymentTipsCopy;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        className="channel-payment-guide"
        onClick={() => dialogRef.current?.showModal()}
      >
        {label}
      </button>
      <dialog
        ref={dialogRef}
        className="cl-sheet"
        aria-labelledby="wa-payment-guide-title"
        onClose={() => dialogRef.current?.close()}
        onClick={(event) => {
          if (event.target === dialogRef.current) dialogRef.current?.close();
        }}
      >
        <div className="cl-sheet-body">
          <header className="cl-sheet-head">
            <h2 id="wa-payment-guide-title">{label}</h2>
            <button
              type="button"
              className="btn-icon"
              aria-label={closeLabel}
              onClick={() => dialogRef.current?.close()}
            >
              <Icon name="x" />
            </button>
          </header>
          <div className="campaign-confirm" role="document">
            <WhatsAppPaymentTips copy={copy} />
          </div>
        </div>
      </dialog>
    </>
  );
}