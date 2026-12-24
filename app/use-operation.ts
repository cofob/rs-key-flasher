"use client";

import { useCallback, useRef, useState } from "react";
import type { FlashProgress, FlashStage } from "../lib/picoboot";

const STAGES: Record<FlashStage, { label: string; from: number; to: number }> = {
  connect: { label: "Connecting…", from: 0, to: 0.05 },
  erase: { label: "Erasing…", from: 0.05, to: 0.25 },
  write: { label: "Writing…", from: 0.25, to: 0.6 },
  verify: { label: "Reading back and verifying…", from: 0.6, to: 0.95 },
  reboot: { label: "Restarting the device…", from: 0.95, to: 1 },
};

/** Shows the status and the progress from 0 to 100. Without progress the length is unknown. */
export type Report = (status: string, progress?: number) => void;

export interface OperationState {
  name: string;
  status: string;
  progress?: number;
  busy: boolean;
  error?: unknown;
  success?: string;
}

export interface OperationRunner {
  state: OperationState | null;
  busy: boolean;
  /**
   * Runs one task at a time. The task starts in the same call, because the browser shows the USB device list only
   * after a user action. The text that the task returns is the result.
   */
  run(name: string, task: (report: Report) => Promise<string>): Promise<boolean>;
  clear(): void;
}

/** Converts the stages of a flash operation to the part of the progress bar after `start`. */
export function flashReport(report: Report, start = 0): FlashProgress {
  return (stage, completed, total) => {
    const { label, from, to } = STAGES[stage];
    const ratio = from + (total ? completed / total : 0) * (to - from);
    report(label, start + ratio * (100 - start));
  };
}

export function errorMessage(reason: unknown): string {
  if (reason instanceof DOMException && reason.name === "NotFoundError") return "No device was selected.";
  return reason instanceof Error && reason.message ? reason.message : "The operation failed.";
}

export function useOperation(): OperationRunner {
  const running = useRef(false);
  const [state, setState] = useState<OperationState | null>(null);

  const run = useCallback(async (name: string, task: (report: Report) => Promise<string>): Promise<boolean> => {
    if (running.current) return false;
    running.current = true;
    let logged = "";
    const report: Report = (status, progress) => {
      const line = `${status}${progress === undefined ? "" : ` ${Math.floor(progress / 10) * 10}%`}`;
      if (line !== logged) console.info(`[RS-Key] ${name}: ${line}`);
      logged = line;
      setState({ name, status, progress, busy: true });
    };
    report("Starting…");
    try {
      const success = await task(report);
      console.info(`[RS-Key] ${name}: completed. ${success}`);
      setState({ name, status: "Complete", busy: false, success });
      return true;
    } catch (error) {
      console.error(`[RS-Key] ${name}: failed. ${errorMessage(error)}`);
      setState({ name, status: "Stopped", busy: false, error });
      return false;
    } finally {
      running.current = false;
    }
  }, []);

  const clear = useCallback(() => {
    if (!running.current) setState(null);
  }, []);

  return { state, busy: state?.busy ?? false, run, clear };
}
