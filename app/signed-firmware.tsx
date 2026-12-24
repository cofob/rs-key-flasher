"use client";

import {
  Alert,
  Button,
  Code,
  DescriptionList,
  Disclosure,
  FormatBytes,
  Inline,
  Link,
  NumberField,
  Prose,
  Stack,
  Switch,
  Text,
} from "@cofob2/design-system-react";
import { Download, Usb } from "lucide-react";
import { MAX_ROLLBACK_VERSION, rollbackRange } from "../lib/provisioning";
import type { FirmwareAsset } from "../lib/releases";
import { RS_KEY_DOCS } from "./docs-links";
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
    <Stack gap="md" align="start">
      <Switch
        label="Add a rollback version"
        description={otp?.rollbackRequired
          ? "This device requires it."
          : <>Only for devices with anti-rollback. The first start can make it permanent. <Link href={RS_KEY_DOCS.antiRollback} external>About anti-rollback</Link></>}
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
          onValueChange={(value) => { if (value !== null) secureBoot.setRollbackVersion(value); }}
        />
      )}
      {!signed && (
        <>
          <Button disabled={busy || Boolean(signProblem)} onClick={() => void secureBoot.sign()}>Sign firmware</Button>
          {signProblem && <Text size="sm" tone="muted">{signProblem}</Text>}
        </>
      )}
      {signed && key && (
        <>
          <DescriptionList
            divided
            layout="side-by-side"
            items={[
              { term: "File", description: <Code>{signed.filename}</Code> },
              { term: "Size", description: <FormatBytes value={signed.bytes.length} /> },
              { term: "SHA-256", description: <Code copyable>{signed.sha256}</Code> },
              { term: "Rollback version", description: signed.rollbackVersion ?? "None" },
            ]}
          />
          <Inline gap="sm">
            <Button startIcon={Usb} disabled={!webUsb || busy} onClick={() => void secureBoot.flashSigned()}>
              Flash signed firmware
            </Button>
            <Button variant="secondary" startIcon={Download} disabled={busy} onClick={secureBoot.downloadSigned}>
              Download signed UF2
            </Button>
          </Inline>
          <Disclosure heading="Flash without this page">
            <Stack gap="md">
              <Prose>
                <ol>
                  <li>Hold BOOTSEL while you connect the device.</li>
                  <li>Copy the signed UF2 to the <Code>RP2350</Code> drive, or run <Code>picotool load -v -x {asset ? signed.filename : "firmware.uf2"}</Code>.</li>
                </ol>
              </Prose>
              <Alert tone="warning">Do not run <Code>picotool seal</Code> on this file. It is already signed.</Alert>
            </Stack>
          </Disclosure>
        </>
      )}
    </Stack>
  );
}
