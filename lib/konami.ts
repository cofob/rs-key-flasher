const SEQUENCE = [
  "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowLeft", "ArrowRight", "ArrowLeft", "ArrowRight", "KeyB", "KeyA",
].join();

/** Returns a function that gets the code of each pressed key. It returns true when the last keys are the Konami code. */
export function createKonamiMatcher(): (code: string) => boolean {
  let pressed: string[] = [];
  return (code) => {
    pressed = [...pressed, code].slice(-10);
    return pressed.join() === SEQUENCE;
  };
}
