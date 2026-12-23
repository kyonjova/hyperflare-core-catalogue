import fs from "node:fs";
import path from "node:path";
import { fetchAllHubMetadata, fetchLiveFallbackFile } from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubBaseModelMetadata, HubRepoMetadata } from "../src/lib/types.js";

const DEFAULT_FALLBACK_URL =
  "https://kyonjova.github.io/hyperflare-core-catalogue/hub-metadata.json";

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main() {
  const coresDir = path.resolve(getArg("--cores") ?? "cores");
  const outFile = path.resolve(getArg("--out") ?? "dist/hub-metadata.json");
  const fallbackUrl =
    getArg("--fallback-url") ?? process.env.HUB_FALLBACK_URL ?? DEFAULT_FALLBACK_URL;
  const skipFallback = process.argv.includes("--no-fallback");
  const skipManifests = process.argv.includes("--no-manifests");

  const { catalogue, issues } = loadCatalogue(coresDir);
  if (issues.length > 0) {
    console.error(`Cannot fetch Hub metadata: ${issues.length} validation error(s) in ${coresDir}`);
    for (const issue of issues) {
      console.error(`  - ${issue.file} [${issue.field}]: ${issue.message}`);
    }
    process.exit(1);
  }

  let fallbackRepos: Record<string, HubRepoMetadata> = {};
  let fallbackBaseModels: Record<string, HubBaseModelMetadata> = {};
  if (!skipFallback && fallbackUrl) {
    const fb = await fetchLiveFallbackFile(fallbackUrl);
    fallbackRepos = fb.repos;
    fallbackBaseModels = fb.baseModels;
    const cachedCount = Object.keys(fallbackRepos).length;
    const cachedBaseCount = Object.keys(fallbackBaseModels).length;
    if (cachedCount > 0 || cachedBaseCount > 0) {
      console.log(
        `Loaded ${cachedCount} fallback repo record(s) and ${cachedBaseCount} base model record(s) from ${fallbackUrl}`,
      );
    }
  }

  const metadata = await fetchAllHubMetadata(catalogue.cores, {
    fallbackRepos,
    fallbackBaseModels,
    releases: catalogue.releases,
    includeManifests: !skipManifests,
  });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(metadata, null, 2)}\n`);

  const counts = { ok: 0, missing: 0, restricted: 0, error: 0 };
  for (const repo of Object.values(metadata.repos)) {
    counts[repo.health] += 1;
  }

  console.log(
    `Wrote ${outFile} for ${Object.keys(metadata.repos).length} repo(s) and ${Object.keys(metadata.baseModels ?? {}).length} base model(s): ` +
      `ok=${counts.ok}, restricted=${counts.restricted}, missing=${counts.missing}, error=${counts.error}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
