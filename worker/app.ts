import { OLD_DOMAIN_PARAMETER } from "../lib/old-domain";
import { fetchReleaseAttestations } from "../lib/release-attestation";
import {
  parseAntiRollbackEpochMarker,
  type Release,
  type ReleaseAsset,
  type ReleaseManifest,
  type ServerVerification,
} from "../lib/releases";
import {
  cleanupDueArchivedPreviews,
  cleanupPreviews,
  handlePreviewRequest,
  type PreviewEnv,
} from "./previews";
import {
  assetRedirect,
  listStorageObjects,
  parseAssetPublicBaseUrl,
  parseStorageListQuery,
  publicAssetUrl,
} from "./storage";

const REPOSITORY = "TheMaxMur/RS-Key";
const RELEASES_KEY = "releases:v2";
// The hourly trigger refreshes releases. Only much older data is reported as stale.
const STALE_AFTER = 24 * 60 * 60 * 1000;
const RETRY_DELAY = 5 * 60 * 1000;
const MAX_ASSET_SIZE = 32 * 1024 * 1024;
// Workers Free permits 50 external subrequests per invocation, and a redirect counts as one.
const MAX_ATTESTATIONS_PER_REFRESH = 40;
const MAX_MIRROR_DOWNLOADS = 10;

// Each job has its own trigger, so each job has its own CPU and subrequest limits.
export const REFRESH_RELEASES_CRON = "0 * * * *";
export const MIRROR_ASSETS_CRON = "20 * * * *";
export const CLEANUP_PREVIEWS_CRON = "40 3 * * *";

export interface Env extends PreviewEnv {
  ASSETS?: Fetcher;
  GITHUB_CACHE?: KVNamespace;
  RELEASE_ASSETS?: R2Bucket;
  ASSET_PUBLIC_BASE_URL?: string;
  GITHUB_TOKEN?: string;
  /** "signature" verifies the keyless signature here. It needs more CPU time than Workers Free permits. */
  RELEASE_ATTESTATION_MODE?: string;
  /** When set, page requests go to this origin and only /api/ stays on this Worker. */
  PAGES_REDIRECT_ORIGIN?: string;
}

export interface PageHandler {
  fetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> | Response;
}

export interface WorkerContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

type EdgeCacheStorage = CacheStorage & { default?: Cache };

interface CachedReleases {
  etag?: string;
  refreshedAt: number;
  retryAfter?: number;
  releases: Release[];
}

interface GitHubAsset {
  id: number;
  name: string;
  size: number;
  digest: string | null;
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

function json(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}

function defaultEdgeCache(): Cache | undefined {
  return (globalThis as typeof globalThis & { caches?: EdgeCacheStorage }).caches?.default;
}

function edgeHit(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("X-RS-Key-Cache", "EDGE-HIT");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function cacheResponse(ctx: WorkerContext, key: Request, response: Response): void {
  const cache = defaultEdgeCache();
  const cacheControl = response.headers.get("Cache-Control") || "";
  if (!cache || /(?:^|,)\s*(?:no-store|private)\b/i.test(cacheControl) ||
      (!response.ok && response.status !== 307)) return;
  ctx.waitUntil(cache.put(key, response.clone()).catch(() => undefined));
}

function apiCacheKey(request: Request): Request {
  const url = new URL(request.url);
  url.searchParams.sort();
  return new Request(url.toString(), { method: "GET" });
}

async function cachedApiResponse(
  request: Request,
  ctx: WorkerContext,
  load: () => Promise<Response>,
): Promise<Response> {
  const key = apiCacheKey(request);
  const cached = await defaultEdgeCache()?.match(key);
  if (cached) return edgeHit(cached);
  const response = await load();
  if ((response.ok || response.status === 307) && !response.headers.has("X-RS-Key-Cache")) {
    response.headers.set("X-RS-Key-Cache", "MISS");
  }
  cacheResponse(ctx, key, response);
  return response;
}

function releasesCacheKey(request: Request): Request {
  const url = new URL(request.url);
  url.search = "";
  return new Request(url.toString(), { method: "GET" });
}

function githubHeaders(env: Env, etag?: string): Headers {
  const headers = new Headers({
    Accept: "application/vnd.github+json",
    "User-Agent": "rs-key-web-flasher",
    "X-GitHub-Api-Version": "2022-11-28",
  });
  if (env.GITHUB_TOKEN) headers.set("Authorization", `Bearer ${env.GITHUB_TOKEN}`);
  if (etag) headers.set("If-None-Match", etag);
  return headers;
}

function sanitizeReleases(raw: GitHubRelease[]): Release[] {
  return raw.filter((release) => !release.draft && Number.isSafeInteger(release.id)).map((release) => {
    const antiRollbackEpoch = parseAntiRollbackEpochMarker(release.body);
    return {
      id: release.id,
      tag: release.tag_name,
      name: release.name || release.tag_name,
      publishedAt: release.published_at || "",
      prerelease: release.prerelease,
      immutable: release.immutable === true,
      ...(antiRollbackEpoch ? { antiRollbackEpoch } : {}),
      assets: release.assets.flatMap((asset): ReleaseAsset[] => {
        const sha256 = asset.digest?.match(/^sha256:([0-9a-f]{64})$/i)?.[1]?.toLowerCase();
        if (!sha256) return [];
        return [{ id: asset.id, name: asset.name, size: asset.size, sha256 }];
      }),
    };
  });
}

async function readCachedReleases(env: Env): Promise<CachedReleases | null> {
  const cached = await env.GITHUB_CACHE?.get<CachedReleases>(RELEASES_KEY, "json") ?? null;
  // Entries without this field were written when the Worker always verified the signature.
  for (const release of cached?.releases ?? []) {
    if (release.attestation) release.serverVerification ??= "signature";
  }
  return cached;
}

async function writeCachedReleases(env: Env, value: CachedReleases): Promise<void> {
  try {
    await env.GITHUB_CACHE?.put(RELEASES_KEY, JSON.stringify(value));
  } catch (error) {
    // Concurrent refreshes can exceed the KV write limit for this key.
    console.warn("Could not persist the release manifest", error);
  }
}

function attestationMode(env: Env): ServerVerification {
  return env.RELEASE_ATTESTATION_MODE === "signature" ? "signature" : "claims";
}

function verificationSatisfies(release: Release, mode: ServerVerification): boolean {
  return Boolean(release.attestation) && (mode === "claims" || release.serverVerification === "signature");
}

async function verifyReleases(
  candidates: Release[],
  env: Env,
  previous: Release[] = [],
): Promise<{ releases: Release[]; complete: boolean }> {
  const mode = attestationMode(env);
  // A new release changes the list ETag. Keep verified immutable assets from earlier releases.
  const releases = candidates.map((release) => {
    const prior = previous.find((item) => item.id === release.id);
    if (!release.immutable || !prior?.immutable || !verificationSatisfies(prior, mode) || prior.tag !== release.tag ||
        prior.assets.length !== release.assets.length) return release;
    const unchanged = release.assets.every((asset, index) => {
      const old = prior.assets[index];
      return old.id === asset.id && old.name === asset.name && old.size === asset.size && old.sha256 === asset.sha256;
    });
    return unchanged
      ? { ...release, attestation: prior.attestation, serverVerification: prior.serverVerification }
      : release;
  });
  const missing = releases.filter((release) => !release.attestation);
  const pending = missing.slice(0, MAX_ATTESTATIONS_PER_REFRESH);
  if (pending.length) {
    // The fetch also checks the attestation claims: repository, tag, and every asset SHA-256.
    const attestations = await fetchReleaseAttestations(pending, githubHeaders(env));
    // Load the certificate code only when it is necessary. It increases startup time and memory use.
    const verifySignature = mode === "signature"
      ? (await import("../lib/release-attestation-server")).verifyReleaseAttestationServer
      : undefined;
    await Promise.all(pending.map(async (release, index) => {
      const attestation = attestations[index];
      await verifySignature?.(release, attestation);
      release.attestation = attestation;
      release.serverVerification = mode;
    }));
  }
  return {
    releases: releases.filter((release) => release.attestation),
    complete: pending.length === missing.length,
  };
}

async function getReleases(env: Env, force = false): Promise<{ value: CachedReleases; stale: boolean; source: string }> {
  const now = Date.now();
  const cached = await readCachedReleases(env);
  const cachedIsStale = Boolean(cached && now - cached.refreshedAt >= STALE_AFTER);
  if (!force && cached && !cachedIsStale) return { value: cached, stale: false, source: "KV" };
  if (!force && cached?.retryAfter && cached.retryAfter > now) return { value: cached, stale: true, source: "KV-STALE" };

  try {
    // A 304 response keeps the cached releases, so do not ask for one when they need more verification.
    const mode = attestationMode(env);
    const etag = cached?.releases.every((release) => verificationSatisfies(release, mode)) ? cached.etag : undefined;
    const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases?per_page=100`, {
      headers: githubHeaders(env, etag),
    });

    if (response.status === 304 && cached) {
      const value = { ...cached, refreshedAt: now, retryAfter: undefined };
      await writeCachedReleases(env, value);
      return { value, stale: false, source: "GITHUB-304" };
    }
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);

    const candidates = sanitizeReleases(await response.json() as GitHubRelease[]);
    if (!candidates.length) throw new Error("GitHub returned no release.");
    const { releases, complete } = await verifyReleases(candidates, env, cached?.releases);
    const value: CachedReleases = {
      // Without an ETag, the next refresh continues with the remaining releases.
      etag: complete ? response.headers.get("ETag") || undefined : undefined,
      refreshedAt: now,
      releases,
    };
    await writeCachedReleases(env, value);
    return { value, stale: false, source: env.GITHUB_CACHE ? "GITHUB" : "DIRECT" };
  } catch (error) {
    if (!cached) throw error;
    console.error("Release refresh failed, serving the last verified manifest", error);
    if (!cachedIsStale) return { value: cached, stale: false, source: "KV" };
    const value = { ...cached, retryAfter: now + RETRY_DELAY };
    await writeCachedReleases(env, value);
    return { value, stale: true, source: "KV-STALE" };
  }
}

function publicManifest(result: Awaited<ReturnType<typeof getReleases>>): ReleaseManifest {
  return {
    refreshedAt: new Date(result.value.refreshedAt).toISOString(),
    stale: result.stale,
    releases: result.value.releases,
  };
}

function safeTag(value: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/.test(value);
}

function safeName(value: string): boolean {
  return /^[0-9A-Za-z][0-9A-Za-z._-]{0,199}$/.test(value);
}

function contentDisposition(name: string): string {
  return `attachment; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function releaseStorageKey(tag: string, name: string): string {
  return `releases/${tag}/${name}`;
}

function sourceUrl(tag: string, name: string): string {
  return `https://github.com/${REPOSITORY}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

function hashBytes(hex: string): ArrayBuffer {
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index++) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return bytes.buffer;
}

async function fetchAsset(tag: string, name: string, size: number): Promise<Response> {
  const response = await fetch(sourceUrl(tag, name), { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`GitHub asset download returned ${response.status}`);
  const contentLength = response.headers.get("Content-Length");
  if (!contentLength || Number(contentLength) !== size) throw new Error("GitHub asset size does not match release metadata.");
  return response;
}

function findAsset(releases: Release[], id: number, tag: string, name: string, size: number, sha256: string): boolean {
  const release = releases.find((candidate) => candidate.tag === tag);
  const asset = release?.assets.find((candidate) => candidate.id === id);
  return Boolean(release?.attestation && asset && asset.name === name && asset.size === size && asset.sha256 === sha256);
}

async function serveAsset(request: Request, env: Env, assetId: number): Promise<Response> {
  const url = new URL(request.url);
  const tag = url.searchParams.get("tag") || "";
  const name = url.searchParams.get("name") || "";
  const sha256 = (url.searchParams.get("sha256") || "").toLowerCase();
  const size = Number(url.searchParams.get("size"));

  if (!Number.isSafeInteger(assetId) || assetId <= 0 || !safeTag(tag) || !safeName(name) ||
      !/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(size) || size <= 0 || size > MAX_ASSET_SIZE) {
    return json({ error: "Invalid asset request." }, { status: 400 });
  }

  if (!env.RELEASE_ASSETS || !publicAssetUrl(env.ASSET_PUBLIC_BASE_URL, releaseStorageKey(tag, name))) {
    return json({ error: "Public asset storage is not configured." }, { status: 503 });
  }

  const key = releaseStorageKey(tag, name);
  const cached = await env.RELEASE_ASSETS.head(key);
  if (cached) {
    const response = assetRedirect(env.ASSET_PUBLIC_BASE_URL, key, "public, max-age=31536000, immutable")!;
    response.headers.set("X-RS-Key-Cache", "STORAGE-HIT");
    return response;
  }

  try {
    const manifest = await readCachedReleases(env);
    let releases = manifest?.releases ?? [];
    // A direct GitHub catalog may include a new tag before the next KV refresh.
    if (!releases.some((release) => release.tag === tag)) {
      const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/tags/${tag}`, {
        headers: githubHeaders(env),
      });
      if (response.status === 404) return json({ error: "Unknown release tag." }, { status: 404 });
      if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
      releases = (await verifyReleases(sanitizeReleases([await response.json() as GitHubRelease]), env)).releases;
    }
    if (!findAsset(releases, assetId, tag, name, size, sha256)) {
      return json({ error: "Asset is not present in the verified RS-Key release." }, { status: 404 });
    }

    const origin = await fetchAsset(tag, name, size);
    if (!origin.body) throw new Error("GitHub asset stream is missing.");
    await env.RELEASE_ASSETS.put(key, origin.body, {
      sha256: hashBytes(sha256),
      httpMetadata: {
        contentType: "application/octet-stream",
        contentDisposition: contentDisposition(name),
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: { assetId: String(assetId), filename: name, sha256, tag },
    });
    const response = assetRedirect(env.ASSET_PUBLIC_BASE_URL, key, "public, max-age=31536000, immutable")!;
    response.headers.set("X-RS-Key-Cache", "STORAGE-MISS");
    return response;
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Asset download failed." }, { status: 502 });
  }
}

async function listReleaseStorage(request: Request, env: Env): Promise<Response> {
  if (!env.RELEASE_ASSETS || !publicAssetUrl(env.ASSET_PUBLIC_BASE_URL, "releases/test")) {
    return json({ error: "Public asset storage is not configured." }, { status: 503 });
  }
  const url = new URL(request.url);
  const query = parseStorageListQuery(url);
  const tag = (url.searchParams.get("tag") || "").trim();
  if (!query || (tag && !safeTag(tag))) return json({ error: "Invalid storage inventory query." }, { status: 400 });

  try {
    const listed = await listStorageObjects(
      env.RELEASE_ASSETS,
      env.ASSET_PUBLIC_BASE_URL!,
      tag ? `releases/${tag}/` : "releases/",
      query,
    );
    const manifest = await readCachedReleases(env);
    const releases = manifest?.releases || [];
    const items = listed.objects.map((object) => {
      const match = releases.flatMap((release) => release.assets.map((asset) => ({ release, asset })))
        .find(({ release, asset }) => releaseStorageKey(release.tag, asset.name) === object.key);
      return {
        object,
        releaseAsset: match ? {
          releaseId: match.release.id,
          tag: match.release.tag,
          releaseName: match.release.name,
          publishedAt: match.release.publishedAt,
          prerelease: match.release.prerelease,
          immutable: match.release.immutable,
          asset: match.asset,
        } : null,
      };
    });
    return json({ items, nextCursor: listed.nextCursor }, {
      headers: { "Cache-Control": "public, max-age=15, s-maxage=30" },
    });
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Storage inventory is unavailable." }, { status: 502 });
  }
}

async function mirrorAsset(bucket: R2Bucket, tag: string, asset: ReleaseAsset): Promise<void> {
  const response = await fetchAsset(tag, asset.name, asset.size);
  await bucket.put(releaseStorageKey(tag, asset.name), response.body, {
    sha256: hashBytes(asset.sha256),
    httpMetadata: {
      contentType: "application/octet-stream",
      contentDisposition: contentDisposition(asset.name),
      cacheControl: "public, max-age=31536000, immutable",
    },
    customMetadata: { assetId: String(asset.id), filename: asset.name, sha256: asset.sha256, tag },
  });
}

/** Copies a limited number of missing assets. Later runs continue, because the bucket listing shows what is stored. */
async function syncMirror(env: Env): Promise<void> {
  if (!env.GITHUB_CACHE || !env.RELEASE_ASSETS) return;
  const manifest = await readCachedReleases(env);
  if (!manifest) return;

  const stored = new Map<string, { size: number; sha256?: string }>();
  let cursor: string | undefined;
  do {
    const page = await env.RELEASE_ASSETS.list({
      prefix: "releases/",
      cursor,
      include: ["customMetadata"],
    } as R2ListOptions);
    for (const object of page.objects) {
      stored.set(object.key, { size: object.size, sha256: object.customMetadata?.sha256 });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const missing = manifest.releases.flatMap((release) => release.assets.map((asset) => ({ tag: release.tag, asset })))
    .filter(({ tag, asset }) => {
      const current = stored.get(releaseStorageKey(tag, asset.name));
      return current?.size !== asset.size || current.sha256 !== asset.sha256;
    });
  let failures = 0;
  for (const { tag, asset } of missing.slice(0, MAX_MIRROR_DOWNLOADS)) {
    try {
      await mirrorAsset(env.RELEASE_ASSETS, tag, asset);
    } catch (error) {
      failures++;
      console.error(`Could not mirror ${releaseStorageKey(tag, asset.name)}`, error);
    }
  }
  if (failures) throw new Error(`${failures} release assets could not be mirrored.`);
}

function pagesRedirect(request: Request, url: URL, origin: string): Response {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Method not allowed." }, { status: 405 });
  }
  const target = parseAssetPublicBaseUrl(origin);
  if (!target || target.host === url.host) return json({ error: "The page redirect is not configured correctly." }, { status: 500 });
  const query = url.search ? `${url.search}&` : "?";
  return new Response(null, {
    status: 302,
    headers: {
      "Cache-Control": "public, max-age=300",
      Location: `${target.origin}${url.pathname}${query}${OLD_DOMAIN_PARAMETER}=true`,
    },
  });
}

/** The API is public and has no cookies. Add the header after the edge cache, which can hold older responses. */
function withPublicCors(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handleApiRequest(request: Request, url: URL, env: Env, ctx: WorkerContext): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/api/releases") {
    const edgeKey = releasesCacheKey(request);
    const edgeCached = await defaultEdgeCache()?.match(edgeKey);
    if (edgeCached && edgeCached.headers.get("X-RS-Key-Cache") !== "KV-STALE") return edgeHit(edgeCached);
    try {
      const result = await getReleases(env);
      const response = json(publicManifest(result), {
        headers: {
          "Cache-Tag": "rs-key-releases",
          "Cache-Control": result.stale ? "no-store" : "public, max-age=60, s-maxage=300",
          "Cloudflare-CDN-Cache-Control": result.stale ? "no-store" : "public, max-age=300",
          "X-RS-Key-Cache": result.source,
        },
      });
      cacheResponse(ctx, edgeKey, response);
      return response;
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "GitHub releases are unavailable." }, { status: 502 });
    }
  }

  const assetMatch = url.pathname.match(/^\/api\/assets\/(\d+)$/);
  if (request.method === "GET" && assetMatch) {
    return cachedApiResponse(request, ctx, () => serveAsset(request, env, Number(assetMatch[1])));
  }

  if (request.method === "GET" && url.pathname === "/api/storage/releases") {
    return cachedApiResponse(request, ctx, () => listReleaseStorage(request, env));
  }

  const cacheablePreviewPath = request.method === "GET" && (
    url.pathname === "/api/previews" ||
    /^\/api\/previews\/[^/]+$/.test(url.pathname) ||
    /^\/api\/preview-assets\/\d+$/.test(url.pathname) ||
    /^\/api\/preview-archives\/[^/]+$/.test(url.pathname) ||
    url.pathname === "/api/storage/previews"
  );
  if (cacheablePreviewPath) {
    return cachedApiResponse(request, ctx, async () =>
      await handlePreviewRequest(request, env) || json({ error: "Not found." }, { status: 404 }));
  }

  const previewResponse = await handlePreviewRequest(request, env);
  if (previewResponse) return previewResponse;

  return json({ error: "Not found." }, { status: 404 });
}

export function createWorker(pages?: PageHandler) {
  return {
    async fetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/")) {
        const response = await handleApiRequest(request, url, env, ctx);
        return request.method === "GET" ? withPublicCors(response) : response;
      }
      // The build prerenders pages in Node.js, where "env" is not available.
      if (env?.PAGES_REDIRECT_ORIGIN) return pagesRedirect(request, url, env.PAGES_REDIRECT_ORIGIN);
      return pages ? pages.fetch(request, env, ctx) : json({ error: "Not found." }, { status: 404 });
    },

    async scheduled(controller: { cron: string }, env: Env, ctx: WorkerContext): Promise<void> {
      if (controller.cron === REFRESH_RELEASES_CRON) {
        ctx.waitUntil(getReleases(env, true));
      } else if (controller.cron === MIRROR_ASSETS_CRON) {
        ctx.waitUntil(syncMirror(env));
      } else if (controller.cron === CLEANUP_PREVIEWS_CRON) {
        ctx.waitUntil(cleanupPreviews(env));
        ctx.waitUntil(cleanupDueArchivedPreviews(env));
      } else {
        throw new Error(`No job is configured for the trigger "${controller.cron}".`);
      }
    },
  };
}

export { getReleases, releaseStorageKey, syncMirror };
