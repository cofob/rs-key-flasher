"use client";

import type { ReactNode } from "react";
import { Alert, Progress } from "@cofob2/design-system-react";
import { errorMessage, type OperationState } from "./use-operation";

interface OperationStatusProps {
  state: OperationState | null;
  /** Adds the next action to an error. */
  errorAction?: (error: unknown) => ReactNode;
}

export function OperationStatus({ state, errorAction }: OperationStatusProps) {
  if (!state) return null;
  if (state.busy) {
    return <Progress value={state.progress} max={100} label={state.status} showValue={state.progress !== undefined} />;
  }
  if (state.error !== undefined) {
    return (
      <Alert tone="danger" title={`${state.name} failed`}>
        {errorMessage(state.error)}
        {errorAction?.(state.error)}
      </Alert>
    );
  }
  return <Alert tone="success" title={`${state.name} complete`}>{state.success}</Alert>;
}
