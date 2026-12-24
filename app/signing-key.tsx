"use client";

import { useState } from "react";
import { Download } from "lucide-react";
import { RS_KEY_DOCS } from "./docs-links";
import { ConfirmDialog } from "./ui/confirm-dialog";
import { Button, Choice, ExternalLink, TextArea, type ButtonKind } from "./ui/controls";
import { Copyable, Details, Facts } from "./ui/data";
import { Notice } from "./ui/feedback";
import { FileUpload } from "./ui/file-upload";
import type { SecureBoot } from "./use-secure-boot";

interface KeyInputProps {
  action: string;
  kind?: ButtonKind;
  busy: boolean;
  onSubmit(value: string): Promise<boolean>;
}

function KeyInput({ action, kind, busy, onSubmit }: KeyInputProps) {
  const [value, setValue] = useState("");
  const [file, setFile] = useState<File | null>(null);
  return (
    <div className="stack">
      <FileUpload
        label="Key file"
        hint="A SEC1 PEM file or a text file with 24 words. It stays in this browser."
        accept=".pem,.txt,text/plain,application/x-pem-file"
        disabled={busy}
        file={file}
        onFileChange={(next) => {
          setFile(next);
          void next?.text().then(setValue);
        }}
      />
      <TextArea
        label="Or paste the PEM or the 24 words"
        rows={3}
        spellCheck={false}
        autoComplete="off"
        disabled={busy}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <Button
        kind={kind}
        disabled={!value.trim() || busy}
        onClick={() => void onSubmit(value).then((accepted) => {
          if (!accepted) return;
          setValue("");
          setFile(null);
        })}
      >
        {action}
      </Button>
    </div>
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
      <div className="stack">
        <Choice
          label="Key source"
          disabled={busy}
          value={source}
          onValueChange={setSource}
          options={[{ value: "create", label: "New key" }, { value: "import", label: "Existing key" }]}
        />
        {source === "create" ? (
          <>
            <p className="text">
              Use a new key for each device. After Secure Boot is on, only this key can sign firmware for it.{" "}
              <ExternalLink href={RS_KEY_DOCS.signingKeys}>About signing keys</ExternalLink>
            </p>
            <Button disabled={busy} onClick={() => void secureBoot.generateKey()}>Create key</Button>
          </>
        ) : (
          <KeyInput action="Import key" busy={busy} onSubmit={secureBoot.importKey} />
        )}
      </div>
    );
  }

  return (
    <div className="stack">
      {!backedUp && (
        <Notice tone="warning" title="Download the key">
          The key is only in this tab. If you lose it after Secure Boot is on, you cannot update the device.
        </Notice>
      )}
      <Facts items={[{ term: "Key fingerprint", value: <Copyable value={key.fingerprint} name="the key fingerprint" /> }]} />
      <div className="actions">
        <Button kind={backedUp ? "plain" : "primary"} icon={Download} onClick={secureBoot.downloadPem}>Download PEM</Button>
        <Button kind="plain" icon={Download} onClick={secureBoot.downloadMnemonic}>Download 24 words</Button>
        <ConfirmDialog
          action="Remove key"
          kind="minor"
          disabled={busy}
          title="Remove the key from this tab?"
          description={backedUp
            ? "You can import it again from your copy."
            : "You did not download a copy. The key will be lost."}
          onConfirm={secureBoot.removeKey}
        />
      </div>
      <div>
        <Details heading="Show the 24 words"><Copyable value={key.mnemonic} name="the 24 words" /></Details>
        <Details heading="Check a copy of the key">
          <KeyInput action="Check copy" kind="plain" busy={busy} onSubmit={secureBoot.checkBackup} />
        </Details>
      </div>
    </div>
  );
}
