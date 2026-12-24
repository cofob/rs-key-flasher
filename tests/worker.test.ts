import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("vinext/server/app-router-entry", () => ({
  default: { fetch: vi.fn(async () => new Response("app")) },
}));

vi.mock("../lib/release-attestation", () => ({
  fetchReleaseAttestations: vi.fn(async (releases: unknown[]) => releases.map(() => ({
      repositoryId: 1266469959,
      refDigest: `sha1:${"a".repeat(40)}`,
      bundle: {},
    }))),
}));

vi.mock("../lib/release-attestation-server", () => ({
  verifyReleaseAttestationServer: vi.fn(),
}));

import apiWorker from "../worker/api";
import {
  CLEANUP_PREVIEWS_CRON,
  getReleases,
  MIRROR_ASSETS_CRON,
  REFRESH_RELEASES_CRON,
  releaseStorageKey,
  syncMirror,
} from "../worker/app";
import worker from "../worker/index";
import { fetchReleaseAttestations } from "../lib/release-attestation";
import { verifyReleaseAttestationServer } from "../lib/release-attestation-server";

class MemoryKv {
  values = new Map<string, string>();

  async get(key: string, type?: string) {
    const value = this.values.get(key);
    if (value === undefined) return null;
    return type === "json" ? JSON.parse(value) : value;
  }

  async put(key: string, value: string) {
    this.values.set(key, value);
  }
}

class MemoryEdgeCache {
  values = new Map<string, Response>();

  async match(request: Request) {
    return this.values.get(request.url)?.clone();
  }

  async put(request: Request, response: Response) {
    const body = await response.arrayBuffer();
    this.values.set(request.url, new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    }));
  }
}

function context() {
  const pending: Promise<unknown>[] = [];
  return {
    pending,
    waitUntil(promise: Promise<unknown>) { pending.push(promise); },
    passThroughOnException() {},
  };
}

const asset = {
  id: 42,
  name: "rs-key-v1.0.0-default.uf2",
  size: 8,
  sha256: "",
};

function cachedRelease() {
  return {
    id: 100,
    tag: "v1.0.0",
    name: "v1",
    publishedAt: "",
    prerelease: false,
    immutable: true,
    assets: [asset],
    attestation: { repositoryId: 1266469959, refDigest: `sha1:${"a".repeat(40)}`, bundle: {} },
  };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.mocked(verifyReleaseAttestationServer).mockResolvedValue(undefined);
  asset.sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("firmware"))),
    (byte) => byte.toString(16).padStart(2, "0")).join("");
});

describe("Worker cache", () => {
  it("serves release metadata from the Cloudflare edge cache", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({
      refreshedAt: Date.now(),
      releases: [cachedRelease()],
    }));
    const edge = new MemoryEdgeCache();
    vi.stubGlobal("caches", { default: edge });

    const firstContext = context();
    const first = await worker.fetch(
      new Request("https://flasher.test/api/releases?ignored=1"),
      { GITHUB_CACHE: kv } as never,
      firstContext,
    );
    await first.text();
    await Promise.all(firstContext.pending);

    const second = await worker.fetch(
      new Request("https://flasher.test/api/releases"),
      { GITHUB_CACHE: kv } as never,
      context(),
    );

    expect(second.headers.get("X-RS-Key-Cache")).toBe("EDGE-HIT");
    expect(second.headers.get("Cloudflare-CDN-Cache-Control")).toContain("max-age=300");
    expect(second.headers.get("Cache-Control")).toContain("s-maxage=300");
    expect(second.headers.get("Cache-Tag")).toBe("rs-key-releases");
    expect(edge.values).toHaveLength(1);
  });

  it("redirects a stored asset without validating its manifest or metadata", async () => {
    const kv = new MemoryKv();
    const kvGet = vi.spyOn(kv, "get");
    const edge = new MemoryEdgeCache();
    vi.stubGlobal("caches", { default: edge });
    const storage = {
      head: vi.fn(async () => ({
        size: asset.size + 1,
        customMetadata: { sha256: "0".repeat(64) },
        httpEtag: "test-etag",
      })),
    };
    const query = new URLSearchParams({
      size: String(asset.size),
      sha256: asset.sha256,
      name: asset.name,
      tag: "v1.0.0",
    });

    const firstContext = context();
    const first = await worker.fetch(
      new Request(`https://flasher.test/api/assets/${asset.id}?${query}`),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: storage, ASSET_PUBLIC_BASE_URL: "https://assets.test" } as never,
      firstContext,
    );
    expect(first.status).toBe(307);
    expect(first.headers.get("Location")).toBe(`https://assets.test/releases/v1.0.0/${asset.name}`);
    expect(first.headers.get("X-RS-Key-Cache")).toBe("STORAGE-HIT");
    expect(kvGet).not.toHaveBeenCalled();
    expect(await first.text()).toBe("");
    await Promise.all(firstContext.pending);

    const second = await worker.fetch(
      new Request(`https://flasher.test/api/assets/${asset.id}?${query}`),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: storage, ASSET_PUBLIC_BASE_URL: "https://assets.test" } as never,
      context(),
    );
    expect(second.status).toBe(307);
    expect(second.headers.get("X-RS-Key-Cache")).toBe("EDGE-HIT");
    expect(storage.head).toHaveBeenCalledTimes(1);
  });

  it("keeps the original filename in the storage key and response", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({
      refreshedAt: Date.now(),
      releases: [cachedRelease()],
    }));

    const writes: Array<{ key: string; bytes: Uint8Array; options: unknown }> = [];
    const storage = {
      head: vi.fn(async () => null),
      put: vi.fn(async (key: string, body: ReadableStream<Uint8Array>, options: unknown) => {
        writes.push({ key, bytes: new Uint8Array(await new Response(body).arrayBuffer()), options });
        return {};
      }),
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("firmware", {
      headers: { "Content-Length": String(asset.size) },
    })));

    const ctx = context();
    const query = new URLSearchParams({
      tag: "v1.0.0",
      name: asset.name,
      size: String(asset.size),
      sha256: asset.sha256,
    });
    const response = await worker.fetch(
      new Request(`https://flasher.test/api/assets/${asset.id}?${query}`),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: storage, ASSET_PUBLIC_BASE_URL: "https://assets.test" } as never,
      ctx,
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("Location")).toBe(`https://assets.test/releases/v1.0.0/${asset.name}`);
    expect(writes[0].key).toBe(`releases/v1.0.0/${asset.name}`);
    expect(response.headers.get("X-RS-Key-Cache")).toBe("STORAGE-MISS");
  });

  it("serves stale KV metadata when GitHub is down", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({
      refreshedAt: 1,
      releases: [cachedRelease()],
    }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));

    const response = await worker.fetch(
      new Request("https://flasher.test/api/releases"),
      { GITHUB_CACHE: kv } as never,
      context(),
    );
    const manifest = await response.json() as { stale: boolean; releases: unknown[] };

    expect(response.status).toBe(200);
    expect(manifest.stale).toBe(true);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Cloudflare-CDN-Cache-Control")).toBe("no-store");
    expect(manifest.releases).toHaveLength(1);
    expect(manifest.releases[0]).not.toHaveProperty("antiRollbackEpoch");
  });

  it("keeps revalidated data fresh if a concurrent KV write fails", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: 1, etag: "old", releases: [cachedRelease()] }));
    vi.spyOn(kv, "put").mockRejectedValue(new Error("KV write limit"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 304 })));
    const response = await worker.fetch(
      new Request("https://flasher.test/api/releases"), { GITHUB_CACHE: kv } as never, context(),
    );
    await expect(response.json()).resolves.toMatchObject({ stale: false, releases: [cachedRelease()] });
  });

  it("ignores an old stale edge entry and verifies only new immutable releases", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: 1, releases: [cachedRelease()] }));
    const edge = new MemoryEdgeCache();
    vi.stubGlobal("caches", { default: edge });
    const request = new Request("https://flasher.test/api/releases");
    await edge.put(request, Response.json({ stale: true }, { headers: { "X-RS-Key-Cache": "KV-STALE" } }));
    const prior = {
      id: 100, tag_name: "v1.0.0", immutable: true,
      assets: [{ ...asset, digest: `sha256:${asset.sha256}` }],
    };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([
      { ...prior, id: 101, tag_name: "v1.1.0" }, prior,
    ])));
    vi.mocked(verifyReleaseAttestationServer).mockClear();
    const response = await worker.fetch(
      request, { GITHUB_CACHE: kv, RELEASE_ATTESTATION_MODE: "signature" } as never, context(),
    );
    expect(verifyReleaseAttestationServer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 101 }), expect.anything(),
    );
    await expect(response.json()).resolves.toMatchObject({
      stale: false, releases: [{ id: 101 }, { id: 100, attestation: cachedRelease().attestation }],
    });
  });

  it("verifies a tag missing from KV before mirroring a direct GitHub selection", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: 1, releases: [] }));
    const storage = { head: vi.fn(async () => null), put: vi.fn() };
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json({
      id: 100, tag_name: "v1.0.0", immutable: true,
      assets: [{ ...asset, digest: `sha256:${asset.sha256}` }],
    })).mockResolvedValueOnce(new Response("firmware", { headers: { "Content-Length": "8" } }));
    vi.stubGlobal("fetch", fetcher);
    vi.mocked(verifyReleaseAttestationServer).mockClear();
    const query = new URLSearchParams({ tag: "v1.0.0", name: asset.name, size: "8", sha256: asset.sha256 });
    const response = await worker.fetch(
      new Request(`https://flasher.test/api/assets/42?${query}`),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: storage, ASSET_PUBLIC_BASE_URL: "https://assets.test", RELEASE_ATTESTATION_MODE: "signature" } as never,
      context(),
    );
    expect(response.status).toBe(307);
    expect(fetcher.mock.calls[0][0]).toMatch(/releases\/tags\/v1.0.0$/);
    expect(verifyReleaseAttestationServer).toHaveBeenCalledBefore(storage.put);
  });

  it("publishes anti-rollback metadata without the release body", async () => {
    const kv = new MemoryKv();
    const releaseBody = [
      "Security release.",
      '<!-- @increase-anti-rollback-epoch{"reason":"A downgrade-exploitable bug was fixed."} -->',
    ].join("\n");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([{
      id: 100,
      tag_name: "v1.0.0",
      name: "v1",
      published_at: "2026-08-29T00:00:00Z",
      prerelease: false,
      draft: false,
      immutable: true,
      body: releaseBody,
      assets: [{ ...asset, digest: `sha256:${asset.sha256}` }],
    }], { headers: { ETag: "marker-release" } })));

    const response = await worker.fetch(
      new Request("https://flasher.test/api/releases"),
      { GITHUB_CACHE: kv } as never,
      context(),
    );
    const manifest = await response.json() as {
      releases: Array<{ antiRollbackEpoch?: { reason?: string }; body?: string }>;
    };

    expect(response.status).toBe(200);
    expect(manifest.releases[0].antiRollbackEpoch).toEqual({
      reason: "A downgrade-exploitable bug was fixed.",
    });
    expect(manifest.releases[0]).not.toHaveProperty("body");
    expect(JSON.parse(kv.values.get("releases:v2") || "{}").releases[0]).not.toHaveProperty("body");
  });

  it("does not publish assets when the server-side attestation check fails", async () => {
    const kv = new MemoryKv();
    vi.mocked(verifyReleaseAttestationServer).mockRejectedValueOnce(new Error("invalid keyless signature"));
    vi.stubGlobal("fetch", vi.fn(async () => Response.json([{
      id: 100,
      tag_name: "v1.0.0",
      name: "v1",
      published_at: "",
      prerelease: false,
      draft: false,
      immutable: true,
      body: null,
      assets: [{ ...asset, digest: `sha256:${asset.sha256}` }],
    }])));

    const response = await worker.fetch(
      new Request("https://flasher.test/api/releases"),
      { GITHUB_CACHE: kv, RELEASE_ATTESTATION_MODE: "signature" } as never,
      context(),
    );

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({ error: expect.stringContaining("invalid keyless signature") });
    expect(kv.values.has("releases:v2")).toBe(false);
  });

  it("uses the release tag and exact filename for storage paths", () => {
    expect(releaseStorageKey("v0.4.10", "rs-key-v0.4.10-display.uf2"))
      .toBe("releases/v0.4.10/rs-key-v0.4.10-display.uf2");
  });

  it("lists release storage metadata and keeps unmatched objects", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({
      refreshedAt: Date.now(),
      releases: [cachedRelease()],
    }));
    const object = (key: string) => ({
      key,
      version: "version-1",
      size: asset.size,
      etag: "etag-1",
      uploaded: new Date("2026-08-29T12:00:00.000Z"),
      storageClass: "Standard",
      checksums: {},
      httpMetadata: { contentType: "application/octet-stream" },
      customMetadata: { sha256: asset.sha256 },
    });
    const matchedKey = `releases/v1.0.0/${asset.name}`;
    const bucket = {
      list: vi.fn(async () => ({
        objects: [object(matchedKey), object("releases/orphan/file.uf2")],
        truncated: true,
        cursor: "next-page",
      })),
    };
    const edge = new MemoryEdgeCache();
    vi.stubGlobal("caches", { default: edge });
    const firstContext = context();

    const response = await worker.fetch(
      new Request("https://flasher.test/api/storage/releases?limit=2"),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: bucket, ASSET_PUBLIC_BASE_URL: "https://assets.test" } as never,
      firstContext,
    );
    const body = await response.json() as {
      items: Array<{ object: { key: string }; releaseAsset: unknown }>;
      nextCursor: string | null;
    };

    expect(response.status).toBe(200);
    expect(bucket.list).toHaveBeenCalledWith(expect.objectContaining({
      prefix: "releases/",
      limit: 2,
      include: ["httpMetadata", "customMetadata"],
    }));
    expect(body.items[0]).toMatchObject({ object: { key: matchedKey }, releaseAsset: { tag: "v1.0.0" } });
    expect(body.items[1].releaseAsset).toBeNull();
    expect(body.nextCursor).toBe("next-page");
    await Promise.all(firstContext.pending);

    const cached = await worker.fetch(
      new Request("https://flasher.test/api/storage/releases?limit=2"),
      { GITHUB_CACHE: kv, RELEASE_ASSETS: bucket, ASSET_PUBLIC_BASE_URL: "https://assets.test" } as never,
      context(),
    );
    expect(cached.headers.get("X-RS-Key-Cache")).toBe("EDGE-HIT");
    expect(bucket.list).toHaveBeenCalledTimes(1);
  });

  it("mirrors a limited number of missing assets and continues in the next run", async () => {
    const kv = new MemoryKv();
    const assets = Array.from({ length: 13 }, (_, index) => ({ ...asset, id: index + 1, name: `file-${index}.uf2` }));
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now(), releases: [{ ...cachedRelease(), assets }] }));
    const kvPut = vi.spyOn(kv, "put");
    const fetcher = vi.fn(async () => new Response("firmware", { headers: { "Content-Length": "8" } }));
    vi.stubGlobal("fetch", fetcher);

    const objects = new Map<string, { key: string; size: number; customMetadata: Record<string, string> }>();
    const storage = {
      // Two pages, so the test also covers the listing cursor.
      list: vi.fn(async ({ cursor }: { cursor?: string }) => {
        const all = [...objects.values()];
        return cursor ? { objects: all.slice(5), truncated: false } : { objects: all.slice(0, 5), truncated: all.length > 5, cursor: "2" };
      }),
      put: vi.fn(async (key: string, body: ReadableStream, options: { customMetadata: Record<string, string> }) => {
        const size = (await new Response(body).arrayBuffer()).byteLength;
        objects.set(key, { key, size, customMetadata: options.customMetadata });
      }),
    };
    const env = { GITHUB_CACHE: kv, RELEASE_ASSETS: storage } as never;

    await syncMirror(env);
    expect(objects.size).toBe(10);
    await syncMirror(env);
    expect(objects.size).toBe(13);
    fetcher.mockClear();
    await syncMirror(env);
    expect(fetcher).not.toHaveBeenCalled();
    expect(kvPut).not.toHaveBeenCalled();
  });

  it("continues with other assets and reports the failure when one copy fails", async () => {
    const kv = new MemoryKv();
    const assets = [{ ...asset, id: 1, name: "bad.uf2" }, { ...asset, id: 2, name: "good.uf2" }];
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now(), releases: [{ ...cachedRelease(), assets }] }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url.endsWith("bad.uf2")
      ? new Response("down", { status: 503 })
      : new Response("firmware", { headers: { "Content-Length": "8" } })));
    const put = vi.fn();
    const env = { GITHUB_CACHE: kv, RELEASE_ASSETS: { list: async () => ({ objects: [], truncated: false }), put } } as never;
    await expect(syncMirror(env)).rejects.toThrow("1 release assets");
    expect(put.mock.calls.map(([key]) => key)).toEqual(["releases/v1.0.0/good.uf2"]);
  });
});

describe("Release freshness", () => {
  const HOUR = 60 * 60 * 1000;

  async function manifestAt(age: number) {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now() - age, releases: [cachedRelease()] }));
    const fetcher = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await worker.fetch(
      new Request("https://flasher.test/api/releases"), { GITHUB_CACHE: kv } as never, context(),
    );
    return { fetcher, response, body: await response.json() as { stale: boolean } };
  }

  it("does not contact GitHub or report stale data before 24 hours", async () => {
    const { fetcher, response, body } = await manifestAt(23 * HOUR);
    expect(body.stale).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(response.headers.get("Cache-Control")).toContain("public");
  });

  it("reports stale data after 24 hours when GitHub is down", async () => {
    const { fetcher, response, body } = await manifestAt(25 * HOUR);
    expect(body.stale).toBe(true);
    expect(fetcher).toHaveBeenCalled();
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("keeps recent data fresh when a scheduled refresh fails", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now() - 2 * HOUR, releases: [cachedRelease()] }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(getReleases({ GITHUB_CACHE: kv } as never, true)).resolves.toMatchObject({ stale: false, source: "KV" });
  });
});

describe("Release attestation mode", () => {
  const github = (count: number) => Array.from({ length: count }, (_, index) => ({
    id: 1000 - index, tag_name: `v${count - index}.0.0`, immutable: true,
    assets: [{ ...asset, digest: `sha256:${asset.sha256}` }],
  }));

  it("does not verify signatures in the default claims mode and says so", async () => {
    const kv = new MemoryKv();
    vi.mocked(verifyReleaseAttestationServer).mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(github(1))));
    const { value } = await getReleases({ GITHUB_CACHE: kv } as never, true);
    expect(verifyReleaseAttestationServer).not.toHaveBeenCalled();
    expect(value.releases[0].serverVerification).toBe("claims");
  });

  it("treats older cache entries as signature-verified", async () => {
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now(), releases: [cachedRelease()] }));
    const { value } = await getReleases({ GITHUB_CACHE: kv } as never);
    expect(value.releases[0].serverVerification).toBe("signature");
  });

  it("verifies claims-only entries again after a change to signature mode", async () => {
    const kv = new MemoryKv();
    vi.mocked(verifyReleaseAttestationServer).mockClear();
    const fetcher = vi.fn<(url: string, init: { headers: Headers }) => Promise<Response>>(async () =>
      Response.json(github(1), { headers: { ETag: "list" } }));
    vi.stubGlobal("fetch", fetcher);
    await getReleases({ GITHUB_CACHE: kv } as never, true);
    const { value } = await getReleases({ GITHUB_CACHE: kv, RELEASE_ATTESTATION_MODE: "signature" } as never, true);
    expect(fetcher.mock.calls[1][1].headers.has("If-None-Match")).toBe(false);
    expect(verifyReleaseAttestationServer).toHaveBeenCalledOnce();
    expect(value.releases[0].serverVerification).toBe("signature");
  });

  it("limits attestation requests and continues in the next refresh", async () => {
    const kv = new MemoryKv();
    vi.mocked(fetchReleaseAttestations).mockClear();
    const fetcher = vi.fn<(url: string, init: { headers: Headers }) => Promise<Response>>(async () =>
      Response.json(github(45), { headers: { ETag: "list" } }));
    vi.stubGlobal("fetch", fetcher);
    const env = { GITHUB_CACHE: kv } as never;
    expect((await getReleases(env, true)).value.releases).toHaveLength(40);
    expect((await getReleases(env, true)).value.releases).toHaveLength(45);
    await getReleases(env, true);
    expect(vi.mocked(fetchReleaseAttestations).mock.calls.map(([releases]) => releases.length)).toEqual([40, 5]);
    expect(fetcher.mock.calls.map(([, init]) => init.headers.get("If-None-Match"))).toEqual([null, null, "list"]);
  });
});

describe("Public API CORS", () => {
  it("adds the header to new, cached, and error responses", async () => {
    const edge = new MemoryEdgeCache();
    vi.stubGlobal("caches", { default: edge });
    // An entry from an earlier version has no CORS header.
    await edge.put(new Request("https://flasher.test/api/assets/42"), new Response(null, {
      status: 307, headers: { Location: "https://assets.test/file" },
    }));
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now(), releases: [cachedRelease()] }));
    const get = (path: string) => apiWorker.fetch(
      new Request(`https://flasher.test${path}`), { GITHUB_CACHE: kv } as never, context(),
    );
    const responses = await Promise.all(["/api/releases", "/api/assets/42", "/api/previews", "/api/unknown"].map(get));
    expect(responses.map((response) => response.status)).toEqual([200, 307, 503, 404]);
    for (const response of responses) expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("does not add the header to preview uploads", async () => {
    const response = await apiWorker.fetch(
      new Request("https://flasher.test/api/previews", { method: "POST" }), {} as never, context(),
    );
    expect(response.status).toBe(503);
    expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
  });
});

describe("Old domain redirect", () => {
  const env = { PAGES_REDIRECT_ORIGIN: "https://flash.rskey.dev" } as never;
  const send = (path: string, method = "GET") =>
    apiWorker.fetch(new Request(`https://rskey.fob.wtf${path}`, { method }), env, context());

  it("keeps the path and query and adds the marker", async () => {
    const page = await send("/");
    expect(page.status).toBe(302);
    expect(page.headers.get("Location")).toBe("https://flash.rskey.dev/?from_old_domain=true");
    expect((await send("/preview?pr=16&q=a%20b")).headers.get("Location"))
      .toBe("https://flash.rskey.dev/preview?pr=16&q=a%20b&from_old_domain=true");
    expect((await send("//example.test/")).headers.get("Location")).toMatch(/^https:\/\/flash\.rskey\.dev\//);
  });

  it("never redirects the API", async () => {
    expect((await send("/api/previews", "POST")).status).toBe(503);
    expect((await send("/api/unknown")).status).toBe(404);
    expect((await send("/preview", "POST")).status).toBe(405);
  });

  it("does not redirect to its own host", async () => {
    const response = await apiWorker.fetch(new Request("https://flash.rskey.dev/"), env, context());
    expect(response.status).toBe(500);
  });
});

describe("Scheduled jobs", () => {
  it("runs one job for each trigger and rejects an unknown trigger", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = vi.fn(async () => new Response("down", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    const kv = new MemoryKv();
    kv.values.set("releases:v2", JSON.stringify({ refreshedAt: Date.now(), releases: [] }));
    const list = vi.fn(async () => ({ objects: [], truncated: false }));
    const prepare = vi.fn(() => {
      const statement = { bind: () => statement, all: async () => ({ results: [] }) };
      return statement;
    });
    const env = { GITHUB_CACHE: kv, RELEASE_ASSETS: { list }, PREVIEWS: { prepare } } as never;
    const run = async (cron: string) => {
      const ctx = context();
      await apiWorker.scheduled({ cron }, env, ctx);
      await Promise.all(ctx.pending);
      return [fetcher, list, prepare].map((mock) => mock.mock.calls.length);
    };
    expect(await run(REFRESH_RELEASES_CRON)).toEqual([1, 0, 0]);
    expect(await run(MIRROR_ASSETS_CRON)).toEqual([1, 1, 0]);
    expect(await run(CLEANUP_PREVIEWS_CRON)).toEqual([1, 1, 2]);
    await expect(run("* * * * *")).rejects.toThrow("No job");
  });
});
