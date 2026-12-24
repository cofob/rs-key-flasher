"use client";

import { Upload } from "lucide-react";
import { formatBytes } from "../../lib/format";
import { Button, Field } from "./controls";

interface FileUploadProps {
  label: string;
  hint: string;
  accept: string;
  file: File | null;
  error?: string;
  disabled: boolean;
  onFileChange(file: File | null): void;
}

/** The transparent input covers the frame, so the browser also accepts a file that the user drops there. */
export function FileUpload({ label, hint, accept, file, error, disabled, onFileChange }: FileUploadProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => (
        <>
          <div className="drop">
            <Upload aria-hidden />
            <span>Choose a file or drag it here</span>
            <input
              {...control}
              type="file"
              accept={accept}
              disabled={disabled}
              onChange={(event) => {
                const chosen = event.target.files?.[0];
                // Without this, the browser does not report the same file again.
                event.target.value = "";
                if (chosen) onFileChange(chosen);
              }}
            />
          </div>
          {file && (
            <div className="file">
              <span>{file.name}, {formatBytes(file.size)}</span>
              <Button kind="minor" disabled={disabled} aria-label={`Remove ${file.name}`} onClick={() => onFileChange(null)}>Remove</Button>
            </div>
          )}
        </>
      )}
    </Field>
  );
}
