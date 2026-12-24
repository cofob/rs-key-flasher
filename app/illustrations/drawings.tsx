import { useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import type { ProvisioningStepId } from "../../lib/provisioning";
import type { BoardModel } from "./board-model";
import type { Activity } from "./board-renderer";
import { startBootCycle } from "./boot-cycle";
import styles from "./illustrations.module.css";

/**
 * All drawings are decoration. The text next to them has the same information.
 * Each part must stay in the frame during the full animation, because the frame cuts off all that is out of it.
 */
function Drawing({ children, ref }: { children: ReactNode; ref?: Ref<SVGSVGElement> }) {
  return <svg ref={ref} className={styles.drawing} viewBox="0 0 200 120" aria-hidden="true" focusable="false">{children}</svg>;
}

function Sheet({ x, y, label }: { x: number; y: number; label?: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className={styles.paper} d="M6 0h34l20 20v50a6 6 0 0 1-6 6H6a6 6 0 0 1-6-6V6a6 6 0 0 1 6-6Z" />
      <path d="M40 0v14a6 6 0 0 0 6 6h14" />
      {label && <text className={styles.label} x="30" y="44">{label}</text>}
      <path className={styles.quiet} d="M14 56h32M14 65h20" />
    </g>
  );
}

function Chip({ x, y, children }: { x: number; y: number; children?: ReactNode }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path className={styles.quiet} d="M14 0v-8M30 0v-8M46 0v-8M14 60v8M30 60v8M46 60v8M0 14h-8M0 30h-8M0 46h-8M60 14h8M60 30h8M60 46h8" />
      <rect className={styles.paper} width="60" height="60" rx="7" />
      {children}
    </g>
  );
}

function Key({ transform }: { transform: string }) {
  return (
    <g transform={transform}>
      <circle className={styles.tint} r="16" />
      <circle className={styles.paper} r="5" />
      <path d="M16 0h50M50 0v11M62 0v15" />
    </g>
  );
}

function Mark({ x, y, kind }: { x: number; y: number; kind: "success" | "danger" }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <circle className={styles[kind]} r="13" />
      <path className={styles.mark} d={kind === "success" ? "m-6 0 4 5 8-9" : "m-5-5 10 10m0-10-10 10"} />
    </g>
  );
}

function Padlock({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path d="M-9 0v-7a9 9 0 0 1 18 0v7" />
      <rect className={styles.tint} x="-14" width="28" height="21" rx="4" />
      <path d="M0 8v5" />
    </g>
  );
}

/** The Token2 board. The contacts are at the right end, and BOOT is the upper button. */
function Stick() {
  return (
    <>
      <path className={styles.paper} fillRule="evenodd" d="M42 44h84a4 4 0 0 1 4 4v32a4 4 0 0 1-4 4H42a20 20 0 0 1 0-40Zm-4 14a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z" />
      <rect className={styles.solid} x="53" y="49" width="12" height="12" rx="3" />
      <rect className={styles.quiet} x="54.5" y="68.5" width="9" height="9" rx="2" />
      <rect className={styles.quiet} x="72" y="53" width="21" height="21" rx="3" />
      <rect className={styles.tint} x="99" y="51" width="13" height="13" rx="2" />
      <path d="M119 52h6M119 60h6M119 68h6M119 76h6" />
    </>
  );
}

/** The Bitmerse Romu with its contacts up. BOOT is inside the enclosure, under the lower left corner. */
function Romu() {
  return (
    <>
      <path className={styles.paper} fillRule="evenodd" d="M58 40C34 44 34 84 58 88M58 34h60l6 6v48l-6 6H58ZM58 52c-10 3-10 21 0 24Z" />
      <path className={styles.tint} d="M80 41h36v12H80zM80 56h32v7H80zM80 65h32v7H80zM80 75h36v12H80z" strokeWidth="2" />
      <rect className={styles.solid} x="62" y="78" width="12" height="12" rx="3" />
    </>
  );
}

/** The Waveshare display with the home screen of RS-Key. USB is at the bottom, and BOOT is the upper button. */
function Display() {
  return (
    <>
      <path d="M131 15v9" />
      <path className={styles.quiet} d="M131 28v7M131 39v7" />
      <rect className={styles.quiet} x="91" y="78" width="18" height="10" rx="3" />
      <rect className={styles.paper} x="70" y="3" width="58" height="80" rx="6" />
      <g strokeWidth="2">
        <rect className={styles.quiet} x="75" y="8" width="48" height="65" rx="2" />
        <circle cx="85" cy="20" r="5" />
        <path d="m83 20 1.5 2 3-4" />
        <path d="M95 20h20" strokeWidth="4" />
        <rect className={styles.quiet} x="80" y="31" width="38" height="25" rx="2" />
        <path className={styles.quiet} d="M85 37h20M85 43.5h20M85 50h14M75 63h48" />
        <path d="M82 68h2" />
        <path className={styles.quiet} d="M93 68h2M104 68h2M115 68h2" />
      </g>
    </>
  );
}

/** The drawing for browsers without WebGL. */
export function BoardDrawing({ model }: { model: BoardModel }) {
  return (
    <Drawing>
      {model === "display"
        ? <g transform="translate(0 15)"><Display /></g>
        : model === "romu"
          ? <g transform="translate(18 -4)"><Romu /></g>
          : <g transform="translate(24 -4)"><Stick /></g>}
    </Drawing>
  );
}

export function FirmwareDrawing({ verified }: { verified: boolean }) {
  return (
    <Drawing>
      <g className={styles.quiet}>
        <rect x="46" y="34" width="44" height="58" rx="6" transform="rotate(-10 68 63)" />
        <rect x="110" y="34" width="44" height="58" rx="6" transform="rotate(10 132 63)" />
      </g>
      <Sheet x={70} y={20} label="UF2" />
      {verified && <Mark x={132} y={92} kind="success" />}
    </Drawing>
  );
}

interface ConnectDrawingProps {
  model: BoardModel;
  activity: Activity;
}

/** Shows how to start BOOTSEL mode: hold BOOT, connect USB, release BOOT. An operation shows the data on USB. */
export function ConnectDrawing({ model, activity }: ConnectDrawingProps) {
  const idle = activity === "idle";
  const drawing = useRef<SVGSVGElement>(null);
  // React keeps some elements when the board changes, and their animations continue. Start all of them again.
  useLayoutEffect(() => {
    if (idle && drawing.current) startBootCycle(drawing.current);
  }, [idle, model]);
  const data = activity === "busy" ? styles.data : undefined;
  const result = (x: number, y: number) => (activity === "done" || activity === "error")
    && <Mark x={x} y={y} kind={activity === "done" ? "success" : "danger"} />;

  if (model === "display") {
    return (
      <Drawing ref={drawing}>
        <g transform="translate(12 1.5) scale(0.88)">
          <g className={idle ? styles.plugUp : undefined}>
            <path className={data} d={idle ? "M100 118v-8" : "M100 130v-20"} />
            <rect className={styles.tint} x="89" y="96" width="22" height="14" rx="4" />
            <path d="M94 96v-9h12v9" />
          </g>
          <Display />
          {idle && <path className={styles.pressLeft} d="M166 19.5h-27m8-8-8 8 8 8" />}
          {result(130, 72)}
        </g>
      </Drawing>
    );
  }
  return (
    <Drawing ref={drawing}>
      {/* The arrow of Romu is below the board, so the board goes up. */}
      <g transform={model === "romu" ? "translate(0 -10)" : undefined}>
        {/* The finger holds the button while the board goes into the port. */}
        <g className={idle ? `${styles.plug} ${model === "romu" ? styles.far : ""}` : undefined}>
          {model === "romu" ? (
            <g transform="translate(36 0)">
              <Romu />
              {idle && <path className={styles.pressUp} d="M68 118V98m-8 8 8-8 8 8" />}
            </g>
          ) : (
            <g transform="translate(6 0)">
              <Stick />
              {idle && <path className={styles.press} d="M59 14v28m-8-8 8 8 8-8" />}
            </g>
          )}
        </g>
        <rect className={styles.paper} x="124" y="26" width="72" height="76" rx="6" />
        <text className={styles.label} x="160" y={activity === "busy" ? 62 : 69}>USB</text>
        {data && <path className={data} d="M184 79h-48" />}
        {result(124, 28)}
      </g>
    </Drawing>
  );
}

export function KeyDrawing() {
  return (
    <Drawing>
      <Key transform="translate(66 60) scale(1.35)" />
    </Drawing>
  );
}

export function SignedDrawing() {
  return (
    <Drawing>
      <Sheet x={70} y={20} label="UF2" />
      <path className={styles.tint} d="m122 92-5 20 11-6 11 6-5-20" />
      <circle className={styles.tint} cx="128" cy="82" r="15" />
      <path d="m121 82 5 5 9-10" />
    </Drawing>
  );
}

const STEP_DRAWINGS: Record<ProvisioningStepId, () => ReactNode> = {
  key: () => <KeyDrawing />,
  image: () => <SignedDrawing />,
  trust: () => (
    <Drawing>
      <Chip x={104} y={30} />
      <g className={styles.bounce}><Key transform="translate(52 60)" /></g>
    </Drawing>
  ),
  harden: () => (
    <Drawing>
      <Chip x={104} y={30}><path className={styles.quiet} d="M18 30h24" /></Chip>
      <path className={styles.dashed} d="M58 60h34" />
      <rect className={styles.tint} x="22" y="46" width="32" height="28" rx="5" />
      <path d="M22 60H6" />
      <Mark x={76} y={60} kind="danger" />
    </Drawing>
  ),
  enforce: () => (
    <Drawing>
      <Chip x={70} y={30} />
      <path className={styles.tint} d="M100 38c7 5 13 7 20 7v14c0 13-9 20-20 24-11-4-20-11-20-24V45c7 0 13-2 20-7Z" />
      <path d="m91 60 6 7 12-14" />
    </Drawing>
  ),
  reject: () => (
    <Drawing>
      <Chip x={122} y={30} />
      <g className={styles.bounce}><Sheet x={24} y={22} label="UF2" /></g>
      <Mark x={100} y={60} kind="danger" />
    </Drawing>
  ),
  lock: () => <Drawing><Chip x={70} y={30}><Padlock x={30} y={25} /></Chip></Drawing>,
  storage: () => (
    <Drawing>
      <path className={styles.paper} d="M62 32v52c0 7 13 12 30 12s30-5 30-12V32" />
      <ellipse className={styles.tint} cx="92" cy="32" rx="30" ry="11" />
      <path className={styles.quiet} d="M62 50c0 7 13 12 30 12s30-5 30-12M62 67c0 7 13 12 30 12s30-5 30-12" />
      <circle className={styles.gap} cx="130" cy="80" r="24" />
      <Padlock x={130} y={76} />
    </Drawing>
  ),
  rollback: () => (
    <Drawing>
      <path className={styles.quiet} d="M24 98h42V76h42V54h42V32h28" />
      <path d="M88 60 130 34m-13-2 13 2-5 13" />
      <Mark x={46} y={78} kind="danger" />
      <text className={styles.label} x="158" y="22">v2</text>
      <text className={styles.label} x="46" y="56">v1</text>
    </Drawing>
  ),
};

export function StepDrawing({ step }: { step: ProvisioningStepId }) {
  return STEP_DRAWINGS[step]();
}

export function CompleteDrawing() {
  return <Drawing><Chip x={70} y={30} /><Mark x={100} y={60} kind="success" /></Drawing>;
}

export function NoBuildsDrawing() {
  return (
    <Drawing>
      <g className={`${styles.quiet} ${styles.dashed}`}><rect x="58" y="22" width="62" height="76" rx="7" /></g>
      <circle className={styles.paper} cx="118" cy="66" r="20" />
      <path d="m133 81 16 16" />
    </Drawing>
  );
}
