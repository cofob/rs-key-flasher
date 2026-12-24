import { describe, expect, it } from "vitest";
import { withoutOldDomainMarker } from "../lib/old-domain";

describe("old domain marker", () => {
  it("removes only the marker and keeps the page state", () => {
    expect(withoutOldDomainMarker("https://flash.rskey.dev/preview?pr=16&from_old_domain=true#top")).toBe("/preview?pr=16#top");
    expect(withoutOldDomainMarker("https://flash.rskey.dev/?from_old_domain=true")).toBe("/");
  });

  it("ignores a normal visit", () => {
    expect(withoutOldDomainMarker("https://flash.rskey.dev/preview?pr=16")).toBeNull();
    expect(withoutOldDomainMarker("https://flash.rskey.dev/?from_old_domain=false")).toBeNull();
  });
});
