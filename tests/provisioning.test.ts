import { describe, expect, it } from "vitest";
import type { SecureBootOtpState } from "../lib/otp";
import {
  currentStep,
  deviceProblem,
  provisioningSteps,
  rollbackProblem,
  type ProvisioningSession,
} from "../lib/provisioning";

const KEY = "11".repeat(32);

const BLANK: SecureBootOtpState = {
  serial: "e661010203040506",
  secureBootEnabled: false,
  debugDisabled: false,
  secureDebugDisabled: false,
  glitchDetectorEnabled: false,
  glitchSensitivity: 0,
  keyValid: 0,
  keyInvalid: 0,
  trustedSlots: [],
  fingerprints: [null, null, null, null],
  page1Lock: 0,
  page2Lock: 0,
  pagesLocked: false,
  rollbackRequired: false,
  bootVersion: 0,
  page58: "blank",
  consistent: true,
  problems: [],
};
const TRUSTED = { ...BLANK, keyValid: 1, trustedSlots: [0], fingerprints: [KEY, null, null, null] };
const HARDENED = { ...TRUSTED, debugDisabled: true, secureDebugDisabled: true, glitchDetectorEnabled: true, glitchSensitivity: 3 };
const ENFORCED = { ...HARDENED, secureBootEnabled: true };
const LOCKED = { ...ENFORCED, page1Lock: 0x141414, page2Lock: 0x141414, pagesLocked: true };

const EMPTY: ProvisioningSession = { keySaved: false, hasSignedImage: false, imageStarted: false, rejectionStarted: false, rejectionPassed: false };
const READY: ProvisioningSession = { ...EMPTY, fingerprint: KEY, keySaved: true, hasSignedImage: true, imageStarted: true };
const TESTED: ProvisioningSession = { ...READY, rejectionStarted: true, rejectionPassed: true };

const current = (otp: SecureBootOtpState | null, session: ProvisioningSession, skipped?: Parameters<typeof currentStep>[1]) =>
  currentStep(provisioningSteps(otp, session), skipped);

describe("provisioning steps", () => {
  it("follows the order of the RS-Key production guide", () => {
    expect(current(null, EMPTY)).toBe("key");
    expect(current(null, { ...EMPTY, fingerprint: KEY })).toBe("key");
    expect(current(null, { ...EMPTY, fingerprint: KEY, keySaved: true })).toBe("image");
    expect(current(BLANK, READY)).toBe("trust");
    expect(current(TRUSTED, READY)).toBe("harden");
    expect(current(HARDENED, READY)).toBe("enforce");
    expect(current(ENFORCED, READY)).toBe("reject");
    expect(current(ENFORCED, TESTED)).toBe("lock");
    expect(current(ENFORCED, TESTED, ["lock"])).toBe("storage");
    expect(current(LOCKED, TESTED)).toBe("storage");
    expect(current({ ...LOCKED, page58: "present" }, TESTED)).toBe("storage");
    expect(current({ ...LOCKED, page58: "locked" }, TESTED)).toBe("rollback");
    expect(current({ ...LOCKED, page58: "locked", rollbackRequired: true }, TESTED)).toBeUndefined();
  });

  it("continues after a reload from the state of the device", () => {
    expect(current(LOCKED, EMPTY)).toBe("storage");
    expect(current({ ...LOCKED, page58: "locked", rollbackRequired: true }, EMPTY)).toBeUndefined();
    expect(current(HARDENED, EMPTY)).toBe("key");
  });

  it("does not write fuses for a key without a copy", () => {
    const unsaved = { ...TESTED, keySaved: false };
    expect(provisioningSteps(BLANK, unsaved).trust.blocked).toMatch(/copy of the signing key/);
    expect(provisioningSteps(TRUSTED, unsaved).harden.blocked).toMatch(/copy of the signing key/);
    expect(provisioningSteps(HARDENED, unsaved).enforce.blocked).toMatch(/copy of the signing key/);
    expect(provisioningSteps(ENFORCED, unsaved).lock.blocked).toMatch(/copy of the signing key/);
  });

  it("does not let a permanent step run without its requirements", () => {
    const steps = provisioningSteps(BLANK, { ...READY, imageStarted: false });
    expect(steps.trust.blocked).toMatch(/confirm that it starts/);
    expect(steps.harden.blocked).toMatch(/step 3/);
    expect(steps.enforce.blocked).toMatch(/step 3/);
    expect(steps.lock.blocked).toMatch(/step 5/);
    expect(steps.storage.blocked).toMatch(/step 5/);
    expect(provisioningSteps(null, READY).trust.blocked).toMatch(/Read the device/);
    expect(provisioningSteps(TRUSTED, READY).enforce.blocked).toMatch(/step 4/);
    expect(provisioningSteps(HARDENED, { ...READY, imageStarted: false }).enforce.blocked).toMatch(/confirm that it starts/);
    expect(provisioningSteps(HARDENED, { ...READY, hasSignedImage: false }).enforce.blocked).toMatch(/step 2/);
    expect(provisioningSteps(ENFORCED, READY).lock.blocked).toMatch(/step 6/);
    expect(provisioningSteps(ENFORCED, { ...READY, rejectionStarted: true }).storage.blocked).toMatch(/Restore/);
  });

  it("does not accept a key that the device does not trust", () => {
    const steps = provisioningSteps(TRUSTED, { ...READY, fingerprint: "22".repeat(32) });
    expect(steps.trust).toMatchObject({ done: false, blocked: expect.stringMatching(/different signing key/) });
    expect(steps.harden.blocked).toBeDefined();
  });

  it("does not repeat a hardening step that the page lock blocks", () => {
    const old = { ...LOCKED, secureDebugDisabled: false };
    expect(provisioningSteps(old, TESTED).harden.done).toBe(true);
    expect(provisioningSteps({ ...old, page1Lock: 0, page2Lock: 0, pagesLocked: false }, TESTED).harden.done).toBe(false);
  });

  it("blocks all device steps if the OTP state is not consistent", () => {
    const steps = provisioningSteps({ ...ENFORCED, consistent: false, problems: ["Broken."] }, TESTED);
    for (const id of ["trust", "harden", "enforce", "reject", "lock", "storage", "rollback"] as const) {
      expect(steps[id].blocked).toBe("Broken.");
    }
  });
});

describe("rollback versions", () => {
  it("accepts the floor and the next version", () => {
    const device = { ...ENFORCED, bootVersion: 3, rollbackRequired: true };
    expect(rollbackProblem(3, device)).toBeUndefined();
    expect(rollbackProblem(4, device)).toBeUndefined();
    expect(rollbackProblem(2, device)).toMatch(/3 or 4/);
    expect(rollbackProblem(5, device)).toMatch(/3 or 4/);
    expect(rollbackProblem(undefined, device)).toMatch(/requires rollback version 3/);
    expect(rollbackProblem(undefined, ENFORCED)).toBeUndefined();
    expect(rollbackProblem(2, ENFORCED)).toMatch(/version 1 /);
  });

  it("stops at version 47", () => {
    expect(rollbackProblem(47, null)).toBeUndefined();
    expect(rollbackProblem(48, null)).toMatch(/1 to 47/);
    expect(rollbackProblem(48, { ...ENFORCED, bootVersion: 47 })).toMatch(/version 47/);
    expect(rollbackProblem(48, { ...ENFORCED, bootVersion: 48 })).toBeUndefined();
  });
});

describe("device check", () => {
  it("rejects a different device", () => {
    expect(deviceProblem(BLANK, "")).toBeUndefined();
    expect(deviceProblem(BLANK, BLANK.serial)).toBeUndefined();
    expect(deviceProblem(BLANK, "e661010203040599")).toMatch(/different device/);
  });
});
