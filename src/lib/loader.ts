import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { resolveCoreHubMetadata } from "./hub.js";
import { validateCatalogueFiles, type RawCatalogueFileInput } from "./schema.js";
import type {
  CatalogueData,
  HubRepoMetadata,
  NormalizedCore,
  NormalizedRelease,
  ReleaseFile,
  ValidationIssue,
  VariantEntry,
} from "./types.js";
import { coreIdentityKey, parseCoreUrl } from "./url.js";
import { HARDWARE_MAP } from "./vocab.js";

function collectYamlFiles(rootDir: string): { absPath: string; relPath: string }[] {
  const results: { absPath: string; relPath: string }[] = [];
  if (!fs.existsSync(rootDir)) return results;

  function walk(dir: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && !entry.name.startsWith(".")) {
        const rel = path.relative(rootDir, full).split(path.sep).join("/");
        results.push({ absPath: full, relPath: rel });
      }
    }
  }

  walk(rootDir);
  return results;
}

export interface LoadCatalogueResult {
  catalogue: CatalogueData;
  issues: ValidationIssue[];
}

export function loadCatalogue(
  coresDir: string,
  hubMetadataMap: Record<string, HubRepoMetadata> = {},
  hubRefreshedAt: string | null = null,
): LoadCatalogueResult {
  const files = collectYamlFiles(coresDir);
  const parseIssues: ValidationIssue[] = [];
  const inputs: RawCatalogueFileInput[] = [];

  for (const { absPath, relPath } of files) {
    const parts = relPath.split("/");
    const companySlug = parts[0];
    const fileName = parts[1];
    if (parts.length !== 2 || !companySlug || !fileName || !fileName.endsWith(".yml")) {
      parseIssues.push({
        file: relPath,
        field: "path",
        message: `Expected path format "{company}/{release}.yml", got "${relPath}"`,
      });
      continue;
    }

    const releaseId = fileName.slice(0, -4);
    const content = fs.readFileSync(absPath, "utf8");

    try {
      const data: unknown = parse(content, { schema: "core", uniqueKeys: true });
      inputs.push({ file: relPath, companySlug, releaseId, data });
    } catch (err) {
      parseIssues.push({
        file: relPath,
        field: "yaml",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const schemaIssues = validateCatalogueFiles(inputs);
  const allIssues = [...parseIssues, ...schemaIssues];

  const releases: NormalizedRelease[] = [];
  const cores: NormalizedCore[] = [];
  if (allIssues.length === 0) {
    for (const input of inputs) {
      const release = input.data as ReleaseFile;
      const variants: Record<string, VariantEntry> = {};
      if (release.variants) {
        for (const [variantId, variantMeta] of Object.entries(release.variants)) {
          variants[variantId] = { ...variantMeta };
        }
      }

      releases.push({
        releaseId: input.releaseId,
        name: release.name,
        company: release.company,
        companySlug: input.companySlug,
        family: release.family,
        type: release.type,
        baseModel: release.base_model,
        variants,
        filePath: `cores/${input.companySlug}/${input.releaseId}.yml`,
        coreCount: release.cores.length,
      });

      for (const core of release.cores) {
        const parsed = parseCoreUrl(core.url);
        if (!parsed.ok) continue;

        const hw = HARDWARE_MAP[core.hardware];
        const variantId = core.variant ?? "base";
        const variantMeta = variantId === "base" ? undefined : release.variants?.[variantId];
        const sortedTp = [...core.tp].sort((a, b) => a - b);
        const id = coreIdentityKey(
          parsed.host,
          parsed.publisher,
          parsed.repo,
          core.hardware,
          core.build,
        );
        const repoFullName = `${parsed.publisher}/${parsed.repo}`;
        const techniques = core.techniques ?? [];

        const searchParts = [
          release.name,
          variantMeta?.name ?? "",
          release.company,
          release.family,
          parsed.publisher,
          parsed.repo,
          repoFullName,
          hw.id,
          hw.display,
          hw.architecture,
          ...hw.aliases,
          core.quant.method,
          core.quant.details ?? "",
          ...techniques,
          core.notes ?? "",
        ];

        const normalized: NormalizedCore = {
          id,
          repoKey: parsed.repoKey,
          releaseId: input.releaseId,
          releaseName: release.name,
          company: release.company,
          companySlug: input.companySlug,
          family: release.family,
          type: release.type,
          baseModel: release.base_model,
          variantId,
          variantName: variantMeta?.name ?? null,
          variantBaseModel: variantMeta?.base_model ?? null,
          isDerivative: variantId !== "base",
          url: core.url,
          host: parsed.host,
          publisher: parsed.publisher,
          repo: parsed.repo,
          repoFullName,
          explicitRefPath: parsed.explicitRefPath,
          hardware: core.hardware,
          hardwareDisplay: hw.display,
          architecture: hw.architecture,
          hardwareAliases: hw.aliases,
          build: core.build ?? null,
          tp: sortedTp,
          added: core.added,
          quant: core.quant,
          techniques,
          notes: core.notes ?? null,
          searchText: searchParts.filter(Boolean).join(" ").toLowerCase(),
        };

        if (Object.hasOwn(hubMetadataMap, parsed.repoKey)) {
          const hub = hubMetadataMap[parsed.repoKey];
          if (hub) normalized.hub = resolveCoreHubMetadata(hub, parsed.explicitRefPath);
        }

        cores.push(normalized);
      }
    }

    releases.sort(
      (a, b) =>
        a.company.localeCompare(b.company) ||
        a.name.localeCompare(b.name) ||
        a.releaseId.localeCompare(b.releaseId),
    );
  }

  return {
    catalogue: {
      generatedAt: new Date().toISOString(),
      hubRefreshedAt,
      releases,
      cores,
    },
    issues: allIssues,
  };
}
