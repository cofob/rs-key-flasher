"use client";

import { useState, type ReactNode } from "react";
import {
  Alert,
  Badge,
  Button,
  Code,
  DescriptionList,
  Disclosure,
  Heading,
  Inline,
  Link,
  Split,
  Stack,
  Stepper,
  TerminalCodeBlock,
  Text,
} from "@cofob2/design-system-react";
import { Usb } from "lucide-react";
import { isHardened, isHardeningBlocked, type SecureBootOtpState } from "../lib/otp";
import { currentStep, PROVISIONING_STEPS, trustsKey, type ProvisioningStepId } from "../lib/provisioning";
import type { FirmwareAsset } from "../lib/releases";
import { BootselSteps } from "./bootsel-steps";
import { ConfirmFuseDialog } from "./confirm-fuse-dialog";
import { RS_KEY_DOCS } from "./docs-links";
import type { BoardModel } from "./illustrations/board-model";
import { CompleteDrawing, StepDrawing } from "./illustrations/drawings";
import { SignedFirmware } from "./signed-firmware";
import { SigningKey } from "./signing-key";
import type { FuseStepId, SecureBoot, TestState } from "./use-secure-boot";

function keyDescription(otp: SecureBootOtpState, fingerprint?: string): string {
  if (!otp.trustedSlots.length) return "None";
  if (!fingerprint) return `In slot ${otp.trustedSlots.join(", ")}`;
  return trustsKey(otp, fingerprint) ? "Your key" : "A different key";
}

function DeviceState({ otp, fingerprint }: { otp: SecureBootOtpState; fingerprint?: string }) {
  const storage = { blank: "Not created", present: "Created, not sealed", locked: "Sealed" }[otp.page58];
  return (
    <Stack gap="md">
      <DescriptionList
        minColumnWidth="10rem"
        items={[
          { term: "Serial", description: <Code>{otp.serial}</Code> },
          { term: "Secure Boot", description: otp.secureBootEnabled ? "On" : "Off" },
          { term: "Trusted key", description: keyDescription(otp, fingerprint) },
          { term: "Debug", description: isHardened(otp) ? "Disabled" : otp.debugDisabled ? "Partly disabled" : "Enabled" },
          { term: "Key slots", description: otp.pagesLocked ? "Locked" : "Open" },
          { term: "Storage keys", description: storage },
          {
            term: "Rollback version",
            description: `${otp.bootVersion}, ${otp.rollbackRequired ? "required" : "not required"}`,
          },
        ]}
      />
      {!otp.consistent && (
        <Alert tone="danger" title="The device has an unexpected state">
          {otp.problems.join(" ")} Setup cannot continue on this device.
        </Alert>
      )}
    </Stack>
  );
}

interface RejectionTestProps {
  name: string;
  state?: TestState;
  disabled: boolean;
  onStart(): void;
  onRestore(): void;
}

function RejectionTest({ name, state, disabled, onStart, onRestore }: RejectionTestProps) {
  const written = state === "started" || state === "interrupted";
  return (
    <Stack gap="md" align="start">
      {state === "started" && (
        <Text>
          Wait until the device appears in BOOTSEL mode. Do not press its button. If RS-Key starts instead, stop: the
          device accepted the firmware.
        </Text>
      )}
      <Inline gap="sm">
        <Button variant={written ? "secondary" : "primary"} disabled={disabled} onClick={onStart}>Flash {name}</Button>
        <Button variant={written ? "primary" : "secondary"} disabled={disabled || !written} onClick={onRestore}>
          Restore signed firmware
        </Button>
      </Inline>
    </Stack>
  );
}

interface SecureBootSetupProps {
  secureBoot: SecureBoot;
  asset?: FirmwareAsset;
  busy: boolean;
  webUsb: boolean;
  status: ReactNode;
  /** The choice of the firmware for step 2. */
  firmware: ReactNode;
  /** The picture of the device. */
  board: ReactNode;
  model: BoardModel;
}

export function SecureBootSetup({ secureBoot, asset, busy, webUsb, status, firmware, board, model }: SecureBootSetupProps) {
  const { otp, key, steps, skipped, signed, tests } = secureBoot;
  const next = currentStep(steps, skipped);
  const [chosen, setChosen] = useState<{ id: ProvisioningStepId; after?: ProvisioningStepId } | null>(null);
  // A selected step stays open until another step becomes the next one.
  const active = chosen && chosen.after === next ? chosen.id : next;
  const index = PROVISIONING_STEPS.findIndex(({ id }) => id === active);
  const step = PROVISIONING_STEPS[index];
  const open = (id: ProvisioningStepId) => setChosen({ id, after: next });

  function fuseStep(id: FuseStepId, action: string, token: string, consequence: ReactNode): ReactNode {
    const { done, blocked } = steps[id];
    if (done) return null;
    return (
      <Stack gap="sm" align="start">
        <ConfirmFuseDialog
          action={action}
          title={`${action}?`}
          token={token}
          consequence={consequence}
          disabled={!webUsb || busy || Boolean(blocked)}
          onConfirm={() => void secureBoot.burn(id, action)}
        />
        {blocked && <Text size="sm" tone="muted">{blocked}</Text>}
      </Stack>
    );
  }

  const content: Record<ProvisioningStepId, () => ReactNode> = {
    key: () => <SigningKey secureBoot={secureBoot} busy={busy} defaultSource="create" />,

    image: () => (
      <>
        {firmware}
        <SignedFirmware secureBoot={secureBoot} asset={asset} busy={busy} webUsb={webUsb} />
        {signed && !steps.image.done && (
          <Stack gap="sm" align="start">
            <Button variant="secondary" disabled={busy || !secureBoot.imageFlashed} onClick={secureBoot.confirmStarted}>
              The device works with this firmware
            </Button>
            <Text size="sm" tone="muted">
              {secureBoot.imageFlashed ? "Confirm this after the device starts as RS-Key." : "Flash the signed firmware first."}
            </Text>
          </Stack>
        )}
      </>
    ),

    trust: () => (
      <>
        <Text tone="muted">
          Stores the fingerprint of the key in the device. The private key stays with you. The device still accepts other
          firmware after this step.
        </Text>
        {fuseStep("trust", "Trust this key", "LOAD-BOOTKEY", "This uses one of the four key slots. You cannot clear the slot.")}
      </>
    ),

    harden: () => (
      <>
        <Text tone="muted">Disables the SWD debug port and turns on glitch detection.</Text>
        {otp && isHardeningBlocked(otp) && (
          <Alert tone="warning" title="One debug setting is missing">
            An earlier setup locked the settings page before it was complete. The missing bit cannot be added now. Check
            that a debug probe cannot connect.
          </Alert>
        )}
        {fuseStep("harden", "Disable debug", "HARDEN-SECURE-BOOT", "SWD recovery will not be available on this device.")}
      </>
    ),

    enforce: () => (
      <>
        <Text tone="muted">Turns on Secure Boot. From now on the device starts only firmware that your key signed.</Text>
        {signed?.rollbackVersion !== undefined && !steps.enforce.done && (
          <Alert tone="warning" title="This also turns on anti-rollback">
            Your signed firmware has rollback version {signed.rollbackVersion}. The first start with Secure Boot makes this
            version the permanent minimum.
          </Alert>
        )}
        {fuseStep("enforce", "Turn on Secure Boot", "ENABLE-SECURE-BOOT",
          "The device will reject firmware without your signature. If you lose the key, you cannot update it.")}
      </>
    ),

    reject: () => (
      <>
        <Text tone="muted">
          Start the device one time with the signed firmware, then connect it in BOOTSEL mode again. This test writes the
          unsigned firmware. The device must refuse to start it.
        </Text>
        <RejectionTest
          name="unsigned firmware"
          state={tests.rejection}
          disabled={!webUsb || busy || Boolean(steps.reject.blocked)}
          onStart={() => void secureBoot.startRejectionTest()}
          onRestore={() => void secureBoot.restoreAfterRejection()}
        />
        {steps.reject.blocked && !steps.reject.done && <Text size="sm" tone="muted">{steps.reject.blocked}</Text>}
      </>
    ),

    lock: () => (
      <>
        <Text tone="muted">
          Closes the free key slots and makes the Secure Boot settings read-only. Skip this step if you want to change the
          signing key later.
        </Text>
        {fuseStep("lock", "Lock the key", "LOCK-SECURE-BOOT", "You cannot change the signing key of this device after this.")}
      </>
    ),

    storage: () => (
      <>
        <Text tone="muted">
          Writes random keys that encrypt the data of the device. They stay in the device, and you do not need a copy.
        </Text>
        {otp?.page58 === "present" ? (
          <>
            <Alert tone="info" title="Start the device one time">
              Connect the device without the button and wait until it starts. RS-Key 0.5.0 and later then seals the keys.
              Connect it in BOOTSEL mode again and select Read device.
            </Alert>
            <Disclosure heading="The keys are still not sealed">
              <Stack gap="md">
                <Text>Run this while RS-Key is running. It shows what is missing, for example a PIN that you must enter.</Text>
                <TerminalCodeBlock entries={[{ command: "rsk otp status" }]} />
                <Text>Firmware before 0.5.0 does not seal the keys. Update it, or run this command:</Text>
                <TerminalCodeBlock entries={[{ command: "rsk otp lock-page58" }]} />
              </Stack>
            </Disclosure>
          </>
        ) : (
          <>
            {!steps.storage.done && (
              <Text tone="muted">
                If the device already has credentials, make a backup first.{" "}
                <Link href={RS_KEY_DOCS.production} external>Production guide</Link>
              </Text>
            )}
            {fuseStep("storage", "Create storage keys", `BURN-OTP-PAGE58-${otp?.serial ?? ""}`,
              "The keys cannot be replaced. The next start moves the data of the device to them and can take longer.")}
          </>
        )}
      </>
    ),

    rollback: () => (
      <>
        <Text tone="muted">
          Stops an attacker from installing older signed firmware with known bugs.{" "}
          <Link href={RS_KEY_DOCS.antiRollback} external>About anti-rollback</Link>
        </Text>
        {!steps.rollback.done && (steps.rollback.blocked ? (
          <Text size="sm" tone="muted">{steps.rollback.blocked}</Text>
        ) : otp?.bootVersion ? (
          <>
            <Text>The device has rollback version {otp.bootVersion}, but still accepts firmware without a version. Run this while RS-Key is running:</Text>
            <TerminalCodeBlock entries={[{ command: "rsk otp rollback-require" }]} />
            <Text>Then connect the device in BOOTSEL mode again and select Read device.</Text>
          </>
        ) : (
          <Stack gap="md" align="start">
            <Text>
              Sign the firmware with rollback version 1 in step 2 and flash it. At the next start the device makes this
              version the permanent minimum. Then connect it in BOOTSEL mode again and select Read device.
            </Text>
            <Button disabled={busy} onClick={() => {
              secureBoot.setRollbackVersion(1);
              open("image");
            }}>
              Sign with version 1
            </Button>
          </Stack>
        ))}
        {steps.rollback.done && signed?.rollbackVersion !== undefined && (
          <Disclosure heading="Test firmware without a version">
            <Stack gap="md">
              <Text>This writes firmware with your signature but without a rollback version. The device must refuse to start it.</Text>
              <RejectionTest
                name="firmware without a version"
                state={tests.rollback}
                disabled={!webUsb || busy}
                onStart={() => void secureBoot.startRollbackTest()}
                onRestore={() => void secureBoot.restoreAfterRollbackTest()}
              />
            </Stack>
          </Disclosure>
        )}
      </>
    ),
  };

  return (
    <Stack gap="xl">
      <Text>
        Secure Boot lets the device start only your signed firmware. Most steps are permanent. Before you start, read the{" "}
        <Link href={RS_KEY_DOCS.threatModel} external>threat model</Link> and the{" "}
        <Link href={RS_KEY_DOCS.production} external>production guide</Link>.
      </Text>

      <Split sidePosition="end" sideWidth="18rem" narrowSide="hidden" side={board}>
        <Stack gap="md">
          <Heading level={2} size="md">Device</Heading>
          {otp ? <DeviceState otp={otp} fingerprint={key?.fingerprint} /> : <BootselSteps model={model} />}
          <Inline gap="sm">
            <Button variant="secondary" startIcon={Usb} disabled={!webUsb || busy} onClick={() => void secureBoot.readDevice()}>
              Read device
            </Button>
            {otp && <Button variant="ghost" disabled={busy} onClick={secureBoot.forgetDevice}>Use another device</Button>}
          </Inline>
        </Stack>
      </Split>

      <Split
        sideWidth="15rem"
        side={(
          <Stepper
            label="Secure Boot setup"
            orientation="vertical"
            currentStep={active ?? ""}
            onStepChange={(id) => open(id as ProvisioningStepId)}
            items={PROVISIONING_STEPS.map((item) => ({
              id: item.id,
              label: item.title,
              description: "optional" in item ? "Optional" : undefined,
              state: item.id === active ? "current" : steps[item.id].done ? "complete" : "upcoming",
            }))}
          />
        )}
      >
        <Stack gap="md">
          {step ? (
            <>
              <Split sidePosition="end" sideWidth="13rem" narrowSide="hidden" side={<StepDrawing step={step.id} />}>
                <Stack gap="md">
                  <Inline gap="sm" align="center">
                    <Heading level={2} size="lg">{index + 1}. {step.title}</Heading>
                    {steps[step.id].done && <Badge tone="success">Complete</Badge>}
                  </Inline>
                  {step.id === "image" ? (
                    <Text tone="muted">
                      Sign the firmware, flash it, and check that the device works. Secure Boot will accept only firmware
                      with this signature.
                    </Text>
                  ) : content[step.id]()}
                </Stack>
              </Split>
              {/* The choice of the firmware needs the full width. */}
              {step.id === "image" && content.image()}
              {status}
              {"optional" in step && !steps[step.id].done && step.id === next && (
                <Inline>
                  <Button variant="ghost" disabled={busy} onClick={() => secureBoot.skip(step.id)}>Skip this step</Button>
                </Inline>
              )}
            </>
          ) : (
            <>
              <CompleteDrawing />
              <Heading level={2} size="lg">Setup is complete</Heading>
              <Text>
                Connect the device without the button and use it. For each update, sign the new firmware with the same key
                on the Signed flash tab.
              </Text>
              {status}
            </>
          )}
        </Stack>
      </Split>
    </Stack>
  );
}
