"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { VIEWPORT_QUERIES } from "@cofob2/design-system-css";
import {
  Alert,
  AppShell,
  Button,
  Code,
  Container,
  DescriptionList,
  Disclosure,
  FileUpload,
  Footer,
  FormatBytes,
  Grid,
  Heading,
  Inline,
  Link,
  Navbar,
  Section,
  SegmentedControl,
  Select,
  SkipLink,
  Split,
  Stack,
  Tabs,
  Text,
  ThemeToggle,
  useMediaQuery,
} from "@cofob2/design-system-react";
import { Download, Usb } from "lucide-react";
import { downloadVerifiedAsset, sha256Hex } from "../lib/assets";
import { downloadFile } from "../lib/download";
import { readSecureBootOtpState } from "../lib/otp";
import { flashUf2, hasWebUsb, requestPicobootDevice } from "../lib/picoboot";
import { RS_KEY_RELEASES_URL } from "../lib/release-attestation";
import {
  findOfficialAssetBySha256,
  firmwareProfiles,
  PRODUCT_VARIANTS,
  recommendVariant,
  variantLabel,
  type FirmwareAsset,
  type LocalFirmwareAsset,
  type Release,
} from "../lib/releases";
import { parseUf2 } from "../lib/uf2";
import { BootselSteps } from "./bootsel-steps";
import type { BoardModel } from "./illustrations/board-model";
import type { Activity } from "./illustrations/board-renderer";
import { BoardScene } from "./illustrations/board-scene";
import { ConnectDrawing, FirmwareDrawing, KeyDrawing, SignedDrawing } from "./illustrations/drawings";
import { OperationStatus } from "./operation-status";
import { SecureBootSetup } from "./secure-boot-setup";
import { SignedFirmware } from "./signed-firmware";
import { SigningKey } from "./signing-key";
import { StepCard } from "./step-card";
import { flashReport, useOperation } from "./use-operation";
import { useSecureBoot } from "./use-secure-boot";

const MAX_LOCAL_UF2_SIZE = 32 * 1024 * 1024;

const BOARDS = [
  { value: "2", label: "2 MB flash" },
  { value: "4", label: "4 MB flash" },
  { value: "16", label: "16 MB flash" },
  { value: "display", label: "Waveshare Touch-LCD-2.8" },
];

class SecureBootActive extends Error {}

export interface FirmwareWorkbenchProps {
  page: "releases" | "previews";
  title: ReactNode;
  description: string;
  remoteLabel: string;
  assets: FirmwareAsset[];
  remoteTrusted: boolean;
  /** Asks about the board before it shows the complete list of files. */
  guided?: boolean;
  catalog: ReactNode;
  /** Alerts above the steps. Empty values are ignored. */
  notices?: ReactNode[];
  /** Advice for devices that need signed firmware. */
  signingNotice?: ReactNode;
  directGitHub?: boolean;
  officialReleases?: Release[];
  officialComparisonReady?: boolean;
  officialComparisonFailed?: boolean;
  footerControls?: ReactNode;
}

async function readLocalFirmware(file: File): Promise<{ asset: LocalFirmwareAsset; bytes: Uint8Array }> {
  if (!/\.uf2$/i.test(file.name)) throw new Error("Select a file with the .uf2 extension.");
  if (!file.size) throw new Error("The file is empty.");
  if (file.size > MAX_LOCAL_UF2_SIZE) throw new Error("The file is larger than 32 MiB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  parseUf2(bytes);
  return {
    bytes,
    asset: {
      source: "local",
      id: 0,
      name: file.name,
      size: bytes.length,
      sha256: await sha256Hex(bytes),
      version: "local",
      variant: "custom",
    },
  };
}

export function FirmwareWorkbench({
  page,
  title,
  description,
  remoteLabel,
  assets,
  remoteTrusted,
  guided = false,
  catalog,
  notices = [],
  signingNotice,
  directGitHub = false,
  officialReleases = [],
  officialComparisonReady = false,
  officialComparisonFailed = false,
  footerControls,
}: FirmwareWorkbenchProps) {
  const [source, setSource] = useState("remote");
  const [localFiles, setLocalFiles] = useState<readonly File[]>([]);
  const [local, setLocal] = useState<{ asset: LocalFirmwareAsset; bytes: Uint8Array } | null>(null);
  const [localError, setLocalError] = useState("");
  const [board, setBoard] = useState("4");
  const [profile, setProfile] = useState("default");
  const [fileVariant, setFileVariant] = useState("default");
  const [tab, setTab] = useState("flash");
  const [webUsb, setWebUsb] = useState(true);
  const wideScreen = useMediaQuery(VIEWPORT_QUERIES.md, true);
  const operation = useOperation();
  const { busy } = operation;

  useEffect(() => {
    Promise.resolve().then(() => setWebUsb(hasWebUsb()));
  }, []);

  const profiles = useMemo(() => firmwareProfiles(assets), [assets]);
  // The other profiles exist only for boards with 4 MB.
  const effectiveProfile = board === "4" && profiles.includes(profile) ? profile : "default";
  // The selected board stays in the list when a different release has no firmware for it.
  const boards = [
    ...BOARDS,
    ...PRODUCT_VARIANTS
      .filter((item) => item === board || assets.some((asset) => asset.variant === item))
      .map((item) => ({ value: item, label: variantLabel(item) })),
    { value: "file", label: "Choose the file myself" },
  ];
  const boardVariant = PRODUCT_VARIANTS.includes(board)
    ? board
    : recommendVariant(board === "display", board, effectiveProfile, assets.map((asset) => asset.variant));
  const effectiveFileVariant = assets.some((asset) => asset.variant === fileVariant)
    ? fileVariant
    : assets.find((asset) => asset.variant === "default")?.variant || assets[0]?.variant || "";
  const byBoard = guided && board !== "file";
  const variant = byBoard ? boardVariant : effectiveFileVariant;
  const isLocal = source === "local";
  const asset = isLocal ? local?.asset : assets.find((item) => item.variant === variant);
  const trusted = isLocal || remoteTrusted;
  const officialMatch = local && officialComparisonReady
    ? findOfficialAssetBySha256(officialReleases, local.asset.sha256)
    : undefined;

  const secureBoot = useSecureBoot({ asset, bytes: isLocal ? local?.bytes : undefined, trusted, directGitHub }, operation);

  async function chooseLocalFile(files: readonly File[]): Promise<void> {
    setLocalFiles(files);
    setLocal(null);
    setLocalError("");
    if (!files[0]) return;
    try {
      setLocal(await readLocalFirmware(files[0]));
    } catch (reason) {
      setLocalError(reason instanceof Error ? reason.message : "Could not read the file.");
    }
  }

  const download = () => operation.run("Download", async (report) => {
    if (!asset || !trusted) throw new Error("The selected firmware is not verified.");
    const bytes = await downloadVerifiedAsset(asset, (value) => report("Downloading the firmware…", value * 100), directGitHub);
    downloadFile(asset.name, bytes.slice());
    return "The SHA-256 of the file is correct.";
  });

  const flash = () => operation.run("Flash", async (report) => {
    if (!asset || !trusted) throw new Error("The selected firmware is not verified.");
    report("Select the device in the browser window…");
    const device = await requestPicobootDevice();
    report("Reading the device…");
    const state = await readSecureBootOtpState(device);
    if (state.secureBootEnabled) {
      throw new SecureBootActive("This device has Secure Boot on. It needs firmware that is signed with its key.");
    }
    const bytes = local && isLocal
      ? local.bytes.slice()
      : await downloadVerifiedAsset(asset, (value) => report("Downloading the firmware…", value * 25), directGitHub);
    const image = parseUf2(bytes);
    secureBoot.firmwareReplaced();
    await flashUf2(device, image, flashReport(report, 25));
    return "The firmware was written and verified. The device restarts now.";
  });

  const status = (
    <OperationStatus
      state={operation.state}
      errorAction={(error) => error instanceof SecureBootActive && (
        <Inline>
          <Button size="sm" variant="secondary" onClick={() => {
            operation.clear();
            setTab("signed");
          }}>
            Go to Signed flash
          </Button>
        </Inline>
      )}
    />
  );

  const alerts = [
    ...notices,
    !webUsb ? (
      <Alert key="browser" tone="warning" title="This browser cannot flash a device">
        Use Chrome, Edge, or another Chromium browser on a computer. You can still download and sign firmware here.
      </Alert>
    ) : !wideScreen && (
      <Alert key="screen" tone="info" title="Use a computer to flash a device">You can still download and sign firmware here.</Alert>
    ),
  ].filter(Boolean);

  const details = asset && (
    <Disclosure heading="File details">
      <DescriptionList
        items={[
          { term: "File", description: <Code>{asset.name}</Code> },
          { term: "Size", description: <FormatBytes value={asset.size} /> },
          { term: "SHA-256", description: <Code copyable>{asset.sha256}</Code> },
        ]}
      />
    </Disclosure>
  );

  const activity: Activity = !operation.state ? "idle"
    : busy ? "busy"
      : operation.state.error === undefined ? "done" : "error";
  const shownVariant = isLocal ? "" : variant;
  const model: BoardModel = /display|lcd/i.test(shownVariant) ? "display" : shownVariant === "romu" ? "romu" : "stick";
  const boardScene = <BoardScene model={model} activity={activity} />;
  // The setup has its own step numbers and illustrations.
  const numbered = tab !== "setup";
  const firmwareCard = (
    <StepCard number={numbered ? 1 : undefined} title="Firmware" illustration={numbered && guided && <FirmwareDrawing verified={Boolean(asset) && (isLocal ? Boolean(officialMatch) : remoteTrusted)} />}>
      <SegmentedControl
        label="Firmware source"
        labelHidden
        fullWidth={guided}
        disabled={busy}
        value={source}
        onValueChange={setSource}
        options={[{ value: "remote", label: remoteLabel }, { value: "local", label: "Local file" }]}
      />
      {isLocal ? (
        <>
          <FileUpload
            label="UF2 file"
            hint="The file stays in this browser."
            accept=".uf2"
            disabled={busy}
            files={localFiles}
            error={localError || undefined}
            onFilesChange={(files) => void chooseLocalFile(files)}
          />
          {local && officialMatch && (
            <Alert tone="success" title="Official firmware">
              This file is {officialMatch.asset.name} from release {officialMatch.tag}.
            </Alert>
          )}
          {local && officialComparisonReady && !officialMatch && (
            <Alert tone="warning" title="This file is not from an official release">
              Flash it only if you trust its source. You can also use an{" "}
              <Link href={RS_KEY_RELEASES_URL} external>official release</Link>.
            </Alert>
          )}
          {local && officialComparisonFailed && (
            <Alert tone="warning" title="Could not compare the file with the official releases">
              Flash it only if you trust its source.
            </Alert>
          )}
        </>
      ) : catalog}
    </StepCard>
  );

  const boardCard = (
    <StepCard number={numbered ? 2 : undefined} title={guided ? "Board" : "File"} illustration={numbered && boardScene}>
      {isLocal ? (
        <Text tone="muted">Check that the file is for your board and its flash size.</Text>
      ) : (
        <>
          {guided && (
            <Select
              label="Board"
              hint={/^\d+$/.test(board) ? "The product page of the board shows the flash size." : undefined}
              value={board}
              disabled={busy}
              options={boards}
              onChange={(event) => setBoard(event.target.value)}
            />
          )}
          {!byBoard && (
            <Select
              label="Firmware file"
              value={effectiveFileVariant}
              disabled={!assets.length || busy}
              options={assets.map((item) => ({ value: item.variant, label: variantLabel(item.variant) }))}
              onChange={(event) => setFileVariant(event.target.value)}
            />
          )}
          {byBoard && board === "4" && profiles.length > 1 && (
            <Select
              label="Profile"
              value={effectiveProfile}
              disabled={busy}
              options={profiles.map((item) => ({ value: item, label: variantLabel(item) }))}
              onChange={(event) => setProfile(event.target.value)}
            />
          )}
          {!asset && assets.length > 0 && (
            <Alert tone="warning" title="No firmware for this board">Choose another release or another board.</Alert>
          )}
        </>
      )}
      {details}
    </StepCard>
  );

  const flashCard = (
    <StepCard number={3} title="Flash" illustration={guided && <ConnectDrawing model={model} activity={activity} />}>
      <BootselSteps model={model} />
      <Button fullWidth startIcon={Usb} disabled={!webUsb || !asset || !trusted || busy} onClick={() => void flash()}>
        Connect and flash
      </Button>
      {!isLocal && (
        <Button
          fullWidth
          variant="secondary"
          startIcon={Download}
          disabled={!asset || !trusted || busy}
          onClick={() => void download()}
        >
          Download UF2
        </Button>
      )}
      {status}
    </StepCard>
  );

  // The list of builds needs the full width. The list of releases is one field.
  const chooseFirmware = guided
    ? <Grid columns={2} minColumnWidth="18rem" gap="lg">{firmwareCard}{boardCard}</Grid>
    : <Stack gap="lg">{firmwareCard}{boardCard}</Stack>;

  const tabContent: Record<string, () => ReactNode> = {
    flash: () => guided
      ? <Grid columns={3} minColumnWidth="18rem" gap="lg">{firmwareCard}{boardCard}{flashCard}</Grid>
      : <Split sticky sidePosition="end" sideWidth="22rem" side={<Stack gap="lg">{boardCard}{flashCard}</Stack>}>{firmwareCard}</Split>,
    signed: () => (
      <Stack gap="lg">
        <Text tone="muted">For devices with Secure Boot. Sign the firmware with the key of the device, then flash it.</Text>
        {!isLocal && signingNotice}
        {chooseFirmware}
        <Grid columns={2} minColumnWidth="18rem" gap="lg">
          <StepCard number={3} title="Signing key" illustration={<KeyDrawing />}>
            <SigningKey secureBoot={secureBoot} busy={busy} defaultSource="import" />
          </StepCard>
          <StepCard number={4} title="Sign and flash" illustration={<SignedDrawing />}>
            <SignedFirmware secureBoot={secureBoot} asset={asset} busy={busy} webUsb={webUsb} />
            {status}
          </StepCard>
        </Grid>
      </Stack>
    ),
    setup: () => (
      <SecureBootSetup
        secureBoot={secureBoot}
        asset={asset}
        busy={busy}
        webUsb={webUsb}
        status={status}
        firmware={chooseFirmware}
        board={boardScene}
        model={model}
      />
    ),
  };

  return (
    <AppShell width="wide">
      <SkipLink />
      <Navbar
        brand="RS-Key Flasher"
        links={[
          { label: "Releases", href: "/", current: page === "releases" },
          { label: "Previews", href: "/preview", current: page === "previews" },
          { label: "API", href: "/docs" },
        ]}
        actions={<ThemeToggle />}
      />

      <main id="main-content" tabIndex={-1}>
        <Container>
          <Section spacing="sm">
            <Stack gap="lg">
              <Stack gap="sm">
                <Heading level={1} size="2xl">{title}</Heading>
                <Text tone="muted">{description}</Text>
              </Stack>

              {alerts.length > 0 && <Stack gap="sm">{alerts}</Stack>}

              <Tabs
                label="Action"
                value={tab}
                onValueChange={(next) => {
                  setTab(next);
                  operation.clear();
                }}
                items={[
                  { id: "flash", label: "Flash" },
                  { id: "signed", label: "Signed flash" },
                  { id: "setup", label: "Secure Boot setup" },
                ].map((item) => ({ ...item, content: item.id === tab ? tabContent[item.id]() : null }))}
              />
            </Stack>
          </Section>
        </Container>
      </main>

      <Footer
        brand={null}
        legal={(
          <>
            <Text as="span" size="sm">
              Firmware by <Link href="https://github.com/TheMaxMur/RS-Key" external>RS-Key</Link>. Site by{" "}
              <Link href="https://cofob.dev/" external>cofob</Link>.{" "}
              <Link href="https://github.com/cofob/rs-key-flasher" external>Source code</Link>
            </Text>
            {footerControls}
          </>
        )}
      />
    </AppShell>
  );
}
