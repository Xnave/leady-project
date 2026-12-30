"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "@/components/crm/Icon";

/** Modal: a centered dialog on desktop, a bottom sheet on phones. Render it to open it. */
export function Sheet({ id, title, closeLabel, onClose, foot, children }: { id: string; title: string; closeLabel: string; onClose: () => void; foot?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="cl-sheet"
      aria-labelledby={id}
      onClose={(event) => {
        // A sheet opened inside this one sends its close event here too.
        if (event.target === ref.current) onClose();
      }}
      onClick={(event) => {
        if (event.target === ref.current) ref.current?.close();
      }}
    >
      <div className="cl-sheet-body">
        <header className="cl-sheet-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="btn-icon" aria-label={closeLabel} onClick={() => ref.current?.close()}>
            <Icon name="x" />
          </button>
        </header>
        {children}
      </div>
      {foot ? <div className="cl-sheet-foot">{foot}</div> : null}
    </dialog>
  );
}
