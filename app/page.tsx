import type { Metadata } from "next";
import { Flasher } from "./flasher";

export const metadata: Metadata = {
  description: "Install RS-Key firmware on an RP2350 device over USB.",
};

export default function Home() {
  return <Flasher />;
}
