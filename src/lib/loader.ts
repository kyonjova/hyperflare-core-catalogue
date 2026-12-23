import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { getCoreCapabilities } from "./filter.js";
import { formatHostLabel, formatLicenseLabel } from "./format.js";
import { resolveCoreHubMetadata } from "./hub.js";
import { validateCatalogueFiles, type RawCatalogueFileInput } from "./schema.js";
import type {
  CatalogueData,
  CoreMetrics,
  HubBaseModelMetadata,
  HubMetadataFile,
  HubRepoMetadata,
  NormalizedCore,
  NormalizedRelease,
  ReleaseFile,
  ValidationIssue,
  VariantEntry,
} from "./types.js";
import { coreIdentityKey, parseBaseModelUrl, parseCoreUrl, resolveSiteBaseUrl } from "./url.js";
import {
  COMPONENT_SCOPE_LABELS,
  HARDWARE_MAP,
  PRECISION_LABELS,
  RELEASE_TYPE_LABELS,
} from "./vocab.js";

export { resolveSiteBaseUrl };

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

function cloneCoreMetrics(metrics: CoreMetrics | undefined): CoreMetrics | undefined {
  if (!metrics) return undefined;
  const cloned: CoreMetrics = {};
  if (metrics.decode_c1_tps !== undefined) cloned.decode_c1_tps = metrics.decode_c1_tps;
  if (metrics.decode_peak_tps !== undefined) cloned.decode_peak_tps = metrics.decode_peak_tps;
  if (metrics.decode_peak_concurrency !== undefined) {
    cloned.decode_peak_concurrency = metrics.decode_peak_concurrency;
  }
  if (metrics.prefill_tps !== undefined) cloned.prefill_tps = metrics.prefill_tps;
  if (metrics.kld !== undefined) cloned.kld = metrics.kld;
  if (metrics.kld_origin !== undefined) cloned.kld_origin = metrics.kld_origin;
  if (metrics.context_tokens !== undefined) cloned.context_tokens = metrics.context_tokens;
  if (metrics.kv_cache_tokens !== undefined) cloned.kv_cache_tokens = metrics.kv_cache_tokens;
  if (metrics.source !== undefined) cloned.source = metrics.source;
  if (metrics.notes !== undefined) cloned.notes = metrics.notes;
  return Object.keys(cloned).length > 0 ? cloned : undefined;
}

export interface LoadCatalogueResult {
  catalogue: CatalogueData;
  issues: ValidationIssue[];
}

export function loadCatalogue(
  coresDir: string,
  hubMetadataMap: Record<string, HubRepoMetadata> = {},
  hubRefreshedAt: string | null = null,
  baseModelHubMap: Record<string, HubBaseModelMetadata> = {},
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

      const parsedBaseModel = parseBaseModelUrl(release.base_model);
      const baseModelHub =
        parsedBaseModel.ok && Object.hasOwn(baseModelHubMap, parsedBaseModel.repoKey)
          ? baseModelHubMap[parsedBaseModel.repoKey]
          : undefined;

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
        ...(baseModelHub ? { baseModelHub } : {}),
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
          release.type,
          RELEASE_TYPE_LABELS[release.type],
          parsed.host,
          formatHostLabel(parsed.host),
          parsed.publisher,
          parsed.repo,
          repoFullName,
          hw.id,
          hw.display,
          hw.architecture,
          ...hw.aliases,
          core.quant.method,
          core.quant.details ?? "",
          ...(core.quant.components ?? []).flatMap((comp) => [
            comp.scope,
            COMPONENT_SCOPE_LABELS[comp.scope],
            comp.method,
            PRECISION_LABELS[comp.method],
            `${comp.scope}:${comp.method}`,
          ]),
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

        const clonedMetrics = cloneCoreMetrics(core.metrics);
        if (clonedMetrics !== undefined) {
          normalized.metrics = clonedMetrics;
        }

        if (Object.hasOwn(hubMetadataMap, parsed.repoKey)) {
          const hub = hubMetadataMap[parsed.repoKey];
          if (hub) {
            normalized.hub = resolveCoreHubMetadata(hub, parsed.explicitRefPath);
          }
        }

        const extraSearch: string[] = [];
        if (normalized.hub?.license) {
          extraSearch.push(normalized.hub.license, formatLicenseLabel(normalized.hub.license));
        }
        const caps = getCoreCapabilities(normalized);
        if (caps.includes("vision")) {
          extraSearch.push("vision", "multimodal");
        }
        if (caps.includes("speculative")) {
          extraSearch.push("speculative");
        }
        if (extraSearch.length > 0) {
          normalized.searchText = `${normalized.searchText} ${extraSearch.join(" ").toLowerCase()}`;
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

export interface LoadProjectCatalogueOptions {
  projectRoot?: string;
  includeHubMetadata?: boolean;
}

export function loadProjectCatalogue(options: LoadProjectCatalogueOptions = {}): CatalogueData {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const coresDir = path.join(projectRoot, "cores");
  let hubRepos: Record<string, HubRepoMetadata> = {};
  let baseModelHubMap: Record<string, HubBaseModelMetadata> = {};
  let hubRefreshedAt: string | null = null;

  if (options.includeHubMetadata) {
    const publicHubFile = path.join(projectRoot, "public", "hub-metadata.json");
    const distHubFile = path.join(projectRoot, "dist", "hub-metadata.json");
    const hubFile = fs.existsSync(publicHubFile)
      ? publicHubFile
      : fs.existsSync(distHubFile)
        ? distHubFile
        : null;

    if (hubFile !== null) {
      const parsed = JSON.parse(fs.readFileSync(hubFile, "utf8")) as Partial<HubMetadataFile>;
      if (parsed && typeof parsed.repos === "object" && parsed.repos !== null && !Array.isArray(parsed.repos)) {
        hubRepos = parsed.repos;
      }
      if (
        parsed &&
        typeof parsed.baseModels === "object" &&
        parsed.baseModels !== null &&
        !Array.isArray(parsed.baseModels)
      ) {
        baseModelHubMap = parsed.baseModels;
      }
      if (typeof parsed?.refreshedAt === "string" && parsed.refreshedAt.length > 0) {
        hubRefreshedAt = parsed.refreshedAt;
      }
    }
  }

  const { catalogue, issues } = loadCatalogue(coresDir, hubRepos, hubRefreshedAt, baseModelHubMap);
  if (issues.length > 0) {
    const details = issues
      .slice(0, 10)
      .map((issue) => `${issue.file} [${issue.field}]: ${issue.message}`)
      .join("\n");
    const suffix = issues.length > 10 ? `\n...and ${issues.length - 10} more` : "";
    throw new Error(
      `Catalogue validation failed with ${issues.length} issue(s):\n${details}${suffix}`,
    );
  }

  return catalogue;
}
