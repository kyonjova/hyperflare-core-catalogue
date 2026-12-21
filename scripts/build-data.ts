import fs from "node:fs";
import path from "node:path";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubRepoMetadata } from "../src/lib/types.js";

const coresDir = path.resolve("cores");
const outDir = path.resolve("dist");
const publicHubFile = path.resolve("public/hub-metadata.json");
const distHubFile = path.join(outDir, "hub-metadata.json");
const hubFile = fs.existsSync(publicHubFile)
  ? publicHubFile
  : fs.existsSync(distHubFile)
    ? distHubFile
    : null;

let hubMap: Record<string, HubRepoMetadata> = {};
let hubRefreshedAt: string | null = null;

if (hubFile !== null) {
  const parsed = JSON.parse(fs.readFileSync(hubFile, "utf8")) as {
    refreshedAt?: string;
    repos?: Record<string, HubRepoMetadata>;
  };
  hubMap = parsed.repos ?? {};
  hubRefreshedAt = parsed.refreshedAt ?? null;
}

const { catalogue, issues } = loadCatalogue(coresDir, hubMap, hubRefreshedAt);
if (issues.length > 0) {
  for (const issue of issues) {
    console.error(`${issue.file} [${issue.field}]: ${issue.message}`);
  }
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "catalogue.json"), `${JSON.stringify(catalogue, null, 2)}\n`);
console.log(
  `Wrote dist/catalogue.json with ${catalogue.cores.length} core(s) across ${catalogue.releases.length} release(s).`,
);
