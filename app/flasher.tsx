"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, BlueLine, Button, Inline, Link, Select, Spinner, Stack, StatusIndicator, Switch, Text } from "@cofob2/design-system-react";
import { ExternalLink } from "lucide-react";
import { createReleaseAttestationLoader, RS_KEY_REPOSITORY_URL } from "../lib/release-attestation";
import {
  firmwareAssets,
  releaseManifestFromGitHub,
  resolveReleaseManifest,
  type Release,
  type ReleaseManifest,
} from "../lib/releases";
import { RS_KEY_DOCS } from "./docs-links";
import { FirmwareWorkbench } from "./firmware-workbench";

type AttestationCheck = { status: "pending" | "verified" | "failed"; error?: string };

const API_SOURCE_KEY = "rs-key-flasher-api-source";
const GITHUB_RELEASES_URL = "https://api.github.com/repos/TheMaxMur/RS-Key/releases?per_page=100";

interface ReleaseCatalogProps {
  loading: boolean;
  releases: Release[];
  release?: Release;
  releaseTag: string;
  showPrereleases: boolean;
  attestation?: AttestationCheck;
  onReleaseChange(tag: string): void;
  onPrereleasesChange(value: boolean): void;
}

function ReleaseCheck({ attestation }: { attestation: AttestationCheck }) {
  if (attestation.status === "pending") {
    return (
      <Inline gap="sm" align="center">
        <Spinner size="sm" label="Verifying the release" />
        <Text as="span" size="sm" tone="muted">Verifying the release…</Text>
      </Inline>
    );
  }
  if (attestation.status === "verified") {
    return <StatusIndicator tone="success">Release verified</StatusIndicator>;
  }
  return (
    <Alert tone="danger" title="The release could not be verified">
      {attestation.error || "Do not flash this release."}
    </Alert>
  );
}

function RollbackAdvice({ reason }: { reason?: string }) {
  return (
    <Alert tone="warning" title="This release recommends a higher rollback version">
      <Stack gap="sm">
        {reason && <Text>{reason}</Text>}
        <Text>
          If your device uses anti-rollback, sign this release with the version of the device plus 1. The change is
          permanent. <Link href={RS_KEY_DOCS.antiRollback} external>About anti-rollback</Link>
        </Text>
      </Stack>
    </Alert>
  );
}

export function ReleaseCatalog({
  loading,
  releases,
  release,
  releaseTag,
  showPrereleases,
  attestation,
  onReleaseChange,
  onPrereleasesChange,
}: ReleaseCatalogProps) {
  return (
    <Stack gap="md">
      <Select
        label="Release"
        value={release?.tag || releaseTag}
        disabled={!releases.length}
        onChange={(event) => onReleaseChange(event.target.value)}
      >
        {!releases.length && <option value="">{loading ? "Loading releases…" : "No releases"}</option>}
        {releases.map((item) => (
          <option key={item.tag} value={item.tag}>
            {item.tag}{item.prerelease ? " (prerelease)" : ""}
          </option>
        ))}
      </Select>
      {attestation && <ReleaseCheck attestation={attestation} />}
      <Switch
        label="Show prereleases"
        checked={showPrereleases}
        onCheckedChange={onPrereleasesChange}
      />
      {release && (
        <Button
          variant="secondary"
          fullWidth
          endIcon={ExternalLink}
          href={`${RS_KEY_REPOSITORY_URL}/releases/tag/${encodeURIComponent(release.tag)}`}
          target="_blank"
          rel="noreferrer"
        >
          Release on GitHub
        </Button>
      )}
    </Stack>
  );
}

export function Flasher() {
  const [manifest, setManifest] = useState<ReleaseManifest | null>(null);
  const [releaseError, setReleaseError] = useState("");
  const [releaseTag, setReleaseTag] = useState("");
  const [showPrereleases, setShowPrereleases] = useState(false);
  const [directGitHub, setDirectGitHub] = useState(false);
  const [directFallback, setDirectFallback] = useState(false);
  const [directError, setDirectError] = useState("");
  // The choice of the user, which can differ from the source of the current list. A new object loads the list again.
  const [request, setRequest] = useState<{ preferGitHub: boolean } | null>(null);
  const [attestationChecks, setAttestationChecks] = useState<Record<string, AttestationCheck>>({});

  const verificationTasks = useRef(new Map<Release, Promise<AttestationCheck>>());
  const [loadAttestation] = useState(() => createReleaseAttestationLoader({ Accept: "application/vnd.github+json" }));

  useEffect(() => {
    // The page is exported without the choice, so it is read after the first render.
    void Promise.resolve().then(() => setRequest({ preferGitHub: localStorage.getItem(API_SOURCE_KEY) === "github" }));
  }, []);

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    const directHeaders = { Accept: "application/vnd.github+json" };
    const fetchManifest = async (url: string, direct: boolean): Promise<ReleaseManifest> => {
      const response = await fetch(url, direct ? { headers: directHeaders } : undefined);
      const body = await response.json() as unknown;
      if (direct && (response.status === 403 || response.status === 429)) {
        throw new Error("GitHub limits the number of requests from your network. Try again in an hour.");
      }
      if (!response.ok) {
        const message = typeof body === "object" && body && "message" in body
          ? String(body.message)
          : typeof body === "object" && body && "error" in body ? String(body.error) : "Could not load releases.";
        throw new Error(message);
      }
      return direct ? releaseManifestFromGitHub(body) : body as ReleaseManifest;
    };
    const loadDirect = () => fetchManifest(GITHUB_RELEASES_URL, true);
    resolveReleaseManifest(
      request.preferGitHub,
      () => fetchManifest(`${import.meta.env.VITE_FLASHER_API_BASE || ""}/api/releases`, false),
      loadDirect,
    )
      .then(({ manifest: data, directGitHub: resolvedDirectGitHub, directFallback: usedDirectFallback, directError: reason }) => {
        if (cancelled) return;
        setReleaseError("");
        setDirectError(reason ?? "");
        setAttestationChecks({});
        setDirectGitHub(resolvedDirectGitHub);
        setDirectFallback(usedDirectFallback);
        setManifest(data);
        const stable = data.releases.find((release) => !release.prerelease);
        // A change of the source keeps the selected release.
        setReleaseTag((current) => data.releases.some(({ tag }) => tag === current)
          ? current
          : stable?.tag || data.releases[0]?.tag || "");
      })
      .catch((reason) => {
        if (!cancelled) setReleaseError(reason instanceof Error ? reason.message : "Could not load releases.");
      });
    return () => { cancelled = true; };
  }, [request]);

  const visibleReleases = useMemo(
    () => manifest?.releases.filter((release) => showPrereleases || !release.prerelease) || [],
    [manifest, showPrereleases],
  );
  const release = visibleReleases.find((candidate) => candidate.tag === releaseTag) || visibleReleases[0];

  useEffect(() => {
    if (!manifest) return;
    let cancelled = false;
    const targets = directGitHub ? release ? [release] : [] : manifest.releases;
    let nextIndex = 0;
    async function checkNext(): Promise<void> {
      while (!cancelled && nextIndex < targets.length) {
        const item = targets[nextIndex++];
        let task = verificationTasks.current.get(item);
        if (!task) {
          task = (async (): Promise<AttestationCheck> => {
            try {
              const attestation = directGitHub ? await loadAttestation(item) : item.attestation;
              if (!attestation) throw new Error("The release has no GitHub keyless attestation.");
              const { verifyReleaseAttestationClient } = await import("../lib/release-attestation-client");
              await verifyReleaseAttestationClient(item, attestation);
              return { status: "verified" };
            } catch (reason) {
              return {
                status: "failed",
                error: reason instanceof Error ? reason.message : "The release attestation is invalid.",
              };
            }
          })();
          verificationTasks.current.set(item, task);
        }
        const check = await task;
        if (!cancelled) setAttestationChecks((checks) => ({ ...checks, [item.tag]: check }));
      }
    }
    void Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => checkNext()));
    return () => { cancelled = true; };
  }, [manifest, release, directGitHub, loadAttestation]);

  const assets = useMemo(() => release ? firmwareAssets(release) : [], [release]);
  const releaseAttestation = release
    ? attestationChecks[release.tag] || { status: "pending" as const }
    : undefined;
  const verifiedOfficialReleases = manifest?.releases.filter((item) =>
    attestationChecks[item.tag]?.status === "verified",
  ) || [];
  const officialComparisonReady = Boolean(!directGitHub && manifest?.releases.length && manifest.releases.every((item) =>
    attestationChecks[item.tag]?.status === "verified",
  ));
  const officialComparisonFailed = Boolean(!directGitHub && manifest?.releases.some((item) =>
    attestationChecks[item.tag]?.status === "failed",
  ));

  function load(preferGitHub: boolean): void {
    localStorage.setItem(API_SOURCE_KEY, preferGitHub ? "github" : "proxy");
    setReleaseError("");
    setRequest({ preferGitHub });
  }

  return (
    <FirmwareWorkbench
      page="releases"
      title={<>Flash <BlueLine>RS-Key</BlueLine></>}
      description="Install RS-Key firmware on an RP2350 device over USB."
      remoteLabel="Release"
      guided
      assets={assets}
      remoteTrusted={releaseAttestation?.status === "verified"}
      directGitHub={directGitHub && !directFallback}
      officialReleases={verifiedOfficialReleases}
      officialComparisonReady={officialComparisonReady}
      officialComparisonFailed={officialComparisonFailed}
      notices={[
        releaseError && (
          <Alert key="error" tone="danger" title="Could not load the releases">
            <Stack gap="sm" align="start">
              <Text>{releaseError}</Text>
              <Button size="sm" variant="secondary" onClick={() => load(Boolean(request?.preferGitHub))}>Try again</Button>
            </Stack>
          </Alert>
        ),
        directError && (
          <Alert key="direct" tone="warning" title="The releases come from this site">{directError}</Alert>
        ),
        directFallback && (
          <Alert key="fallback" tone="info" title="The release list comes from GitHub">
            The list on this site was old. Firmware downloads still come from this site.
          </Alert>
        ),
        manifest?.stale && (
          <Alert key="stale" tone="warning" title="The release list can be old">
            GitHub is not available. New releases can be missing.
          </Alert>
        ),
      ]}
      catalog={(
        <ReleaseCatalog
          loading={!releaseError && !manifest}
          releases={visibleReleases}
          release={release}
          releaseTag={releaseTag}
          showPrereleases={showPrereleases}
          attestation={releaseAttestation}
          onReleaseChange={setReleaseTag}
          onPrereleasesChange={setShowPrereleases}
        />
      )}
      signingNotice={release?.antiRollbackEpoch && <RollbackAdvice reason={release.antiRollbackEpoch.reason} />}
      footerControls={(
        <Switch
          size="sm"
          label="Load from GitHub directly"
          checked={request?.preferGitHub ?? false}
          onCheckedChange={load}
        />
      )}
    />
  );
}
