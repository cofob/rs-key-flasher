import { describe, expect, it } from "vitest";
import { demoUrl } from "../lib/demo";

describe("demo link", () => {
  it("names the release or the preview build", () => {
    expect(demoUrl("release", "v0.5.0", ["default", "display"])).toBe("https://demo.rskey.dev/?release=v0.5.0");
    const preview = demoUrl("preview", "49474697139:1", ["board-waveshare-touch-lcd"]);
    expect(new URL(preview!).searchParams.get("preview")).toBe("49474697139:1");
  });

  it("needs an image for the display board", () => {
    expect(demoUrl("release", "v0.3.1", ["default", "16mb"])).toBeNull();
    expect(demoUrl("release", "v0.3.1", [])).toBeNull();
  });
});
