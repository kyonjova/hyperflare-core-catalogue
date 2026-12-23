import { parseAstrolabeInput } from "./astrolabe.js";
import {
  MAX_EXPORT_METADATA_BYTES,
  parseExportMetadataJson,
  type FlareExportMetadata,
} from "./export-metadata.js";
import { formatHostLabel } from "./format.js";
import type { CoreMetrics, NormalizedRelease, QuantComponent } from "./types.js";
import { parseBaseModelUrl, parseCoreUrl } from "./url.js";
import {
  HARDWARE_LIST,
  UNQUANTIZED_PRECISION_METHODS,
  type HardwareId,
  type PrecisionMethod,
  type TechniqueId,
} from "./vocab.js";

export type HfHintStatus = "ok" | "missing" | "restricted" | "error";

export interface HfCoreHints {
  host: string | null;
  repoFullName: string;
  status: HfHintStatus;
  statusMessage: string;
  requestedBranch: string | null;
  branchVerified: boolean | null;
  inspectedBranch?: string | null;
  branches: string[];
  hardware: HardwareId | null;
  hardwareSource: string | null;
  tp: number[];
  tpSource: string | null;
  quantMethod: PrecisionMethod | null;
  quantSource: string | null;
  bpw: number | null;
  bpwSource: string | null;
  quantDetails?: string | null;
  quantComponents?: QuantComponent[];
  techniques: TechniqueId[];
  techniquesSource: string | null;
  baseModels: string[];
  variant?: { id: string; name: string; base_model?: string } | null;
  metrics?: CoreMetrics | null;
  metricsSource?: string | null;
  notes?: string | null;
  sidecarsDetected?: string[];
}

const HF_ORIGIN = "https://huggingface.co";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_README_BYTES = 64 * 1024;

const HARDWARE_IDS: readonly HardwareId[] = HARDWARE_LIST.map((h) => h.id);
const HARDWARE_ID_PATTERN = HARDWARE_IDS.join("|");
const HARDWARE_TOKEN_RE = new RegExp(`(?:^|[^a-z0-9])(${HARDWARE_ID_PATTERN})(?:$|[^a-z0-9])`, "i");
const DEPLOYMENT_RE = new RegExp(`^deployments/(${HARDWARE_ID_PATTERN})-tp(\\d+)(?:$|[-_])`, "i");

/**
 * Extract a hardware die ID from a branch or deployment name (e.g. "gb202-tp1" -> "gb202").
 */
export function inferHardwareFromName(name: string): HardwareId | null {
  const match = name.match(HARDWARE_TOKEN_RE);
  if (!match?.[1]) return null;
  const lower = match[1].toLowerCase() as HardwareId;
  return HARDWARE_IDS.includes(lower) ? lower : null;
}

function safeDecodeRefPath(rawPath: string): string {
  return rawPath
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

/**
 * Resolve an explicit ref path (e.g. "gb202/README.md" or "releases/gb10") against known repo branches.
 */
export function resolveExplicitBranch(
  explicitRefPath: string | null,
  knownBranches: readonly string[],
): { requestedBranch: string | null; verified: boolean | null } {
  if (!explicitRefPath) {
    return { requestedBranch: null, verified: null };
  }
  const normalized = safeDecodeRefPath(explicitRefPath).replace(/^\/+|\/+$/g, "");
  if (!normalized) {
    return { requestedBranch: null, verified: null };
  }

  // Prefer longest exact prefix match among known branches (supports slash branches like releases/gb202)
  const sortedBranches = [...knownBranches].sort((a, b) => b.length - a.length);
  for (const branch of sortedBranches) {
    if (normalized === branch || normalized.startsWith(`${branch}/`)) {
      return { requestedBranch: branch, verified: true };
    }
  }

  // Fallback: first path segment is the requested branch name, unverified against /refs
  const firstSegment = normalized.split("/")[0] ?? normalized;
  return {
    requestedBranch: firstSegment,
    verified: knownBranches.length > 0 ? false : null,
  };
}

/**
 * Extract hardware and TP sizes from HF `/tree/{ref}/deployments` directory paths.
 */
export function parseDeploymentsHints(paths: readonly string[]): {
  hardware: HardwareId | null;
  tp: number[];
  source: string | null;
} {
  const hardwareSet = new Set<HardwareId>();
  const tpSet = new Set<number>();
  const matchedLabels: string[] = [];

  for (const rawPath of paths) {
    const match = rawPath.match(DEPLOYMENT_RE);
    if (!match?.[1] || !match[2]) continue;
    const hw = match[1].toLowerCase() as HardwareId;
    const tp = Number(match[2]);
    if (HARDWARE_IDS.includes(hw)) {
      hardwareSet.add(hw);
    }
    if (Number.isInteger(tp) && tp > 0 && tp <= 128) {
      tpSet.add(tp);
      matchedLabels.push(rawPath.replace(/^deployments\//i, ""));
    }
  }

  const hardware = hardwareSet.size === 1 ? Array.from(hardwareSet)[0]! : null;
  const tp = Array.from(tpSet).sort((a, b) => a - b);
  const source =
    matchedLabels.length > 0
      ? `deployments/${matchedLabels.slice(0, 3).join(", ")}`
      : null;

  return { hardware, tp, source };
}

const TAG_QUANT_PRIORITY: ReadonlyArray<{
  method: PrecisionMethod;
  patterns: readonly RegExp[];
}> = [
  { method: "trellismx", patterns: [/^trellismx$/i] },
  { method: "exl3", patterns: [/^exl3$/i] },
  { method: "bvt", patterns: [/^bvt(?:[-_]?v?\d+)?$/i] },
  { method: "cptc", patterns: [/^cptc(?:[-_a-z0-9]*)?$/i] },
  { method: "vlce8", patterns: [/^vlc[-_]?e8$/i] },
  { method: "prq", patterns: [/^prq\d*$/i] },
  { method: "ternary", patterns: [/^ternary$/i, /^ptq1(?:_0)?$/i, /^pq2(?:_0)?$/i] },
  { method: "nvfp4", patterns: [/^nvfp4$/i] },
  { method: "mxfp4", patterns: [/^mxfp4$/i] },
  { method: "mxfp8", patterns: [/^mxfp8$/i] },
  { method: "int4", patterns: [/^int4$/i, /^w4a16$/i, /^q4_0$/i] },
  { method: "int8", patterns: [/^int8$/i] },
  { method: "fp8", patterns: [/^fp8$/i] },
  { method: "fp4", patterns: [/^fp4$/i] },
  { method: "bf16", patterns: [/^bf16$/i] },
  { method: "fp16", patterns: [/^fp16$/i] },
];

/**
 * Extract quantization method and techniques from structured HF repo tags.
 */
export function parseTagHints(tags: readonly string[]): {
  quantMethod: PrecisionMethod | null;
  quantTag: string | null;
  techniques: TechniqueId[];
  hardware: HardwareId | null;
} {
  let quantMethod: PrecisionMethod | null = null;
  let quantTag: string | null = null;

  for (const rule of TAG_QUANT_PRIORITY) {
    const matched = tags.find((tag) => rule.patterns.some((re) => re.test(tag.trim())));
    if (matched) {
      quantMethod = rule.method;
      quantTag = matched.trim();
      break;
    }
  }

  const techSet = new Set<TechniqueId>();
  const hwSet = new Set<HardwareId>();
  for (const raw of tags) {
    const lower = raw.trim().toLowerCase();
    if (lower === "qad" || lower === "quantization-aware-distillation") techSet.add("qad");
    if (lower === "qat" || lower === "quantization-aware-training") techSet.add("qat");
    if (lower === "csf") techSet.add("csf");
    if (HARDWARE_IDS.includes(lower as HardwareId)) {
      hwSet.add(lower as HardwareId);
    }
  }

  return {
    quantMethod,
    quantTag,
    techniques: Array.from(techSet),
    hardware: hwSet.size === 1 ? Array.from(hwSet)[0]! : null,
  };
}

/**
 * Conservatively extract BPW and missing quant/technique hints from README prose.
 * Strictly read-only text scanning — never extracts or executes shell commands.
 */
export function parseReadmeHints(readme: string): {
  bpw: number | null;
  quantMethod: PrecisionMethod | null;
  techniques: TechniqueId[];
} {
  const sample = readme.slice(0, MAX_README_BYTES);
  // Strip fenced code blocks (backticks and tildes) so we only scan descriptive prose/tables
  const prose = sample.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~)/g, " ");

  let bpw: number | null = null;
  const bpwMatch = prose.match(/\b(\d+(?:\.\d{1,4})?)\s*(?:bpw|bpp)\b/i);
  if (bpwMatch?.[1]) {
    const parsed = Number(bpwMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0.5 && parsed <= 16) {
      bpw = Math.round(parsed * 100) / 100;
    }
  }

  let quantMethod: PrecisionMethod | null = null;
  const quantChecks: ReadonlyArray<[PrecisionMethod, RegExp]> = [
    ["trellismx", /\bTrellisMX\b/i],
    ["exl3", /\bEXL3\b/i],
    ["bvt", /\bBVT(?:\s*v?\d|\b)/],
    ["cptc", /\bCPTC(?:-E2M1)?\b/],
    ["vlce8", /\bVLC-E8\b/i],
    ["prq", /\bPRQ[12]?\b/],
    ["ternary", /\b(?:PTQ1_0|PQ2_0|ternary)\b/i],
    ["nvfp4", /\bNVFP4\b/],
    ["mxfp4", /\bMXFP4\b/],
    ["mxfp8", /\bMXFP8\b/],
    ["bf16", /\blossless\s+BF16\b/i],
  ];
  for (const [method, re] of quantChecks) {
    if (re.test(prose)) {
      quantMethod = method;
      break;
    }
  }

  const techSet = new Set<TechniqueId>();
  if (/\bQAD\b/.test(prose) && !/\b(?:zero|0|no|non|without)[-\s]+QAD\b/i.test(prose)) {
    techSet.add("qad");
  }
  if (/\bQAT\b/.test(prose) && !/\b(?:zero|0|no|non|without)[-\s]+QAT\b/i.test(prose)) {
    techSet.add("qat");
  }
  if (/\bCSF\b/.test(prose)) {
    techSet.add("csf");
  }

  return {
    bpw,
    quantMethod,
    techniques: Array.from(techSet),
  };
}

function normalizeRepoSlug(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = parseBaseModelUrl(trimmed);
    if (parsed.ok) {
      return `${parsed.publisher}/${parsed.repo}`.toLowerCase();
    }
    try {
      const url = new URL(trimmed);
      const host = url.hostname.toLowerCase();
      const parts = url.pathname.split("/").filter(Boolean);
      if (host === "huggingface.co" && parts.length >= 2) {
        return `${parts[0]}/${parts[1]}`.toLowerCase();
      }
      if ((host === "modelscope.cn" || host === "www.modelscope.cn") && parts[0] === "models" && parts.length >= 3) {
        return `${parts[1]}/${parts[2]}`.toLowerCase();
      }
    } catch {
      return null;
    }
    return null;
  }
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length === 2) {
    return `${parts[0]}/${parts[1]}`.toLowerCase();
  }
  return null;
}

export interface MatchedReleaseResult {
  release: NormalizedRelease;
  variantId: string | null;
}

/**
 * Find an existing catalogue release (and optional variant) whose base_model matches
 * any `base_model` entry reported by Hugging Face card metadata.
 */
export function matchReleaseByBaseModels(
  baseModels: readonly string[],
  releases: readonly NormalizedRelease[],
): MatchedReleaseResult | null {
  const slugs = new Set<string>();
  for (const bm of baseModels) {
    const slug = normalizeRepoSlug(bm);
    if (slug) slugs.add(slug);
  }
  if (slugs.size === 0) return null;

  // Prefer explicit variant match when a derivative checkpoint is listed alongside the base model
  for (const rel of releases) {
    for (const [variantId, variant] of Object.entries(rel.variants)) {
      if (!variant.base_model) continue;
      const varSlug = normalizeRepoSlug(variant.base_model);
      if (varSlug && slugs.has(varSlug)) {
        return { release: rel, variantId };
      }
    }
  }

  for (const rel of releases) {
    const relSlug = normalizeRepoSlug(rel.baseModel);
    if (relSlug && slugs.has(relSlug)) {
      return { release: rel, variantId: null };
    }
  }

  return null;
}

function encodeRefForUrl(ref: string): string | null {
  const segments = ref.split("/");
  const encoded: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === "." || segment === "..") return null;
    encoded.push(encodeURIComponent(segment));
  }
  return encoded.join("/");
}

function extractCardBaseModels(cardData: unknown): string[] {
  if (!cardData || typeof cardData !== "object") return [];
  const raw = (cardData as Record<string, unknown>).base_model;
  if (typeof raw === "string" && raw.trim()) return [raw.trim()];
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
  }
  return [];
}

async function fetchWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  init: RequestInit = {},
  externalSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<{ status: number; data: unknown }> {
  const res = await fetchWithTimeout(
    url,
    fetchImpl,
    { headers: { Accept: "application/json" } },
    signal,
  );
  if (!res.ok) {
    return { status: res.status, data: null };
  }
  const data: unknown = await res.json();
  return { status: res.status, data };
}

async function fetchTextSafe(
  url: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
  maxBytes = MAX_README_BYTES,
  rejectIfTruncated = false,
): Promise<string | null> {
  const res = await fetchWithTimeout(url, fetchImpl, {}, signal);
  if (!res.ok) return null;

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let totalBytes = 0;
    let truncated = false;
    let out = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        if (totalBytes + value.byteLength > maxBytes) {
          if (rejectIfTruncated) {
            truncated = true;
            await reader.cancel().catch(() => {});
            break;
          }
          const remaining = maxBytes - totalBytes;
          if (remaining > 0) {
            const chunk = value.subarray(0, remaining);
            totalBytes += chunk.byteLength;
            out += decoder.decode(chunk, { stream: false });
          }
          await reader.cancel().catch(() => {});
          break;
        }
        totalBytes += value.byteLength;
        out += decoder.decode(value, { stream: true });
      }
      if (!truncated) {
        out += decoder.decode();
      }
    } finally {
      reader.releaseLock();
    }
    return truncated ? null : out;
  }

  const text = await res.text();
  if (rejectIfTruncated && new TextEncoder().encode(text).byteLength > maxBytes) {
    return null;
  }
  return text.slice(0, maxBytes);
}

/**
 * Fetch advisory metadata hints for a validated Hugging Face core URL.
 */
export async function fetchHuggingFaceCoreHints(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<HfCoreHints> {
  const parsed = parseCoreUrl(rawUrl);
  if (!parsed.ok) {
    return {
      host: null,
      repoFullName: "",
      status: "error",
      statusMessage: parsed.error,
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }

  const { host, publisher, repo, explicitRefPath } = parsed;
  const repoFullName = `${publisher}/${repo}`;
  if (host !== "huggingface") {
    return {
      host,
      repoFullName,
      status: "error",
      statusMessage: `Auto-fill hints are currently only supported for Hugging Face URLs (got ${formatHostLabel(host)}). Enter fields from the model card manually.`,
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }
  const repoApiBase = `${HF_ORIGIN}/api/models/${encodeURIComponent(publisher)}/${encodeURIComponent(repo)}`;

  let modelRes: { status: number; data: unknown };
  let refsRes: { status: number; data: unknown };
  try {
    [modelRes, refsRes] = await Promise.all([
      fetchJsonSafe(repoApiBase, fetchImpl, signal),
      fetchJsonSafe(`${repoApiBase}/refs`, fetchImpl, signal),
    ]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Network error";
    return {
      host,
      repoFullName,
      status: "error",
      statusMessage: `Could not reach Hugging Face (${msg}).`,
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }

  if (modelRes.status === 404) {
    return {
      host,
      repoFullName,
      status: "missing",
      statusMessage: "Repository not found on Hugging Face (404).",
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }

  if (modelRes.status === 401 || modelRes.status === 403) {
    return {
      host,
      repoFullName,
      status: "restricted",
      statusMessage: "Repository is private or requires authentication (401/403).",
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }

  if (modelRes.status < 200 || modelRes.status >= 300 || !modelRes.data || typeof modelRes.data !== "object") {
    return {
      host,
      repoFullName,
      status: "error",
      statusMessage: `Hugging Face API returned HTTP ${modelRes.status}.`,
      requestedBranch: null,
      branchVerified: null,
      branches: [],
      hardware: null,
      hardwareSource: null,
      tp: [],
      tpSource: null,
      quantMethod: null,
      quantSource: null,
      bpw: null,
      bpwSource: null,
      techniques: [],
      techniquesSource: null,
      baseModels: [],
    };
  }

  const modelObj = modelRes.data as Record<string, unknown>;
  const isGated = Boolean(modelObj.gated);
  const tags = Array.isArray(modelObj.tags)
    ? modelObj.tags.filter((t): t is string => typeof t === "string")
    : [];
  const baseModels = extractCardBaseModels(modelObj.cardData);

  const allBranchNames: string[] = [];
  if (refsRes.data && typeof refsRes.data === "object") {
    const branchesRaw = (refsRes.data as Record<string, unknown>).branches;
    if (Array.isArray(branchesRaw)) {
      for (const item of branchesRaw) {
        if (item && typeof item === "object" && typeof (item as Record<string, unknown>).name === "string") {
          allBranchNames.push((item as Record<string, unknown>).name as string);
        }
      }
    }
  }

  const nonMainBranches = allBranchNames
    .filter((b) => b !== "main" && b !== "source")
    .sort((a, b) => {
      const aHw = inferHardwareFromName(a) ? 0 : 1;
      const bHw = inferHardwareFromName(b) ? 0 : 1;
      return aHw - bHw || a.localeCompare(b);
    });

  const { requestedBranch, verified: branchVerified } = resolveExplicitBranch(
    explicitRefPath,
    allBranchNames,
  );

  // Pick revision to inspect for deployments & README.
  // When the user explicitly requested a nonexistent branch (branchVerified === false),
  // do NOT silently inspect a different hardware branch and pollute hints with the wrong die/TP.
  const hardwareBranches = nonMainBranches.filter((b) => inferHardwareFromName(b) !== null);
  const inspectRef =
    branchVerified === false
      ? null
      : requestedBranch
        ? requestedBranch
        : hardwareBranches.length === 1
          ? hardwareBranches[0]!
          : "main";

  let deploymentPaths: string[] = [];
  let readmeText: string | null = null;
  let catalogueSidecar: FlareExportMetadata | null = null;
  let astrolabeSidecarMetrics: CoreMetrics | null = null;
  const sidecarsDetected: string[] = [];

  const encodedRef = inspectRef ? encodeRefForUrl(inspectRef) : null;
  const rawBase = `${HF_ORIGIN}/${encodeURIComponent(publisher)}/${encodeURIComponent(repo)}/raw`;
  if (inspectRef && encodedRef) {
    try {
      const [depRes, branchReadme, catalogueJsonText, astrolabeJsonText] = await Promise.all([
        fetchJsonSafe(`${repoApiBase}/tree/${encodedRef}/deployments`, fetchImpl, signal),
        fetchTextSafe(`${rawBase}/${encodedRef}/README.md`, fetchImpl, signal),
        fetchTextSafe(
          `${rawBase}/${encodedRef}/flare-catalogue.json`,
          fetchImpl,
          signal,
          MAX_EXPORT_METADATA_BYTES,
          true,
        ).catch(() => null),
        fetchTextSafe(
          `${rawBase}/${encodedRef}/astrolabe.json`,
          fetchImpl,
          signal,
          MAX_EXPORT_METADATA_BYTES,
          true,
        ).catch(() => null),
      ]);
      if (Array.isArray(depRes.data)) {
        deploymentPaths = depRes.data
          .filter(
            (item): item is { path: string } =>
              Boolean(
                item &&
                  typeof item === "object" &&
                  typeof (item as Record<string, unknown>).path === "string",
              ),
          )
          .map((item) => item.path);
      }
      readmeText = branchReadme;
      if (!readmeText && inspectRef !== "main") {
        readmeText = await fetchTextSafe(`${rawBase}/main/README.md`, fetchImpl, signal);
      }
      if (catalogueJsonText) {
        const parsedSidecar = parseExportMetadataJson(catalogueJsonText);
        if (parsedSidecar.ok) {
          catalogueSidecar = parsedSidecar.data;
          sidecarsDetected.push("flare-catalogue.json");
        }
      }
      if (astrolabeJsonText) {
        const parsedAstro = parseAstrolabeInput(astrolabeJsonText);
        if (parsedAstro.ok) {
          astrolabeSidecarMetrics = parsedAstro.metrics;
          sidecarsDetected.push("astrolabe.json");
        }
      }
    } catch {
      // Non-fatal: still return API/tag/branch hints
    }
  }

  const depHints = parseDeploymentsHints(deploymentPaths);
  const tagHints = parseTagHints(tags);
  const readmeHints = readmeText
    ? parseReadmeHints(readmeText)
    : { bpw: null, quantMethod: null, techniques: [] };

  // Merge sidecar base_model hints ahead of cardData baseModels
  const mergedBaseModels = Array.from(
    new Set([
      ...(catalogueSidecar?.variant?.base_model ? [catalogueSidecar.variant.base_model] : []),
      ...(catalogueSidecar?.base_model ? [catalogueSidecar.base_model] : []),
      ...baseModels,
    ]),
  );

  // When explicit branch is missing, omit hardware/TP/quant/bpw hints until user picks a valid branch
  let hardware: HardwareId | null = null;
  let hardwareSource: string | null = null;
  let tp: number[] = [];
  let tpSource: string | null = null;
  let quantMethod: PrecisionMethod | null = null;
  let quantSource: string | null = null;
  let bpw: number | null = null;
  let bpwSource: string | null = null;
  let quantDetails: string | null = null;
  let quantComponents: QuantComponent[] = [];
  let techMerged: TechniqueId[] = [];
  let techniquesSource: string | null = null;
  let mergedMetrics: CoreMetrics | null = null;
  let metricsSource: string | null = null;
  let sidecarNotes: string | null = null;

  if (inspectRef) {
    // Hardware priority: deployments -> explicit/single branch -> unique HF tag
    if (depHints.hardware) {
      hardware = depHints.hardware;
      hardwareSource = depHints.source;
    } else {
      const fromBranch = inferHardwareFromName(inspectRef);
      if (fromBranch) {
        hardware = fromBranch;
        hardwareSource = `branch @${inspectRef}`;
      } else if (tagHints.hardware) {
        hardware = tagHints.hardware;
        hardwareSource = "HF tags";
      }
    }

    // TP priority: deployments -> explicit branch name (e.g. gb202-tp1)
    tp = depHints.tp;
    tpSource = depHints.tp.length > 0 ? depHints.source : null;
    if (tp.length === 0) {
      const branchTpMatch = inspectRef.match(/(?:^|[-_])tp(\d+)(?:$|[-_])/i);
      if (branchTpMatch?.[1]) {
        const parsedTp = Number(branchTpMatch[1]);
        if (Number.isInteger(parsedTp) && parsedTp > 0 && parsedTp <= 128) {
          tp = [parsedTp];
          tpSource = `branch @${inspectRef}`;
        }
      }
    }

    // Quant priority: flare-catalogue.json -> HF tags -> README prose
    if (catalogueSidecar?.quant?.method) {
      quantMethod = catalogueSidecar.quant.method;
      quantSource = "flare-catalogue.json";
    } else {
      quantMethod = tagHints.quantMethod ?? readmeHints.quantMethod;
      quantSource = tagHints.quantMethod
        ? `HF tag "${tagHints.quantTag}"`
        : readmeHints.quantMethod
          ? "README text"
          : null;
    }

    if (catalogueSidecar?.quant?.bpw !== undefined) {
      bpw = catalogueSidecar.quant.bpw;
      bpwSource = "flare-catalogue.json";
    } else {
      bpw = readmeHints.bpw;
      bpwSource = bpw !== null ? "README text" : null;
    }

    if (catalogueSidecar?.quant?.details) {
      quantDetails = catalogueSidecar.quant.details;
    }
    if (catalogueSidecar?.quant?.components && catalogueSidecar.quant.components.length > 0) {
      quantComponents = catalogueSidecar.quant.components;
    }

    const sidecarTechs = catalogueSidecar?.techniques ?? [];
    techMerged = Array.from(
      new Set([...sidecarTechs, ...tagHints.techniques, ...readmeHints.techniques]),
    );
    techniquesSource =
      techMerged.length > 0
        ? sidecarTechs.length > 0
          ? "flare-catalogue.json"
          : tagHints.techniques.length > 0
            ? "HF tags / README"
            : "README text"
        : null;

    // Metrics priority: flare-catalogue.json over astrolabe.json (filling gaps from astrolabe.json)
    if (catalogueSidecar?.metrics || astrolabeSidecarMetrics) {
      const combined: CoreMetrics = {
        ...(astrolabeSidecarMetrics ?? {}),
        ...(catalogueSidecar?.metrics ?? {}),
      };
      // Guard: strip KLD if detected quant method is unquantized
      if (quantMethod && UNQUANTIZED_PRECISION_METHODS.has(quantMethod)) {
        delete combined.kld;
        delete combined.kld_origin;
      }
      const hasNumericMetric =
        combined.decode_c1_tps !== undefined ||
        combined.decode_peak_tps !== undefined ||
        combined.prefill_tps !== undefined ||
        combined.kld !== undefined ||
        combined.context_tokens !== undefined ||
        combined.kv_cache_tokens !== undefined;
      if (hasNumericMetric) {
        mergedMetrics = combined;
        metricsSource =
          catalogueSidecar?.metrics && astrolabeSidecarMetrics
            ? "flare-catalogue.json + astrolabe.json"
            : catalogueSidecar?.metrics
              ? "flare-catalogue.json"
              : "astrolabe.json";
      }
    }

    if (catalogueSidecar?.notes) {
      sidecarNotes = catalogueSidecar.notes;
    }
  }

  let status: HfHintStatus = isGated ? "restricted" : "ok";
  let statusMessage = isGated
    ? "Repository is gated on Hugging Face."
    : branchVerified === false
      ? `Branch "${requestedBranch}" was not found in repository refs.`
      : requestedBranch && branchVerified === true
        ? `Verified repository and branch @${requestedBranch}.`
        : requestedBranch
          ? `Repository verified (could not verify branch @${requestedBranch}).`
          : "Repository verified on Hugging Face.";

  if (branchVerified === false && status === "ok") {
    status = "missing";
  }

  return {
    host,
    repoFullName,
    status,
    statusMessage,
    requestedBranch,
    branchVerified,
    inspectedBranch: inspectRef,
    branches: nonMainBranches,
    hardware,
    hardwareSource,
    tp,
    tpSource,
    quantMethod,
    quantSource,
    bpw,
    bpwSource,
    ...(quantDetails ? { quantDetails } : {}),
    ...(quantComponents.length > 0 ? { quantComponents } : {}),
    techniques: techMerged,
    techniquesSource,
    baseModels: mergedBaseModels,
    ...(catalogueSidecar?.variant ? { variant: catalogueSidecar.variant } : {}),
    ...(mergedMetrics ? { metrics: mergedMetrics, metricsSource } : {}),
    ...(sidecarNotes ? { notes: sidecarNotes } : {}),
    ...(sidecarsDetected.length > 0 ? { sidecarsDetected } : {}),
  };
}
