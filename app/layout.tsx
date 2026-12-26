import type { Metadata } from "next";
import "./globals.css";
import { DancingIsaac } from "./dancing-isaac";
import { OldDomainNotice } from "./old-domain-notice";
import { ThemeScript } from "./ui/theme";

const title = "RS-Key Web Flasher";
const tabTitle = "Web Flasher · RS-Key";
const description = "Install RS-Key firmware on an RP2350 device over USB with read-back verification.";

export const metadata: Metadata = {
  // The pages are exported at build time, so the public origin cannot come from the request.
  metadataBase: new URL(process.env.SITE_URL || "https://flash.rskey.dev"),
  title: { default: tabTitle, template: `%s · ${tabTitle}` },
  description,
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", type: "image/x-icon", sizes: "16x16 32x32 48x48" },
      { url: "/favicon.svg?v=2", type: "image/svg+xml", sizes: "any" },
    ],
  },
  openGraph: { title, description, images: [{ url: "/og.png", width: 1200, height: 630 }] },
  twitter: { card: "summary_large_image", title, description, images: ["/og.png"] },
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
