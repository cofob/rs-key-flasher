"use client";

import { useState, type ReactNode } from "react";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { TextField } from "./ui/controls";

interface ConfirmFuseDialogProps {
  action: string;
  title: string;
  consequence: ReactNode;
  token: string;
  disabled: boolean;
  onConfirm(): void;
}

/** Asks for the exact token before a permanent change. A different text shows an error and changes nothing. */
export function ConfirmFuseDialog({ action, title, consequence, token, disabled, onConfirm }: ConfirmFuseDialogProps) {
  const [value, setValue] = useState("");
  return (
    <ConfirmDialog
      action={action}
      disabled={disabled}
      title={title}
      description="You cannot undo this."
      onClose={() => setValue("")}
      onConfirm={() => {
        if (value.trim() !== token) return "The text does not match. Nothing was changed.";
        // The dialog must not wait for the operation. The page shows its progress.
        onConfirm();
      }}
    >
      <p className="text">{consequence}</p>
      <TextField
        label={<>Type <code>{token}</code> to confirm</>}
        value={value}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        onChange={(event) => setValue(event.target.value)}
      />
    </ConfirmDialog>
  );
}
