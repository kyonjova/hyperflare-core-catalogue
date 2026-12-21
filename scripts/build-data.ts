import fs from "node:fs";
import path from "node:path";
import { loadProjectCatalogue } from "../src/lib/loader.js";

const outDir = path.resolve("dist");

let catalogue;
try {
  catalogue = loadProjectCatalogue({ includeHubMetadata: true });
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "catalogue.json"), `${JSON.stringify(catalogue, null, 2)}\n`);
console.log(
  `Wrote dist/catalogue.json with ${catalogue.cores.length} core(s) across ${catalogue.releases.length} release(s).`,
);
