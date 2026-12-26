import type { Metadata } from "next";
import { PreviewFlasher } from "./preview-flasher";

export const metadata: Metadata = { title: "Preview Builds" };

export default function PreviewPage() {
  return <PreviewFlasher />;
}
