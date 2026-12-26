// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { Metadata } from "next";

interface SocialPage {
  title: string;
  description: string;
  path: string;
  image: string;
  alt: string;
}

export function socialMetadata({ title, description, path, image, alt }: SocialPage): Metadata {
  const images = [{ url: image, width: 1200, height: 630, type: "image/png", alt }];
  return {
    description,
    openGraph: { siteName: "RS-Key", type: "website", url: path, title, description, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
