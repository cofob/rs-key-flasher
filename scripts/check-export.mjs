// vinext skips a page that it cannot prerender and still exits with code 0.
import { readFileSync } from "node:fs";

for (const page of ["index.html", "preview.html", "docs.html", "404.html"]) {
  const html = readFileSync(new URL(`../dist/client/${page}`, import.meta.url), "utf8");
  if (!html.includes("</html>")) throw new Error(`The exported page ${page} is not complete.`);
}
console.log("All pages were exported.");
