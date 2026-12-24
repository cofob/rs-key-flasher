import { buildBoard, CAMERA_DISTANCE, fitFocal, FLOATS_PER_VERTEX, type BoardMesh, type BoardModel, type Rgb } from "./board-model";
import { bootPress } from "./boot-cycle";

export type Activity = "idle" | "busy" | "done" | "error";

const REST_PITCH = 0.85;
/** The home screen of the firmware, from docs/images/display-home.png in the RS-Key repository. */
const HOME_SCREEN = "/rs-key-home.png";

const VERTEX = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 color;
layout(location=3) in vec2 material;
uniform vec2 turn;
uniform vec2 focal;
uniform vec3 press;
out vec3 vNormal;
out vec3 vView;
out vec3 vColor;
flat out int vPart;
out float vGloss;
vec3 rotate(vec3 p) {
  float cy = cos(turn.x), sy = sin(turn.x), cp = cos(turn.y), sp = sin(turn.y);
  p = vec3(cy * p.x + sy * p.z, p.y, cy * p.z - sy * p.x);
  return vec3(p.x, cp * p.y - sp * p.z, sp * p.y + cp * p.z);
}
void main() {
  vPart = int(material.x + 0.5);
  vec3 p = position;
  if (vPart == 3) p += press * 0.07;
  p = rotate(p);
  p.z -= ${CAMERA_DISTANCE.toFixed(1)};
  vNormal = rotate(normal);
  vView = -p;
  vColor = color;
  vGloss = material.y;
  gl_Position = vec4(p.xy * focal, -p.z - 4.0, -p.z);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec3 vView;
in vec3 vColor;
flat in int vPart;
in float vGloss;
uniform vec4 led;
uniform float glow;
uniform float shade;
uniform sampler2D picture;
out vec4 result;
void main() {
  if (vPart == 5) {
    float strength = smoothstep(1.0, 0.1, length(vColor.xy)) * shade;
    result = vec4(0.0, 0.0, 0.0, strength);
    return;
  }
  vec3 n = normalize(vNormal);
  vec3 view = normalize(vView);
  vec3 light = normalize(vec3(-0.45, 0.9, 0.65));
  float diffuse = max(dot(n, light), 0.0);
  float fill = max(dot(n, normalize(vec3(0.8, 0.2, 0.5))), 0.0);
  float shine = pow(max(dot(n, normalize(light + view)), 0.0), 48.0) * vGloss;
  vec3 color = vColor * (0.38 + 0.62 * diffuse + 0.2 * fill + 0.22 * max(dot(n, view), 0.0)) + vec3(shine * 0.55);
  // Light on the edges separates a black part from a dark page.
  color += vec3(0.5, 0.56, 0.62) * pow(1.0 - max(dot(n, view), 0.0), 2.5) * vGloss * 0.6;
  if (vPart == 1) color += vColor * glow;
  if (vPart == 2) color = mix(color, led.rgb * 1.15, led.a);
  if (vPart == 4) color = mix(texture(picture, vColor.xy).rgb, led.rgb, led.a * 0.25) + vec3(shine * 0.2);
  result = vec4(min(color, 1.0), 1.0);
}`;

/** Reads design tokens as sRGB. The canvas converts each color format that CSS supports. */
function readColors(element: Element): Record<"accent" | "success" | "danger" | "canvas", Rgb> {
  const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  const style = getComputedStyle(element);
  const read = (name: string): Rgb => {
    if (!context) return [0.2, 0.6, 0.8];
    context.fillStyle = style.getPropertyValue(`--cf-color-${name}`).trim();
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  };
  return { accent: read("accent"), success: read("success"), danger: read("danger"), canvas: read("canvas") };
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGL is not available.");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || "The shader failed.");
  return program;
}

export interface BoardRenderer {
  setModel(model: BoardModel): void;
  setActivity(activity: Activity): void;
  dispose(): void;
}

/** Draws a board in `host`. It draws only while the board is visible, and does not move by itself with reduced motion. */
export function createBoardRenderer(host: HTMLElement, onLost: () => void): BoardRenderer {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) throw new Error("WebGL is not available.");
  const program = createProgram(gl);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    turn: uniform("turn"), focal: uniform("focal"), press: uniform("press"),
    led: uniform("led"), glow: uniform("glow"), shade: uniform("shade"),
  };
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  const stride = FLOATS_PER_VERTEX * 4;
  [[3, 0], [3, 12], [3, 24], [2, 36]].forEach(([size, offset], index) => {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset);
  });
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  // The display is dark until the picture is loaded.
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([10, 13, 17, 255]));
  gl.generateMipmap(gl.TEXTURE_2D);
  const sharpen = gl.getExtension("EXT_texture_filter_anisotropic");
  if (sharpen) gl.texParameterf(gl.TEXTURE_2D, sharpen.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const events = new AbortController();
  const { signal } = events;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let colors = readColors(host);
  let model: BoardModel = "stick";
  let activity: Activity = "idle";
  let mesh: BoardMesh | null = null;
  let visible = false;
  let frame = 0;
  let drag: { id: number; x: number; y: number } | null = null;
  const turned = { yaw: 0, pitch: 0 };

  function draw(time: number): void {
    frame = 0;
    if (!gl || !mesh || !canvas.width || !canvas.height) return;
    const seconds = reducedMotion.matches ? 0 : time / 1000;
    const aspect = canvas.width / canvas.height;
    const yaw = mesh.yaw + Math.sin(seconds * 0.6) * 0.22 + turned.yaw;
    const pitch = REST_PITCH + turned.pitch;
    const focal = fitFocal(mesh.radius, aspect);
    const pulse = reducedMotion.matches ? 0.5 : 0.5 + 0.5 * Math.sin(seconds * 7);
    // The button goes down together with the arrow in the drawing of the connection.
    const press = activity === "idle" && !reducedMotion.matches ? bootPress(seconds * 1000) : 0;
    const ledColor = activity === "done" ? colors.success : activity === "error" ? colors.danger : colors.accent;
    const dark = colors.canvas[0] + colors.canvas[1] + colors.canvas[2] < 1.5;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(uniforms.turn, yaw, pitch);
    gl.uniform2f(uniforms.focal, focal / aspect, focal);
    gl.uniform3f(uniforms.press, mesh.press[0] * press, mesh.press[1] * press, mesh.press[2] * press);
    gl.uniform4f(uniforms.led, ...ledColor, activity === "idle" ? 0 : activity === "busy" ? pulse : 1);
    gl.uniform1f(uniforms.glow, activity === "busy" ? 0.7 * pulse : 0.12);
    // From below, the shadow would cover the board.
    gl.uniform1f(uniforms.shade, (dark ? 0.6 : 0.22) * Math.max(0, Math.min(1, pitch * 5)));
    // The shadow is the first quad. It must not hide the board.
    gl.depthMask(false);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.depthMask(true);
    gl.drawArrays(gl.TRIANGLES, 6, mesh.vertices.length / FLOATS_PER_VERTEX - 6);
    if (!reducedMotion.matches) request();
  }

  function request(): void {
    if (visible && !frame) frame = requestAnimationFrame(draw);
  }

  function rebuild(): void {
    colors = readColors(host);
    mesh = buildBoard(model, colors.accent);
    gl?.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);
    request();
  }

  let picture: HTMLImageElement | null = null;
  function loadPicture(): void {
    if (picture) return;
    picture = new Image();
    picture.onload = () => {
      if (!gl || !picture || signal.aborted) return;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
      gl.generateMipmap(gl.TEXTURE_2D);
      request();
    };
    picture.src = HOME_SCREEN;
  }

  const resize = new ResizeObserver(() => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(canvas.clientWidth * ratio);
    canvas.height = Math.round(canvas.clientHeight * ratio);
    request();
  });
  const intersection = new IntersectionObserver((entries) => {
    visible = entries.at(-1)?.isIntersecting ?? false;
    request();
  }, { rootMargin: "200px" });
  const theme = new MutationObserver(rebuild);

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  }, { signal });
  canvas.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    turned.yaw += (event.clientX - drag.x) * 0.012;
    turned.pitch = Math.max(-2.2, Math.min(0.6, turned.pitch + (event.clientY - drag.y) * 0.01));
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    request();
  }, { signal });
  const release = () => { drag = null; };
  canvas.addEventListener("pointerup", release, { signal });
  canvas.addEventListener("pointercancel", release, { signal });
  canvas.addEventListener("webglcontextlost", onLost, { signal });
  reducedMotion.addEventListener("change", request, { signal });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", rebuild, { signal });

  host.appendChild(canvas);
  rebuild();
  resize.observe(canvas);
  intersection.observe(host);
  theme.observe(document.documentElement, { attributes: true });

  return {
    setModel(next) {
      if (next === model) return;
      model = next;
      turned.yaw = 0;
      turned.pitch = 0;
      if (model === "display") loadPicture();
      rebuild();
    },
    setActivity(next) {
      activity = next;
      request();
    },
    dispose() {
      events.abort();
      resize.disconnect();
      intersection.disconnect();
      theme.disconnect();
      cancelAnimationFrame(frame);
      visible = false;
      canvas.remove();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
