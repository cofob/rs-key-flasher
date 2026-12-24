import {
  PREVIEW_VARIANTS,
  previewAssetFilename,
  type PreviewAsset,
  type PreviewArchiveStorage,
  type PreviewArchiveUploadMetadata,
  type PreviewBuild,
  type PreviewBuildSummary,
  type PreviewKind,
  type PreviewPullRequest,
  type PreviewUploadMetadata,
} from "../lib/previews";
import {
  githubOidcTrustFromEnv,
  type GitHubOidcEnv,
  type GitHubOidcTrust,
  verifyGitHubOidcToken,
} from "./github-oidc";
import { assetRedirect, listStorageObjects, parseStorageListQuery, publicAssetUrl } from "./storage";

const MAX_ASSET_SIZE = 32 * 1024 * 1024;
const MAX_UPLOAD_SIZE = 96 * 1024 * 1024;
const MAX_METADATA_SIZE = 1024 * 1024;
const MAX_DUE_CLEANUPS = 25;
const RETENTION_SECONDS = 365 * 24 * 60 * 60;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface PreviewEnv extends GitHubOidcEnv {
  PREVIEWS?: D1Database;
  RELEASE_ASSETS?: R2Bucket;
  ASSET_PUBLIC_BASE_URL?: string;
  PREVIEW_TASKS?: Queue<PreviewTask>;
}

export type PreviewTask =
  | { schemaVersion: 1; type: "archive-preview"; buildId: string }
  | { schemaVersion: 1; type: "cleanup-preview"; buildId: string };

interface BuildRow {
  id: string;
  run_id: number;
  run_attempt: number;
  event: "pull_request" | "push";
  status: "uploading" | "ready" | "failed";
  commit_sha: string;
  branch: string;
  actor: string;
  run_url: string;
  repository: string;
  source_repository: string;
  metadata_json: string;
  created_at: number;
  published_at: number | null;
  expires_at: number;
  asset_count?: number;
}

interface PullRequestRow {
  build_id: string;
  pr_number: number;
  title: string;
  url: string;
  base_branch: string;
}

interface AssetRow {
  id: number;
  build_id: string;
  variant: string;
  filename: string;
  size: number;
  sha256: string;
  r2_key: string | null;
  archive_build_id?: string | null;
}

interface ArchiveRow {
  build_id: string;
  filename: string;
  size: number;
  uncompressed_size: number;
  sha256: string;
  r2_key: string;
  archived_at: number;
  legacy_delete_after: number;
  legacy_deleted_at: number | null;
}

interface PreviewInventoryRow extends BuildRow {
  asset_id: number;
  asset_build_id: string;
  asset_variant: string;
  asset_filename: string;
  asset_size: number;
  asset_sha256: string;
  asset_storage_key: string;
}

interface PreviewArchiveInventoryRow extends BuildRow {
  archive_build_id: string;
  archive_filename: string;
  archive_size: number;
  archive_uncompressed_size: number;
  archive_sha256: string;
  archive_storage_key: string;
  archive_archived_at: number;
  archive_legacy_delete_after: number;
  archive_legacy_deleted_at: number | null;
}

interface Cursor {
  publishedAt: number;
  id: string;
}

function json(data: unknown, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(data), { ...init, headers });
}

function invalid(message: string, status = 400): Response {
  return json({ error: message }, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\p{Cc}]/u.test(value);
}

function parsePullRequest(value: unknown): PreviewPullRequest {
  if (!isRecord(value) || !Number.isSafeInteger(value.number) || Number(value.number) <= 0 ||
      !isSafeText(value.title, 500) || !isSafeText(value.url, 500) || !isSafeText(value.baseBranch, 255)) {
    throw new Error("Invalid pull request metadata.");
  }
  const url = new URL(value.url);
  if (url.protocol !== "https:") throw new Error("Invalid pull request URL.");
  return { number: Number(value.number), title: value.title, url: url.toString(), baseBranch: value.baseBranch };
}

export function parsePreviewMetadata(value: unknown): PreviewUploadMetadata {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isSafeText(value.repository, 255) ||
      !Number.isSafeInteger(value.repositoryId) || Number(value.repositoryId) <= 0 ||
      (value.event !== "pull_request" && value.event !== "push") ||
      !Number.isSafeInteger(value.runId) || Number(value.runId) <= 0 ||
      !Number.isSafeInteger(value.runAttempt) || Number(value.runAttempt) <= 0 ||
      !isSafeText(value.runUrl, 500) || !isSafeText(value.branch, 255) || !isSafeText(value.actor, 255) ||
      !isSafeText(value.sourceRepository, 255) || !isSafeText(value.createdAt, 64) ||
      typeof value.commitSha !== "string" || !/^[0-9a-f]{40}$/i.test(value.commitSha) ||
      !Array.isArray(value.pullRequests) || !Array.isArray(value.assets)) {
    throw new Error("Invalid preview metadata.");
  }

  const runUrl = new URL(value.runUrl);
  if (runUrl.protocol !== "https:") throw new Error("Invalid CI run URL.");
  const createdAt = new Date(value.createdAt);
  if (!Number.isFinite(createdAt.getTime())) throw new Error("Invalid CI creation time.");

  const pullRequests = value.pullRequests.map(parsePullRequest);
  if (new Set(pullRequests.map((item) => item.number)).size !== pullRequests.length) {
    throw new Error("Duplicate pull request metadata.");
  }
  const expected = new Set<string>(PREVIEW_VARIANTS);
  const assets = value.assets.map((asset) => {
    if (!isRecord(asset) || typeof asset.variant !== "string" || !expected.has(asset.variant) ||
        asset.filename !== previewAssetFilename(asset.variant) || !Number.isSafeInteger(asset.size) ||
        Number(asset.size) < 512 || Number(asset.size) > MAX_ASSET_SIZE ||
        typeof asset.sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(asset.sha256)) {
      throw new Error("Invalid preview asset metadata.");
    }
    return {
      variant: asset.variant as PreviewUploadMetadata["assets"][number]["variant"],
      filename: asset.filename,
      size: Number(asset.size),
      sha256: asset.sha256.toLowerCase(),
    };
  });
  if (assets.length !== PREVIEW_VARIANTS.length || new Set(assets.map((asset) => asset.variant)).size !== PREVIEW_VARIANTS.length) {
    throw new Error("The upload must contain the complete set of 20 safe variants.");
  }
  const uploadSize = assets.reduce((sum, asset) => sum + asset.size, 0);
  if (uploadSize > MAX_UPLOAD_SIZE) throw new Error("The preview upload is too large.");

  return {
    schemaVersion: 1,
    repository: value.repository,
    repositoryId: Number(value.repositoryId),
    event: value.event,
    runId: Number(value.runId),
    runAttempt: Number(value.runAttempt),
    runUrl: runUrl.toString(),
    commitSha: value.commitSha.toLowerCase(),
    branch: value.branch,
    actor: value.actor,
    sourceRepository: value.sourceRepository,
    createdAt: createdAt.toISOString(),
    pullRequests,
    assets: assets.sort((a, b) => a.variant.localeCompare(b.variant)),
  };
}

export function parsePreviewArchiveMetadata(value: unknown): PreviewArchiveUploadMetadata {
  if (!isRecord(value) || value.schemaVersion !== 2 || !isRecord(value.archive)) {
    throw new Error("Invalid preview metadata.");
  }
  const { size, sha256 } = value.archive;
  if (!Number.isSafeInteger(size) || Number(size) <= 0 || Number(size) > MAX_UPLOAD_SIZE ||
      typeof sha256 !== "string" || !/^[0-9a-f]{64}$/i.test(sha256)) {
    throw new Error("Invalid preview archive metadata.");
  }
  return {
    ...parsePreviewMetadata({ ...value, schemaVersion: 1 }),
    schemaVersion: 2,
    archive: { size: Number(size), sha256: sha256.toLowerCase() },
  };
}

type AnyUploadMetadata = PreviewUploadMetadata | PreviewArchiveUploadMetadata;

function canonicalMetadata(metadata: AnyUploadMetadata): string {
  return JSON.stringify({
    ...metadata,
    pullRequests: [...metadata.pullRequests].sort((a, b) => a.number - b.number),
    assets: [...metadata.assets].sort((a, b) => a.variant.localeCompare(b.variant)),
  });
}

/** Compares the build itself. The same firmware can arrive as separate files or in a different archive. */
function describesSameBuild(storedJson: string, metadata: AnyUploadMetadata): boolean {
  const comparable = (json: string) => {
    const value = JSON.parse(json) as Record<string, unknown>;
    delete value.schemaVersion;
    delete value.archive;
    return JSON.stringify(value);
  };
  return comparable(storedJson) === comparable(canonicalMetadata(metadata));
}

function hashBytes(hex: string): ArrayBuffer {
  return Uint8Array.from(hex.match(/../g) || [], (value) => Number.parseInt(value, 16)).buffer;
}

function previewStorageKey(metadata: PreviewUploadMetadata, variant: string, sha256: string): string {
  return `previews/${metadata.runId}/${metadata.runAttempt}/${sha256}-${variant}.uf2`;
}

export function previewArchiveStorageKey(runId: number, runAttempt: number, sha256: string): string {
  return `previews/${runId}/${runAttempt}/${sha256}-previews.tar.zst`;
}

function toPullRequest(row: PullRequestRow): PreviewPullRequest {
  return { number: row.pr_number, title: row.title, url: row.url, baseBranch: row.base_branch };
}

function toSummary(row: BuildRow, pullRequests: PreviewPullRequest[]): PreviewBuildSummary {
  return {
    id: row.id,
    runId: row.run_id,
    runAttempt: row.run_attempt,
    event: row.event,
    commitSha: row.commit_sha,
    branch: row.branch,
    actor: row.actor,
    runUrl: row.run_url,
    repository: row.repository,
    sourceRepository: row.source_repository,
    createdAt: new Date(row.created_at * 1000).toISOString(),
    publishedAt: new Date((row.published_at || row.created_at) * 1000).toISOString(),
    expiresAt: new Date(row.expires_at * 1000).toISOString(),
    pullRequests,
    assetCount: row.asset_count || 0,
  };
}

function toAsset(row: AssetRow): PreviewAsset {
  return {
    id: row.id,
    buildId: row.build_id,
    variant: row.variant as PreviewAsset["variant"],
    filename: row.filename,
    size: row.size,
    sha256: row.sha256,
  };
}

async function pullRequestsForBuilds(database: D1Database, ids: string[]): Promise<Map<string, PreviewPullRequest[]>> {
  const result = new Map<string, PreviewPullRequest[]>();
  for (const id of ids) result.set(id, []);
  if (!ids.length) return result;
  const placeholders = ids.map(() => "?").join(",");
  const rows = await database.prepare(
    `SELECT build_id, pr_number, title, url, base_branch FROM preview_build_prs WHERE build_id IN (${placeholders}) ORDER BY pr_number`,
  ).bind(...ids).all<PullRequestRow>();
  for (const row of rows.results) result.get(row.build_id)?.push(toPullRequest(row));
  return result;
}

async function getBuild(
  database: D1Database,
  id: string,
  includeUnavailable = false,
  apiOrigin = "",
): Promise<PreviewBuild | null> {
  const availability = includeUnavailable ? "" : "AND status = 'ready' AND expires_at > ?";
  const statement = database.prepare(`
    SELECT b.*, (SELECT COUNT(*) FROM preview_assets a WHERE a.build_id = b.id) AS asset_count
    FROM preview_builds b WHERE id = ? ${availability}
  `);
  const row = includeUnavailable
    ? await statement.bind(id).first<BuildRow>()
    : await statement.bind(id, Math.floor(Date.now() / 1000)).first<BuildRow>();
  if (!row) return null;
  const [pullRequests, assets, archive] = await Promise.all([
    pullRequestsForBuilds(database, [id]),
    database.prepare("SELECT * FROM preview_assets WHERE build_id = ? ORDER BY variant").bind(id).all<AssetRow>(),
    database.prepare("SELECT * FROM preview_archives WHERE build_id = ?").bind(id).first<ArchiveRow>(),
  ]);
  const storage = archive ? {
    format: "tar.zst" as const,
    filename: archive.filename,
    size: archive.size,
    uncompressedSize: archive.uncompressed_size,
    sha256: archive.sha256,
    archivedAt: new Date(archive.archived_at * 1000).toISOString(),
    downloadUrl: `${apiOrigin}/api/preview-archives/${encodeURIComponent(id)}`,
  } satisfies PreviewArchiveStorage : { format: "individual" as const };
  return { ...toSummary(row, pullRequests.get(id) || []), assets: assets.results.map(toAsset), storage };
}

function parseCursor(value: string | null): Cursor | null {
  if (!value) return null;
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const decoded = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(padded), (character) => character.charCodeAt(0)))) as unknown;
    if (!isRecord(decoded) || !Number.isSafeInteger(decoded.publishedAt) || !isSafeText(decoded.id, 64)) return null;
    return { publishedAt: Number(decoded.publishedAt), id: decoded.id };
  } catch {
    return null;
  }
}

function encodeCursor(cursor: Cursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function listPreviews(request: Request, env: PreviewEnv): Promise<Response> {
  if (!env.PREVIEWS) return invalid("Preview storage is not configured.", 503);
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();
  const kind = (url.searchParams.get("kind") || "all") as PreviewKind;
  const prText = url.searchParams.get("pr") || "";
  const branch = (url.searchParams.get("branch") || "").trim();
  const commit = (url.searchParams.get("commit") || "").trim().toLowerCase();
  const limitText = url.searchParams.get("limit") || String(DEFAULT_LIMIT);
  const cursorText = url.searchParams.get("cursor");
  const limit = Number(limitText);
  const cursor = parseCursor(cursorText);

  if (!["all", "pr", "main"].includes(kind) || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT ||
      q.length > 200 || branch.length > 255 || (prText && (!/^\d+$/.test(prText) || Number(prText) <= 0)) ||
      (commit && !/^[0-9a-f]{4,40}$/.test(commit)) || (cursorText && !cursor)) {
    return invalid("Invalid preview query.");
  }

  const conditions = ["b.status = 'ready'", "b.expires_at > ?"];
  const bindings: Array<string | number> = [Math.floor(Date.now() / 1000)];
  if (kind === "pr") conditions.push("EXISTS (SELECT 1 FROM preview_build_prs kp WHERE kp.build_id = b.id)");
  if (kind === "main") conditions.push("b.event = 'push' AND b.branch = 'main'");
  if (prText) {
    conditions.push("EXISTS (SELECT 1 FROM preview_build_prs fp WHERE fp.build_id = b.id AND fp.pr_number = ?)");
    bindings.push(Number(prText));
  }
  if (branch) {
    conditions.push("b.branch = ? COLLATE NOCASE");
    bindings.push(branch);
  }
  if (commit) {
    conditions.push("b.commit_sha LIKE ?");
    bindings.push(`${commit}%`);
  }
  if (q) {
    conditions.push(`(
      b.branch LIKE ? ESCAPE '\\' OR b.actor LIKE ? ESCAPE '\\' OR b.commit_sha LIKE ? ESCAPE '\\' OR
      EXISTS (SELECT 1 FROM preview_build_prs qp WHERE qp.build_id = b.id AND
        (CAST(qp.pr_number AS TEXT) LIKE ? ESCAPE '\\' OR qp.title LIKE ? ESCAPE '\\'))
    )`);
    const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    bindings.push(pattern, pattern, pattern, pattern, pattern);
  }
  if (cursor) {
    conditions.push("(b.published_at < ? OR (b.published_at = ? AND b.id < ?))");
    bindings.push(cursor.publishedAt, cursor.publishedAt, cursor.id);
  }

  const rows = await env.PREVIEWS.prepare(`
    SELECT b.*, (SELECT COUNT(*) FROM preview_assets a WHERE a.build_id = b.id) AS asset_count
    FROM preview_builds b
    WHERE ${conditions.join(" AND ")}
    ORDER BY b.published_at DESC, b.id DESC
    LIMIT ?
  `).bind(...bindings, limit + 1).all<BuildRow>();
  const page = rows.results.slice(0, limit);
  const pullRequests = await pullRequestsForBuilds(env.PREVIEWS, page.map((row) => row.id));
  const items = page.map((row) => toSummary(row, pullRequests.get(row.id) || []));
  const last = page.at(-1);
  return json({
    items,
    nextCursor: rows.results.length > limit && last
      ? encodeCursor({ publishedAt: last.published_at || last.created_at, id: last.id })
      : null,
  }, {
    headers: { "Cache-Control": "public, max-age=15, s-maxage=30", "Cloudflare-CDN-Cache-Control": "public, max-age=30" },
  });
}

export function parsePreviewUploadForm(form: FormData): { metadata: PreviewUploadMetadata; files: Map<string, File> } {
  const rawMetadata = form.get("metadata");
  if (typeof rawMetadata !== "string") throw new Error("The metadata field is required.");
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawMetadata);
  } catch {
    throw new Error("The metadata field is not valid JSON.");
  }
  const metadata = parsePreviewMetadata(decoded);
  const files = new Map<string, File>();
  for (const asset of metadata.assets) {
    const entry = form.get(`asset:${asset.variant}`);
    if (!entry || typeof entry === "string") throw new Error(`Missing ${asset.filename}.`);
    if (entry.name !== asset.filename || entry.size !== asset.size) throw new Error(`File metadata does not match ${asset.filename}.`);
    files.set(asset.variant, entry);
  }
  return { metadata, files };
}

async function readUpload(request: Request): Promise<{ metadata: PreviewUploadMetadata; files: Map<string, File> }> {
  return parsePreviewUploadForm(await request.formData());
}

async function sendPreviewTask(env: PreviewEnv, task: PreviewTask, delaySeconds?: number): Promise<void> {
  if (!env.PREVIEW_TASKS) return;
  await env.PREVIEW_TASKS.send(task, delaySeconds === undefined ? undefined : { delaySeconds });
}

export async function enqueuePreviewCleanup(env: PreviewEnv, buildId: string): Promise<void> {
  await sendPreviewTask(env, { schemaVersion: 1, type: "cleanup-preview", buildId }, 24 * 60 * 60);
}

export async function enqueuePreviewArchive(env: PreviewEnv, buildId: string): Promise<void> {
  await sendPreviewTask(env, { schemaVersion: 1, type: "archive-preview", buildId });
}

async function authorizeUpload(request: Request, env: PreviewEnv): Promise<GitHubOidcTrust | Response> {
  const trust = githubOidcTrustFromEnv(env);
  if (!trust) return invalid("Preview OIDC trust is not configured.", 503);
  const authorization = request.headers.get("Authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token || !await verifyGitHubOidcToken(token, trust)) return invalid("Unauthorized.", 401);
  return trust;
}

/** Records an upload that is not complete. Returns the build ID, or a response when no upload is necessary. */
async function beginUpload(
  database: D1Database,
  metadata: AnyUploadMetadata,
  storageKey: (asset: PreviewUploadMetadata["assets"][number]) => string | null,
  apiOrigin: string,
): Promise<string | Response> {
  const buildId = `${metadata.runId}:${metadata.runAttempt}`;
  const canonical = canonicalMetadata(metadata);
  const existing = await database.prepare("SELECT * FROM preview_builds WHERE id = ?").bind(buildId).first<BuildRow>();
  if (existing && !describesSameBuild(existing.metadata_json, metadata)) {
    return invalid("This workflow run already has different metadata.", 409);
  }
  if (existing?.status === "ready") return json(await getBuild(database, buildId, false, apiOrigin), { status: 200 });

  const expiresAt = Math.floor(Date.now() / 1000) + RETENTION_SECONDS;
  const statements: D1PreparedStatement[] = [];
  if (existing) {
    if (existing.status === "failed") {
      statements.push(database.prepare("DELETE FROM preview_assets WHERE build_id = ?").bind(buildId));
      statements.push(database.prepare("DELETE FROM preview_build_prs WHERE build_id = ?").bind(buildId));
    }
    statements.push(database.prepare(`
      UPDATE preview_builds SET status = 'uploading', error = NULL, expires_at = ?, metadata_json = ? WHERE id = ?
    `).bind(expiresAt, canonical, buildId));
  } else {
    statements.push(database.prepare(`
      INSERT INTO preview_builds
        (id, run_id, run_attempt, event, status, commit_sha, branch, actor, run_url, repository,
         source_repository, metadata_json, created_at, published_at, expires_at)
      VALUES (?, ?, ?, ?, 'uploading', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
    `).bind(
      buildId, metadata.runId, metadata.runAttempt, metadata.event, metadata.commitSha, metadata.branch,
      metadata.actor, metadata.runUrl, metadata.repository, metadata.sourceRepository, canonical,
      Math.floor(new Date(metadata.createdAt).getTime() / 1000), expiresAt,
    ));
  }
  for (const pullRequest of metadata.pullRequests) {
    statements.push(database.prepare(`
      INSERT INTO preview_build_prs (build_id, pr_number, title, url, base_branch) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (build_id, pr_number) DO UPDATE SET
        title = excluded.title, url = excluded.url, base_branch = excluded.base_branch
    `).bind(buildId, pullRequest.number, pullRequest.title, pullRequest.url, pullRequest.baseBranch));
  }
  for (const asset of metadata.assets) {
    statements.push(database.prepare(`
      INSERT INTO preview_assets (build_id, variant, filename, size, sha256, r2_key) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (build_id, variant) DO UPDATE SET
        filename = excluded.filename, size = excluded.size, sha256 = excluded.sha256, r2_key = excluded.r2_key
    `).bind(buildId, asset.variant, asset.filename, asset.size, asset.sha256, storageKey(asset)));
  }
  await database.batch(statements);
  return buildId;
}

async function startArchiveUpload(request: Request, env: PreviewEnv): Promise<Response> {
  const trust = await authorizeUpload(request, env);
  if (trust instanceof Response) return trust;
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);

  let metadata: PreviewArchiveUploadMetadata;
  try {
    if (Number(request.headers.get("Content-Length")) > MAX_METADATA_SIZE) throw new Error("The preview metadata is too large.");
    metadata = parsePreviewArchiveMetadata(await request.json());
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Invalid preview upload.");
  }
  if (String(metadata.repositoryId) !== trust.repositoryId) {
    return invalid("Preview metadata does not match the authenticated repository.");
  }
  const origin = new URL(request.url).origin;
  const buildId = await beginUpload(env.PREVIEWS, metadata, () => null, origin);
  if (buildId instanceof Response) return buildId;
  return json({
    id: buildId,
    status: "uploading",
    uploadUrl: `${origin}/api/previews/${encodeURIComponent(buildId)}/archive`,
  }, { status: 202 });
}

async function finishArchiveUpload(request: Request, env: PreviewEnv, buildId: string): Promise<Response> {
  const trust = await authorizeUpload(request, env);
  if (trust instanceof Response) return trust;
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);
  const origin = new URL(request.url).origin;
  const build = await env.PREVIEWS.prepare("SELECT * FROM preview_builds WHERE id = ?").bind(buildId).first<BuildRow>();
  if (!build) return invalid("Preview build not found.", 404);
  if (build.status === "ready") return json(await getBuild(env.PREVIEWS, buildId, false, origin), { status: 200 });

  const metadata = JSON.parse(build.metadata_json) as AnyUploadMetadata;
  if (build.status !== "uploading" || metadata.schemaVersion !== 2) {
    return invalid("This preview build does not expect an archive.", 409);
  }
  const { size, sha256 } = metadata.archive;
  if (!request.body || Number(request.headers.get("Content-Length")) !== size) {
    return invalid("The archive size does not match its metadata.");
  }

  const filename = `preview-${metadata.runId}-${metadata.runAttempt}.tar.zst`;
  const key = previewArchiveStorageKey(metadata.runId, metadata.runAttempt, sha256);
  try {
    // Storage rejects the stream when its SHA-256 is wrong. The build stays in "uploading", so the publisher can retry.
    await env.RELEASE_ASSETS.put(key, request.body, {
      sha256: hashBytes(sha256),
      httpMetadata: {
        contentType: "application/zstd",
        contentDisposition: `attachment; filename="${filename}"`,
        cacheControl: "public, max-age=31536000, immutable",
      },
      customMetadata: { buildId, filename, sha256, format: "tar.zst" },
    });
    const now = Math.floor(Date.now() / 1000);
    await env.PREVIEWS.batch([
      // This build never had individual objects, so their cleanup is already complete.
      env.PREVIEWS.prepare(`
        INSERT INTO preview_archives
          (build_id, filename, size, uncompressed_size, sha256, r2_key, archived_at, legacy_delete_after, legacy_deleted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (build_id) DO NOTHING
      `).bind(
        buildId, filename, size, metadata.assets.reduce((sum, asset) => sum + asset.size, 0), sha256, key, now, now, now,
      ),
      env.PREVIEWS.prepare(`
        UPDATE preview_builds SET status = 'ready', published_at = ?, error = NULL WHERE id = ? AND status = 'uploading'
      `).bind(now, buildId),
    ]);
  } catch (error) {
    console.error(`Could not store the archive of preview build ${buildId}`, error);
    return invalid("Preview storage failed.", 502);
  }
  return json(await getBuild(env.PREVIEWS, buildId, false, origin), { status: 201 });
}

async function uploadPreview(request: Request, env: PreviewEnv): Promise<Response> {
  const trust = await authorizeUpload(request, env);
  if (trust instanceof Response) return trust;
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);

  let upload: Awaited<ReturnType<typeof readUpload>>;
  try {
    upload = await readUpload(request);
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Invalid preview upload.");
  }
  const { metadata, files } = upload;
  if (String(metadata.repositoryId) !== trust.repositoryId) {
    return invalid("Preview metadata does not match the authenticated repository.");
  }
  const buildId = await beginUpload(
    env.PREVIEWS,
    metadata,
    (asset) => previewStorageKey(metadata, asset.variant, asset.sha256),
    new URL(request.url).origin,
  );
  if (buildId instanceof Response) return buildId;
  const now = Math.floor(Date.now() / 1000);

  try {
    for (const asset of metadata.assets) {
      const file = files.get(asset.variant);
      if (!file) throw new Error(`Missing ${asset.filename}.`);
      await env.RELEASE_ASSETS.put(previewStorageKey(metadata, asset.variant, asset.sha256), file, {
        sha256: hashBytes(asset.sha256),
        httpMetadata: {
          contentType: "application/octet-stream",
          contentDisposition: `attachment; filename="${asset.filename}"; filename*=UTF-8''${encodeURIComponent(asset.filename)}`,
          cacheControl: "public, max-age=60",
        },
        customMetadata: { buildId, filename: asset.filename, sha256: asset.sha256, variant: asset.variant },
      });
    }
    await env.PREVIEWS.prepare(`
      UPDATE preview_builds SET status = 'ready', published_at = ?, error = NULL WHERE id = ? AND status = 'uploading'
    `).bind(now, buildId).run();
    await enqueuePreviewArchive(env, buildId).catch(() => undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 500) : "Asset upload failed.";
    await env.PREVIEWS.prepare("UPDATE preview_builds SET status = 'failed', error = ? WHERE id = ?")
      .bind(message, buildId).run();
    return invalid("Preview storage failed.", 502);
  }

  return json(await getBuild(env.PREVIEWS, buildId, false, new URL(request.url).origin), { status: 201 });
}

async function servePreviewAsset(env: PreviewEnv, assetId: number): Promise<Response> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);
  if (!publicAssetUrl(env.ASSET_PUBLIC_BASE_URL, "previews/test")) return invalid("Public asset storage is not configured.", 503);
  if (!Number.isSafeInteger(assetId) || assetId <= 0) return invalid("Invalid preview asset.");
  const row = await env.PREVIEWS.prepare(`
    SELECT a.*, ar.build_id AS archive_build_id
    FROM preview_assets a
    JOIN preview_builds b ON b.id = a.build_id
    LEFT JOIN preview_archives ar ON ar.build_id = a.build_id
    WHERE a.id = ? AND b.status = 'ready' AND b.expires_at > ?
  `).bind(assetId, Math.floor(Date.now() / 1000)).first<AssetRow>();
  if (!row) return invalid("Preview asset not found.", 404);
  if (!row.r2_key) return invalid("This preview asset is stored in an archive. Reload the preview build metadata.", 410);
  const cacheControl = row.archive_build_id ? "no-store" : "public, max-age=60, s-maxage=60";
  return assetRedirect(env.ASSET_PUBLIC_BASE_URL, row.r2_key, cacheControl)!;
}

async function servePreviewArchive(env: PreviewEnv, buildId: string): Promise<Response> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);
  if (!publicAssetUrl(env.ASSET_PUBLIC_BASE_URL, "previews/test")) return invalid("Public asset storage is not configured.", 503);
  const row = await env.PREVIEWS.prepare(`
    SELECT ar.* FROM preview_archives ar
    JOIN preview_builds b ON b.id = ar.build_id
    WHERE ar.build_id = ? AND b.status = 'ready' AND b.expires_at > ?
  `).bind(buildId, Math.floor(Date.now() / 1000)).first<ArchiveRow>();
  if (!row) return invalid("Preview archive not found.", 404);
  return assetRedirect(env.ASSET_PUBLIC_BASE_URL, row.r2_key, "public, max-age=60, s-maxage=60")!;
}

async function listPreviewStorage(request: Request, env: PreviewEnv): Promise<Response> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return invalid("Preview storage is not configured.", 503);
  if (!publicAssetUrl(env.ASSET_PUBLIC_BASE_URL, "previews/test")) return invalid("Public asset storage is not configured.", 503);
  const url = new URL(request.url);
  const query = parseStorageListQuery(url);
  const buildId = (url.searchParams.get("buildId") || "").trim();
  if (!query || (buildId && !/^[0-9]+:[0-9]+$/.test(buildId))) return invalid("Invalid storage inventory query.");

  const [runId, runAttempt] = buildId ? buildId.split(":") : [];
  const prefix = buildId ? `previews/${runId}/${runAttempt}/` : "previews/";
  try {
    const listed = await listStorageObjects(env.RELEASE_ASSETS, env.ASSET_PUBLIC_BASE_URL!, prefix, query);
    if (!listed.objects.length) return json({ items: [], nextCursor: listed.nextCursor }, {
      headers: { "Cache-Control": "public, max-age=15, s-maxage=30" },
    });

    // D1 permits 100 bound parameters and a page can have 100 keys, so the queries bind only keys.
    const placeholders = listed.objects.map(() => "?").join(",");
    const keys = listed.objects.map((object) => object.key);
    const [rows, archiveRows] = await Promise.all([env.PREVIEWS.prepare(`
      SELECT
        b.*,
        (SELECT COUNT(*) FROM preview_assets c WHERE c.build_id = b.id) AS asset_count,
        a.id AS asset_id,
        a.build_id AS asset_build_id,
        a.variant AS asset_variant,
        a.filename AS asset_filename,
        a.size AS asset_size,
        a.sha256 AS asset_sha256,
        a.r2_key AS asset_storage_key
      FROM preview_assets a
      JOIN preview_builds b ON b.id = a.build_id
      WHERE a.r2_key IN (${placeholders}) AND b.status = 'ready' AND b.expires_at > unixepoch()
    `).bind(...keys).all<PreviewInventoryRow>(), env.PREVIEWS.prepare(`
      SELECT
        b.*,
        (SELECT COUNT(*) FROM preview_assets c WHERE c.build_id = b.id) AS asset_count,
        ar.build_id AS archive_build_id,
        ar.filename AS archive_filename,
        ar.size AS archive_size,
        ar.uncompressed_size AS archive_uncompressed_size,
        ar.sha256 AS archive_sha256,
        ar.r2_key AS archive_storage_key,
        ar.archived_at AS archive_archived_at,
        ar.legacy_delete_after AS archive_legacy_delete_after,
        ar.legacy_deleted_at AS archive_legacy_deleted_at
      FROM preview_archives ar
      JOIN preview_builds b ON b.id = ar.build_id
      WHERE ar.r2_key IN (${placeholders}) AND b.status = 'ready' AND b.expires_at > unixepoch()
    `).bind(...keys).all<PreviewArchiveInventoryRow>()]);
    const buildIds = [...new Set([
      ...rows.results.map((row) => row.id),
      ...archiveRows.results.map((row) => row.id),
    ])];
    const pullRequests = await pullRequestsForBuilds(env.PREVIEWS, buildIds);
    const assetsByKey = new Map(rows.results.map((row) => [row.asset_storage_key, row]));
    const archivesByKey = new Map(archiveRows.results.map((row) => [row.archive_storage_key, row]));
    const items: unknown[] = [];
    for (const object of listed.objects) {
      const assetRow = assetsByKey.get(object.key);
      if (assetRow) {
        items.push({
          kind: "asset" as const,
          object,
          asset: {
            ...toAsset({
              id: assetRow.asset_id,
              build_id: assetRow.asset_build_id,
              variant: assetRow.asset_variant,
              filename: assetRow.asset_filename,
              size: assetRow.asset_size,
              sha256: assetRow.asset_sha256,
              r2_key: assetRow.asset_storage_key,
            }),
            storageKey: assetRow.asset_storage_key,
          },
          build: {
            ...toSummary(assetRow, pullRequests.get(assetRow.id) || []),
            status: "ready" as const,
          },
        });
        continue;
      }
      const archiveRow = archivesByKey.get(object.key);
      if (!archiveRow) continue;
      items.push({
        kind: "archive" as const,
        object,
        archive: {
          buildId: archiveRow.archive_build_id,
          filename: archiveRow.archive_filename,
          size: archiveRow.archive_size,
          uncompressedSize: archiveRow.archive_uncompressed_size,
          sha256: archiveRow.archive_sha256,
          storageKey: archiveRow.archive_storage_key,
          archivedAt: new Date(archiveRow.archive_archived_at * 1000).toISOString(),
          legacyDeleteAfter: new Date(archiveRow.archive_legacy_delete_after * 1000).toISOString(),
          legacyDeletedAt: archiveRow.archive_legacy_deleted_at === null
            ? null
            : new Date(archiveRow.archive_legacy_deleted_at * 1000).toISOString(),
        },
        build: {
          ...toSummary(archiveRow, pullRequests.get(archiveRow.id) || []),
          status: "ready" as const,
        },
      });
    }
    return json({ items, nextCursor: listed.nextCursor }, {
      headers: { "Cache-Control": "public, max-age=15, s-maxage=30" },
    });
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "Storage inventory is unavailable.", 502);
  }
}

export async function handlePreviewRequest(request: Request, env: PreviewEnv): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname === "/api/previews") {
    if (request.method === "POST") {
      const isJson = request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json");
      return isJson ? startArchiveUpload(request, env) : uploadPreview(request, env);
    }
    if (request.method === "GET") return listPreviews(request, env);
    return invalid("Method not allowed.", 405);
  }
  const uploadMatch = url.pathname.match(/^\/api\/previews\/([0-9]+)(?::|%3A)([0-9]+)\/archive$/i);
  if (uploadMatch) {
    if (request.method !== "PUT") return invalid("Method not allowed.", 405);
    return finishArchiveUpload(request, env, `${uploadMatch[1]}:${uploadMatch[2]}`);
  }
  const encodedBuildMatch = url.pathname.match(/^\/api\/previews\/([^/]+)$/);
  let buildId: string | null = null;
  if (encodedBuildMatch) {
    try {
      const decoded = decodeURIComponent(encodedBuildMatch[1]);
      if (/^[0-9]+:[0-9]+$/.test(decoded)) buildId = decoded;
    } catch {
      // Ignore malformed path encoding and let the general API router return 404.
    }
  }
  if (buildId && request.method === "GET") {
    if (!env.PREVIEWS) return invalid("Preview storage is not configured.", 503);
    const build = await getBuild(env.PREVIEWS, buildId, false, url.origin);
    return build ? json(build, { headers: { "Cache-Control": "public, max-age=15, s-maxage=30" } }) : invalid("Preview build not found.", 404);
  }
  const assetMatch = url.pathname.match(/^\/api\/preview-assets\/(\d+)$/);
  if (assetMatch && request.method === "GET") return servePreviewAsset(env, Number(assetMatch[1]));
  const archiveMatch = url.pathname.match(/^\/api\/preview-archives\/([^/]+)$/);
  if (archiveMatch && request.method === "GET") {
    try {
      const archiveBuildId = decodeURIComponent(archiveMatch[1]);
      if (/^[0-9]+:[0-9]+$/.test(archiveBuildId)) return servePreviewArchive(env, archiveBuildId);
    } catch {
      // The general API router returns 404 for malformed paths.
    }
  }
  if (url.pathname === "/api/storage/previews" && request.method === "GET") return listPreviewStorage(request, env);
  return null;
}

export async function cleanupPreviews(env: PreviewEnv): Promise<void> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return;
  const expired = await env.PREVIEWS.prepare(
    "SELECT id FROM preview_builds WHERE expires_at <= ? ORDER BY expires_at LIMIT 100",
  ).bind(Math.floor(Date.now() / 1000)).all<{ id: string }>();
  if (!expired.results.length) return;
  const ids = expired.results.map((row) => row.id);
  const placeholders = ids.map(() => "?").join(",");
  const assets = await env.PREVIEWS.prepare(
    `SELECT r2_key FROM preview_assets WHERE build_id IN (${placeholders}) AND r2_key IS NOT NULL`,
  ).bind(...ids).all<{ r2_key: string }>();
  const archives = await env.PREVIEWS.prepare(
    `SELECT r2_key FROM preview_archives WHERE build_id IN (${placeholders})`,
  ).bind(...ids).all<{ r2_key: string }>();
  if (assets.results.length) await env.RELEASE_ASSETS.delete(assets.results.map((row) => row.r2_key));
  if (archives.results.length) await env.RELEASE_ASSETS.delete(archives.results.map((row) => row.r2_key));
  await env.PREVIEWS.prepare(`DELETE FROM preview_builds WHERE id IN (${placeholders})`).bind(...ids).run();
}

export async function reconcilePreviewArchives(env: PreviewEnv): Promise<void> {
  if (!env.PREVIEWS || !env.PREVIEW_TASKS) return;
  const now = Math.floor(Date.now() / 1000);
  const missing = await env.PREVIEWS.prepare(`
    SELECT b.id FROM preview_builds b
    LEFT JOIN preview_archives ar ON ar.build_id = b.id
    WHERE b.status = 'ready' AND b.expires_at > ? AND ar.build_id IS NULL
    ORDER BY b.published_at
    LIMIT 100
  `).bind(now).all<{ id: string }>();
  const due = await env.PREVIEWS.prepare(`
    SELECT build_id AS id FROM preview_archives
    WHERE legacy_deleted_at IS NULL AND legacy_delete_after <= ?
    ORDER BY legacy_delete_after
    LIMIT 100
  `).bind(now).all<{ id: string }>();
  const messages = [
    ...missing.results.map((row) => ({
      body: { schemaVersion: 1, type: "archive-preview", buildId: row.id } satisfies PreviewTask,
    })),
    ...due.results.map((row) => ({
      body: { schemaVersion: 1, type: "cleanup-preview", buildId: row.id } satisfies PreviewTask,
    })),
  ];
  for (let index = 0; index < messages.length; index += 100) {
    await env.PREVIEW_TASKS.sendBatch(messages.slice(index, index + 100));
  }
}

/** Removes individual objects that an archive replaced, for deployments without the task queue. */
export async function cleanupDueArchivedPreviews(env: PreviewEnv): Promise<void> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return;
  const due = await env.PREVIEWS.prepare(`
    SELECT build_id AS id FROM preview_archives
    WHERE legacy_deleted_at IS NULL AND legacy_delete_after <= unixepoch()
    ORDER BY legacy_delete_after
    LIMIT ${MAX_DUE_CLEANUPS}
  `).all<{ id: string }>();
  for (const { id } of due.results) await cleanupArchivedPreview(env, id);
}

export async function cleanupArchivedPreview(env: PreviewEnv, buildId: string): Promise<void> {
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) throw new Error("Preview storage is not configured.");
  if (!/^[0-9]+:[0-9]+$/.test(buildId)) throw new Error("Invalid preview build ID.");
  const archive = await env.PREVIEWS.prepare(
    "SELECT * FROM preview_archives WHERE build_id = ?",
  ).bind(buildId).first<ArchiveRow>();
  if (!archive || archive.legacy_deleted_at !== null) return;
  const now = Math.floor(Date.now() / 1000);
  if (archive.legacy_delete_after > now) {
    await sendPreviewTask(env, { schemaVersion: 1, type: "cleanup-preview", buildId }, archive.legacy_delete_after - now);
    return;
  }
  const assets = await env.PREVIEWS.prepare(
    "SELECT r2_key FROM preview_assets WHERE build_id = ? AND r2_key IS NOT NULL",
  ).bind(buildId).all<{ r2_key: string }>();
  if (assets.results.length) await env.RELEASE_ASSETS.delete(assets.results.map((row) => row.r2_key));
  await env.PREVIEWS.batch([
    env.PREVIEWS.prepare("UPDATE preview_assets SET r2_key = NULL WHERE build_id = ?").bind(buildId),
    env.PREVIEWS.prepare(
      "UPDATE preview_archives SET legacy_deleted_at = ? WHERE build_id = ? AND legacy_deleted_at IS NULL",
    ).bind(now, buildId),
  ]);
}

export { previewStorageKey };
