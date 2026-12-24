import type { ReleaseAttestation } from "./release-attestation";
import type { PreviewArchiveStorage } from "./previews";

export interface ReleaseAsset {
  id: number;
  name: string;
  size: number;
  sha256: string;
  downloadUrl?: string;
}

export interface AntiRollbackEpochRecommendation {
  reason?: string;
}

/** The check that the Worker completed. The browser always verifies the signature itself. */
export type ServerVerification = "signature" | "claims";

export interface Release {
  id: number;
  tag: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  immutable: boolean;
  assets: ReleaseAsset[];
  antiRollbackEpoch?: AntiRollbackEpochRecommendation;
  attestation?: ReleaseAttestation;
  serverVerification?: ServerVerification;
}

export interface ReleaseManifest {
  refreshedAt: string;
  stale: boolean;
  releases: Release[];
}

export interface ReleaseManifestLoadResult {
  manifest: ReleaseManifest;
  directGitHub: boolean;
  directFallback: boolean;
  /** Why GitHub did not answer, although the user selected it. The manifest is then from the flasher API. */
  directError?: string;
}

export async function resolveReleaseManifest(
  useDirectGitHub: boolean,
  loadProxy: () => Promise<ReleaseManifest>,
  loadDirect: () => Promise<ReleaseManifest>,
): Promise<ReleaseManifestLoadResult> {
  if (useDirectGitHub) {
    try {
      return { manifest: await loadDirect(), directGitHub: true, directFallback: false };
    } catch (reason) {
      const directError = reason instanceof Error ? reason.message : "GitHub is not available.";
      // If both sources fail, the user selected GitHub, so its error is the useful one.
      const manifest = await loadProxy().catch(() => { throw new Error(directError); });
      return { manifest, directGitHub: false, directFallback: false, directError };
    }
  }

  const cachedManifest = await loadProxy();
  if (!cachedManifest.stale) {
    return { manifest: cachedManifest, directGitHub: false, directFallback: false };
  }

  try {
    return { manifest: await loadDirect(), directGitHub: true, directFallback: true };
  } catch {
    return { manifest: cachedManifest, directGitHub: false, directFallback: false };
  }
}

interface FirmwareAssetBase extends ReleaseAsset {
  variant: string;
  version: string;
}

export interface ReleaseFirmwareAsset extends FirmwareAssetBase {
  source: "release";
  tag: string;
}

export interface PreviewFirmwareAsset extends FirmwareAssetBase {
  source: "preview";
  buildId: string;
  commitSha: string;
  archive?: PreviewArchiveStorage;
}

export interface LocalFirmwareAsset extends FirmwareAssetBase {
  source: "local";
}

export type FirmwareAsset = ReleaseFirmwareAsset | PreviewFirmwareAsset | LocalFirmwareAsset;

interface GitHubAsset {
  id: number;
  name: string;
  size: number;
  digest: string | null;
  browser_download_url: string;
}

interface GitHubRelease {
  id: number;
  tag_name: string;
  name: string | null;
  published_at: string | null;
  prerelease: boolean;
  draft: boolean;
  immutable: boolean;
  body: string | null;
  assets: GitHubAsset[];
}

const ANTI_ROLLBACK_EPOCH_MARKER = "@increase-anti-rollback-epoch";
const HTML_COMMENT = /<!--([\s\S]*?)-->/g;

export function parseAntiRollbackEpochMarker(body: unknown): AntiRollbackEpochRecommendation | undefined {
  if (typeof body !== "string") return undefined;

  for (const match of body.matchAll(HTML_COMMENT)) {
    const comment = match[1].trim();
    if (comment === ANTI_ROLLBACK_EPOCH_MARKER) return {};
    if (!comment.startsWith(ANTI_ROLLBACK_EPOCH_MARKER)) continue;

    const metadata = comment.slice(ANTI_ROLLBACK_EPOCH_MARKER.length).trim();
    if (!metadata.startsWith("{")) continue;

    try {
      const parsed = JSON.parse(metadata) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      const reason = "reason" in parsed && typeof parsed.reason === "string" ? parsed.reason.trim() : "";
      return reason ? { reason } : {};
    } catch {
      return {};
    }
  }

  return undefined;
}

export function releaseManifestFromGitHub(raw: unknown, refreshedAt = new Date().toISOString()): ReleaseManifest {
  if (!Array.isArray(raw)) throw new Error("GitHub returned an invalid release list.");
  const releases = (raw as GitHubRelease[]).filter((release) =>
    !release.draft && Number.isSafeInteger(release.id),
  ).map((release): Release => {
    const antiRollbackEpoch = parseAntiRollbackEpochMarker(release.body);
    return {
      id: release.id,
      tag: release.tag_name,
      name: release.name || release.tag_name,
      publishedAt: release.published_at || "",
      prerelease: release.prerelease,
      immutable: release.immutable === true,
      ...(antiRollbackEpoch ? { antiRollbackEpoch } : {}),
      assets: Array.isArray(release.assets) ? release.assets.flatMap((asset): ReleaseAsset[] => {
        const sha256 = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1]?.toLowerCase();
        if (!sha256 || !Number.isSafeInteger(asset.id) || !Number.isSafeInteger(asset.size) || asset.size <= 0) return [];
        return [{
          id: asset.id,
          name: asset.name,
          size: asset.size,
          sha256,
          downloadUrl: asset.browser_download_url,
        }];
      }) : [],
    };
  });
  return { refreshedAt, stale: false, releases };
}

export function parseFirmwareAsset(asset: ReleaseAsset, tag: string): ReleaseFirmwareAsset | null {
  const prefix = `rs-key-${tag}-`;
  const suffix = ".uf2";
  if (!asset.name.startsWith(prefix) || !asset.name.endsWith(suffix)) return null;

  const variant = asset.name.slice(prefix.length, -suffix.length);
  if (!variant) return null;

  return {
    ...asset,
    source: "release",
    tag,
    version: tag.startsWith("v") ? tag.slice(1) : tag,
    variant,
  };
}

export function firmwareAssets(release: Release): FirmwareAsset[] {
  return release.assets
    .map((asset) => parseFirmwareAsset(asset, release.tag))
    .filter((asset): asset is ReleaseFirmwareAsset => asset !== null)
    .sort((a, b) => a.variant.localeCompare(b.variant));
}

export function findOfficialAssetBySha256(releases: Release[], sha256: string): { tag: string; asset: ReleaseAsset } | undefined {
  for (const release of releases) {
    const asset = release.assets.find((candidate) => candidate.sha256 === sha256);
    if (asset) return { tag: release.tag, asset };
  }
  return undefined;
}

export function recommendVariant(
  hasDisplay: boolean,
  flashSize: string,
  profile = "default",
  availableVariants: readonly string[] = [],
): string {
  if (profile !== "default") return profile;
  if (hasDisplay) {
    return availableVariants.includes("board-waveshare-touch-lcd") ? "board-waveshare-touch-lcd" : "display";
  }
  if (flashSize === "2") return "2mb";
  if (flashSize === "16") return "16mb";
  return "default";
}

/** Release images for one product. They are not profiles, because other boards cannot use them. */
export const PRODUCT_VARIANTS: readonly string[] = ["romu", "token2-pico"];

const PROFILES = new Set([
  "default", "pqc", "fips", "fips-pqc", "strong-pin", "strong-pin-pqc",
  "always-uv", "always-uv-pqc", "strict-up", "strict-up-pqc", "strict-config",
]);

/** The profiles for boards with 4 MB. An unknown variant can be for a different board, so it is not in the list. */
export function firmwareProfiles(assets: FirmwareAsset[]): string[] {
  return assets
    .map((asset) => asset.variant)
    .filter((variant, index, variants) =>
      PROFILES.has(variant) && variants.indexOf(variant) === index,
    );
}

const VARIANT_LABELS: Record<string, string> = {
  default: "Standard · 4 MB",
  "2mb": "Standard · 2 MB",
  "16mb": "Standard · 16 MB",
  display: "Waveshare touch display · 16 MB",
  pqc: "Post-quantum algorithms",
  fips: "FIPS-style policy",
  "fips-pqc": "FIPS-style policy + post-quantum",
  "strong-pin": "Strong PIN policy",
  "strong-pin-pqc": "Strong PIN + post-quantum",
  "always-uv": "Always require PIN",
  "always-uv-pqc": "Always require PIN + post-quantum",
  "strict-up": "Strict touch policy",
  "strict-up-pqc": "Strict touch + post-quantum",
  "strict-config": "Strict configuration writes",
  romu: "Bitmerse Romu",
  "token2-pico": "Token2 Pico",
  "board-waveshare-one": "Waveshare RP2350-One",
  "board-tenstar-usb": "Tenstar RP2350 USB",
  "board-seeed-xiao": "Seeed XIAO RP2350",
  "board-waveshare-touch-lcd": "Waveshare touch display",
  "board-abrobot-4m": "Abrobot RP2350 · 4 MB",
  "board-abrobot-16m": "Abrobot RP2350 · 16 MB",
};

export function variantLabel(variant: string): string {
  return VARIANT_LABELS[variant] ?? variant;
}
