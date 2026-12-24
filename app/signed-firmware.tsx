"use client";

import { Download, Usb } from "lucide-react";
import { formatBytes } from "../lib/format";
import { MAX_ROLLBACK_VERSION, rollbackRange } from "../lib/provisioning";
import type { FirmwareAsset } from "../lib/releases";
import { RS_KEY_DOCS } from "./docs-links";
import { Button, Checkbox, ExternalLink, NumberField } from "./ui/controls";
import { Copyable, Details, Facts } from "./ui/data";
import { Notice } from "./ui/feedback";
import type { SecureBoot } from "./use-secure-boot";

interface SignedFirmwareProps {
  secureBoot: SecureBoot;
  asset?: FirmwareAsset;
  busy: boolean;
  webUsb: boolean;
}

export function SignedFirmware({ secureBoot, asset, busy, webUsb }: SignedFirmwareProps) {
  const { key, otp, signed, signProblem, versionProblem, rollbackVersion } = secureBoot;
  const range = otp ? rollbackRange(otp.bootVersion) : { min: 1, max: MAX_ROLLBACK_VERSION };
  return (
    <div className="stack">
      <Checkbox
        label="Add a rollback version"
        description={otp?.rollbackRequired
          ? "This device requires it."
          : <>Only for devices with anti-rollback. The first start can make it permanent. <ExternalLink href={RS_KEY_DOCS.antiRollback}>About anti-rollback</ExternalLink></>}
        checked={rollbackVersion !== null}
        disabled={busy || Boolean(otp?.rollbackRequired && rollbackVersion !== null)}
        onCheckedChange={(checked) => secureBoot.setRollbackVersion(checked ? range.min : null)}
      />
      {rollbackVersion !== null && (
        <NumberField
          label="Rollback version"
          hint={otp ? `The device is at version ${otp.bootVersion}. A higher version is permanent.` : "Use 1 for a new device."}
          error={versionProblem}
          min={range.min}
          max={range.max}
          value={rollbackVersion}
          disabled={busy}
          onValueChange={secureBoot.setRollbackVersion}
        />
      )}
      {!signed && (
        <>
          <Button disabled={busy || Boolean(signProblem)} onClick={() => void secureBoot.sign()}>Sign firmware</Button>
          {signProblem && <p className="note">{signProblem}</p>}
        </>
      )}
      {signed && key && (
        <>
          <Facts
            items={[
              { term: "File", value: <code>{signed.filename}</code> },
              { term: "Size", value: formatBytes(signed.bytes.length) },
              { term: "SHA-256", value: <Copyable value={signed.sha256} name="SHA-256" /> },
              { term: "Rollback version", value: signed.rollbackVersion ?? "None" },
            ]}
          />
          <div className="actions">
            <Button icon={Usb} disabled={!webUsb || busy} onClick={() => void secureBoot.flashSigned()}>Flash signed firmware</Button>
            <Button kind="plain" icon={Download} disabled={busy} onClick={secureBoot.downloadSigned}>Download signed UF2</Button>
          </div>
          <Details heading="Flash without this page">
            <div className="stack">
              <ol className="instructions">
                <li>Hold BOOTSEL while you connect the device.</li>
                <li>Copy the signed UF2 to the <code>RP2350</code> drive, or run <code>picotool load -v -x {asset ? signed.filename : "firmware.uf2"}</code>.</li>
              </ol>
              <Notice tone="warning">Do not run <code>picotool seal</code> on this file. It is already signed.</Notice>
            </div>
          </Details>
        </>
      )}
    </div>
  );
}
