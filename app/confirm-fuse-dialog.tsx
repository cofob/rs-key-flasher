"use client";

import { useState, type ReactNode } from "react";
import { Button, Code, ConfirmDialog, Stack, Text, TextField } from "@cofob2/design-system-react";

interface ConfirmFuseDialogProps {
  action: string;
  title: string;
  consequence: ReactNode;
  token: string;
  disabled: boolean;
  onConfirm(): void;
}

class TokenMismatch extends Error {}

/** Asks for the exact token before a permanent change. A different text shows an error and changes nothing. */
export function ConfirmFuseDialog({ action, title, consequence, token, disabled, onConfirm }: ConfirmFuseDialogProps) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  return (
    <ConfirmDialog
      tone="danger"
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setValue("");
      }}
      trigger={<Button disabled={disabled}>{action}</Button>}
      title={title}
      description="You cannot undo this."
      confirmLabel={action}
      formatError={(error) => error instanceof TokenMismatch ? "The text does not match. Nothing was changed." : "The operation failed."}
      onConfirm={() => {
        if (value.trim() !== token) throw new TokenMismatch();
        // The dialog must not wait for the operation. The page shows its progress.
        onConfirm();
      }}
    >
      <Stack gap="md">
        <Text>{consequence}</Text>
        <TextField
          label={<>Type <Code>{token}</Code> to confirm</>}
          value={value}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          onChange={(event) => setValue(event.target.value)}
        />
      </Stack>
    </ConfirmDialog>
  );
}
