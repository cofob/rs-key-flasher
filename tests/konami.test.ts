import { describe, expect, it } from "vitest";
import { createKonamiMatcher } from "../lib/konami";

const CODE = ["ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "KeyB", "KeyA"];

function matches(codes: string[]): number[] {
  const matcher = createKonamiMatcher();
  return codes.flatMap((code, index) => matcher(code) ? [index] : []);
}

describe("createKonamiMatcher", () => {
  it("matches only at the last key", () => expect(matches(CODE)).toEqual([9]));
  it("ignores other keys before the code", () => expect(matches(["KeyB", "ArrowUp", ...CODE])).toEqual([11]));
  it("does not match with a different key in the code", () => {
    expect(matches([...CODE.slice(0, 5), "KeyX", ...CODE.slice(5)])).toEqual([]);
  });
  it("matches again", () => expect(matches([...CODE, ...CODE])).toEqual([9, 19]));
});
