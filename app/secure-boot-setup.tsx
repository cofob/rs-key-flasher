"use client";

import { useState, type ReactNode } from "react";
import { Check, Usb } from "lucide-react";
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
import { StepNumber } from "./step";
import { Button, ExternalLink } from "./ui/controls";
import { Command, Details, Facts } from "./ui/data";
import { Notice } from "./ui/feedback";
import type { FuseStepId, SecureBoot, TestState } from "./use-secure-boot";

function keyDescription(otp: SecureBootOtpState, fingerprint?: string): string {
  if (!otp.trustedSlots.length) return "None";
  if (!fingerprint) return `In slot ${otp.trustedSlots.join(", ")}`;
  return trustsKey(otp, fingerprint) ? "Your key" : "A different key";
}

function DeviceState({ otp, fingerprint }: { otp: SecureBootOtpState; fingerprint?: string }) {
  const storage = { blank: "Not created", present: "Created, not sealed", locked: "Sealed" }[otp.page58];
  return (
    <div className="stack">
      <Facts
        tiles
        items={[
          { term: "Serial", value: <code>{otp.serial}</code> },
          { term: "Secure Boot", value: otp.secureBootEnabled ? "On" : "Off" },
          { term: "Trusted key", value: keyDescription(otp, fingerprint) },
          { term: "Debug", value: isHardened(otp) ? "Disabled" : otp.debugDisabled ? "Partly disabled" : "Enabled" },
          { term: "Key slots", value: otp.pagesLocked ? "Locked" : "Open" },
          { term: "Storage keys", value: storage },
          {
            term: "Rollback version",
            value: `${otp.bootVersion}, ${otp.rollbackRequired ? "required" : "not required"}`,
          },
        ]}
      />
      {!otp.consistent && (
        <Notice tone="danger" title="The device has an unexpected state">
          {otp.problems.join(" ")} Setup cannot continue on this device.
        </Notice>
      )}
    </div>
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
    <div className="stack">
      {state === "started" && (
        <p className="text">
          Wait until the device appears in BOOTSEL mode. Do not press its button. If RS-Key starts instead, stop: the
          device accepted the firmware.
        </p>
      )}
      <div className="actions">
        <Button kind={written ? "plain" : "primary"} disabled={disabled} onClick={onStart}>Flash {name}</Button>
        <Button kind={written ? "primary" : "plain"} disabled={disabled || !written} onClick={onRestore}>
          Restore signed firmware
        </Button>
      </div>
    </div>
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
      <div className="stack tight">
        <ConfirmFuseDialog
          action={action}
          title={`${action}?`}
          token={token}
          consequence={consequence}
          disabled={!webUsb || busy || Boolean(blocked)}
          onConfirm={() => void secureBoot.burn(id, action)}
        />
        {blocked && <p className="note">{blocked}</p>}
      </div>
    );
  }

  const content: Record<ProvisioningStepId, () => ReactNode> = {
    key: () => <SigningKey secureBoot={secureBoot} busy={busy} defaultSource="create" />,

    image: () => (
      <>
        {firmware}
        <SignedFirmware secureBoot={secureBoot} asset={asset} busy={busy} webUsb={webUsb} />
        {signed && !steps.image.done && (
          <div className="stack tight">
            <Button kind="plain" disabled={busy || !secureBoot.imageFlashed} onClick={secureBoot.confirmStarted}>
              The device works with this firmware
            </Button>
            <p className="note">
              {secureBoot.imageFlashed ? "Confirm this after the device starts as RS-Key." : "Flash the signed firmware first."}
            </p>
          </div>
        )}
      </>
    ),

    trust: () => (
      <>
        <p className="text">
          Stores the fingerprint of the key in the device. The private key stays with you. The device still accepts other
          firmware after this step.
        </p>
        {fuseStep("trust", "Trust this key", "LOAD-BOOTKEY", "This uses one of the four key slots. You cannot clear the slot.")}
      </>
    ),

    harden: () => (
      <>
        <p className="text">Disables the SWD debug port and turns on glitch detection.</p>
        {otp && isHardeningBlocked(otp) && (
          <Notice tone="warning" title="One debug setting is missing">
            An earlier setup locked the settings page before it was complete. The missing bit cannot be added now. Check
            that a debug probe cannot connect.
          </Notice>
        )}
        {fuseStep("harden", "Disable debug", "HARDEN-SECURE-BOOT", "SWD recovery will not be available on this device.")}
      </>
    ),

    enforce: () => (
      <>
        <p className="text">Turns on Secure Boot. From now on the device starts only firmware that your key signed.</p>
        {signed?.rollbackVersion !== undefined && !steps.enforce.done && (
          <Notice tone="warning" title="This also turns on anti-rollback">
            Your signed firmware has rollback version {signed.rollbackVersion}. The first start with Secure Boot makes this
            version the permanent minimum.
          </Notice>
        )}
        {fuseStep("enforce", "Turn on Secure Boot", "ENABLE-SECURE-BOOT",
          "The device will reject firmware without your signature. If you lose the key, you cannot update it.")}
      </>
    ),

    reject: () => (
      <>
        <p className="text">
          Start the device one time with the signed firmware, then connect it in BOOTSEL mode again. This test writes the
          unsigned firmware. The device must refuse to start it.
        </p>
        <RejectionTest
          name="unsigned firmware"
          state={tests.rejection}
          disabled={!webUsb || busy || Boolean(steps.reject.blocked)}
          onStart={() => void secureBoot.startRejectionTest()}
          onRestore={() => void secureBoot.restoreAfterRejection()}
        />
        {steps.reject.blocked && !steps.reject.done && <p className="note">{steps.reject.blocked}</p>}
      </>
    ),

    lock: () => (
      <>
        <p className="text">
          Closes the free key slots and makes the Secure Boot settings read-only. Skip this step if you want to change the
          signing key later.
        </p>
        {fuseStep("lock", "Lock the key", "LOCK-SECURE-BOOT", "You cannot change the signing key of this device after this.")}
      </>
    ),

    storage: () => (
      <>
        <p className="text">
          Writes random keys that encrypt the data of the device. They stay in the device, and you do not need a copy.
        </p>
        {otp?.page58 === "present" ? (
          <>
            <Notice tone="info" title="Start the device one time">
              Connect the device without the button and wait until it starts. RS-Key 0.5.0 and later then seals the keys.
              Connect it in BOOTSEL mode again and select Read device.
            </Notice>
            <Details heading="The keys are still not sealed">
              <div className="stack">
                <p className="text">Run this while RS-Key is running. It shows what is missing, for example a PIN that you must enter.</p>
                <Command>rsk otp status</Command>
                <p className="text">Firmware before 0.5.0 does not seal the keys. Update it, or run this command:</p>
                <Command>rsk otp lock-page58</Command>
              </div>
            </Details>
          </>
        ) : (
          <>
            {!steps.storage.done && (
              <p className="text">
                If the device already has credentials, make a backup first.{" "}
                <ExternalLink href={RS_KEY_DOCS.production}>Production guide</ExternalLink>
              </p>
            )}
            {fuseStep("storage", "Create storage keys", `BURN-OTP-PAGE58-${otp?.serial ?? ""}`,
              "The keys cannot be replaced. The next start moves the data of the device to them and can take longer.")}
          </>
        )}
      </>
    ),

    rollback: () => (
      <>
        <p className="text">
          Stops an attacker from installing older signed firmware with known bugs.{" "}
          <ExternalLink href={RS_KEY_DOCS.antiRollback}>About anti-rollback</ExternalLink>
        </p>
        {!steps.rollback.done && (steps.rollback.blocked ? (
          <p className="note">{steps.rollback.blocked}</p>
        ) : otp?.bootVersion ? (
          <>
            <p className="text">The device has rollback version {otp.bootVersion}, but still accepts firmware without a version. Run this while RS-Key is running:</p>
            <Command>rsk otp rollback-require</Command>
            <p className="text">Then connect the device in BOOTSEL mode again and select Read device.</p>
          </>
        ) : (
          <div className="stack">
            <p className="text">
              Sign the firmware with rollback version 1 in step 2 and flash it. At the next start the device makes this
              version the permanent minimum. Then connect it in BOOTSEL mode again and select Read device.
            </p>
            <Button disabled={busy} onClick={() => {
              secureBoot.setRollbackVersion(1);
              open("image");
            }}>
              Sign with version 1
            </Button>
          </div>
        ))}
        {steps.rollback.done && signed?.rollbackVersion !== undefined && (
          <Details heading="Test firmware without a version">
            <div className="stack">
              <p className="text">This writes firmware with your signature but without a rollback version. The device must refuse to start it.</p>
              <RejectionTest
                name="firmware without a version"
                state={tests.rollback}
                disabled={!webUsb || busy}
                onStart={() => void secureBoot.startRollbackTest()}
                onRestore={() => void secureBoot.restoreAfterRollbackTest()}
              />
            </div>
          </Details>
        )}
      </>
    ),
  };

  return (
    <div className="stack loose">
      <p className="text">
        Secure Boot lets the device start only your signed firmware. Most steps are permanent. Before you start, read the{" "}
        <ExternalLink href={RS_KEY_DOCS.threatModel}>threat model</ExternalLink> and the{" "}
        <ExternalLink href={RS_KEY_DOCS.production}>production guide</ExternalLink>.
      </p>

      <div className="beside">
        <div className="stack">
          <h2 className="heading">Device</h2>
          {otp ? <DeviceState otp={otp} fingerprint={key?.fingerprint} /> : <BootselSteps model={model} />}
          <div className="actions">
            <Button kind="plain" icon={Usb} disabled={!webUsb || busy} onClick={() => void secureBoot.readDevice()}>
              Read device
            </Button>
            {otp && <Button kind="minor" disabled={busy} onClick={secureBoot.forgetDevice}>Use another device</Button>}
          </div>
        </div>
        <div>{board}</div>
      </div>

      <div className="setup ruled">
        <ol className="stepper" aria-label="Secure Boot setup">
          {PROVISIONING_STEPS.map((item, position) => (
            <li key={item.id}>
              <button type="button" aria-current={item.id === active ? "step" : undefined} onClick={() => open(item.id)}>
                <StepNumber value={position + 1} />
                <span>{item.title}{"optional" in item && <> <small>Optional</small></>}</span>
                {steps[item.id].done && <><Check aria-hidden /><span className="visually-hidden">Complete</span></>}
              </button>
            </li>
          ))}
        </ol>
        <div className="stack">
          {step ? (
            <>
              <div className="beside drawing-beside">
                <div className="stack">
                  <h2 className="heading">
                    <StepNumber value={index + 1} />
                    {step.title}
                    {steps[step.id].done && <span className="badge success">Complete</span>}
                  </h2>
                  {step.id === "image" ? (
                    <p className="text">
                      Sign the firmware, flash it, and check that the device works. Secure Boot will accept only firmware
                      with this signature.
                    </p>
                  ) : content[step.id]()}
                </div>
                <StepDrawing step={step.id} />
              </div>
              {/* The choice of the firmware needs the full width. */}
              {step.id === "image" && content.image()}
              {status}
              {"optional" in step && !steps[step.id].done && step.id === next && (
                <div className="actions">
                  <Button kind="minor" disabled={busy} onClick={() => secureBoot.skip(step.id)}>Skip this step</Button>
                </div>
              )}
            </>
          ) : (
            <>
              <CompleteDrawing />
              <h2 className="heading">Setup is complete</h2>
              <p className="text">
                Connect the device without the button and use it. For each update, sign the new firmware with the same key
                on the Signed flash tab.
              </p>
              {status}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
