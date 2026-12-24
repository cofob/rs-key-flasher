"use client";

import { useEffect, useState } from "react";
import { downloadVerifiedAsset, sha256Hex } from "../lib/assets";
import { downloadFile } from "../lib/download";
import {
  burnPage58Secrets,
  enableSecureBoot,
  hardenSecureBoot,
  loadBootKeyFingerprint,
  lockSecureBootPages,
  readSecureBootOtpState,
  type SecureBootOtpState,
} from "../lib/otp";
import { sealUf2, type SealedUf2 } from "../lib/picobin";
import { flashUf2, requestPicobootDevice } from "../lib/picoboot";
import {
  deviceProblem,
  provisioningSteps,
  rollbackProblem,
  trustsKey,
  type ProvisioningStepId,
} from "../lib/provisioning";
import type { FirmwareAsset } from "../lib/releases";
import {
  clearSecureBootKey,
  generateSecureBootKey,
  importSecureBootMnemonic,
  importSecureBootPem,
  type SecureBootKey,
} from "../lib/secure-boot-key";
import { parseUf2 } from "../lib/uf2";
import { flashReport, type OperationRunner, type Report } from "./use-operation";

export interface SignedFirmware extends SealedUf2 {
  context: string;
  filename: string;
  sha256: string;
  original: Uint8Array;
}

export interface SelectedFirmware {
  asset?: FirmwareAsset;
  /** The bytes of a local file. */
  bytes?: Uint8Array;
  trusted: boolean;
  directGitHub: boolean;
}

export type FuseStepId = "trust" | "harden" | "enforce" | "lock" | "storage";

/** "interrupted" means that the test image is possibly not complete, so its rejection proves nothing. */
export type TestState = "interrupted" | "started" | "passed";

interface DeviceTests {
  /** The signed image that is on the device. */
  flashed: string;
  /** The signed image that the user saw start. */
  started: string;
  rejection?: TestState;
  rollback?: TestState;
}

const NO_TESTS: DeviceTests = { flashed: "", started: "" };

function parseKey(value: string): Promise<SecureBootKey> {
  return value.includes("BEGIN EC PRIVATE KEY") ? importSecureBootPem(value) : importSecureBootMnemonic(value);
}

/** Holds the signing key, the signed image, and the device for all tabs. */
export function useSecureBoot(firmware: SelectedFirmware, operation: OperationRunner) {
  const { asset, bytes, trusted, directGitHub } = firmware;
  const [key, setKey] = useState<SecureBootKey | null>(null);
  const [backedUp, setBackedUp] = useState(false);
  const [rollbackVersion, setRollbackVersion] = useState<number | null>(null);
  const [signedResult, setSignedResult] = useState<SignedFirmware | null>(null);
  const [otp, setOtp] = useState<SecureBootOtpState | null>(null);
  const [tests, setTests] = useState<DeviceTests>(NO_TESTS);
  const [skipped, setSkipped] = useState<readonly ProvisioningStepId[]>([]);

  const unsavedKey = Boolean(key && !backedUp);
  useEffect(() => {
    if (!unsavedKey) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsavedKey]);

  // The bytes, the signer, and the version define a signed image. The device is checked when the image is flashed.
  const context = asset && key ? `${asset.id}:${asset.sha256}:${key.fingerprint}:${rollbackVersion ?? "none"}` : "";
  const signed = context && signedResult?.context === context ? signedResult : null;
  const versionProblem = rollbackProblem(rollbackVersion ?? undefined, otp);
  const signProblem = !key ? "Create or import a signing key first."
    : !asset ? "Choose the firmware first."
      : !trusted ? "The selected firmware is not verified."
        : versionProblem;

  const steps = provisioningSteps(otp, {
    fingerprint: key?.fingerprint,
    keySaved: backedUp,
    hasSignedImage: Boolean(signed),
    imageStarted: Boolean(context) && tests.started === context,
    rejectionStarted: Boolean(tests.rejection),
    rejectionPassed: tests.rejection === "passed",
  });

  function acceptDevice(state: SecureBootOtpState): void {
    setOtp(state);
    if (state.rollbackRequired) setRollbackVersion((current) => current ?? Math.max(1, state.bootVersion));
  }

  /** Must be the first call of a task, because it opens the device list of the browser. */
  async function connect(report: Report): Promise<{ device: USBDevice; state: SecureBootOtpState }> {
    report("Select the device in the browser window…");
    const device = await requestPicobootDevice();
    report("Reading the device…");
    const state = await readSecureBootOtpState(device);
    const problem = deviceProblem(state, otp?.serial ?? "");
    if (problem) throw new Error(problem);
    acceptDevice(state);
    return { device, state };
  }

  function requireSigned(state: SecureBootOtpState): { image: SignedFirmware; signer: SecureBootKey } {
    if (!signed || !key) throw new Error("Create the signed firmware first.");
    if (state.trustedSlots.length && !trustsKey(state, key.fingerprint)) {
      throw new Error("The device trusts a different signing key.");
    }
    const problem = rollbackProblem(signed.rollbackVersion, state);
    if (problem) throw new Error(problem);
    return { image: signed, signer: key };
  }

  function storeKey(next: SecureBootKey, saved: boolean): void {
    if (key) clearSecureBootKey(key);
    setKey(next);
    setBackedUp(saved);
    if (key?.fingerprint !== next.fingerprint) setSignedResult(null);
  }

  return {
    key,
    backedUp,
    signed,
    signProblem,
    versionProblem,
    rollbackVersion,
    setRollbackVersion,
    otp,
    tests,
    steps,
    skipped,
    imageFlashed: Boolean(context) && tests.flashed === context,

    skip: (id: ProvisioningStepId) => setSkipped((current) => [...current, id]),

    confirmStarted: () => setTests((current) => ({ ...current, started: current.flashed })),

    /** Unsigned firmware replaced the signed image. */
    firmwareReplaced: () => setTests((current) => ({ ...current, flashed: "", started: "" })),

    /** The next device is a different one. The key stays. */
    forgetDevice(): void {
      setOtp(null);
      setTests(NO_TESTS);
      setSkipped([]);
      operation.clear();
    },

    removeKey(): void {
      if (key) clearSecureBootKey(key);
      setKey(null);
      setBackedUp(false);
      setSignedResult(null);
    },

    generateKey: () => operation.run("Key creation", async () => {
      storeKey(await generateSecureBootKey(), false);
      return "The key is ready to sign firmware.";
    }),

    importKey: (value: string) => operation.run("Key import", async () => {
      storeKey(await parseKey(value), true);
      return "The key is ready to sign firmware.";
    }),

    checkBackup: (value: string) => operation.run("Backup check", async () => {
      const copy = await parseKey(value);
      const matches = copy.fingerprint === key?.fingerprint;
      clearSecureBootKey(copy);
      if (!matches) throw new Error("This backup belongs to a different key.");
      setBackedUp(true);
      return "The backup matches the current key.";
    }),

    downloadPem(): void {
      if (!key) return;
      downloadFile(`rs-key-${key.fingerprint.slice(0, 8)}-secure-boot.pem`, key.pem, "application/x-pem-file");
      setBackedUp(true);
    },

    downloadMnemonic(): void {
      if (!key) return;
      downloadFile(`rs-key-${key.fingerprint.slice(0, 8)}-secure-boot.mnemonic.txt`, `${key.mnemonic}\n`, "text/plain");
      setBackedUp(true);
    },

    sign: () => operation.run("Signing", async (report) => {
      if (signProblem || !asset || !key) throw new Error(signProblem ?? "Choose the firmware first.");
      report("Loading the firmware…", 0);
      const original = bytes?.slice()
        ?? await downloadVerifiedAsset(asset, (value) => report("Downloading the firmware…", value * 80), directGitHub);
      if (original.length !== asset.size || await sha256Hex(original) !== asset.sha256) {
        throw new Error("The firmware does not match its SHA-256 and size.");
      }
      report("Signing…", 85);
      const version = rollbackVersion ?? undefined;
      const sealed = await sealUf2(original, key, version);
      const suffix = version === undefined ? "" : `-v${version}`;
      const filename = `${asset.name.replace(/\.uf2$/i, "")}-signed-${key.fingerprint.slice(0, 8)}${suffix}.uf2`;
      setSignedResult({ ...sealed, context, filename, original, sha256: await sha256Hex(sealed.bytes) });
      return "The signature was verified in this browser.";
    }),

    downloadSigned(): void {
      if (signed) downloadFile(signed.filename, signed.bytes.slice());
    },

    readDevice: () => operation.run("Device read", async (report) => {
      const { state } = await connect(report);
      return `Device ${state.serial} was read.`;
    }),

    flashSigned: () => operation.run("Signed firmware flash", async (report) => {
      const { device, state } = await connect(report);
      const { image } = requireSigned(state);
      await flashUf2(device, image.image, flashReport(report, 5));
      setTests((current) => ({ ...current, flashed: image.context, started: "" }));
      return "The firmware was written and verified. The device restarts now.";
    }),

    /** Writes OTP fuses. Call it only after the user typed the confirmation. */
    burn: (id: FuseStepId, name: string) => operation.run(name, async (report) => {
      const { blocked } = steps[id];
      if (blocked) throw new Error(blocked);
      const { device, state } = await connect(report);
      const fingerprint = key?.fingerprint ?? "";
      if (id === "enforce" || id === "lock") requireSigned(state);
      if (id === "storage" && (!state.secureBootEnabled || state.page58 !== "blank")) {
        throw new Error("The device must have Secure Boot and no storage keys.");
      }
      report("Writing and verifying the fuses…");
      const next = id === "trust" ? (await loadBootKeyFingerprint(device, fingerprint)).state
        : id === "harden" ? await hardenSecureBoot(device, fingerprint)
          : id === "enforce" ? await enableSecureBoot(device, fingerprint)
            : id === "lock" ? await lockSecureBootPages(device, fingerprint)
              : await burnPage58Secrets(device);
      acceptDevice(next);
      return "The fuses were written and read back.";
    }),

    startRejectionTest: () => operation.run("Unsigned firmware flash", async (report) => {
      const { device, state } = await connect(report);
      const { image } = requireSigned(state);
      if (!state.secureBootEnabled) throw new Error("Secure Boot is not enabled on this device.");
      setTests((current) => ({ ...current, rejection: "interrupted" }));
      await flashUf2(device, parseUf2(image.original), flashReport(report, 5));
      setTests((current) => ({ ...current, rejection: "started" }));
      return "The device must now return to BOOTSEL mode without the button.";
    }),

    restoreAfterRejection: () => operation.run("Signed firmware restore", async (report) => {
      const written = tests.rejection === "started";
      const { device, state } = await connect(report);
      const { image } = requireSigned(state);
      if (!state.secureBootEnabled) throw new Error("Secure Boot is not enabled on this device.");
      await flashUf2(device, image.image, flashReport(report, 5));
      setTests((current) => ({ ...current, flashed: image.context, started: image.context, rejection: written ? "passed" : undefined }));
      if (!written) return "The signed firmware is back. The test image was not complete, so do the test again.";
      return "The device rejected the unsigned firmware. The signed firmware is back.";
    }),

    startRollbackTest: () => operation.run("Versionless firmware flash", async (report) => {
      const { device, state } = await connect(report);
      const { image, signer } = requireSigned(state);
      if (!state.rollbackRequired) throw new Error("The device does not require rollback versions.");
      if (image.rollbackVersion === undefined) throw new Error("Create a signed firmware with a rollback version first.");
      const versionless = await sealUf2(image.original, signer);
      setTests((current) => ({ ...current, rollback: "interrupted" }));
      await flashUf2(device, versionless.image, flashReport(report, 5));
      setTests((current) => ({ ...current, rollback: "started" }));
      return "The device must now return to BOOTSEL mode without the button.";
    }),

    restoreAfterRollbackTest: () => operation.run("Signed firmware restore", async (report) => {
      const written = tests.rollback === "started";
      const { device, state } = await connect(report);
      const { image } = requireSigned(state);
      if (!state.rollbackRequired) throw new Error("The device does not require rollback versions.");
      await flashUf2(device, image.image, flashReport(report, 5));
      setTests((current) => ({ ...current, flashed: image.context, started: image.context, rollback: written ? "passed" : undefined }));
      if (!written) return "The signed firmware is back. The test image was not complete, so do the test again.";
      return "The device rejected the firmware without a version. The signed firmware is back.";
    }),
  };
}

export type SecureBoot = ReturnType<typeof useSecureBoot>;
