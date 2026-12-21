import fs from "node:fs";
import path from "node:path";
import type { APIRoute } from "astro";
import { loadCatalogue } from "../lib/loader.js";
import type { HubMetadataFile, HubRepoMetadata } from "../lib/types.js";

export const GET: APIRoute = () => {
  const projectRoot = process.cwd();
  const coresDir = path.resolve(projectRoot, "cores");
  const publicHubFile = path.resolve(projectRoot, "public/hub-metadata.json");
  const distHubFile = path.resolve(projectRoot, "dist/hub-metadata.json");

  let hubRepos: Record<string, HubRepoMetadata> = {};
  let hubRefreshedAt: string | null = null;

  const hubMetadataPath = fs.existsSync(publicHubFile)
    ? publicHubFile
    : fs.existsSync(distHubFile)
      ? distHubFile
      : null;

  if (hubMetadataPath !== null) {
    const parsed = JSON.parse(fs.readFileSync(hubMetadataPath, "utf8")) as Partial<HubMetadataFile>;
    if (parsed && typeof parsed.repos === "object" && parsed.repos !== null) {
      hubRepos = parsed.repos;
    }
    if (typeof parsed?.refreshedAt === "string" && parsed.refreshedAt.length > 0) {
      hubRefreshedAt = parsed.refreshedAt;
    }
  }

  const { catalogue, issues } = loadCatalogue(coresDir, hubRepos, hubRefreshedAt);
  if (issues.length > 0) {
    throw new Error(`Cannot emit catalogue.json: ${issues.length} validation issue(s) found.`);
  }

  return new Response(`${JSON.stringify(catalogue, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
