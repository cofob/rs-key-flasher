import { describe, expect, it } from "vitest";
import { formatBytes, formatDateTime } from "../lib/format";

describe("formatBytes", () => {
  it.each([
    [0, "0 bytes"],
    [999, "999 bytes"],
    [2_093_568, "2.1 MB"],
    [999_999, "1 MB"],
    [33_554_432, "33.6 MB"],
  ])("formats %d bytes", (value, text) => expect(formatBytes(value)).toBe(text));
});

describe("formatDateTime", () => {
  it("shows the date, the time, and the time zone", () => {
    expect(formatDateTime("2026-12-15T11:35:46.000Z", "en-US", "UTC")).toBe("Dec 15, 2026, 11:35 AM UTC");
  });
});
