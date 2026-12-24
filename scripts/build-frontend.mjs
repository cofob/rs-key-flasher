// Builds the pages for a deployment that uses the API on a different origin.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const value = process.env.VITE_FLASHER_API_BASE;
if (!value) throw new Error("Set VITE_FLASHER_API_BASE to the API origin, for example https://rskey.fob.wtf.");
const api = new URL(value);
if (value !== api.origin) throw new Error(`VITE_FLASHER_API_BASE must be an origin without a path: ${api.origin}`);

const build = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const specification = new URL("../dist/client/openapi.yml", import.meta.url);
const source = readFileSync(specification, "utf8");
const server = "servers:\n  - url: /\n    description: Current host\n";
if (!source.includes(server)) throw new Error("Could not find the server entry in openapi.yml.");
writeFileSync(specification, source.replace(server, `servers:\n  - url: ${api.origin}\n    description: RS-Key API\n`));
