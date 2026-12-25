export const DEMO_URL = "https://demo.rskey.dev/";

const DISPLAY_VARIANTS = ["display", "board-waveshare-touch-lcd"];

/** Opens the demo with this build on its display. A build without a display image gives null. */
export function demoUrl(source: "release" | "preview", id: string, variants: readonly string[]): string | null {
  if (!variants.some((variant) => DISPLAY_VARIANTS.includes(variant))) return null;
  const url = new URL(DEMO_URL);
  url.searchParams.set(source, id);
  return url.href;
}
