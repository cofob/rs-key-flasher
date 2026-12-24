"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Download, Usb } from "lucide-react";
import { downloadVerifiedAsset, sha256Hex } from "../lib/assets";
import { downloadFile } from "../lib/download";
import { formatBytes } from "../lib/format";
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
import { Step } from "./step";
import { Button, Choice, ExternalLink, Select } from "./ui/controls";
import { Copyable, Details, Facts } from "./ui/data";
import { Notice } from "./ui/feedback";
import { FileUpload } from "./ui/file-upload";
import { SiteFooter } from "./ui/site-footer";
import { SiteHeader, type Page } from "./ui/site-header";
import { Tabs } from "./ui/tabs";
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
  page: Page;
  title: ReactNode;
  description: string;
  remoteLabel: string;
  assets: FirmwareAsset[];
  remoteTrusted: boolean;
  /** Asks about the board before it shows the complete list of files. */
  guided?: boolean;
  catalog: ReactNode;
  /** Messages above the steps. Empty values are ignored. */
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
  const [localFile, setLocalFile] = useState<File | null>(null);
  const [local, setLocal] = useState<{ asset: LocalFirmwareAsset; bytes: Uint8Array } | null>(null);
  const [localError, setLocalError] = useState("");
  const [board, setBoard] = useState("4");
  const [profile, setProfile] = useState("default");
  const [fileVariant, setFileVariant] = useState("default");
  const [tab, setTab] = useState("flash");
  const [webUsb, setWebUsb] = useState(true);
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

  async function chooseLocalFile(file: File | null): Promise<void> {
    setLocalFile(file);
    setLocal(null);
    setLocalError("");
    if (!file) return;
    try {
      setLocal(await readLocalFirmware(file));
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
        <div className="actions">
          <Button small kind="plain" onClick={() => {
            operation.clear();
            setTab("signed");
          }}>
            Go to Signed flash
          </Button>
        </div>
      )}
    />
  );

  const messages = [
    ...notices,
    webUsb ? (
      <Notice key="screen" tone="info" className="narrow-only" title="Use a computer to flash a device">
        You can still download and sign firmware here.
      </Notice>
    ) : (
      <Notice key="browser" tone="warning" title="This browser cannot flash a device">
        Use Chrome, Edge, or another Chromium browser on a computer. You can still download and sign firmware here.
      </Notice>
    ),
  ];

  const details = asset && (
    <Details heading="File details">
      <Facts
        items={[
          { term: "File", value: <code>{asset.name}</code> },
          { term: "Size", value: formatBytes(asset.size) },
          { term: "SHA-256", value: <Copyable value={asset.sha256} name="SHA-256" /> },
        ]}
      />
    </Details>
  );

  const activity: Activity = !operation.state ? "idle"
    : busy ? "busy"
      : operation.state.error === undefined ? "done" : "error";
  const shownVariant = isLocal ? "" : variant;
  const model: BoardModel = /display|lcd/i.test(shownVariant) ? "display" : shownVariant === "romu" ? "romu" : "stick";
  const boardScene = <BoardScene model={model} activity={activity} />;
  // The setup has its own step numbers and illustrations.
  const numbered = tab !== "setup";
  const firmwareStep = (
    <Step number={numbered ? 1 : undefined} title="Firmware" illustration={numbered && guided && <FirmwareDrawing verified={Boolean(asset) && (isLocal ? Boolean(officialMatch) : remoteTrusted)} />}>
      <Choice
        label="Firmware source"
        wide={guided}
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
            file={localFile}
            error={localError || undefined}
            onFileChange={(file) => void chooseLocalFile(file)}
          />
          {local && officialMatch && (
            <Notice tone="success" title="Official firmware">
              This file is {officialMatch.asset.name} from release {officialMatch.tag}.
            </Notice>
          )}
          {local && officialComparisonReady && !officialMatch && (
            <Notice tone="warning" title="This file is not from an official release">
              Flash it only if you trust its source. You can also use an{" "}
              <ExternalLink href={RS_KEY_RELEASES_URL}>official release</ExternalLink>.
            </Notice>
          )}
          {local && officialComparisonFailed && (
            <Notice tone="warning" title="Could not compare the file with the official releases">
              Flash it only if you trust its source.
            </Notice>
          )}
        </>
      ) : catalog}
    </Step>
  );

  const boardStep = (
    <Step number={numbered ? 2 : undefined} title={guided ? "Board" : "File"} illustration={numbered && boardScene}>
      {isLocal ? (
        <p className="text">Check that the file is for your board and its flash size.</p>
      ) : (
        <>
          {guided && (
            <Select
              label="Board"
              hint={/^\d+$/.test(board) ? "The product page of the board shows the flash size." : undefined}
              value={board}
              disabled={busy}
              options={boards}
              onValueChange={setBoard}
            />
          )}
          {!byBoard && (
            <Select
              label="Firmware file"
              value={effectiveFileVariant}
              disabled={!assets.length || busy}
              options={assets.map((item) => ({ value: item.variant, label: variantLabel(item.variant) }))}
              onValueChange={setFileVariant}
            />
          )}
          {byBoard && board === "4" && profiles.length > 1 && (
            <Select
              label="Profile"
              value={effectiveProfile}
              disabled={busy}
              options={profiles.map((item) => ({ value: item, label: variantLabel(item) }))}
              onValueChange={setProfile}
            />
          )}
          {!asset && assets.length > 0 && (
            <Notice tone="warning" title="No firmware for this board">Choose another release or another board.</Notice>
          )}
        </>
      )}
      {details}
    </Step>
  );

  const flashStep = (
    <Step number={3} title="Flash" illustration={guided && <ConnectDrawing model={model} activity={activity} />}>
      <BootselSteps model={model} />
      <Button wide icon={Usb} disabled={!webUsb || !asset || !trusted || busy} onClick={() => void flash()}>
        Connect and flash
      </Button>
      {!isLocal && (
        <Button wide kind="plain" icon={Download} disabled={!asset || !trusted || busy} onClick={() => void download()}>
          Download UF2
        </Button>
      )}
      {status}
    </Step>
  );

  // The list of builds needs the full width. The list of releases is one field.
  const chooseFirmware = guided
    ? <div className="steps two">{firmwareStep}{boardStep}</div>
    : <div className="stack loose">{firmwareStep}<div className="ruled">{boardStep}</div></div>;

  const tabContent: Record<string, () => ReactNode> = {
    flash: () => guided
      ? <div className="steps">{firmwareStep}{boardStep}{flashStep}</div>
      : <div className="with-side">{firmwareStep}<div><div className="side stack loose">{boardStep}{flashStep}</div></div></div>,
    signed: () => (
      <div className="stack loose">
        <p className="text">For devices with Secure Boot. Sign the firmware with the key of the device, then flash it.</p>
        {!isLocal && signingNotice}
        {chooseFirmware}
        <div className="steps two ruled">
          <Step number={3} title="Signing key" illustration={<KeyDrawing />}>
            <SigningKey secureBoot={secureBoot} busy={busy} defaultSource="import" />
          </Step>
          <Step number={4} title="Sign and flash" illustration={<SignedDrawing />}>
            <SignedFirmware secureBoot={secureBoot} asset={asset} busy={busy} webUsb={webUsb} />
            {status}
          </Step>
        </div>
      </div>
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
    <>
      <SiteHeader page={page} />
      <main id="main-content" tabIndex={-1}>
        <div className="wrap tool">
          <div className="eyebrow">
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4a12 12 0 0 0-2 16M20 4a12 12 0 0 0-2 16" strokeWidth="5" /></svg>
            Web Flasher
          </div>
          <h1 className="headline">{title}</h1>
          <p className="text">{description}</p>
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
            ]}
            notices={<div className="notices">{messages}</div>}
          >
            {tabContent[tab]()}
          </Tabs>
        </div>
      </main>
      <SiteFooter>{footerControls}</SiteFooter>
    </>
  );
}
