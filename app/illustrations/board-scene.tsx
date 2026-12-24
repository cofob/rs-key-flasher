"use client";

import { useEffect, useRef, useState } from "react";
import type { BoardModel } from "./board-model";
import { createBoardRenderer, type Activity, type BoardRenderer } from "./board-renderer";
import { BoardDrawing } from "./drawings";
import styles from "./illustrations.module.css";

interface BoardSceneProps {
  model: BoardModel;
  activity?: Activity;
}

/** A 3D board that the user can turn. Without WebGL it is a drawing. It is decoration, so screen readers skip it. */
export function BoardScene({ model, activity = "idle" }: BoardSceneProps) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<BoardRenderer | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!host.current || failed) return;
    try {
      const created = createBoardRenderer(host.current, () => setFailed(true));
      renderer.current = created;
      return () => {
        created.dispose();
        renderer.current = null;
      };
    } catch {
      const timer = setTimeout(() => setFailed(true));
      return () => clearTimeout(timer);
    }
  }, [failed]);

  useEffect(() => renderer.current?.setModel(model), [model, failed]);
  useEffect(() => renderer.current?.setActivity(activity), [activity, failed]);

  if (failed) return <BoardDrawing model={model} />;
  return <div ref={host} className={styles.scene} aria-hidden="true" />;
}
