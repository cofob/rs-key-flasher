import { afterEach, describe, expect, it, vi } from "vitest";
import { bootPress, startBootCycle } from "../app/illustrations/boot-cycle";

afterEach(() => vi.unstubAllGlobals());

describe("BOOT demonstration", () => {
  it("starts all animations together and holds BOOT while the board is connected", () => {
    vi.stubGlobal("document", { timeline: { currentTime: 12_300 } });
    const animations = [{ startTime: 400 }, { startTime: 11_000 }];
    startBootCycle({ getAnimations: () => animations } as unknown as Element);

    expect(animations.map((animation) => animation.startTime)).toEqual([12_300, 12_300]);
    const at = (part: number) => bootPress(12_300 + part * 5000);
    expect(at(0.1)).toBe(0);
    // The board goes in from 28% to 46% of the cycle.
    for (const part of [0.22, 0.28, 0.46, 0.66]) expect(at(part)).toBe(1);
    expect(at(0.8)).toBe(0);
    expect(at(1.3)).toBe(1);
  });
});
