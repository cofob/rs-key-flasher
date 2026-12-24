import { describe, expect, it, vi } from "vitest";
import { resolveReleaseManifest, type ReleaseManifest } from "../lib/releases";

function manifest(stale: boolean): ReleaseManifest {
  return { refreshedAt: "2026-08-29T00:00:00.000Z", stale, releases: [] };
}

describe("release manifest source fallback", () => {
  it("uses the direct GitHub API when the flasher API returns cached data", async () => {
    const cached = manifest(true);
    const direct = manifest(false);
    const loadDirect = vi.fn(async () => direct);

    await expect(resolveReleaseManifest(false, async () => cached, loadDirect)).resolves.toEqual({
      manifest: direct,
      directGitHub: true,
      directFallback: true,
    });
    expect(loadDirect).toHaveBeenCalledOnce();
  });

  it("keeps cached data when the direct GitHub API is unavailable", async () => {
    const cached = manifest(true);

    await expect(resolveReleaseManifest(
      false,
      async () => cached,
      async () => { throw new Error("GitHub is unavailable"); },
    )).resolves.toEqual({
      manifest: cached,
      directGitHub: false,
      directFallback: false,
    });
  });

  it("uses the flasher API when the selected GitHub API fails", async () => {
    const current = manifest(false);
    const limited = async () => { throw new Error("rate limit"); };

    await expect(resolveReleaseManifest(true, async () => current, limited)).resolves.toEqual({
      manifest: current,
      directGitHub: false,
      directFallback: false,
      directError: "rate limit",
    });
    await expect(resolveReleaseManifest(true, async () => { throw new Error("offline"); }, limited)).rejects.toThrow("rate limit");
  });

  it("does not contact GitHub when the flasher API data is current", async () => {
    const current = manifest(false);
    const loadDirect = vi.fn(async () => manifest(false));

    await expect(resolveReleaseManifest(false, async () => current, loadDirect)).resolves.toEqual({
      manifest: current,
      directGitHub: false,
      directFallback: false,
    });
    expect(loadDirect).not.toHaveBeenCalled();
  });
});
