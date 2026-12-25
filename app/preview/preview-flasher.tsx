"use client";

import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { demoUrl } from "../../lib/demo";
import { formatDateTime } from "../../lib/format";
import type {
  PreviewBuild,
  PreviewBuildSummary,
  PreviewKind,
  PreviewListResponse,
} from "../../lib/previews";
import type { FirmwareAsset, PreviewFirmwareAsset } from "../../lib/releases";
import { FirmwareWorkbench } from "../firmware-workbench";
import { NoBuildsDrawing } from "../illustrations/drawings";
import { Button, ExternalLink, Select, TextField } from "../ui/controls";
import { Details } from "../ui/data";
import { Notice } from "../ui/feedback";

const API_BASE = import.meta.env.VITE_FLASHER_API_BASE || "";

interface Filters {
  q: string;
  kind: PreviewKind;
  pr: string;
  branch: string;
}

const EMPTY_FILTERS: Filters = { q: "", kind: "all", pr: "", branch: "" };

const BUILDS_PER_PAGE = 5;
const COMMITS_PER_PAGE = 20;

function queryFor(filters: Filters, limit: number, cursor?: string): URLSearchParams {
  const query = new URLSearchParams();
  if (filters.q) query.set("q", filters.q);
  if (filters.kind !== "all") query.set("kind", filters.kind);
  if (filters.pr) query.set("pr", filters.pr);
  if (filters.branch) query.set("branch", filters.branch);
  query.set("limit", String(limit));
  if (cursor) query.set("cursor", cursor);
  return query;
}

async function fetchList(filters: Filters, limit: number, cursor?: string, commit?: string): Promise<PreviewListResponse> {
  const query = queryFor(filters, limit, cursor);
  if (commit) query.set("commit", commit);
  const response = await fetch(`${API_BASE}/api/previews?${query}`);
  const body = await response.json() as PreviewListResponse | { error?: string };
  if (!response.ok || !("items" in body)) throw new Error("error" in body && body.error ? body.error : "Could not load preview builds.");
  return body;
}

async function fetchBuild(id: string): Promise<PreviewBuild> {
  const response = await fetch(`${API_BASE}/api/previews/${encodeURIComponent(id)}`);
  const body = await response.json() as PreviewBuild | { error?: string };
  if (!response.ok || !("assets" in body)) throw new Error("error" in body && body.error ? body.error : "Could not load the preview build.");
  return body;
}

function buildAssets(build: PreviewBuild | null): PreviewFirmwareAsset[] {
  if (!build) return [];
  return build.assets.map((asset) => ({
    source: "preview",
    id: asset.id,
    buildId: build.id,
    commitSha: build.commitSha,
    name: asset.filename,
    size: asset.size,
    sha256: asset.sha256,
    variant: asset.variant,
    version: build.commitSha.slice(0, 12),
    ...(build.storage.format === "tar.zst" ? { archive: build.storage } : {}),
  }));
}

interface PreviewCatalogProps {
  draft: Filters;
  items: PreviewBuildSummary[];
  nextCursor: string | null;
  selected: PreviewBuild | null;
  commitHistory: PreviewBuildSummary[];
  historyCursor: string | null;
  loading: boolean;
  error: string;
  onDraftChange(value: Filters): void;
  onSearch(event: FormEvent<HTMLFormElement>): void;
  onReset(): void;
  onSelect(item: PreviewBuildSummary): void;
  onCommit(commitSha: string): void;
  onLoadMore(): void;
  onLoadHistory(): void;
}

function BuildDetails({ item }: { item: PreviewBuildSummary }) {
  return (
    <div className="meta">
      {/* The builds load after the first render, so the time zone of the browser cannot change it. */}
      <span>{item.branch} by {item.actor}, {formatDateTime(item.publishedAt)}</span>
      <ExternalLink href={`https://github.com/${item.sourceRepository}/commit/${item.commitSha}`}>{item.commitSha.slice(0, 12)}</ExternalLink>
      <ExternalLink href={item.runUrl}>CI run</ExternalLink>
    </div>
  );
}

export function PreviewCatalog({
  draft,
  items,
  nextCursor,
  selected,
  commitHistory,
  historyCursor,
  loading,
  error,
  onDraftChange,
  onSearch,
  onReset,
  onSelect,
  onCommit,
  onLoadMore,
  onLoadHistory,
}: PreviewCatalogProps) {
  const selectedPr = selected?.pullRequests[0];
  const demo = selected && demoUrl("preview", selected.id, selected.assets.map(({ variant }) => variant));
  return (
    <>
      <form onSubmit={onSearch}>
        <div className="stack">
          <TextField
            label="Search"
            type="search"
            hint="Title of a pull request, branch, author, or commit."
            value={draft.q}
            onChange={(event) => onDraftChange({ ...draft, q: event.target.value })}
          />
          <Details heading="Filters">
            <div className="fields">
              <Select
                label="Build type"
                value={draft.kind}
                options={[
                  { value: "all", label: "All" },
                  { value: "pr", label: "Pull requests" },
                  { value: "main", label: "main" },
                ]}
                onValueChange={(kind) => onDraftChange({ ...draft, kind: kind as PreviewKind })}
              />
              <TextField
                label="PR number"
                inputMode="numeric"
                value={draft.pr}
                onChange={(event) => onDraftChange({ ...draft, pr: event.target.value.replace(/\D/g, "") })}
              />
              <TextField
                label="Branch"
                value={draft.branch}
                onChange={(event) => onDraftChange({ ...draft, branch: event.target.value })}
              />
            </div>
          </Details>
          <div className="actions">
            <Button type="submit" kind="plain" loading={loading}>Search</Button>
            <Button kind="minor" onClick={onReset}>Reset</Button>
          </div>
        </div>
      </form>

      {error && <Notice tone="danger" title="Could not load the preview builds">{error}</Notice>}
      {!error && !loading && !items.length && (
        <div className="empty">
          <NoBuildsDrawing />
          <h3 className="heading small">No builds found</h3>
          <p className="note">Change the search or the filters.</p>
        </div>
      )}
      {loading && !items.length && (
        <div className="stack tight" aria-hidden="true">
          {Array.from({ length: BUILDS_PER_PAGE }, (_, index) => <div key={index} className="skeleton" />)}
        </div>
      )}

      {items.length > 0 && (
        <>
          <h3 className="heading small">Builds</h3>
          <ul className="records" aria-busy={loading}>
            {items.map((item) => {
              const pullRequest = item.pullRequests[0];
              const isSelected = selected?.id === item.id;
              return (
                <li key={item.id} className={isSelected ? "selected" : undefined}>
                  <div>
                    <strong>
                      {pullRequest
                        ? <ExternalLink href={pullRequest.url}>#{pullRequest.number} {pullRequest.title}</ExternalLink>
                        : `Build of ${item.branch}`}
                    </strong>
                    <BuildDetails item={item} />
                  </div>
                  {isSelected ? <span className="badge">Selected</span> : (
                    <Button small kind="plain" aria-label={`Select build ${item.commitSha.slice(0, 12)}`} onClick={() => onSelect(item)}>
                      Select
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {nextCursor && <Button kind="plain" loading={loading} onClick={onLoadMore}>Load more builds</Button>}
        </>
      )}

      {selected && (
        <>
          <Select
            label="Commit"
            hint={selectedPr ? `Builds of pull request #${selectedPr.number}.` : `Builds of ${selected.branch}.`}
            value={selected.commitSha}
            options={commitHistory.map((item) => ({
              value: item.commitSha,
              label: `${item.commitSha.slice(0, 12)}, ${formatDateTime(item.publishedAt)}`,
            }))}
            onValueChange={onCommit}
          />
          {historyCursor && <Button small kind="plain" loading={loading} onClick={onLoadHistory}>Load older commits</Button>}
          {demo && <p className="note"><ExternalLink href={demo}>Test it</ExternalLink></p>}
        </>
      )}
    </>
  );
}

export function PreviewFlasher() {
  const [draft, setDraft] = useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [items, setItems] = useState<PreviewBuildSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<PreviewBuild | null>(null);
  const [commitHistory, setCommitHistory] = useState<PreviewBuildSummary[]>([]);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestEpoch = useRef(0);

  const replaceUrl = useCallback((nextFilters: Filters, commit?: string, selectedBuild?: PreviewBuildSummary) => {
    const query = new URLSearchParams();
    if (nextFilters.q) query.set("q", nextFilters.q);
    if (nextFilters.kind !== "all") query.set("kind", nextFilters.kind);
    const selectedPr = selectedBuild?.pullRequests[0]?.number;
    if (selectedPr) query.set("pr", String(selectedPr));
    else if (nextFilters.pr) query.set("pr", nextFilters.pr);
    if (nextFilters.branch) query.set("branch", nextFilters.branch);
    if (commit) query.set("commit", commit);
    window.history.replaceState(null, "", `/preview${query.size ? `?${query}` : ""}`);
  }, []);

  const loadHistory = useCallback(async (build: PreviewBuildSummary, cursor?: string) => {
    const pullRequest = build.pullRequests[0];
    const streamFilters: Filters = pullRequest
      ? { ...EMPTY_FILTERS, kind: "pr", pr: String(pullRequest.number) }
      : { ...EMPTY_FILTERS, kind: "main", branch: build.branch };
    const page = await fetchList(streamFilters, COMMITS_PER_PAGE, cursor);
    setCommitHistory((current) => {
      const combined = cursor ? [...current, ...page.items] : page.items;
      if (!combined.some((item) => item.id === build.id)) combined.unshift(build);
      return combined.filter((item, index, all) => all.findIndex((candidate) => candidate.id === item.id) === index);
    });
    setHistoryCursor(page.nextCursor);
  }, []);

  const selectBuild = useCallback(async (summary: PreviewBuildSummary, updateUrl = true) => {
    setLoading(true);
    setError("");
    try {
      const build = await fetchBuild(summary.id);
      setSelected(build);
      await loadHistory(build);
      if (updateUrl) replaceUrl(filters, build.commitSha, build);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load the preview build.");
    } finally {
      setLoading(false);
    }
  }, [filters, loadHistory, replaceUrl]);

  const loadBuilds = useCallback(async (nextFilters: Filters, cursor?: string, initialCommit?: string) => {
    const epoch = ++requestEpoch.current;
    setLoading(true);
    setError("");
    try {
      const page = await fetchList(nextFilters, BUILDS_PER_PAGE, cursor, initialCommit);
      if (epoch !== requestEpoch.current) return;
      setItems((current) => cursor ? [...current, ...page.items] : page.items);
      setNextCursor(page.nextCursor);
      if (!cursor && page.items[0]) await selectBuild(page.items[0], false);
      if (!cursor && !page.items.length) {
        setSelected(null);
        setCommitHistory([]);
        setHistoryCursor(null);
      }
    } catch (reason) {
      if (epoch === requestEpoch.current) setError(reason instanceof Error ? reason.message : "Could not load preview builds.");
    } finally {
      if (epoch === requestEpoch.current) setLoading(false);
    }
  }, [selectBuild]);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const initial: Filters = {
      q: query.get("q") || "",
      kind: (["all", "pr", "main"].includes(query.get("kind") || "") ? query.get("kind") : "all") as PreviewKind,
      pr: /^\d+$/.test(query.get("pr") || "") ? query.get("pr") || "" : "",
      branch: query.get("branch") || "",
    };
    const commit = /^[0-9a-f]{4,40}$/i.test(query.get("commit") || "") ? query.get("commit") || undefined : undefined;
    Promise.resolve().then(() => {
      setDraft(initial);
      setFilters(initial);
      void loadBuilds(initial, undefined, commit);
    });
    // The initial URL is read once. Later URL changes are made by this page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // The initial URL is read once. Later changes are made by this page.

  function search(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const normalized = { ...draft, q: draft.q.trim(), branch: draft.branch.trim() };
    setDraft(normalized);
    setFilters(normalized);
    replaceUrl(normalized);
    void loadBuilds(normalized);
  }

  function reset(): void {
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    replaceUrl(EMPTY_FILTERS);
    void loadBuilds(EMPTY_FILTERS);
  }

  function selectCommit(commitSha: string): void {
    const summary = commitHistory.find((item) => item.commitSha === commitSha);
    if (summary) void selectBuild(summary);
  }

  const assets = useMemo<FirmwareAsset[]>(() => buildAssets(selected), [selected]);

  return (
    <FirmwareWorkbench
      page="previews"
      title="Preview builds"
      description="Flash firmware from pull requests and the main branch."
      remoteLabel="Preview build"
      assets={assets}
      remoteTrusted={Boolean(selected && selected.assets.length === 20)}
      notices={[
        <Notice key="preview" tone="warning" title="Preview firmware is not released">
          It can have errors. Read the pull request before you flash it.
        </Notice>,
      ]}
      catalog={(
        <PreviewCatalog
          draft={draft}
          items={items}
          nextCursor={nextCursor}
          selected={selected}
          commitHistory={commitHistory}
          historyCursor={historyCursor}
          loading={loading}
          error={error}
          onDraftChange={setDraft}
          onSearch={search}
          onReset={reset}
          onSelect={(item) => void selectBuild(item)}
          onCommit={selectCommit}
          onLoadMore={() => { if (nextCursor) void loadBuilds(filters, nextCursor); }}
          onLoadHistory={() => { if (selected && historyCursor) void loadHistory(selected, historyCursor); }}
        />
      )}
    />
  );
}
