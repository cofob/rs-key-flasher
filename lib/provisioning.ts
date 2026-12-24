import { rp2350SerialsMatch } from "./device-serial";
import { isHardened, isHardeningBlocked, type SecureBootOtpState } from "./otp";

export const PROVISIONING_STEPS = [
  { id: "key", title: "Signing key" },
  { id: "image", title: "Signed firmware" },
  { id: "trust", title: "Trust the key" },
  { id: "harden", title: "Disable debug" },
  { id: "enforce", title: "Require signed firmware" },
  { id: "reject", title: "Test rejection" },
  { id: "lock", title: "Lock the key", optional: true },
  { id: "storage", title: "Storage keys" },
  { id: "rollback", title: "Anti-rollback", optional: true },
] as const satisfies ReadonlyArray<{ id: string; title: string; optional?: boolean }>;

export type ProvisioningStepId = (typeof PROVISIONING_STEPS)[number]["id"];

/** The signed image and the tests of this session. A page reload clears them. */
export interface ProvisioningSession {
  fingerprint?: string;
  /** The user has a copy of the key outside this tab. */
  keySaved: boolean;
  hasSignedImage: boolean;
  /** The user confirmed that the signed image starts on this device. */
  imageStarted: boolean;
  /** The unsigned test image is on the device. */
  rejectionStarted: boolean;
  rejectionPassed: boolean;
}

export interface ProvisioningStepState {
  done: boolean;
  /** Text for the user. Undefined if the step can run now. */
  blocked?: string;
}

/** The highest version that picotool can seal with the two default OTP rows. */
export const MAX_ROLLBACK_VERSION = 47;

export function trustsKey(otp: SecureBootOtpState, fingerprint: string): boolean {
  return otp.trustedSlots.some((slot) => otp.fingerprints[slot] === fingerprint.toLowerCase());
}

/** The rollback versions that this device accepts and that raise its floor by one step at most. */
export function rollbackRange(floor: number): { min: number; max: number } {
  const min = Math.max(1, floor);
  return { min, max: Math.max(min, Math.min(MAX_ROLLBACK_VERSION, floor + 1)) };
}

export function rollbackProblem(version: number | undefined, otp: SecureBootOtpState | null): string | undefined {
  if (version === undefined) {
    return otp?.rollbackRequired ? `This device requires rollback version ${rollbackRange(otp.bootVersion).min} or later.` : undefined;
  }
  const { min, max } = otp ? rollbackRange(otp.bootVersion) : { min: 1, max: MAX_ROLLBACK_VERSION };
  if (Number.isInteger(version) && version >= min && version <= max) return undefined;
  if (!otp) return `Use a rollback version from ${min} to ${max}.`;
  return min === max ? `Use rollback version ${min} for this device.` : `Use rollback version ${min} or ${max} for this device.`;
}

export function provisioningSteps(
  otp: SecureBootOtpState | null,
  session: ProvisioningSession,
): Record<ProvisioningStepId, ProvisioningStepState> {
  const { fingerprint } = session;
  const trusted = Boolean(otp && (fingerprint ? trustsKey(otp, fingerprint) : otp.trustedSlots.length));
  const enforced = Boolean(otp?.secureBootEnabled);
  const locked = Boolean(otp?.pagesLocked);
  const hardened = Boolean(otp && (isHardened(otp) || isHardeningBlocked(otp)));
  const imageDone = session.imageStarted || (enforced && trusted);
  const rejectDone = session.rejectionPassed || (locked && !session.rejectionStarted);
  const keyWorkDone = imageDone && trusted && hardened && enforced && rejectDone && locked;

  const deviceProblem = !otp ? "Read the device first." : otp.consistent ? undefined : otp.problems.join(" ");
  const keyProblem = fingerprint ? undefined : "Create or import the signing key in step 1.";
  // Without a copy, a closed tab makes a device with fuses impossible to update.
  const copyProblem = keyProblem ?? (session.keySaved ? undefined : "Download a copy of the signing key in step 1.");
  const imageProblem = session.hasSignedImage ? undefined : "Create the signed firmware in step 2.";
  const enforceProblem = enforced ? undefined : "Complete step 5 first.";

  return {
    key: { done: Boolean(fingerprint && session.keySaved) || keyWorkDone },
    image: { done: imageDone, blocked: keyProblem },
    trust: {
      done: trusted,
      blocked: copyProblem ?? deviceProblem
        ?? (otp?.trustedSlots.length && !trusted ? "The device trusts a different signing key. Import that key in step 1." : undefined)
        ?? (imageDone ? undefined : "Flash the signed firmware and confirm that it starts in step 2."),
    },
    harden: {
      done: hardened,
      blocked: copyProblem ?? deviceProblem ?? (trusted ? undefined : "Complete step 3 first."),
    },
    enforce: {
      done: enforced,
      blocked: copyProblem ?? deviceProblem
        ?? (trusted ? undefined : "Complete step 3 first.")
        ?? (otp && isHardened(otp) ? undefined : "Complete step 4 first.")
        ?? imageProblem
        ?? (imageDone ? undefined : "Flash the signed firmware and confirm that it starts in step 2."),
    },
    reject: { done: rejectDone, blocked: copyProblem ?? deviceProblem ?? enforceProblem ?? imageProblem },
    lock: {
      done: locked,
      blocked: copyProblem ?? deviceProblem ?? enforceProblem
        ?? (otp && isHardened(otp) ? undefined : "Complete step 4 first.")
        ?? (rejectDone ? undefined : "Complete step 6 first.")
        ?? imageProblem,
    },
    storage: {
      done: otp?.page58 === "locked",
      blocked: deviceProblem ?? enforceProblem
        ?? (session.rejectionStarted && !session.rejectionPassed ? "Restore the signed firmware in step 6 first." : undefined),
    },
    rollback: { done: Boolean(otp?.rollbackRequired), blocked: deviceProblem ?? enforceProblem },
  };
}

/** The first step that is not complete. Undefined if all steps are complete or skipped. */
export function currentStep(
  steps: Record<ProvisioningStepId, ProvisioningStepState>,
  skipped: readonly ProvisioningStepId[] = [],
): ProvisioningStepId | undefined {
  return PROVISIONING_STEPS.find(({ id }) => !steps[id].done && !skipped.includes(id))?.id;
}

/** Undefined if the state is valid and belongs to the expected device. */
export function deviceProblem(state: SecureBootOtpState, expectedSerial: string): string | undefined {
  if (!state.consistent) return state.problems.join(" ");
  if (expectedSerial && !rp2350SerialsMatch(expectedSerial, state.serial)) return "A different device was selected.";
  return undefined;
}
