import { afterEach, describe, expect, it, vi } from "vitest";
import { assetUrl, downloadAsset, downloadVerifiedAsset, sha256Hex } from "../lib/assets";
import type { FirmwareAsset } from "../lib/releases";

const asset: FirmwareAsset = {
  source: "release",
  id: 42,
  name: "rs-key-v1.0.0-fips-pqc.uf2",
  size: 8192,
  sha256: "b".repeat(64),
  tag: "v1.0.0",
  version: "1.0.0",
  variant: "fips-pqc",
};

describe("firmware asset URL", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("uses the cache proxy by default", () => {
    const url = assetUrl(asset);
    expect(url).toContain("/api/assets/42?");
    expect(url).toContain("sha256=");
  });

  it("requests binary data from the GitHub REST API in direct mode", async () => {
    const bytes = new Uint8Array(asset.size);
    const fetcher = vi.fn(async () => new Response(bytes));
    vi.stubGlobal("fetch", fetcher);
    await downloadVerifiedAsset({ ...asset, sha256: await sha256Hex(bytes) }, undefined, true);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      "https://api.github.com/repos/TheMaxMur/RS-Key/releases/assets/42",
      { headers: { Accept: "application/octet-stream" } },
    );
  });

  it("falls back to the proxy after a CORS failure and still checks the digest", async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response(new Uint8Array(asset.size)));
    vi.stubGlobal("fetch", fetcher);
    await expect(downloadVerifiedAsset(asset, undefined, true)).rejects.toThrow("SHA-256");
    expect(fetcher).toHaveBeenNthCalledWith(2, assetUrl(asset));
  });

  it("rejects an archive before decompression when its SHA-256 is wrong", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(bytes)));

    await expect(downloadAsset({
      source: "preview",
      id: 77,
      buildId: "123:2",
      commitSha: "a".repeat(40),
      name: "firmware-default.uf2",
      size: 512,
      sha256: "b".repeat(64),
      variant: "default",
      version: "aaaaaaaaaaaa",
      archive: {
        format: "tar.zst",
        filename: "preview-123-2.tar.zst",
        size: bytes.byteLength,
        uncompressedSize: 10_240,
        sha256: "c".repeat(64),
        archivedAt: "2026-09-01T00:00:00.000Z",
        downloadUrl: "/api/preview-archives/123%3A2",
      },
    })).rejects.toThrow("archive SHA-256");
  });
});
