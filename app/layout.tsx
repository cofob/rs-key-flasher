import type { Metadata } from "next";
import "./globals.css";
import { socialMetadata } from "./social";
import { DancingIsaac } from "./dancing-isaac";
import { OldDomainNotice } from "./old-domain-notice";
import { ThemeScript } from "./ui/theme";

const tabTitle = "Web Flasher · RS-Key";

export const metadata: Metadata = {
  // The pages are exported at build time, so the public origin cannot come from the request.
  metadataBase: new URL(process.env.SITE_URL || "https://flash.rskey.dev"),
  title: { default: tabTitle, template: `%s · ${tabTitle}` },
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", type: "image/x-icon", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg?v=2", type: "image/svg+xml", sizes: "any" },
    ],
  },
  ...socialMetadata({
    title: "RS-Key Web Flasher",
    description: "Install RS-Key firmware on an RP2350 device over USB with read-back verification.",
    path: "/",
    image: "/og.png",
    alt: "RS-Key Web Flasher and a Waveshare RP2350-One USB board.",
  }),
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>
        <OldDomainNotice />
        {children}
        <DancingIsaac />
      </body>
    </html>
  );
}
