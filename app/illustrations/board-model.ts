/** Geometry of the 3D boards. One unit is 1 cm. X is the length, Y is up, and Z is the width. */

export type Rgb = readonly [number, number, number];
export type BoardModel = "stick" | "romu" | "display";

/** Parts that the renderer can light or move. */
export const PART = { plain: 0, flash: 1, led: 2, button: 3, screen: 4, shadow: 5 } as const;
type Part = (typeof PART)[keyof typeof PART];

/** Position, normal, color, part, and gloss. */
export const FLOATS_PER_VERTEX = 11;

/** The distance from the camera to the center of the board. */
export const CAMERA_DISTANCE = 14;

type Point = readonly [number, number, number];

export interface BoardMesh {
  vertices: Float32Array;
  /** The distance from the center to the farthest point, without the shadow. */
  radius: number;
  /** The direction in which the BOOT button goes. */
  press: Point;
  /** The turn of the board before the user moves it. */
  yaw: number;
}

interface Slab {
  x: number;
  z: number;
  /** The lower and the upper side. */
  y: readonly [number, number];
  width: number;
  depth: number;
  radius?: number;
  bevel?: number;
  /** The number of parts of a corner. One part makes a flat corner. */
  segments?: number;
  color: Rgb;
  part?: Part;
  gloss?: number;
}

const GOLD: Rgb = [0.85, 0.65, 0.3];
const METAL: Rgb = [0.72, 0.74, 0.78];
const PLASTIC: Rgb = [0.09, 0.1, 0.12];
const CERAMIC: Rgb = [0.62, 0.52, 0.4];
const SOCKET: Rgb = [0.86, 0.84, 0.78];
const FLEX: Rgb = [0.8, 0.45, 0.12];
const CORE: Rgb = [0.78, 0.7, 0.52];
const BLACK_BOARD: Rgb = [0.075, 0.08, 0.09];
const GLASS: Rgb = [0.06, 0.063, 0.075];
const CORNER_SEGMENTS = 6;

/** The letters of the text on the Romu board. Each number is one row, and its bits are the pixels. */
const LETTERS: Record<string, readonly number[]> = {
  R: [30, 17, 17, 30, 20, 18, 17],
  o: [0, 0, 14, 17, 17, 17, 14],
  m: [0, 0, 26, 21, 21, 21, 21],
  u: [0, 0, 17, 17, 17, 19, 13],
  v: [0, 0, 17, 17, 17, 10, 4],
  1: [4, 12, 4, 4, 4, 4, 14],
  ".": [0, 0, 0, 0, 0, 12, 12],
  0: [14, 17, 19, 21, 25, 17, 14],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

type Transform = (point: Point) => Point;
type Radius = readonly [number, number];

class MeshBuilder {
  readonly data: number[] = [];

  private vertex(position: Point, normal: Point, color: Rgb, part: Part, gloss: number): void {
    this.data.push(...position, ...normal, ...color, part, gloss);
  }

  /** Adds a plate with round corners. `transform` can turn it, for example to lay a connector on its side. */
  slab({ x, z, y: [low, high], width, depth, radius = 0.02, bevel = 0.015, segments = CORNER_SEGMENTS, color, part = PART.plain, gloss = 0.25 }: Slab,
    transform: Transform = (point) => point): void {
    const corner = Math.min(radius, width / 2, depth / 2);
    const edge = Math.min(bevel, (high - low) / 2, corner);
    const outline: Array<{ nx: number; nz: number; cx: number; cz: number }> = [];
    for (const [quadrant, sx, sz] of [[0, 1, 1], [1, -1, 1], [2, -1, -1], [3, 1, -1]] as const) {
      for (let step = 0; step <= segments; step++) {
        const angle = (quadrant + step / segments) * Math.PI / 2;
        outline.push({
          nx: Math.cos(angle), nz: Math.sin(angle),
          cx: sx * (width / 2 - corner), cz: sz * (depth / 2 - corner),
        });
      }
    }
    // Moves local coordinates to the place of the part. A normal has no place, so it uses only the transform.
    const put = (px: number, py: number, pz: number): Point => transform([px + x, py, pz + z]);
    const add = (position: Point, normal: Point) => this.vertex(position, transform(normal), color, part, gloss);
    const at = (item: (typeof outline)[number], inset: number, height: number) =>
      put(item.cx + item.nx * (corner - inset), height, item.cz + item.nz * (corner - inset));
    const slope = Math.SQRT1_2;

    outline.forEach((from, index) => {
      const to = outline[(index + 1) % outline.length];
      const band = (insetLow: number, yLow: number, insetHigh: number, yHigh: number, tilt: number, up: number) => {
        const nFrom: Point = [from.nx * tilt, up, from.nz * tilt];
        const nTo: Point = [to.nx * tilt, up, to.nz * tilt];
        const a = at(from, insetLow, yLow), b = at(to, insetLow, yLow), c = at(to, insetHigh, yHigh), d = at(from, insetHigh, yHigh);
        add(a, nFrom); add(b, nTo); add(c, nTo);
        add(a, nFrom); add(c, nTo); add(d, nFrom);
      };
      band(0, low, 0, high - edge, 1, 0);
      band(0, high - edge, edge, high, slope, slope);
      add(put(0, high, 0), [0, 1, 0]); add(at(from, edge, high), [0, 1, 0]); add(at(to, edge, high), [0, 1, 0]);
      add(put(0, low, 0), [0, -1, 0]); add(at(from, 0, low), [0, -1, 0]); add(at(to, 0, low), [0, -1, 0]);
    });
  }

  /** Adds a flat ring with an open hole. A radius has a value for X and a value for Z. */
  ring(x: number, z: number, [low, high]: readonly [number, number], inner: Radius, outer: Radius, color: Rgb, gloss: number): void {
    const segments = 40;
    const add = (position: Point, normal: Point) => this.vertex(position, normal, color, PART.plain, gloss);
    const quad = (points: readonly [Point, Point, Point, Point], normals: readonly [Point, Point]) => {
      const [a, b, c, d] = points, [from, to] = normals;
      add(a, from); add(b, to); add(c, to);
      add(a, from); add(c, to); add(d, from);
    };
    for (let index = 0; index < segments; index++) {
      const [c0, s0, c1, s1] = [index, index + 1].flatMap((step) => {
        const angle = step / segments * Math.PI * 2;
        return [Math.cos(angle), Math.sin(angle)];
      });
      const at = ([rx, rz]: Radius, y: number, cos: number, sin: number): Point => [x + cos * rx, y, z + sin * rz];
      const wall = ([rx, rz]: Radius, side: number, cos: number, sin: number): Point => {
        const length = Math.hypot(cos / rx, sin / rz);
        return [cos / rx / length * side, 0, sin / rz / length * side];
      };
      for (const [y, up] of [[high, 1], [low, -1]]) {
        quad([at(inner, y, c0, s0), at(inner, y, c1, s1), at(outer, y, c1, s1), at(outer, y, c0, s0)], [[0, up, 0], [0, up, 0]]);
      }
      for (const [radius, side] of [[outer, 1], [inner, -1]] as const) {
        quad([at(radius, low, c0, s0), at(radius, low, c1, s1), at(radius, high, c1, s1), at(radius, high, c0, s0)],
          [wall(radius, side, c0, s0), wall(radius, side, c1, s1)]);
      }
    }
  }

  /** Turns all parts, but not the shadow, half a turn around the X axis. The lower side goes to the top. */
  flip(height: number): void {
    const { data } = this;
    for (let index = 0; index < data.length; index += FLOATS_PER_VERTEX) {
      if (data[index + 9] === PART.shadow) continue;
      data[index + 1] = height - data[index + 1];
      for (const offset of [2, 4, 5]) data[index + offset] *= -1;
    }
  }

  /** Prints text on a board. The top of the letters is at the +X side, and the text goes to +Z. */
  text(value: string, x: number, height: number, pixel: number, color: Rgb): void {
    const columns = value.length * 6 - 1;
    [...value].forEach((letter, position) => LETTERS[letter].forEach((bits, row) => {
      for (let column = 0; column < 5; column++) {
        if (!(bits & (16 >> column))) continue;
        this.slab({
          x: x + (3 - row) * pixel, z: (position * 6 + column + 0.5 - columns / 2) * pixel,
          y: [height, height + 0.006], width: pixel, depth: pixel, radius: 0, bevel: 0, segments: 1, color, gloss: 0,
        });
      }
    }));
  }

  /** A lit display. The color holds the position in the picture. The top of the picture is at the +X side. */
  screen(x: number, height: number, length: number, width: number): void {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]] as const) {
      this.vertex([x + (0.5 - v) * length, height, (u - 0.5) * width], [0, 1, 0], [u, v, 0], PART.screen, 0);
    }
  }

  /** A soft shadow. The color holds the position in the quad, from -1 to 1. */
  shadow(width: number, depth: number, height: number): void {
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]] as const) {
      this.vertex([u * width / 2, height, v * depth / 2], [0, 1, 0], [u, v, 0], PART.shadow, 0);
    }
  }

  /** A USB-C socket at the left end of the board. */
  usb(edge: number, top: number): void {
    const center = top + 0.16;
    // The local Y axis becomes the direction out of the board.
    const outwards: Transform = ([px, py, pz]) => [-py, px, pz];
    const socket = (y: readonly [number, number], width: number, depth: number, color: Rgb, gloss: number) =>
      this.slab({ x: center, z: 0, y, width, depth, radius: width / 2, color, gloss }, outwards);
    socket([-edge - 0.62, -edge + 0.12], 0.32, 0.9, METAL, 0.9);
    socket([-edge + 0.115, -edge + 0.125], 0.23, 0.8, [0.03, 0.03, 0.04], 0);
    socket([-edge + 0.12, -edge + 0.135], 0.07, 0.56, PLASTIC, 0.2);
  }
}

/**
 * Builds the Token2 board, a stick that goes directly into a USB-A port. The contacts are at the right end.
 * The left end is round and has a hole. BOOT and MODE are near the hole.
 */
function stickBoard(mesh: MeshBuilder, accent: Rgb): void {
  const top = 0.18, half = 0.61, hole = -1.95, end = 2.56;
  mesh.shadow(6, 2.2, -0.4);
  // The edge shows the light core between the two black sides.
  for (const [y, color, gloss] of [
    [[0, 0.025], BLACK_BOARD, 0.5], [[0.025, top - 0.025], CORE, 0.1], [[top - 0.025, top], BLACK_BOARD, 0.5],
  ] as const) {
    const part = (from: number, to: number, z: number, depth: number, radius: number) =>
      mesh.slab({ x: (from + to) / 2, z, y, width: to - from, depth, radius, bevel: 0, color, gloss });
    mesh.ring(hole, 0, y, [0.22, 0.22], [half, half], color, gloss);
    part(hole + 0.3, end, 0, half * 2, 0.04);
    // These two parts fill the corners between the ring and the straight sides.
    for (const side of [-1, 1]) part(hole, hole + 0.35, side * (half - 0.08), 0.16, 0);
  }
  for (const [z, from] of [[-0.42, 1.3], [-0.14, 1.42], [0.14, 1.42], [0.42, 1.3]]) {
    mesh.slab({ x: (from + 2.46) / 2, z, y: [top, top + 0.012], width: 2.46 - from, depth: 0.2, bevel: 0.004, color: GOLD, gloss: 0.9 });
  }
  for (const z of [-0.36, 0.36]) {
    const boot = z < 0;
    mesh.slab({ x: -1.36, z, y: [top, top + 0.13], width: 0.38, depth: 0.36, radius: 0.03, color: [0.42, 0.43, 0.46], gloss: 0.6 });
    mesh.slab({ x: -1.36, z, y: [top + 0.13, top + 0.22], width: 0.22, depth: 0.22, radius: 0.11, color: boot ? accent : PLASTIC, part: boot ? PART.button : PART.plain, gloss: 0.4 });
    for (const x of [-1.59, -1.13]) mesh.slab({ x, z, y: [top, top + 0.03], width: 0.1, depth: 0.2, radius: 0.01, color: METAL, gloss: 0.9 });
  }
  mesh.slab({ x: -0.95, z: 0, y: [top, top + 0.08], width: 0.22, depth: 0.32, radius: 0.03, color: METAL, gloss: 0.9 });
  mesh.slab({ x: -0.3, z: 0, y: [top, top + 0.1], width: 0.72, depth: 0.72, radius: 0.03, color: PLASTIC, gloss: 0.5 });
  mesh.slab({ x: -0.56, z: 0.26, y: [top + 0.1, top + 0.104], width: 0.07, depth: 0.07, radius: 0.035, bevel: 0.001, color: METAL });
  mesh.slab({ x: 0.68, z: -0.2, y: [top, top + 0.14], width: 0.54, depth: 0.56, radius: 0.03, color: accent, part: PART.flash, gloss: 0.5 });
  mesh.slab({ x: -0.82, z: 0.46, y: [top, top + 0.07], width: 0.2, depth: 0.16, radius: 0.02, color: [0.85, 0.86, 0.82], part: PART.led });
  mesh.slab({ x: 0.62, z: 0.38, y: [top, top + 0.09], width: 0.3, depth: 0.2, radius: 0.02, color: PLASTIC });
  for (const [x, z] of [[-0.55, 0.5], [-0.35, 0.5], [-0.15, 0.5], [0.05, 0.5], [0.25, 0.5], [-0.75, -0.5], [-0.5, -0.5], [-0.25, -0.5], [0, -0.5], [0.22, -0.2], [0.22, 0.05], [0.22, 0.28], [0.95, 0.3], [0.95, 0.46], [1.1, -0.1]]) {
    mesh.slab({ x, z, y: [top, top + 0.05], width: 0.12, depth: 0.07, radius: 0.01, color: CERAMIC });
  }
}

/**
 * Builds the Bitmerse Romu, a small board that goes directly into a USB-A port. The contacts are on the lower side.
 * The flash is inside the RP2354A, so the mark on that chip shows the activity. The scale is larger than for other boards.
 * The board has its contacts up, because the user must hold it in this way to push BOOT through the enclosure.
 */
function romuBoard(mesh: MeshBuilder, accent: Rgb): void {
  const top = 0.3, gloss = 0.5, color = BLACK_BOARD;
  mesh.shadow(6, 5, -0.4);
  mesh.ring(-1.82, 0, [0, top], [0.6, 0.98], [0.84, 1.7], color, gloss);
  mesh.slab({ x: -0.11, z: 0, y: [0, top], width: 3.42, depth: 4.1, radius: 0.06, bevel: 0, color, gloss });
  mesh.slab({ x: 1.29, z: 0, y: [0, top], width: 2.58, depth: 4.1, radius: 0.42, bevel: 0, segments: 1, color, gloss });

  const part = (x: number, z: number, width: number, depth: number, height: number, partColor: Rgb, options: Partial<Slab> = {}) =>
    mesh.slab({ x, z, y: [top, top + height], width, depth, color: partColor, ...options });
  part(0.83, 0.38, 2.62, 2.62, 0.03, METAL, { gloss: 0.9 });
  part(0.83, 0.38, 2.45, 2.45, 0.18, PLASTIC, { gloss: 0.5 });
  mesh.slab({ x: 1.8, z: 1.33, y: [top + 0.18, top + 0.185], width: 0.22, depth: 0.22, radius: 0.11, bevel: 0.001, color: accent, part: PART.flash });
  part(-1.58, -1.5, 0.52, 0.9, 0.1, METAL, { gloss: 0.9 });
  part(-1.58, -1.5, 0.5, 0.66, 0.22, [0.55, 0.56, 0.6], { radius: 0.08, gloss: 0.8 });
  mesh.slab({ x: -1.58, z: -1.5, y: [top + 0.22, top + 0.32], width: 0.3, depth: 0.3, radius: 0.15, color: accent, part: PART.button });
  part(-0.88, -1.5, 0.66, 0.7, 0.18, PLASTIC);
  part(0.12, -1.63, 0.66, 0.6, 0.18, PLASTIC);
  part(1.8, -1.45, 0.8, 0.68, 0.12, GOLD, { radius: 0.05, gloss: 0.9 });
  part(1.8, -1.45, 0.66, 0.54, 0.2, METAL, { radius: 0.05, gloss: 0.8 });
  part(-1.53, 1.43, 0.46, 0.98, 0.12, METAL, { gloss: 0.9 });
  part(-1.53, 1.43, 0.55, 0.72, 0.22, PLASTIC);
  part(-1.55, 0.02, 0.28, 0.85, 0.14, [0.88, 0.88, 0.84], { part: PART.led });
  for (const [x, z] of [[-1.53, -0.87], [0.77, -1.11], [1, -1.83], [2.32, 1.15], [2.32, 0.79]]) {
    part(x, z, 0.24, 0.24, 0.01, GOLD, { radius: 0.12, bevel: 0.002, gloss: 0.9 });
  }
  for (const [x, z] of [
    [-1.12, 1.76], [-0.85, 1.76], [-0.58, 1.76], [-0.78, 1.42], [-0.78, 1.18], [-0.78, 0.2], [-0.78, -0.08], [-0.78, -0.37],
    [-0.9, -0.87], [0.25, 1.91], [0.8, 1.91], [1.3, 1.91], [1.7, 1.91], [-0.42, -1.17], [-0.42, -1.63], [0.05, -1.17], [0.67, -1.7],
    [2.26, 1.5], [2.37, 0.38], [2.37, -0.45], [2.39, -1.05],
  ]) part(x, z, 0.24, 0.16, 0.1, CERAMIC);
  for (const [z, end, depth] of [[-1.11, 2.48, 0.77], [-0.34, 2.15, 0.6], [0.35, 2.15, 0.6], [1.12, 2.48, 0.77]]) {
    mesh.slab({ x: (end - 0.43) / 2, z, y: [-0.012, 0.01], width: end + 0.43, depth, radius: 0.02, bevel: 0.002, color: GOLD, gloss: 0.9 });
  }
  mesh.flip(top);
  mesh.text("Romu v1.0", -1.15, top, 0.06, [0.86, 0.9, 0.92]);
}

/**
 * Builds the Waveshare RP2350-Touch-LCD-2.8. The glass is on top and the parts are on the lower side.
 * USB is in the middle of a short side. The three buttons are on a long side, and BOOT is the farthest from USB.
 */
function displayBoard(mesh: MeshBuilder, accent: Rgb, pcb: Rgb): void {
  const under = -0.04, glassTop = 0.46;
  mesh.shadow(7.8, 5.8, -0.5);
  mesh.slab({ x: 0, z: 0, y: [under, 0.12], width: 6.75, depth: 4.76, radius: 0.22, bevel: 0.02, color: pcb, gloss: 0.4 });
  mesh.slab({ x: 0.1, z: 0, y: [0.12, 0.3], width: 6.3, depth: 4.6, radius: 0.08, color: [0.2, 0.21, 0.23], gloss: 0.3 });
  mesh.slab({ x: 0, z: 0, y: [0.3, glassTop], width: 6.95, depth: 4.85, radius: 0.24, bevel: 0.05, color: GLASS, gloss: 0.9 });
  mesh.screen(0.3, glassTop + 0.004, 5.76, 4.32);

  // A part on the lower side. Its height goes down from the board.
  const below = (x: number, z: number, width: number, depth: number, height: number, color: Rgb, options: Partial<Slab> = {}) =>
    mesh.slab({ x, z, y: [under - height, under], width, depth, color, ...options });
  for (const x of [-2.92, 2.96]) {
    for (const z of [-2, 2]) {
      below(x, z, 0.56, 0.56, 0.32, METAL, { radius: 0.28, gloss: 0.9 });
      below(x, z, 0.3, 0.3, 0.324, [0.05, 0.05, 0.06], { radius: 0.15, gloss: 0 });
    }
  }
  mesh.usb(-3.32, under - 0.32);
  below(2.17, 1.31, 0.72, 0.72, 0.1, PLASTIC, { gloss: 0.5 });
  below(1.1, 1.31, 0.52, 0.56, 0.16, accent, { part: PART.flash, gloss: 0.5 });
  below(-0.28, 0.43, 0.6, 0.56, 0.12, PLASTIC);
  below(-0.3, -0.45, 1, 0.5, 0.14, PLASTIC);
  below(1.58, 0.08, 0.5, 1.25, 0.16, PLASTIC);
  below(0.8, 0.08, 1.1, 0.92, 0.03, FLEX, { gloss: 0.6 });
  below(1.33, -1.15, 0.5, 0.7, 0.16, SOCKET);
  below(-1.72, -1.17, 0.95, 0.8, 0.02, FLEX, { gloss: 0.6 });
  below(-1.8, -1.17, 0.5, 0.5, 0.08, PLASTIC);
  below(-0.38, 1.66, 1.12, 1.1, 0.16, METAL, { gloss: 0.8 });
  for (const [x, z, width, depth] of [
    [-1.79, 1.58, 1.4, 0.4], [-3.06, 1.15, 0.4, 0.7], [-3.06, -1.13, 0.4, 0.7],
    [-0.4, -1.95, 1.05, 0.42], [-1.27, -1.95, 0.46, 0.42], [-2.02, -1.95, 0.76, 0.42],
  ]) below(x, z, width, depth, 0.26, SOCKET);
  below(-2.65, 0.72, 0.18, 0.12, 0.06, [0.75, 0.78, 0.8], { part: PART.led });
  for (const [x, z] of [[2.6, 0.6], [2.4, 0.6], [-1.3, 0.5], [-1.3, 0.2], [-1.6, 0.35], [-1.9, 0.1], [-2.2, 0.4], [-2.2, -0.3], [-1.3, -0.4], [0.9, -1.9], [2.2, -0.3]]) {
    below(x, z, 0.16, 0.09, 0.06, CERAMIC);
  }

  // BOOT, RESET, and BAT_PWR.
  for (const x of [2.2, 1.45, 0.7]) {
    const boot = x === 2.2;
    below(x, 2.22, 0.5, 0.3, 0.2, SOCKET);
    mesh.slab({ x, z: 2.45, y: [under - 0.17, under - 0.03], width: 0.3, depth: 0.24, radius: 0.03, color: boot ? accent : METAL, part: boot ? PART.button : PART.plain });
  }
}

function farthestPoint(data: readonly number[]): number {
  let radius = 0;
  for (let index = 0; index < data.length; index += FLOATS_PER_VERTEX) {
    if (data[index + 9] !== PART.shadow) radius = Math.max(radius, Math.hypot(data[index], data[index + 1], data[index + 2]));
  }
  return radius;
}

/**
 * The focal length that fits the sphere around the board in the frame. The sphere looks the same from each side, so the
 * board is never cut off and its size does not change when the user turns it.
 */
export function fitFocal(radius: number, aspect: number): number {
  return 0.98 * Math.min(aspect, 1) * Math.sqrt(CAMERA_DISTANCE ** 2 - radius ** 2) / radius;
}

const POSES: Record<BoardModel, Pick<BoardMesh, "press" | "yaw">> = {
  stick: { press: [0, -1, 0], yaw: -0.5 },
  romu: { press: [0, 1, 0], yaw: 1.15 },
  display: { press: [0, 0, -1], yaw: 1.05 },
};

export function buildBoard(model: BoardModel, accent: Rgb): BoardMesh {
  const mesh = new MeshBuilder();
  const pcb: Rgb = [accent[0] * 0.45, accent[1] * 0.45, accent[2] * 0.45];
  if (model === "display") displayBoard(mesh, accent, pcb);
  else if (model === "romu") romuBoard(mesh, accent);
  else stickBoard(mesh, accent);
  return {
    vertices: new Float32Array(mesh.data),
    radius: farthestPoint(mesh.data),
    ...POSES[model],
  };
}
