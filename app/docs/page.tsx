import type { Metadata } from "next";
import { socialMetadata } from "../social";
import { ApiDocumentation } from "./swagger";

export const metadata: Metadata = {
  title: "API Docs",
  ...socialMetadata({
    title: "Web Flasher API · RS-Key",
    description: "Browse the OpenAPI endpoints for firmware releases, preview builds and downloads.",
    path: "/docs",
    image: "/og-api.png",
    alt: "RS-Key Flasher API and the RP2350 chip on a USB board.",
  }),
};

export default function DocsPage() {
  return <ApiDocumentation />;
}
