"use client";

import { useState } from "react";
import {
  Alert,
  Button,
  Code,
  ConfirmDialog,
  DescriptionList,
  Disclosure,
  FileUpload,
  Inline,
  Link,
  SegmentedControl,
  Stack,
  Text,
  Textarea,
} from "@cofob2/design-system-react";
import { Download } from "lucide-react";
import { RS_KEY_DOCS } from "./docs-links";
import type { SecureBoot } from "./use-secure-boot";

interface KeyInputProps {
  action: string;
  variant?: "primary" | "secondary";
  busy: boolean;
  onSubmit(value: string): Promise<boolean>;
}

function KeyInput({ action, variant, busy, onSubmit }: KeyInputProps) {
  const [value, setValue] = useState("");
  const [files, setFiles] = useState<readonly File[]>([]);
  return (
    <Stack gap="md">
      <FileUpload
        label="Key file"
        hint="A SEC1 PEM file or a text file with 24 words. It stays in this browser."
        accept=".pem,.txt,text/plain,application/x-pem-file"
        disabled={busy}
        files={files}
        onFilesChange={(next) => {
          setFiles(next);
          void next[0]?.text().then(setValue);
        }}
      />
      <Textarea
        label="Or paste the PEM or the 24 words"
        rows={3}
        autosize
        maxRows={8}
        spellCheck={false}
        autoComplete="off"
        disabled={busy}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Inline>
        <Button
          variant={variant}
          disabled={!value.trim() || busy}
          onClick={() => void onSubmit(value).then((accepted) => {
            if (!accepted) return;
            setValue("");
            setFiles([]);
          })}
        >
          {action}
        </Button>
      </Inline>
    </Stack>
  );
}

interface SigningKeyProps {
  secureBoot: SecureBoot;
  busy: boolean;
  defaultSource: "create" | "import";
}

export function SigningKey({ secureBoot, busy, defaultSource }: SigningKeyProps) {
  const { key, backedUp } = secureBoot;
  const [source, setSource] = useState<string>(defaultSource);

  if (!key) {
    return (
      <Stack gap="md">
        <SegmentedControl
          label="Key source"
          labelHidden
          disabled={busy}
          value={source}
          onValueChange={setSource}
          options={[{ value: "create", label: "New key" }, { value: "import", label: "Existing key" }]}
        />
        {source === "create" ? (
          <>
            <Text tone="muted">
              Use a new key for each device. After Secure Boot is on, only this key can sign firmware for it.{" "}
              <Link href={RS_KEY_DOCS.signingKeys} external>About signing keys</Link>
            </Text>
            <Inline>
              <Button disabled={busy} onClick={() => void secureBoot.generateKey()}>Create key</Button>
            </Inline>
          </>
        ) : (
          <KeyInput action="Import key" busy={busy} onSubmit={secureBoot.importKey} />
        )}
      </Stack>
    );
  }

  return (
    <Stack gap="md" align="start">
      {!backedUp && (
        <Alert tone="warning" title="Download the key">
          The key is only in this tab. If you lose it after Secure Boot is on, you cannot update the device.
        </Alert>
      )}
      <DescriptionList
        items={[{ term: "Key fingerprint", description: <Code copyable>{key.fingerprint}</Code> }]}
      />
      <Inline gap="sm">
        <Button variant={backedUp ? "secondary" : "primary"} startIcon={Download} onClick={secureBoot.downloadPem}>
          Download PEM
        </Button>
        <Button variant="secondary" startIcon={Download} onClick={secureBoot.downloadMnemonic}>Download 24 words</Button>
        <ConfirmDialog
          tone="danger"
          trigger={<Button variant="ghost" disabled={busy}>Remove key</Button>}
          title="Remove the key from this tab?"
          description={backedUp
            ? "You can import it again from your copy."
            : "You did not download a copy. The key will be lost."}
          confirmLabel="Remove key"
          onConfirm={secureBoot.removeKey}
        />
      </Inline>
      <Disclosure heading="Show the 24 words">
        <Code copyable copyLabel="Copy the 24 words">{key.mnemonic}</Code>
      </Disclosure>
      <Disclosure heading="Check a copy of the key">
        <KeyInput action="Check copy" variant="secondary" busy={busy} onSubmit={secureBoot.checkBackup} />
      </Disclosure>
    </Stack>
  );
}
