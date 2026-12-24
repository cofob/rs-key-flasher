/** The time of one BOOT demonstration in milliseconds. The animations in illustrations.module.css have the same time. */
const DURATION = 5000;

let start = 0;

/** Starts all animations of a drawing together. The 3D board uses the same start. */
export function startBootCycle(drawing: Element): void {
  start = Number(document.timeline.currentTime ?? 0);
  for (const animation of drawing.getAnimations({ subtree: true })) animation.startTime = start;
}

function rise(from: number, to: number, value: number): number {
  const part = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return part * part * (3 - 2 * part);
}

/** How far BOOT is pushed at this time, from 0 to 1. The arrow touches the button at 22% and leaves it at 66%. */
export function bootPress(time: number): number {
  const part = Math.max(0, time - start) % DURATION / DURATION;
  return rise(0.17, 0.22, part) - rise(0.66, 0.71, part);
}
