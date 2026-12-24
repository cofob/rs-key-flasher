import handler from "vinext/server/app-router-entry";
import { createWorker } from "./app";

// Static Assets serves the exported pages. The build uses this handler to prerender them.
export default createWorker(handler);
