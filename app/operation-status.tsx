"use client";

import type { ReactNode } from "react";
import { Notice, Progress } from "./ui/feedback";
import { errorMessage, type OperationState } from "./use-operation";

interface OperationStatusProps {
  state: OperationState | null;
  /** Adds the next action to an error. */
  errorAction?: (error: unknown) => ReactNode;
}

export function OperationStatus({ state, errorAction }: OperationStatusProps) {
  if (!state) return null;
  if (state.busy) return <Progress value={state.progress} label={state.status} />;
  if (state.error !== undefined) {
    return (
      <Notice tone="danger" title={`${state.name} failed`}>
        <p>{errorMessage(state.error)}</p>
        {errorAction?.(state.error)}
      </Notice>
    );
  }
  return <Notice tone="success" title={`${state.name} complete`}>{state.success}</Notice>;
}
