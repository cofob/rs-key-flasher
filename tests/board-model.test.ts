import { describe, expect, it } from "vitest";
import { buildBoard, CAMERA_DISTANCE, fitFocal, FLOATS_PER_VERTEX, PART } from "../app/illustrations/board-model";

describe.each(["stick", "romu", "display"] as const)("3D model %s", (model) => {
  const mesh = buildBoard(model, [0.2, 0.7, 0.9]);
  const { vertices } = mesh;
  const rows = Array.from({ length: vertices.length / FLOATS_PER_VERTEX }, (_, index) =>
    vertices.subarray(index * FLOATS_PER_VERTEX, (index + 1) * FLOATS_PER_VERTEX));

  it("has complete triangles and unit normals", () => {
    expect(vertices.length % (FLOATS_PER_VERTEX * 3)).toBe(0);
    expect(vertices.every(Number.isFinite)).toBe(true);
    expect(rows.every((row) => Math.abs(Math.hypot(row[3], row[4], row[5]) - 1) < 1e-5)).toBe(true);
  });

  it.each([1, 1.8, 3.2])("is large and stays in a frame with the aspect ratio %d at each angle", (aspect) => {
    const points = rows.filter((row) => row[9] !== PART.shadow);
    const focal = fitFocal(mesh.radius, aspect);
    let edge = 0;
    for (let yaw = -Math.PI; yaw < Math.PI; yaw += 0.3) {
      for (let pitch = -1.4; pitch <= 1.46; pitch += 0.26) {
        for (const [x, y, z] of points) {
          const depth = Math.cos(yaw) * z - Math.sin(yaw) * x;
          const distance = CAMERA_DISTANCE - (Math.sin(pitch) * y + Math.cos(pitch) * depth);
          edge = Math.max(edge,
            Math.abs(Math.cos(yaw) * x + Math.sin(yaw) * z) * focal / aspect / distance,
            Math.abs(Math.cos(pitch) * y - Math.sin(pitch) * depth) * focal / distance);
        }
      }
    }
    expect(edge).toBeLessThan(1);
    expect(edge).toBeGreaterThan(0.8);
  });

  it("starts with the shadow and has the parts that show the state", () => {
    const parts = rows.map((row) => row[9]);
    expect(parts.slice(0, 6).every((part) => part === PART.shadow)).toBe(true);
    expect(parts.slice(6)).not.toContain(PART.shadow);
    expect(parts).toContain(PART.led);
    expect(parts).toContain(PART.button);
  });
});
