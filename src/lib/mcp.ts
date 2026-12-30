import { parseAstrolabeInput } from "./astrolabe.js";
import {
  CAPABILITY_IDS,
  filterCores,
  getCoreCapabilities,
  parseComponentPrecisionKey,
  sortCores,
  type CapabilityId,
  type FilterState,
  type LineageFilter,
  type SortMode,
} from "./filter.js";
import { fetchHfCoreManifest, fetchHfTreeRefStats } from "./flare-manifest.js";
import { buildFlareDownloadCommand, buildFlareRunCommand } from "./format.js";
import { fetchHuggingFaceCoreHints, matchReleaseByBaseModels } from "./hf-hints.js";
import {
  buildPrefilledIssueUrl,
  isMetricsUpdatePayload,
  parseAnySubmissionPayloadObject,
  resolveTargetReleasePath,
  validateMetricsUpdatePayload,
  validateSubmissionPayload,
  type AnySubmissionPayload,
} from "./submission.js";
import type { CatalogueData, NormalizedCore, ValidationIssue } from "./types.js";
import { parseCoreUrl } from "./url.js";
import { createDefaultFilterState } from "./url-state.js";
import {
  ALLOWED_HOSTS,
  HARDWARE_LIST,
  HARDWARE_MAP,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
  type HardwareId,
  type PrecisionMethod,
  type ReleaseType,
  type TechniqueId,
} from "./vocab.js";

export const MCP_SERVER_NAME = "hyperflare-core-catalogue";
export const MCP_SERVER_VERSION = "13.0.0";
export const DEFAULT_GITHUB_REPO = "kyonjova/hyperflare-core-catalogue";
export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;

const GITHUB_REPO_SLUG_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?\/[A-Za-z0-9._-]{1,100}$/;
const VALID_RELEASE_TYPES = new Set<string>(RELEASE_TYPES);
const VALID_HARDWARE = new Set<string>(Object.keys(HARDWARE_MAP));
const VALID_QUANT = new Set<string>(PRECISION_METHODS);
const VALID_TECHNIQUES = new Set<string>(TECHNIQUE_IDS);
const VALID_CAPABILITIES = new Set<string>(CAPABILITY_IDS);
const VALID_HOSTS = new Set<string>(Object.values(ALLOWED_HOSTS));
const VALID_SORT_MODES = new Set<string>(["newest", "updated", "downloads", "likes", "name"]);
const GITHUB_API_TIMEOUT_MS = 15_000;

export function isValidGitHubRepoSlug(repo: string): boolean {
  if (!GITHUB_REPO_SLUG_RE.test(repo) || repo.includes("..")) return false;
  const parts = repo.split("/");
  if (parts.length !== 2) return false;
  const [, repoName] = parts;
  return Boolean(repoName && repoName !== "." && repoName !== "..");
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

export interface McpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpContext {
  getCatalogue: () => Promise<CatalogueData>;
  getGitHubToken?: () => string | null;
  fetchImpl?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  defaultRepo?: string;
  now?: () => Date;
}

const UNIQUE_HOST_IDS = Array.from(VALID_HOSTS);

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "search_cores",
    description:
      "Search and filter Hyperflare LLM, diffusion, OCR, TTS, embedding, and reranker cores by query, type, hardware die, TP size, quantization method, component precision (e.g. kv_cache:fp8), techniques, capabilities, license, host, BPW range, or publisher. Returns matching cores with synthesized flare download commands (null for non-Hugging Face hosts).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          description:
            "Free-text tokenized AND search across model, repo, host, hardware, quant, notes, and components.",
        },
        type: { type: "string", enum: ["all", ...RELEASE_TYPES] },
        hardware: {
          type: "array",
          items: { type: "string", enum: HARDWARE_LIST.map((h) => h.id) },
        },
        tp: { type: "array", items: { type: "integer", minimum: 1 } },
        company: { type: "array", items: { type: "string" } },
        family: { type: "array", items: { type: "string" } },
        release: { type: "array", items: { type: "string" } },
        publisher: { type: "array", items: { type: "string" } },
        quant: { type: "array", items: { type: "string", enum: [...PRECISION_METHODS] } },
        components: {
          type: "array",
          items: { type: "string" },
          description:
            'Per-component precision keys formatted as "<scope>:<method>" (e.g. "kv_cache:fp8", "lm_head:bf12").',
        },
        techniques: { type: "array", items: { type: "string", enum: [...TECHNIQUE_IDS] } },
        capabilities: { type: "array", items: { type: "string", enum: [...CAPABILITY_IDS] } },
        license: { type: "array", items: { type: "string" } },
        host: { type: "array", items: { type: "string", enum: UNIQUE_HOST_IDS } },
        lineage: { type: "string", enum: ["base", "derivative"] },
        bpwMin: { type: "number", exclusiveMinimum: 0 },
        bpwMax: { type: "number", exclusiveMinimum: 0 },
        includeUnlistedBpw: { type: "boolean", default: true },
        vramMaxGiB: {
          type: "number",
          exclusiveMinimum: 0,
          maximum: 1024,
          description: "Maximum per-GPU VRAM budget in GiB (e.g. 32 for RTX 5090, 96 for RTX PRO 6000).",
        },
        pureVramOnly: {
          type: "boolean",
          default: false,
          description: "When true, exclude host-RAM offload (-pool) cores.",
        },
        recentDays: {
          type: "integer",
          minimum: 1,
          maximum: 365,
          description: "Only return cores added within the last N days (e.g. 7).",
        },
        sort: {
          type: "string",
          enum: ["newest", "updated", "downloads", "likes", "name"],
          default: "newest",
        },
        limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
      },
    },
  },
  {
    name: "list_releases",
    description:
      "List catalogued model releases (including barebones recipe skeletons with coreCount: 0) along with their releaseId, company, family, type, baseModel, and declared variants.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        query: {
          type: "string",
          description:
            "Optional case-insensitive substring filter on releaseId, name, company, or family.",
        },
        company: {
          type: "string",
          description: "Optional exact company name or companySlug filter (case-insensitive).",
        },
        type: { type: "string", enum: [...RELEASE_TYPES] },
        onlyEmpty: {
          type: "boolean",
          description: "When true, only return recipe skeletons with 0 catalogued cores.",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, default: 100 },
      },
    },
  },
  {
    name: "parse_astrolabe",
    description:
      "Parse an Astrolabe Discord summary card (`y`) or AstrolabeReport JSON into validated Hyperflare Core Catalogue metrics fields.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["input"],
      properties: {
        input: {
          type: "string",
          minLength: 1,
          description: "Raw Astrolabe Discord summary text or JSON.",
        },
      },
    },
  },
  {
    name: "validate_submission",
    description:
      "Validate a schemaVersion: 1 submission payload (add_cores or update_metrics) against the current catalogue, schema rules, vocabularies, and duplicate identity checks.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["payload"],
      properties: {
        payload: {
          type: "object",
          description:
            "Structured SubmissionPayload (add_cores) or MetricsUpdateSubmissionPayload (update_metrics).",
        },
      },
    },
  },
  {
    name: "submit_core",
    description:
      "Validate a submission payload and open a GitHub Issue on the configured Hyperflare Core Catalogue repository so submission.yml automatically creates a pull request. Set dryRun: true to preview the exact issue title/body without contacting GitHub.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["payload"],
      properties: {
        payload: {
          type: "object",
          description:
            "Structured SubmissionPayload (add_cores) or MetricsUpdateSubmissionPayload (update_metrics).",
        },
        dryRun: {
          type: "boolean",
          default: false,
          description:
            "When true, validate and return the formatted GitHub Issue title/body without creating an issue.",
        },
        title: {
          type: "string",
          maxLength: 200,
          description:
            "Optional custom GitHub Issue title (defaults to the canonical generated title).",
        },
      },
    },
  },
  {
    name: "inspect_hf_repo",
    description:
      "Read-only helper that inspects a validated Hugging Face core repository or branch URL: fetches public HF metadata, optional empirical sidecars (flare-catalogue.json / astrolabe.json), /tree/{ref} package size, and bounded model.safetensors flare.manifest metadata (static VRAM/GPU, RAM offload, max sequence, capabilities) without downloading weights or scraping shell commands.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: {
          type: "string",
          minLength: 1,
          description:
            "Strict HTTPS Hugging Face repository or branch URL (e.g. https://huggingface.co/owner/repo or .../tree/gb202).",
        },
      },
    },
  },
];

const TOOL_ALLOWED_KEYS = new Map<string, ReadonlySet<string>>(
  MCP_TOOLS.map((tool) => {
    const props = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
    return [tool.name, new Set(Object.keys(props))];
  }),
);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function makeTextResult(data: unknown, isError = false): McpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

function checkAllowedArgKeys(toolName: string, args: Record<string, unknown>): string | null {
  const allowed = TOOL_ALLOWED_KEYS.get(toolName);
  if (!allowed) return `Unknown tool "${toolName}"`;
  const unknown = Object.keys(args).filter((k) => !allowed.has(k));
  if (unknown.length > 0) {
    return `Unknown argument(s) for ${toolName}: ${unknown.join(", ")}`;
  }
  return null;
}

function parseStringArrayArg(
  raw: unknown,
  field: string,
): { ok: true; values: string[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, values: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: `\`${field}\` must be an array of strings` };
  }
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || item.trim().length === 0) {
      return { ok: false, error: `\`${field}\` must contain non-empty strings` };
    }
    out.push(item.trim());
  }
  return { ok: true, values: Array.from(new Set(out)) };
}

function parseEnumArrayArg<T extends string>(
  raw: unknown,
  field: string,
  allowed: ReadonlySet<string>,
): { ok: true; values: T[] } | { ok: false; error: string } {
  const strRes = parseStringArrayArg(raw, field);
  if (!strRes.ok) return strRes;
  const out: T[] = [];
  const invalid: string[] = [];
  for (const item of strRes.values) {
    const lower = item.toLowerCase();
    if (!allowed.has(lower)) {
      invalid.push(item);
    } else {
      out.push(lower as T);
    }
  }
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `Invalid value(s) for \`${field}\`: ${invalid.join(", ")} (allowed: ${Array.from(allowed).join(", ")})`,
    };
  }
  return { ok: true, values: Array.from(new Set(out)) };
}

function parsePositiveIntArrayArg(
  raw: unknown,
  field: string,
): { ok: true; values: number[] } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, values: [] };
  if (!Array.isArray(raw)) {
    return { ok: false, error: `\`${field}\` must be an array of positive integers` };
  }
  const out: number[] = [];
  for (const item of raw) {
    if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0) {
      return { ok: false, error: `\`${field}\` must contain positive integers` };
    }
    out.push(item);
  }
  return { ok: true, values: Array.from(new Set(out)) };
}

function resolveCaseInsensitiveValues(
  requested: readonly string[],
  knownValues: Iterable<string>,
): string[] {
  if (requested.length === 0) return [];
  const byLower = new Map<string, string[]>();
  for (const val of knownValues) {
    const key = val.toLowerCase();
    const list = byLower.get(key) ?? [];
    if (!list.includes(val)) list.push(val);
    byLower.set(key, list);
  }
  const resolved: string[] = [];
  for (const req of requested) {
    const matches = byLower.get(req.toLowerCase());
    if (matches && matches.length > 0) {
      for (const m of matches) {
        if (!resolved.includes(m)) resolved.push(m);
      }
    } else {
      // Keep unmatched sentinel value so filterCores returns 0 results instead of ignoring the filter
      resolved.push(req);
    }
  }
  return resolved;
}

function summarizeCore(core: NormalizedCore) {
  let downloadCommand: string | null = null;
  let runCommand: string | null = null;
  try {
    downloadCommand = buildFlareDownloadCommand(core);
    const defaultDep = core.hub?.deployments?.[0]?.id;
    runCommand = buildFlareRunCommand(core, defaultDep ? { deployment: defaultDep } : {});
  } catch {
    downloadCommand = null;
    runCommand = null;
  }
  return {
    id: core.id,
    releaseId: core.releaseId,
    releaseName: core.releaseName,
    variantId: core.variantId,
    variantName: core.variantName,
    company: core.company,
    family: core.family,
    type: core.type,
    host: core.host,
    publisher: core.publisher,
    repoFullName: core.repoFullName,
    url: core.url,
    hardware: core.hardware,
    hardwareDisplay: core.hardwareDisplay,
    architecture: core.architecture,
    tp: core.tp,
    build: core.build,
    quant: core.quant,
    techniques: core.techniques,
    capabilities: getCoreCapabilities(core),
    ...(core.metrics ? { metrics: core.metrics } : {}),
    ...(core.hub
      ? {
          hub: {
            downloads: core.hub.downloads,
            likes: core.hub.likes,
            license: core.hub.license,
            health: core.hub.health,
            lastModified: core.hub.lastModified,
            ...(core.hub.packageBytes !== undefined ? { packageBytes: core.hub.packageBytes } : {}),
            ...(core.hub.staticVramBytes !== undefined
              ? { staticVramBytes: core.hub.staticVramBytes }
              : {}),
            ...(core.hub.hasDevicePool !== undefined
              ? { hasDevicePool: core.hub.hasDevicePool }
              : {}),
          },
        }
      : {}),
    added: core.added,
    downloadCommand,
    runCommand,
    notes: core.notes,
  };
}

function validateSubmissionInput(
  rawPayload: unknown,
  catalogue: CatalogueData,
  addedDate: string,
): {
  valid: boolean;
  issues: ValidationIssue[];
  payload?: AnySubmissionPayload;
  targetPath: string | null;
} {
  const shape = parseAnySubmissionPayloadObject(rawPayload);
  if (!shape.ok) {
    return {
      valid: false,
      issues: [{ file: "submission", field: "payload", message: shape.error }],
      targetPath: null,
    };
  }

  const payload = shape.payload;
  const issues = isMetricsUpdatePayload(payload)
    ? validateMetricsUpdatePayload(payload, catalogue.releases, catalogue.cores)
    : validateSubmissionPayload(payload, catalogue.releases, catalogue.cores, addedDate);
  const target = resolveTargetReleasePath(payload, catalogue.releases);

  return {
    valid: issues.length === 0,
    issues,
    payload,
    targetPath: target?.filePath ?? null,
  };
}

function sanitizeIssueTitle(raw: string): string {
  return raw
    .replace(/[\r\n\t\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

async function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  ctx: McpContext,
): Promise<McpToolResult> {
  const keyErr = checkAllowedArgKeys(name, args);
  if (keyErr) {
    return makeTextResult({ error: keyErr }, true);
  }

  const nowDate = (ctx.now ?? (() => new Date()))();
  const todayIso = nowDate.toISOString().slice(0, 10);

  switch (name) {
    case "search_cores": {
      const catalogue = await ctx.getCatalogue();
      const filters: FilterState = createDefaultFilterState();

      if (args.query !== undefined) {
        if (typeof args.query !== "string") {
          return makeTextResult({ error: "`query` must be a string" }, true);
        }
        filters.query = args.query.trim();
      }

      if (args.type !== undefined) {
        if (typeof args.type !== "string") {
          return makeTextResult({ error: "`type` must be a string" }, true);
        }
        const lowerType = args.type.trim().toLowerCase();
        if (lowerType !== "all" && !VALID_RELEASE_TYPES.has(lowerType)) {
          return makeTextResult(
            { error: `Invalid \`type\`: "${args.type}" (allowed: all, ${RELEASE_TYPES.join(", ")})` },
            true,
          );
        }
        filters.type = lowerType as ReleaseType | "all";
      }

      const hwRes = parseEnumArrayArg<HardwareId>(args.hardware, "hardware", VALID_HARDWARE);
      if (!hwRes.ok) return makeTextResult({ error: hwRes.error }, true);
      filters.hardware = hwRes.values;

      const tpRes = parsePositiveIntArrayArg(args.tp, "tp");
      if (!tpRes.ok) return makeTextResult({ error: tpRes.error }, true);
      filters.tp = tpRes.values;

      const companyRes = parseStringArrayArg(args.company, "company");
      if (!companyRes.ok) return makeTextResult({ error: companyRes.error }, true);
      filters.company = resolveCaseInsensitiveValues(
        companyRes.values,
        catalogue.cores.map((c) => c.company),
      );

      const familyRes = parseStringArrayArg(args.family, "family");
      if (!familyRes.ok) return makeTextResult({ error: familyRes.error }, true);
      filters.family = resolveCaseInsensitiveValues(
        familyRes.values,
        catalogue.cores.map((c) => c.family),
      );

      const releaseRes = parseStringArrayArg(args.release, "release");
      if (!releaseRes.ok) return makeTextResult({ error: releaseRes.error }, true);
      filters.release = resolveCaseInsensitiveValues(
        releaseRes.values,
        catalogue.cores.map((c) => c.releaseId),
      );

      const publisherRes = parseStringArrayArg(args.publisher, "publisher");
      if (!publisherRes.ok) return makeTextResult({ error: publisherRes.error }, true);
      filters.publisher = resolveCaseInsensitiveValues(
        publisherRes.values,
        catalogue.cores.map((c) => c.publisher),
      );

      const quantRes = parseEnumArrayArg<PrecisionMethod>(args.quant, "quant", VALID_QUANT);
      if (!quantRes.ok) return makeTextResult({ error: quantRes.error }, true);
      filters.quant = quantRes.values;

      const compRawRes = parseStringArrayArg(args.components, "components");
      if (!compRawRes.ok) return makeTextResult({ error: compRawRes.error }, true);
      const validComponents: string[] = [];
      const invalidComponents: string[] = [];
      for (const item of compRawRes.values) {
        const lower = item.toLowerCase();
        if (parseComponentPrecisionKey(lower) === null) {
          invalidComponents.push(item);
        } else {
          validComponents.push(lower);
        }
      }
      if (invalidComponents.length > 0) {
        return makeTextResult(
          {
            error: `Invalid \`components\` key(s): ${invalidComponents.join(", ")} (expected "<scope>:<method>", e.g. "kv_cache:fp8")`,
          },
          true,
        );
      }
      filters.components = Array.from(new Set(validComponents));

      const techRes = parseEnumArrayArg<TechniqueId>(args.techniques, "techniques", VALID_TECHNIQUES);
      if (!techRes.ok) return makeTextResult({ error: techRes.error }, true);
      filters.techniques = techRes.values;

      const capRes = parseEnumArrayArg<CapabilityId>(
        args.capabilities,
        "capabilities",
        VALID_CAPABILITIES,
      );
      if (!capRes.ok) return makeTextResult({ error: capRes.error }, true);
      filters.capabilities = capRes.values;

      const licRes = parseStringArrayArg(args.license, "license");
      if (!licRes.ok) return makeTextResult({ error: licRes.error }, true);
      filters.license = Array.from(new Set(licRes.values.map((l) => l.toLowerCase())));

      const hostRes = parseEnumArrayArg<string>(args.host, "host", VALID_HOSTS);
      if (!hostRes.ok) return makeTextResult({ error: hostRes.error }, true);
      filters.host = hostRes.values;

      if (args.lineage !== undefined) {
        if (typeof args.lineage !== "string") {
          return makeTextResult({ error: "`lineage` must be 'base' or 'derivative'" }, true);
        }
        const lowerLineage = args.lineage.trim().toLowerCase();
        if (lowerLineage !== "base" && lowerLineage !== "derivative") {
          return makeTextResult(
            { error: `Invalid \`lineage\`: "${args.lineage}" (allowed: base, derivative)` },
            true,
          );
        }
        filters.lineage = [lowerLineage as LineageFilter];
      }

      if (args.bpwMin !== undefined) {
        if (typeof args.bpwMin !== "number" || !Number.isFinite(args.bpwMin) || args.bpwMin <= 0) {
          return makeTextResult({ error: "`bpwMin` must be a positive number" }, true);
        }
        filters.bpwMin = args.bpwMin;
      }
      if (args.bpwMax !== undefined) {
        if (typeof args.bpwMax !== "number" || !Number.isFinite(args.bpwMax) || args.bpwMax <= 0) {
          return makeTextResult({ error: "`bpwMax` must be a positive number" }, true);
        }
        filters.bpwMax = args.bpwMax;
      }
      if (
        filters.bpwMin !== null &&
        filters.bpwMax !== null &&
        filters.bpwMin > filters.bpwMax
      ) {
        [filters.bpwMin, filters.bpwMax] = [filters.bpwMax, filters.bpwMin];
      }

      if (args.includeUnlistedBpw !== undefined) {
        if (typeof args.includeUnlistedBpw !== "boolean") {
          return makeTextResult({ error: "`includeUnlistedBpw` must be a boolean" }, true);
        }
        filters.includeUnlistedBpw = args.includeUnlistedBpw;
      }

      if (args.vramMaxGiB !== undefined) {
        if (
          typeof args.vramMaxGiB !== "number" ||
          !Number.isFinite(args.vramMaxGiB) ||
          args.vramMaxGiB <= 0 ||
          args.vramMaxGiB > 1024
        ) {
          return makeTextResult(
            { error: "`vramMaxGiB` must be a number between 0 (exclusive) and 1024" },
            true,
          );
        }
        filters.vramMaxGiB = args.vramMaxGiB;
      }

      if (args.pureVramOnly !== undefined) {
        if (typeof args.pureVramOnly !== "boolean") {
          return makeTextResult({ error: "`pureVramOnly` must be a boolean" }, true);
        }
        filters.pureVramOnly = args.pureVramOnly;
      }

      if (args.recentDays !== undefined) {
        if (
          typeof args.recentDays !== "number" ||
          !Number.isSafeInteger(args.recentDays) ||
          args.recentDays < 1 ||
          args.recentDays > 365
        ) {
          return makeTextResult(
            { error: "`recentDays` must be an integer between 1 and 365" },
            true,
          );
        }
        filters.recentDays = args.recentDays;
      }

      let sort: SortMode = "newest";
      if (args.sort !== undefined) {
        if (typeof args.sort !== "string" || !VALID_SORT_MODES.has(args.sort.trim().toLowerCase())) {
          return makeTextResult(
            {
              error: `Invalid \`sort\`: "${String(args.sort)}" (allowed: ${Array.from(VALID_SORT_MODES).join(", ")})`,
            },
            true,
          );
        }
        sort = args.sort.trim().toLowerCase() as SortMode;
      }

      let limit = 20;
      if (args.limit !== undefined) {
        if (typeof args.limit !== "number" || !Number.isSafeInteger(args.limit) || args.limit < 1 || args.limit > 100) {
          return makeTextResult({ error: "`limit` must be an integer between 1 and 100" }, true);
        }
        limit = args.limit;
      }

      const matched = sortCores(filterCores(catalogue.cores, filters, todayIso), sort);
      const sliced = matched.slice(0, limit).map(summarizeCore);

      return makeTextResult({
        totalCatalogueCores: catalogue.cores.length,
        totalMatches: matched.length,
        returned: sliced.length,
        cores: sliced,
      });
    }

    case "list_releases": {
      const catalogue = await ctx.getCatalogue();

      let query = "";
      if (args.query !== undefined) {
        if (typeof args.query !== "string") {
          return makeTextResult({ error: "`query` must be a string" }, true);
        }
        query = args.query.trim().toLowerCase();
      }

      let company = "";
      if (args.company !== undefined) {
        if (typeof args.company !== "string") {
          return makeTextResult({ error: "`company` must be a string" }, true);
        }
        company = args.company.trim().toLowerCase();
      }

      let typeFilter: ReleaseType | null = null;
      if (args.type !== undefined) {
        if (typeof args.type !== "string") {
          return makeTextResult({ error: "`type` must be a string" }, true);
        }
        const lowerType = args.type.trim().toLowerCase();
        if (!VALID_RELEASE_TYPES.has(lowerType)) {
          return makeTextResult(
            { error: `Invalid \`type\`: "${args.type}" (allowed: ${RELEASE_TYPES.join(", ")})` },
            true,
          );
        }
        typeFilter = lowerType as ReleaseType;
      }

      if (args.onlyEmpty !== undefined && typeof args.onlyEmpty !== "boolean") {
        return makeTextResult({ error: "`onlyEmpty` must be a boolean" }, true);
      }
      const onlyEmpty = args.onlyEmpty === true;

      let limit = 100;
      if (args.limit !== undefined) {
        if (typeof args.limit !== "number" || !Number.isSafeInteger(args.limit) || args.limit < 1 || args.limit > 200) {
          return makeTextResult({ error: "`limit` must be an integer between 1 and 200" }, true);
        }
        limit = args.limit;
      }

      const filtered = catalogue.releases.filter((rel) => {
        if (onlyEmpty && rel.coreCount > 0) return false;
        if (typeFilter && rel.type !== typeFilter) return false;
        if (
          company &&
          rel.company.toLowerCase() !== company &&
          rel.companySlug.toLowerCase() !== company
        ) {
          return false;
        }
        if (query) {
          const hay =
            `${rel.releaseId} ${rel.name} ${rel.company} ${rel.family} ${rel.type}`.toLowerCase();
          if (!hay.includes(query)) return false;
        }
        return true;
      });

      const sliced = filtered.slice(0, limit).map((rel) => ({
        releaseId: rel.releaseId,
        name: rel.name,
        company: rel.company,
        companySlug: rel.companySlug,
        family: rel.family,
        type: rel.type,
        baseModel: rel.baseModel,
        coreCount: rel.coreCount,
        variants: rel.variants,
        filePath: rel.filePath,
      }));

      return makeTextResult({
        totalReleases: catalogue.releases.length,
        totalMatches: filtered.length,
        returned: sliced.length,
        releases: sliced,
      });
    }

    case "parse_astrolabe": {
      if (typeof args.input !== "string" || args.input.trim().length === 0) {
        return makeTextResult(
          { ok: false, error: "`input` must be a non-empty string" },
          true,
        );
      }
      const parsed = parseAstrolabeInput(args.input);
      return makeTextResult(parsed, !parsed.ok);
    }

    case "validate_submission": {
      const repo = (ctx.defaultRepo ?? DEFAULT_GITHUB_REPO).trim();
      if (!isValidGitHubRepoSlug(repo)) {
        return makeTextResult(
          {
            valid: false,
            error: `Invalid configured GitHub repository slug "${repo}"`,
          },
          true,
        );
      }

      const catalogue = await ctx.getCatalogue();
      const result = validateSubmissionInput(args.payload, catalogue, todayIso);
      if (!result.valid || !result.payload) {
        return makeTextResult(
          {
            valid: false,
            targetPath: result.targetPath,
            issues: result.issues,
          },
          true,
        );
      }
      const prefilled = buildPrefilledIssueUrl(repo, result.payload);
      return makeTextResult({
        valid: true,
        targetPath: result.targetPath,
        issues: [],
        issueTitle: prefilled.title,
        issueBodyLength: prefilled.body.length,
        exceedsUrlLimit: prefilled.exceedsUrlLimit,
      });
    }

    case "submit_core": {
      const repo = (ctx.defaultRepo ?? DEFAULT_GITHUB_REPO).trim();
      if (!isValidGitHubRepoSlug(repo)) {
        return makeTextResult(
          {
            submitted: false,
            error: `Invalid configured GitHub repository slug "${repo}" (expected "owner/repo")`,
          },
          true,
        );
      }

      if (args.dryRun !== undefined && typeof args.dryRun !== "boolean") {
        return makeTextResult({ submitted: false, error: "`dryRun` must be a boolean" }, true);
      }
      if (args.title !== undefined && typeof args.title !== "string") {
        return makeTextResult({ submitted: false, error: "`title` must be a string" }, true);
      }

      const catalogue = await ctx.getCatalogue();
      const validation = validateSubmissionInput(args.payload, catalogue, todayIso);
      if (!validation.valid || !validation.payload) {
        return makeTextResult(
          {
            submitted: false,
            valid: false,
            targetPath: validation.targetPath,
            issues: validation.issues,
          },
          true,
        );
      }

      const prefilled = buildPrefilledIssueUrl(repo, validation.payload);
      const customTitle =
        typeof args.title === "string" ? sanitizeIssueTitle(args.title) : "";
      const title = customTitle.length > 0 ? customTitle : prefilled.title;
      const dryRun = args.dryRun === true;

      if (dryRun) {
        return makeTextResult({
          dryRun: true,
          valid: true,
          repo,
          targetPath: validation.targetPath,
          title,
          body: prefilled.body,
        });
      }

      const token = ctx.getGitHubToken?.()?.trim() ?? "";
      if (!token) {
        return makeTextResult(
          {
            submitted: false,
            error:
              "GitHub authentication not found. Set GITHUB_TOKEN (or GH_TOKEN), authenticate via `gh auth login`, or re-run with `dryRun: true`.",
          },
          true,
        );
      }

      const fetchImpl = ctx.fetchImpl ?? fetch;
      const [owner, repoName] = repo.split("/") as [string, string];
      const endpoint = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/issues`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), GITHUB_API_TIMEOUT_MS);
      let res: Response;
      try {
        res = await fetchImpl(endpoint, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json; charset=utf-8",
            "User-Agent": `${MCP_SERVER_NAME}-mcp/${MCP_SERVER_VERSION}`,
            "X-GitHub-Api-Version": "2022-11-28",
          },
          body: JSON.stringify({ title, body: prefilled.body }),
          signal: controller.signal,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Network error";
        return makeTextResult(
          {
            submitted: false,
            error: `Failed to reach GitHub API (${msg})`,
          },
          true,
        );
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        let apiMessage = `GitHub API returned HTTP ${res.status}`;
        try {
          const errJson = (await res.json()) as { message?: unknown };
          if (typeof errJson?.message === "string" && errJson.message.trim().length > 0) {
            apiMessage = `GitHub API returned HTTP ${res.status}: ${errJson.message.trim()}`;
          }
        } catch {
          // Ignore non-JSON error body
        }
        return makeTextResult(
          {
            submitted: false,
            error: apiMessage,
          },
          true,
        );
      }

      let created: { number?: unknown; html_url?: unknown };
      try {
        created = (await res.json()) as { number?: unknown; html_url?: unknown };
      } catch {
        return makeTextResult(
          {
            submitted: false,
            error: "GitHub API returned a non-JSON response after creating issue",
          },
          true,
        );
      }

      return makeTextResult({
        submitted: true,
        repo,
        targetPath: validation.targetPath,
        issueNumber: typeof created.number === "number" ? created.number : null,
        issueUrl: typeof created.html_url === "string" ? created.html_url : null,
        title,
      });
    }

    case "inspect_hf_repo": {
      if (typeof args.url !== "string" || args.url.trim().length === 0) {
        return makeTextResult({ ok: false, error: "`url` must be a non-empty string" }, true);
      }
      const parsedUrl = parseCoreUrl(args.url.trim());
      if (!parsedUrl.ok) {
        return makeTextResult({ ok: false, error: parsedUrl.error }, true);
      }
      if (parsedUrl.host !== "huggingface") {
        return makeTextResult(
          {
            ok: false,
            error: `inspect_hf_repo only supports Hugging Face URLs (got host "${parsedUrl.host}")`,
          },
          true,
        );
      }

      const fetchImpl = (ctx.fetchImpl ?? fetch) as typeof fetch;
      const hints = await fetchHuggingFaceCoreHints(args.url.trim(), fetchImpl);
      const ref = hints.inspectedBranch ?? null;

      let treeStats = null;
      let manifest = null;
      if (ref && (hints.status === "ok" || hints.status === "restricted")) {
        [treeStats, manifest] = await Promise.all([
          fetchHfTreeRefStats(parsedUrl.publisher, parsedUrl.repo, ref, fetchImpl).catch(
            () => null,
          ),
          fetchHfCoreManifest(parsedUrl.publisher, parsedUrl.repo, ref, fetchImpl).catch(
            () => null,
          ),
        ]);
      }

      const catalogue = await ctx.getCatalogue();
      const candidateBaseModels = Array.from(
        new Set([
          ...hints.baseModels,
          ...(manifest?.checkpointRepository ? [manifest.checkpointRepository] : []),
        ]),
      );
      const matched = matchReleaseByBaseModels(candidateBaseModels, catalogue.releases);

      return makeTextResult({
        ok: hints.status === "ok" || hints.status === "restricted",
        url: args.url.trim(),
        repoFullName: `${parsedUrl.publisher}/${parsedUrl.repo}`,
        ref,
        hints,
        treeStats,
        manifest,
        matchedRelease: matched
          ? {
              releaseId: matched.release.releaseId,
              name: matched.release.name,
              company: matched.release.company,
              filePath: matched.release.filePath,
              variantId: matched.variantId,
            }
          : null,
      });
    }

    default:
      return makeTextResult({ error: `Unknown tool: ${name}` }, true);
  }
}

async function handleSingleMcpMessage(
  raw: unknown,
  ctx: McpContext,
): Promise<JsonRpcResponse | null> {
  if (!isPlainObject(raw)) {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid Request: expected a JSON object" },
    };
  }

  const hasId = Object.hasOwn(raw, "id") && raw.id !== undefined;
  let id: string | number | null = null;
  if (hasId) {
    if (
      typeof raw.id === "string" ||
      (typeof raw.id === "number" && Number.isFinite(raw.id))
    ) {
      id = raw.id;
    } else {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: `id` must be a string or number" },
      };
    }
  }

  if (raw.jsonrpc !== "2.0" || typeof raw.method !== "string" || raw.method.length === 0) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Invalid Request: missing jsonrpc 2.0 or method" },
    };
  }

  // Valid JSON-RPC 2.0 notifications omit `id` and must not receive a response
  if (!hasId) {
    return null;
  }

  switch (raw.method) {
    case "initialize": {
      const params = isPlainObject(raw.params) ? raw.params : {};
      const requestedVersion =
        typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const negotiatedVersion = (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(
        requestedVersion,
      )
        ? requestedVersion
        : SUPPORTED_PROTOCOL_VERSIONS[0];

      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
        },
      };
    }

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case "tools/call": {
      const params = isPlainObject(raw.params) ? raw.params : null;
      const toolName = params && typeof params.name === "string" ? params.name : "";
      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: missing tool name" },
        };
      }
      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool "${toolName}"` },
        };
      }
      const rawArgs = params?.arguments;
      if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Invalid params: tool arguments must be an object" },
        };
      }
      try {
        const result = await handleToolCall(toolName, rawArgs ?? {}, ctx);
        return { jsonrpc: "2.0", id, result };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          jsonrpc: "2.0",
          id,
          result: makeTextResult({ error: msg }, true),
        };
      }
    }

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${raw.method}` },
      };
  }
}

export async function handleMcpMessage(
  raw: unknown,
  ctx: McpContext,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request: empty batch array" },
      };
    }
    const responses: JsonRpcResponse[] = [];
    for (const item of raw) {
      const res = await handleSingleMcpMessage(item, ctx);
      if (res !== null) responses.push(res);
    }
    return responses.length > 0 ? responses : null;
  }

  return handleSingleMcpMessage(raw, ctx);
}
