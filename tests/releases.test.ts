import { describe, expect, it } from "vitest";
import {
  type FirmwareAsset,
  firmwareAssets,
  firmwareProfiles,
  findOfficialAssetBySha256,
  parseAntiRollbackEpochMarker,
  parseFirmwareAsset,
  recommendVariant,
  variantLabel,
  releaseManifestFromGitHub,
} from "../lib/releases";

describe("anti-rollback release marker", () => {
  it("recognizes a marker without metadata", () => {
    expect(parseAntiRollbackEpochMarker("Release notes.\n<!-- @increase-anti-rollback-epoch -->"))
      .toEqual({});
  });

  it("extracts and trims the optional reason", () => {
    expect(parseAntiRollbackEpochMarker(`
      <!--   @increase-anti-rollback-epoch   {"reason":"  Important CVE was fixed.  ","extra":true}   -->
    `)).toEqual({ reason: "Important CVE was fixed." });
  });

  it("keeps the recommendation when its JSON metadata is invalid", () => {
    expect(parseAntiRollbackEpochMarker(
      '<!-- @increase-anti-rollback-epoch{"reason":"unfinished" -->',
    )).toEqual({});
  });

  it("ignores plain text and inexact comment markers", () => {
    expect(parseAntiRollbackEpochMarker("Use @increase-anti-rollback-epoch in a future release."))
      .toBeUndefined();
    expect(parseAntiRollbackEpochMarker("<!-- @increase-anti-rollback-epoch-disabled -->"))
      .toBeUndefined();
    expect(parseAntiRollbackEpochMarker(null)).toBeUndefined();
  });
});

describe("release asset parsing", () => {
  const asset = {
    id: 1,
    name: "rs-key-v0.4.10-strong-pin-pqc.uf2",
    size: 1024,
    sha256: "a".repeat(64),
  };

  it("separates the release version and full variant name", () => {
    expect(parseFirmwareAsset(asset, "v0.4.10")).toMatchObject({
      version: "0.4.10",
      variant: "strong-pin-pqc",
    });
  });

  it("ignores non-firmware assets", () => {
    expect(parseFirmwareAsset({ ...asset, name: "SHA256SUMS" }, "v0.4.10")).toBeNull();
    expect(firmwareAssets({
      id: 10,
      tag: "v0.4.10",
      name: "release",
      publishedAt: "",
      prerelease: false,
      immutable: true,
      assets: [asset, { ...asset, id: 2, name: "SHA256SUMS" }],
    })).toHaveLength(1);
  });

  it("maps easy-picker answers to geometry variants", () => {
    expect(recommendVariant(true, "4")).toBe("display");
    expect(recommendVariant(false, "2")).toBe("2mb");
    expect(recommendVariant(false, "16")).toBe("16mb");
    expect(recommendVariant(false, "4")).toBe("default");
    expect(recommendVariant(false, "4", "fips-pqc")).toBe("fips-pqc");
  });

  it("prefers the display board image when the selected build provides it", () => {
    expect(recommendVariant(true, "16", "default", ["display", "board-waveshare-touch-lcd"]))
      .toBe("board-waveshare-touch-lcd");
    expect(recommendVariant(true, "16", "default", ["board-waveshare-touch-lcd"]))
      .toBe("board-waveshare-touch-lcd");
    expect(recommendVariant(true, "16", "default", ["default", "display"]))
      .toBe("display");
    expect(recommendVariant(false, "16", "default", ["16mb", "board-waveshare-touch-lcd"]))
      .toBe("16mb");
  });

  it("lists policy profiles without geometry-only variants", () => {
    const assets = ["default", "display", "16mb", "fips", "fips-pqc", "board-waveshare-one", "board-waveshare-touch-lcd"].map((variant, index) => ({
      ...asset,
      source: "release" as const,
      id: index,
      name: `rs-key-v0.4.10-${variant}.uf2`,
      tag: "v0.4.10",
      version: "0.4.10",
      variant,
    }));
    expect(firmwareProfiles(assets)).toEqual(["default", "fips", "fips-pqc"]);
  });

  it("does not show an image for one product or an unknown image as a profile", () => {
    const assets = ["default", "romu", "token2-pico", "future-board"].map((variant) => ({ variant }) as FirmwareAsset);
    expect(firmwareProfiles(assets)).toEqual(["default"]);
    expect(variantLabel("romu")).toBe("Bitmerse Romu");
  });

  it("finds a local UF2 digest in all official release assets", () => {
    const release = {
      id: 10,
      tag: "v0.4.10",
      name: "release",
      publishedAt: "",
      prerelease: false,
      immutable: true,
      assets: [asset],
    };
    expect(findOfficialAssetBySha256([release], asset.sha256)).toEqual({ tag: "v0.4.10", asset });
    expect(findOfficialAssetBySha256([release], "f".repeat(64))).toBeUndefined();
  });

  it("converts the direct GitHub response and keeps its download URL", () => {
    const manifest = releaseManifestFromGitHub([{
      id: 100,
      tag_name: "v0.4.10",
      name: "RS-Key 0.4.10",
      published_at: "2026-01-01T00:00:00Z",
      prerelease: false,
      draft: false,
      immutable: true,
      body: '<!-- @increase-anti-rollback-epoch{"reason":"Important CVE was fixed."} -->',
      assets: [{
        id: 17,
        name: "rs-key-v0.4.10-default.uf2",
        size: 4096,
        digest: `sha256:${"A".repeat(64)}`,
        browser_download_url: "https://github.com/TheMaxMur/RS-Key/releases/download/v0.4.10/rs-key-v0.4.10-default.uf2",
      }, {
        id: 18,
        name: "old.uf2",
        size: 4096,
        digest: null,
        browser_download_url: "https://example.invalid/old.uf2",
      }],
    }], "2026-01-02T00:00:00Z");

    expect(manifest).toMatchObject({ refreshedAt: "2026-01-02T00:00:00Z", stale: false });
    expect(manifest.releases[0].antiRollbackEpoch).toEqual({ reason: "Important CVE was fixed." });
    expect(manifest.releases[0]).not.toHaveProperty("body");
    expect(manifest.releases[0].assets).toEqual([{
      id: 17,
      name: "rs-key-v0.4.10-default.uf2",
      size: 4096,
      sha256: "a".repeat(64),
      downloadUrl: "https://github.com/TheMaxMur/RS-Key/releases/download/v0.4.10/rs-key-v0.4.10-default.uf2",
    }]);
  });
});
