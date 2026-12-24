import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../worker/github-oidc", async (original) => ({
  ...await original<typeof import("../worker/github-oidc")>(),
  verifyGitHubOidcToken: vi.fn(async (token: string) => token === "valid"),
}));

import { PREVIEW_VARIANTS, previewAssetFilename } from "../lib/previews";
import { handlePreviewRequest, parsePreviewArchiveMetadata } from "../worker/previews";

/** Runs the real SQL and migrations. Only the D1 methods that the Worker uses are available. */
class TestDatabase {
  sqlite = new DatabaseSync(":memory:");

  constructor() {
    for (const name of ["0001_preview_builds.sql", "0002_preview_archives.sql"]) {
      this.sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
    }
  }

  prepare(sql: string) {
    let values: Array<string | number | null> = [];
    const statement = {
      bind: (...next: Array<string | number | null>) => { values = next; return statement; },
      first: async () => this.sqlite.prepare(sql).get(...values) ?? null,
      all: async () => ({ results: this.sqlite.prepare(sql).all(...values) }),
      run: async () => this.sqlite.prepare(sql).run(...values),
    };
    return statement;
  }

  async batch(statements: Array<{ run(): Promise<unknown> }>) {
    for (const statement of statements) await statement.run();
  }
}

const archive = new TextEncoder().encode("archive bytes");

async function hexDigest(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function metadata() {
  return {
    schemaVersion: 2,
    repository: "TheMaxMur/RS-Key",
    repositoryId: 1266469959,
    event: "pull_request",
    runId: 123,
    runAttempt: 2,
    runUrl: "https://github.com/TheMaxMur/RS-Key/actions/runs/123",
    commitSha: "a".repeat(40),
    branch: "preview/api",
    actor: "contributor",
    sourceRepository: "contributor/RS-Key",
    createdAt: "2026-08-28T12:00:00.000Z",
    pullRequests: [{ number: 16, title: "Preview", url: "https://github.com/TheMaxMur/RS-Key/pull/16", baseBranch: "main" }],
    assets: PREVIEW_VARIANTS.map((variant) => ({
      variant, filename: previewAssetFilename(variant), size: 512, sha256: "b".repeat(64),
    })),
    archive: { size: archive.byteLength, sha256: await hexDigest(archive) },
  };
}

describe("preview archive upload", () => {
  let database: TestDatabase;
  let objects: Map<string, Uint8Array>;
  let env: never;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    database = new TestDatabase();
    objects = new Map();
    env = {
      PREVIEWS: database,
      RELEASE_ASSETS: {
        put: async (key: string, body: ReadableStream, options: { sha256: ArrayBuffer }) => {
          const bytes = new Uint8Array(await new Response(body).arrayBuffer());
          const expected = Buffer.from(options.sha256).toString("hex");
          if (await hexDigest(bytes) !== expected) throw new Error("The SHA-256 checksum does not match.");
          objects.set(key, bytes);
        },
      },
      ASSET_PUBLIC_BASE_URL: "https://assets.test",
      GITHUB_OIDC_AUDIENCE: "audience",
      GITHUB_OIDC_REPOSITORY_ID: "1266469959",
      GITHUB_OIDC_WORKFLOW_REF: "workflow",
    } as never;
  });

  async function start(body: unknown, token = "valid"): Promise<Response> {
    return (await handlePreviewRequest(new Request("https://flasher.test/api/previews", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }), env))!;
  }

  async function put(bytes: Uint8Array, { token = "valid", length = bytes.byteLength, id = "123%3A2" } = {}): Promise<Response> {
    return (await handlePreviewRequest(new Request(`https://flasher.test/api/previews/${id}/archive`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, "Content-Length": String(length) },
      body: bytes.slice().buffer,
    }), env))!;
  }

  const read = async (path: string) => (await handlePreviewRequest(new Request(`https://flasher.test${path}`), env))!;

  it("publishes a build only after its archive is stored", async () => {
    const started = await start(await metadata());
    expect(started.status).toBe(202);
    await expect(started.json()).resolves.toEqual({
      id: "123:2", status: "uploading", uploadUrl: "https://flasher.test/api/previews/123%3A2/archive",
    });
    expect((await read("/api/previews/123%3A2")).status).toBe(404);

    const finished = await put(archive);
    expect(finished.status).toBe(201);
    const sha256 = await hexDigest(archive);
    await expect(finished.json()).resolves.toMatchObject({
      id: "123:2",
      assetCount: 20,
      storage: { format: "tar.zst", size: archive.byteLength, uncompressedSize: 20 * 512, sha256 },
    });
    expect([...objects.keys()]).toEqual([`previews/123/2/${sha256}-previews.tar.zst`]);
    expect((await read("/api/preview-archives/123%3A2")).headers.get("Location"))
      .toBe(`https://assets.test/previews/123/2/${sha256}-previews.tar.zst`);
    expect(database.sqlite.prepare("SELECT COUNT(*) AS n FROM preview_assets WHERE r2_key IS NOT NULL").get()).toEqual({ n: 0 });
    expect(database.sqlite.prepare("SELECT legacy_deleted_at IS NOT NULL AS done FROM preview_archives").get()).toEqual({ done: 1 });
  });

  it("accepts repeated requests, also with a different archive of the same build", async () => {
    await start(await metadata());
    const replacement = new TextEncoder().encode("other compression");
    const changed = { ...await metadata(), archive: { size: replacement.byteLength, sha256: await hexDigest(replacement) } };
    expect((await start(changed)).status).toBe(202);
    expect((await put(replacement)).status).toBe(201);
    expect((await put(replacement)).status).toBe(200);
    expect((await start(await metadata())).status).toBe(200);
    expect(objects.size).toBe(1);
  });

  it("still accepts separate files and leaves them for the optional archiver", async () => {
    const rest = await metadata();
    const file = new Uint8Array(512).fill(7);
    const sha256 = await hexDigest(file);
    const body = { ...rest, archive: undefined, schemaVersion: 1, assets: rest.assets.map((asset) => ({ ...asset, sha256 })) };
    const form = new FormData();
    form.set("metadata", JSON.stringify(body));
    for (const asset of body.assets) form.set(`asset:${asset.variant}`, new File([file], asset.filename));
    const bucket = (env as { RELEASE_ASSETS: { put(key: string, body: Blob): Promise<void> } }).RELEASE_ASSETS;
    bucket.put = async (key, value) => { objects.set(key, new Uint8Array(await value.arrayBuffer())); };

    const send = async () => (await handlePreviewRequest(new Request("https://flasher.test/api/previews", {
      method: "POST", headers: { Authorization: "Bearer valid" }, body: form,
    }), env))!;
    const response = await send();
    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toMatchObject({ assetCount: 20, storage: { format: "individual" } });
    expect(objects.size).toBe(20);
    expect((await send()).status).toBe(200);
    expect((await put(archive)).status).toBe(200);
  });

  it("rejects different firmware for the same workflow run", async () => {
    const original = await metadata();
    await start(original);
    const assets = original.assets.map((asset, index) => index ? asset : { ...asset, sha256: "d".repeat(64) });
    expect((await start({ ...original, assets })).status).toBe(409);
  });

  it("keeps the build unpublished after a bad archive and accepts a retry", async () => {
    await start(await metadata());
    expect((await put(archive.slice(1))).status).toBe(400);
    expect((await put(archive.map((byte) => byte ^ 1))).status).toBe(502);
    expect((await read("/api/previews/123%3A2")).status).toBe(404);
    expect((await put(archive)).status).toBe(201);
  });

  it("requires the publisher token and an announced build", async () => {
    expect((await start(await metadata(), "other")).status).toBe(401);
    expect((await put(archive, { token: "other" })).status).toBe(401);
    expect((await put(archive, { id: "999:1" })).status).toBe(404);
    expect((await start({ ...await metadata(), repositoryId: 5 })).status).toBe(400);
    expect((await read("/api/previews/123%3A2/archive")).status).toBe(405);
  });

  it("validates the archive metadata", async () => {
    const valid = await metadata();
    expect(parsePreviewArchiveMetadata(valid).archive).toEqual(valid.archive);
    for (const value of [undefined, { size: 0, sha256: "a".repeat(64) }, { size: 1, sha256: "x" }, { size: 97 * 1024 * 1024, sha256: "a".repeat(64) }]) {
      expect(() => parsePreviewArchiveMetadata({ ...valid, archive: value })).toThrow("Invalid preview");
    }
    expect(() => parsePreviewArchiveMetadata({ ...valid, schemaVersion: 1 })).toThrow("Invalid preview");
  });

  it("binds no more than 100 parameters for a full inventory page", async () => {
    const counts: number[] = [];
    const prepare = database.prepare.bind(database);
    vi.spyOn(database, "prepare").mockImplementation((sql) => {
      const statement = prepare(sql);
      const bind = statement.bind;
      statement.bind = (...values) => { counts.push(values.length); return bind(...values); };
      return statement;
    });
    const objectsPage = Array.from({ length: 100 }, (_, index) => ({
      key: `previews/1/1/${index}`, version: "1", size: 1, etag: "e", uploaded: new Date(0), storageClass: "Standard", checksums: {},
    }));
    (env as { RELEASE_ASSETS: Record<string, unknown> }).RELEASE_ASSETS.list = async () => ({ objects: objectsPage, truncated: false });
    expect((await read("/api/storage/previews?limit=100")).status).toBe(200);
    expect(Math.max(...counts)).toBe(100);
  });
});
