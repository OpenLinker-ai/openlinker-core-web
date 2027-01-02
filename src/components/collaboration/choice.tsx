"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

export function Choice({ label, cancel, children, dismiss, accept, danger, disabled }: {
  label: string; cancel: string; children: ReactNode; dismiss: () => void; accept: () => void;
  danger?: boolean; disabled?: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const description = useId();
  useEffect(() => {
    const element = modal.current;
    if (!element) return;
    if (element.showModal) element.showModal();
    else element.setAttribute("open","");
    return () => element.close?.();
  }, []);
  return <dialog className="cw-dialog" ref={modal} aria-labelledby={heading} aria-describedby={description} onCancel={dismiss}>
    <div className="cw-stack">
      <h2 id={heading}>{label}</h2>
      <div className="cw-stack" id={description}>{children}</div>
      <div className="cw-row cw-between">
        <button type="button" className="cw-button" onClick={dismiss}>{cancel}</button>
        <button type="button" disabled={disabled} className={danger ? "cw-danger" : "cw-primary"} onClick={accept}>{label}</button>
      </div>
    </div>
  </dialog>;
}
