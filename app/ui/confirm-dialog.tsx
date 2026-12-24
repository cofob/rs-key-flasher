"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { Button, type ButtonKind } from "./controls";

interface ConfirmDialogProps {
  /** The text of the button that opens the dialog and of the button that confirms. */
  action: string;
  kind?: ButtonKind;
  disabled: boolean;
  title: string;
  description: string;
  children?: ReactNode;
  /**
   * Runs in the click event, because the browser shows the USB device list only after a user action.
   * An error text that it returns keeps the dialog open.
   */
  onConfirm(): string | void;
  onClose?(): void;
}

export function ConfirmDialog({ action, kind, disabled, title, description, children, onConfirm, onClose }: ConfirmDialogProps) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState("");
  return (
    <>
      <Button
        kind={kind}
        disabled={disabled}
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          cancel.current?.focus();
        }}
      >
        {action}
      </Button>
      <dialog
        ref={dialog}
        className="dialog"
        role="alertdialog"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-description`}
        onClose={() => {
          setError("");
          onClose?.();
        }}
      >
        <div className="stack">
          <div className="stack tight">
            <h2 className="heading" id={`${id}-title`}>{title}</h2>
            <p className="text" id={`${id}-description`}>{description}</p>
          </div>
          {children}
          {error && <p className="field-error" role="alert">{error}</p>}
          <div className="actions">
            <Button ref={cancel} kind="plain" onClick={() => dialog.current?.close()}>Cancel</Button>
            <Button
              kind="destructive"
              onClick={() => {
                const problem = onConfirm();
                if (problem) setError(problem);
                else dialog.current?.close();
              }}
            >
              {action}
            </Button>
          </div>
        </div>
      </dialog>
    </>
  );
}
