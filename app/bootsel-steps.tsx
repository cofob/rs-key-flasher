import type { BoardModel } from "./illustrations/board-model";

export function BootselSteps({ model }: { model: BoardModel }) {
  return (
    <ol className="instructions">
      <li>Disconnect the device.</li>
      {model === "romu" ? (
        <>
          <li>Turn the gold contacts up and point them away from you.</li>
          <li>Hold the right corner near you. The BOOT button is under it.</li>
          <li>Connect USB, then release the corner.</li>
        </>
      ) : (
        <>
          <li>Hold its BOOT or BOOTSEL button.</li>
          <li>Connect USB, then release the button.</li>
        </>
      )}
    </ol>
  );
}
