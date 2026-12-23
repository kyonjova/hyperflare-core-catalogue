import { fetchHfCoreManifest, fetchHfTreeRefStats } from "./flare-manifest.js";
import type {
  HubBaseModelMetadata,
  HubMetadataFile,
  HubRefMetadata,
  HubRepoMetadata,
  NormalizedCore,
  NormalizedRelease,
} from "./types.js";
import { parseBaseModelUrl } from "./url.js";

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CONCURRENCY = 6;
const USER_AGENT = "hyperflare-core-catalogue/1.0";

export function matchesAnyRef(explicitRefPath: string, refs: readonly string[]): boolean {
  for (const ref of refs) {
    if (explicitRefPath === ref || explicitRefPath.startsWith(`${ref}/`)) {
      return true;
    }
  }
  return false;
}

export function resolveRefKey(
  explicitRefPath: string | null,
  refs: readonly string[] | undefined,
): string {
  if (!explicitRefPath) return "main";
  if (refs && refs.length > 0) {
    let longest: string | undefined;
    for (const ref of refs) {
      if (explicitRefPath === ref || explicitRefPath.startsWith(`${ref}/`)) {
        if (longest === undefined || ref.length > longest.length) {
          longest = ref;
        }
      }
    }
    if (longest) return longest;
  }
  return explicitRefPath.split("/")[0] || "main";
}

export function resolveCoreHubMetadata(
  hub: HubRepoMetadata,
  explicitRefPath: string | null,
): HubRepoMetadata {
  let resolved: HubRepoMetadata = hub;
  if (
    hub.health === "ok" &&
    explicitRefPath !== null &&
    hub.refs !== undefined &&
    !matchesAnyRef(explicitRefPath, hub.refs)
  ) {
    resolved = { ...hub, health: "missing" };
  }

  if (hub.byRef && typeof hub.byRef === "object") {
    const refKey = resolveRefKey(explicitRefPath, hub.refs);
    const refMeta: HubRefMetadata | undefined = Object.hasOwn(hub.byRef, refKey)
      ? hub.byRef[refKey]
      : explicitRefPath === null && Object.hasOwn(hub.byRef, "master")
        ? hub.byRef["master"]
        : undefined;

    if (refMeta) {
      const hasAuthoritativeManifest =
        Array.isArray(refMeta.deployments) && refMeta.deployments.length > 0;
      resolved = {
        ...resolved,
        ...(refMeta.packageBytes !== undefined ? { packageBytes: refMeta.packageBytes } : {}),
        ...(refMeta.staticVramBytes !== undefined ? { staticVramBytes: refMeta.staticVramBytes } : {}),
        ...(refMeta.staticHostBytes !== undefined ? { staticHostBytes: refMeta.staticHostBytes } : {}),
        ...(refMeta.hasDevicePool !== undefined ? { hasDevicePool: refMeta.hasDevicePool } : {}),
        ...(refMeta.maxSequenceTokens !== undefined
          ? { maxSequenceTokens: refMeta.maxSequenceTokens }
          : {}),
        ...(refMeta.maxActive !== undefined ? { maxActive: refMeta.maxActive } : {}),
        ...(refMeta.vision !== undefined ? { vision: refMeta.vision } : {}),
        ...(refMeta.speculative !== undefined ? { speculative: refMeta.speculative } : {}),
        ...(refMeta.tools !== undefined ? { tools: refMeta.tools } : {}),
        ...(refMeta.reasoning !== undefined ? { reasoning: refMeta.reasoning } : {}),
        ...(refMeta.recipe !== undefined ? { recipe: refMeta.recipe } : {}),
        ...(refMeta.checkpointRepository !== undefined
          ? { checkpointRepository: refMeta.checkpointRepository }
          : {}),
        ...(refMeta.deployments !== undefined ? { deployments: refMeta.deployments } : {}),
        ...(refMeta.hasAstrolabeJson !== undefined
          ? { hasAstrolabeJson: refMeta.hasAstrolabeJson }
          : {}),
        ...(refMeta.hasCatalogueJson !== undefined
          ? { hasCatalogueJson: refMeta.hasCatalogueJson }
          : {}),
      };
      // When flare.manifest decoded authoritatively for this branch, do not leak repo-wide
      // vision/speculative tags onto sibling branches whose manifest lacks them.
      if (hasAuthoritativeManifest) {
        if (!refMeta.vision) delete resolved.vision;
        if (!refMeta.speculative) delete resolved.speculative;
      }
    }
  }

  return resolved;
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchLiveFallbackFile(
  url: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<{
  repos: Record<string, HubRepoMetadata>;
  baseModels: Record<string, HubBaseModelMetadata>;
}> {
  try {
    const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
    if (!res.ok) return { repos: {}, baseModels: {} };
    const parsed = (await res.json()) as Partial<HubMetadataFile>;
    const repos =
      parsed && typeof parsed.repos === "object" && parsed.repos !== null && !Array.isArray(parsed.repos)
        ? parsed.repos
        : {};
    const baseModels =
      parsed &&
      typeof parsed.baseModels === "object" &&
      parsed.baseModels !== null &&
      !Array.isArray(parsed.baseModels)
        ? parsed.baseModels
        : {};
    return { repos, baseModels };
  } catch {
    return { repos: {}, baseModels: {} };
  }
}

export async function fetchLiveFallbackMetadata(
  url: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Record<string, HubRepoMetadata>> {
  const { repos } = await fetchLiveFallbackFile(url, fetchImpl, timeoutMs);
  return repos;
}

interface HfModelApiResponse {
  downloads?: number;
  likes?: number;
  createdAt?: string;
  lastModified?: string;
  gated?: boolean | string;
  pipeline_tag?: string;
  tags?: string[];
  safetensors?: {
    total?: number;
    parameters?: Record<string, number>;
  };
  config?: {
    model_type?: string;
    architectures?: string[];
    quantization_config?: unknown;
  };
  cardData?: {
    license?: string;
    license_name?: string;
    pipeline_tag?: string;
  };
}

const ARXIV_TAG_RE = /^arxiv:(\d{4}\.\d{4,5}(?:v\d+)?)$/i;
const SAFE_SHORT_TOKEN_RE = /^[A-Za-z0-9._-]{1,80}$/;
const PACKED_STORAGE_DTYPES = new Set(["U8", "UINT8", "I32", "INT32", "U32", "UINT32"]);

function normalizeIsoTimestamp(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function extractHubBaseModelMetadata(
  raw: HfModelApiResponse,
  checkedAt: string,
): HubBaseModelMetadata {
  const license = extractHubLicense(raw);
  const rawPipelineCandidate =
    (typeof raw.pipeline_tag === "string" && raw.pipeline_tag.trim().toLowerCase()) ||
    (typeof raw.cardData?.pipeline_tag === "string" &&
      raw.cardData.pipeline_tag.trim().toLowerCase()) ||
    "";
  const rawPipeline = SAFE_SHORT_TOKEN_RE.test(rawPipelineCandidate)
    ? rawPipelineCandidate
    : undefined;

  const rawTotal =
    typeof raw.safetensors?.total === "number" &&
    Number.isFinite(raw.safetensors.total) &&
    raw.safetensors.total > 0
      ? Math.round(raw.safetensors.total)
      : undefined;

  let bestDtype: string | undefined;
  let bestCount = 0;
  let packedCount = 0;
  const rawParams = raw.safetensors?.parameters;
  if (rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)) {
    for (const [dtype, count] of Object.entries(rawParams)) {
      if (
        typeof count === "number" &&
        Number.isFinite(count) &&
        count > 0 &&
        SAFE_SHORT_TOKEN_RE.test(dtype.trim())
      ) {
        const upper = dtype.trim().toUpperCase();
        if (PACKED_STORAGE_DTYPES.has(upper)) {
          packedCount += count;
        }
        if (count > bestCount) {
          bestCount = count;
          bestDtype = upper;
        }
      }
    }
  }

  // Packed sub-byte/CSF checkpoints (e.g. NVFP4 stored as U8 bytes or INT4 packed in I32)
  // report raw storage elements in HF safetensors.total rather than true parameter counts.
  // Omit parameterCount & nativeDtype rather than reporting misleading half-size / U8 figures.
  const hasPackedWeights =
    (bestDtype !== undefined && PACKED_STORAGE_DTYPES.has(bestDtype)) ||
    (rawTotal !== undefined && packedCount >= rawTotal * 0.1) ||
    (raw.config?.quantization_config !== undefined &&
      raw.config.quantization_config !== null &&
      packedCount > 0);

  const parameterCount = hasPackedWeights ? undefined : rawTotal;
  const nativeDtype = hasPackedWeights ? undefined : bestDtype;

  const rawModelType =
    typeof raw.config?.model_type === "string" ? raw.config.model_type.trim() : "";
  const modelType = SAFE_SHORT_TOKEN_RE.test(rawModelType) ? rawModelType : undefined;

  const rawArchClass =
    Array.isArray(raw.config?.architectures) && typeof raw.config.architectures[0] === "string"
      ? raw.config.architectures[0].trim()
      : "";
  const architectureClass = SAFE_SHORT_TOKEN_RE.test(rawArchClass) ? rawArchClass : undefined;

  let arxivId: string | undefined;
  if (Array.isArray(raw.tags)) {
    for (const tag of raw.tags) {
      if (typeof tag !== "string") continue;
      const m = tag.trim().match(ARXIV_TAG_RE);
      if (m?.[1]) {
        arxivId = m[1];
        break;
      }
    }
  }

  const createdAt = normalizeIsoTimestamp(raw.createdAt);
  const lastModified = normalizeIsoTimestamp(raw.lastModified);
  const downloads =
    typeof raw.downloads === "number" && Number.isFinite(raw.downloads) && raw.downloads >= 0
      ? Math.round(raw.downloads)
      : undefined;
  const likes =
    typeof raw.likes === "number" && Number.isFinite(raw.likes) && raw.likes >= 0
      ? Math.round(raw.likes)
      : undefined;

  return {
    ...(downloads !== undefined ? { downloads } : {}),
    ...(likes !== undefined ? { likes } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(lastModified ? { lastModified } : {}),
    ...(license ? { license } : {}),
    ...(rawPipeline ? { pipelineTag: rawPipeline } : {}),
    ...(parameterCount !== undefined ? { parameterCount } : {}),
    ...(nativeDtype ? { nativeDtype } : {}),
    ...(modelType ? { modelType } : {}),
    ...(architectureClass ? { architectureClass } : {}),
    ...(arxivId ? { arxivId } : {}),
    ...(raw.gated !== undefined ? { gated: Boolean(raw.gated) } : {}),
    checkedAt,
  };
}

const MAX_HUB_LICENSE_LENGTH = 80;

export function normalizeLicenseSlug(raw: string): string | undefined {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[\s,/]+/g, "-")
    .replace(/[^a-z0-9.+_-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_HUB_LICENSE_LENGTH);
  if (!slug || slug === "other") return undefined;
  if (slug === "apache-license-2.0") return "apache-2.0";
  return slug;
}

export function extractHubLicense(data: HfModelApiResponse): string | undefined {
  const cardLicense =
    typeof data.cardData?.license === "string" ? normalizeLicenseSlug(data.cardData.license) : undefined;
  if (cardLicense) {
    return cardLicense;
  }

  const cardLicenseName =
    typeof data.cardData?.license_name === "string"
      ? normalizeLicenseSlug(data.cardData.license_name)
      : undefined;
  if (cardLicenseName) {
    return cardLicenseName;
  }

  if (Array.isArray(data.tags)) {
    for (const raw of data.tags) {
      if (typeof raw !== "string") continue;
      const lower = raw.trim().toLowerCase();
      if (lower.startsWith("license:")) {
        const val = normalizeLicenseSlug(lower.slice("license:".length));
        if (val) return val;
      }
    }
  }

  return undefined;
}

export function extractHubCapabilities(data: HfModelApiResponse): {
  pipelineTag?: string;
  vision?: boolean;
  speculative?: boolean;
} {
  const rawPipeline =
    typeof data.pipeline_tag === "string" && data.pipeline_tag.trim()
      ? data.pipeline_tag.trim().toLowerCase()
      : typeof data.cardData?.pipeline_tag === "string" && data.cardData.pipeline_tag.trim()
        ? data.cardData.pipeline_tag.trim().toLowerCase()
        : undefined;

  const lowerTags = new Set<string>();
  if (Array.isArray(data.tags)) {
    for (const raw of data.tags) {
      if (typeof raw === "string" && raw.trim()) {
        lowerTags.add(raw.trim().toLowerCase());
      }
    }
  }

  const vision =
    rawPipeline === "image-text-to-text" ||
    lowerTags.has("vision") ||
    lowerTags.has("multimodal") ||
    lowerTags.has("image-text-to-text");

  const speculative =
    lowerTags.has("speculative-decoding") ||
    lowerTags.has("mtp") ||
    lowerTags.has("dflash") ||
    lowerTags.has("dflash2") ||
    lowerTags.has("dflash-2") ||
    lowerTags.has("dspark");

  return {
    ...(rawPipeline ? { pipelineTag: rawPipeline } : {}),
    ...(vision ? { vision: true } : {}),
    ...(speculative ? { speculative: true } : {}),
  };
}

interface HfRefsApiResponse {
  branches?: Array<{ name?: string }>;
  tags?: Array<{ name?: string }>;
}

interface ModelScopeApiResponse {
  Code?: number;
  Message?: string;
  Data?: {
    Downloads?: number;
    Stars?: number;
    LastUpdatedTime?: number | string;
    License?: string;
    Tags?: unknown;
    Tasks?: Array<{ Name?: string }>;
  };
}

interface ModelScopeRevisionsResponse {
  Code?: number;
  Data?: {
    RevisionMap?: {
      Branches?: Array<{ RevisionName?: string }>;
      Tags?: Array<{ RevisionName?: string }>;
    };
  };
}

function parseModelScopeTimestamp(raw: number | string | undefined): string | undefined {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
  }
  return undefined;
}

async function fetchModelScopeMetadata(
  target: FetchRepoTarget,
  fetchImpl: FetchLike,
  timeoutMs: number,
  now: string,
  prev: HubRepoMetadata | undefined,
): Promise<HubRepoMetadata> {
  const parts = target.repoFullName.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  const apiUrl = `https://modelscope.cn/api/v1/models/${encodeURIComponent(parts[0])}/${encodeURIComponent(parts[1])}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(fetchImpl, apiUrl, timeoutMs);
  } catch {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  if (res.status === 404) {
    return { health: "missing", errorCount: 0, checkedAt: now };
  }

  if (res.status === 401 || res.status === 403) {
    return { health: "restricted", errorCount: 0, checkedAt: now };
  }

  if (!res.ok) {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  let body: ModelScopeApiResponse;
  try {
    body = (await res.json()) as ModelScopeApiResponse;
  } catch {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  if (typeof body.Code === "number" && body.Code !== 200) {
    const msg = (body.Message ?? "").toLowerCase();
    if (
      body.Code === 10010203001 ||
      msg.includes("not exist") ||
      msg.includes("not found") ||
      msg.includes("不存在")
    ) {
      return { health: "missing", errorCount: 0, checkedAt: now };
    }
    if (
      body.Code === 401 ||
      body.Code === 403 ||
      msg.includes("permission") ||
      msg.includes("forbidden") ||
      msg.includes("权限")
    ) {
      return { health: "restricted", errorCount: 0, checkedAt: now };
    }
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  const data = body.Data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  const lastModified = parseModelScopeTimestamp(data.LastUpdatedTime);
  const license = typeof data.License === "string" ? normalizeLicenseSlug(data.License) : undefined;

  const lowerTokens = new Set<string>();
  if (Array.isArray(data.Tags)) {
    for (const t of data.Tags) {
      if (typeof t === "string" && t.trim()) lowerTokens.add(t.trim().toLowerCase());
    }
  }
  if (Array.isArray(data.Tasks)) {
    for (const task of data.Tasks) {
      if (typeof task?.Name === "string" && task.Name.trim()) {
        lowerTokens.add(task.Name.trim().toLowerCase());
      }
    }
  }

  const vision =
    lowerTokens.has("image-text-to-text") ||
    lowerTokens.has("vision") ||
    lowerTokens.has("multimodal") ||
    lowerTokens.has("visual-question-answering");
  const speculative =
    lowerTokens.has("speculative-decoding") ||
    lowerTokens.has("mtp") ||
    lowerTokens.has("dflash") ||
    lowerTokens.has("dflash2") ||
    lowerTokens.has("dflash-2") ||
    lowerTokens.has("dspark");

  const metadata: HubRepoMetadata = {
    ...(typeof data.Downloads === "number" ? { downloads: data.Downloads } : {}),
    ...(typeof data.Stars === "number" ? { likes: data.Stars } : {}),
    ...(lastModified ? { lastModified } : {}),
    ...(license ? { license } : {}),
    ...(vision ? { vision: true } : {}),
    ...(speculative ? { speculative: true } : {}),
    gated: false,
    health: "ok",
    errorCount: 0,
    checkedAt: now,
  };

  if (target.needsRefs) {
    try {
      const revsRes = await fetchWithTimeout(fetchImpl, `${apiUrl}/revisions`, timeoutMs);
      if (revsRes.ok) {
        const revsData = (await revsRes.json()) as ModelScopeRevisionsResponse;
        const revMap = revsData?.Data?.RevisionMap;
        if (revMap && typeof revMap === "object") {
          const refNames = [
            ...(revMap.Branches ?? [])
              .map((b) => b.RevisionName)
              .filter((n): n is string => typeof n === "string" && n.length > 0),
            ...(revMap.Tags ?? [])
              .map((t) => t.RevisionName)
              .filter((n): n is string => typeof n === "string" && n.length > 0),
          ];
          metadata.refs = refNames;
        } else if (prev?.refs) {
          metadata.refs = prev.refs;
        }
      } else if (prev?.refs) {
        metadata.refs = prev.refs;
      }
    } catch {
      if (prev?.refs) metadata.refs = prev.refs;
    }
  }

  return metadata;
}

export interface FetchRepoTarget {
  repoKey: string;
  host: string;
  repoFullName: string;
  needsRefs: boolean;
  refPaths?: string[];
}

export interface FetchHubOptions {
  fetchImpl?: FetchLike;
  fallbackRepos?: Record<string, HubRepoMetadata>;
  fallbackBaseModels?: Record<string, HubBaseModelMetadata>;
  releases?: readonly NormalizedRelease[];
  timeoutMs?: number;
  concurrency?: number;
  now?: string;
  includeManifests?: boolean;
}

function parseOwnerRepoPair(repoFullName: string): [string, string] | null {
  const parts = repoFullName.split("/");
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (
    !owner ||
    !repo ||
    owner === "." ||
    owner === ".." ||
    repo === "." ||
    repo === ".." ||
    owner.includes("..") ||
    repo.includes("..") ||
    !SAFE_SHORT_TOKEN_RE.test(owner) ||
    !SAFE_SHORT_TOKEN_RE.test(repo)
  ) {
    return null;
  }
  return [owner, repo];
}

export async function fetchBaseModelMetadata(
  host: string,
  repoFullName: string,
  options: {
    fetchImpl?: FetchLike;
    timeoutMs?: number;
    now?: string;
    prev?: HubBaseModelMetadata;
  } = {},
): Promise<HubBaseModelMetadata | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? new Date().toISOString();
  const prev = options.prev;

  const pair = parseOwnerRepoPair(repoFullName);
  if (!pair) return null;
  const [owner, repo] = pair;
  const encodedPath = `${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

  if (host === "huggingface") {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://huggingface.co/api/models/${encodedPath}`,
        timeoutMs,
      );
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) {
        return { gated: true, checkedAt: now };
      }
      if (!res.ok) return prev ?? null;
      const data = (await res.json()) as HfModelApiResponse;
      return extractHubBaseModelMetadata(data, now);
    } catch {
      return prev ?? null;
    }
  }

  if (host === "modelscope") {
    try {
      const res = await fetchWithTimeout(
        fetchImpl,
        `https://modelscope.cn/api/v1/models/${encodedPath}`,
        timeoutMs,
      );
      if (res.status === 404) return null;
      if (res.status === 401 || res.status === 403) {
        return { gated: true, checkedAt: now };
      }
      if (!res.ok) return prev ?? null;
      const envelope = (await res.json()) as ModelScopeApiResponse;
      if (envelope?.Code === 10010203001) return null;
      if (envelope?.Code !== 200 || !envelope.Data) return prev ?? null;
      const d = envelope.Data;
      const lastModified = parseModelScopeTimestamp(d.LastUpdatedTime);
      const license =
        typeof d.License === "string" && d.License.trim().length > 0
          ? normalizeLicenseSlug(d.License)
          : undefined;
      const downloads =
        typeof d.Downloads === "number" && Number.isFinite(d.Downloads) && d.Downloads >= 0
          ? Math.round(d.Downloads)
          : undefined;
      const likes =
        typeof d.Stars === "number" && Number.isFinite(d.Stars) && d.Stars >= 0
          ? Math.round(d.Stars)
          : undefined;
      return {
        ...(downloads !== undefined ? { downloads } : {}),
        ...(likes !== undefined ? { likes } : {}),
        ...(lastModified ? { lastModified } : {}),
        ...(license ? { license } : {}),
        checkedAt: now,
      };
    } catch {
      return prev ?? null;
    }
  }

  return prev ?? null;
}

export async function fetchRepoMetadata(
  target: FetchRepoTarget,
  options: FetchHubOptions = {},
): Promise<HubRepoMetadata> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const now = options.now ?? new Date().toISOString();
  const prev = options.fallbackRepos?.[target.repoKey];

  if (target.host === "modelscope") {
    return fetchModelScopeMetadata(target, fetchImpl, timeoutMs, now, prev);
  }

  if (target.host !== "huggingface") {
    return prev
      ? { ...prev, checkedAt: now }
      : { health: "error", errorCount: 1, checkedAt: now };
  }

  const baseUrl = `https://huggingface.co/api/models/${target.repoFullName}`;

  let res: Response;
  try {
    res = await fetchWithTimeout(fetchImpl, baseUrl, timeoutMs);
  } catch {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  if (res.status === 404) {
    return { health: "missing", errorCount: 0, checkedAt: now };
  }

  if (res.status === 401 || res.status === 403) {
    return { health: "restricted", errorCount: 0, checkedAt: now };
  }

  if (!res.ok) {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  let data: HfModelApiResponse;
  try {
    data = (await res.json()) as HfModelApiResponse;
  } catch {
    return {
      ...(prev ?? {}),
      health: "error",
      errorCount: (prev?.errorCount ?? 0) + 1,
      checkedAt: now,
    };
  }

  const isGated = Boolean(data.gated);
  const license = extractHubLicense(data);
  const caps = extractHubCapabilities(data);
  const metadata: HubRepoMetadata = {
    ...(typeof data.downloads === "number" ? { downloads: data.downloads } : {}),
    ...(typeof data.likes === "number" ? { likes: data.likes } : {}),
    ...(typeof data.lastModified === "string" ? { lastModified: data.lastModified } : {}),
    ...(license ? { license } : {}),
    ...(caps.pipelineTag ? { pipelineTag: caps.pipelineTag } : {}),
    ...(caps.vision ? { vision: true } : {}),
    ...(caps.speculative ? { speculative: true } : {}),
    gated: isGated,
    health: isGated ? "restricted" : "ok",
    errorCount: 0,
    checkedAt: now,
  };

  if (target.needsRefs && !isGated) {
    try {
      const refsRes = await fetchWithTimeout(fetchImpl, `${baseUrl}/refs`, timeoutMs);
      if (refsRes.ok) {
        const refsData = (await refsRes.json()) as HfRefsApiResponse;
        const refNames = [
          ...(refsData.branches ?? []).map((b) => b.name).filter((n): n is string => Boolean(n)),
          ...(refsData.tags ?? []).map((t) => t.name).filter((n): n is string => Boolean(n)),
        ];
        metadata.refs = refNames;
      } else if (prev?.refs) {
        metadata.refs = prev.refs;
      }
    } catch {
      if (prev?.refs) metadata.refs = prev.refs;
    }
  }

  if (options.includeManifests && !isGated && metadata.health === "ok") {
    const [publisher, repo] = target.repoFullName.split("/");
    if (publisher && repo) {
      const refSet = new Set<string>();
      const rawPaths = target.refPaths && target.refPaths.length > 0 ? target.refPaths : [""];
      for (const rp of rawPaths) {
        refSet.add(resolveRefKey(rp || null, metadata.refs));
      }

      const byRef: Record<string, HubRefMetadata> = Object.create(null);
      for (const ref of refSet) {
        if (metadata.refs && metadata.refs.length > 0 && !metadata.refs.includes(ref)) {
          continue;
        }
        const [treeStats, manifestSummary] = await Promise.all([
          fetchHfTreeRefStats(publisher, repo, ref, fetchImpl, timeoutMs),
          fetchHfCoreManifest(publisher, repo, ref, fetchImpl, timeoutMs),
        ]);

        const prevRef =
          prev?.byRef && Object.hasOwn(prev.byRef, ref) ? prev.byRef[ref] : undefined;

        // Build fresh tree fields when treeStats succeeded; only fall back to prevRef's tree fields on fetch failure
        const treePart: HubRefMetadata =
          treeStats !== null
            ? {
                ...(treeStats.packageBytes !== undefined
                  ? { packageBytes: treeStats.packageBytes }
                  : {}),
                ...(treeStats.hasPoolDeployment ? { hasDevicePool: true } : {}),
                ...(treeStats.hasAstrolabeJson ? { hasAstrolabeJson: true } : {}),
                ...(treeStats.hasCatalogueJson ? { hasCatalogueJson: true } : {}),
              }
            : prevRef
              ? {
                  ...(prevRef.packageBytes !== undefined
                    ? { packageBytes: prevRef.packageBytes }
                    : {}),
                  ...(prevRef.hasAstrolabeJson ? { hasAstrolabeJson: true } : {}),
                  ...(prevRef.hasCatalogueJson ? { hasCatalogueJson: true } : {}),
                }
              : {};

        // Build fresh manifest fields when manifestSummary succeeded; only fall back to prevRef's manifest fields on fetch failure
        const manifestPart: HubRefMetadata =
          manifestSummary !== null
            ? manifestSummary
            : prevRef
              ? {
                  ...(prevRef.staticVramBytes !== undefined
                    ? { staticVramBytes: prevRef.staticVramBytes }
                    : {}),
                  ...(prevRef.staticHostBytes !== undefined
                    ? { staticHostBytes: prevRef.staticHostBytes }
                    : {}),
                  ...(prevRef.hasDevicePool !== undefined
                    ? { hasDevicePool: prevRef.hasDevicePool }
                    : {}),
                  ...(prevRef.maxSequenceTokens !== undefined
                    ? { maxSequenceTokens: prevRef.maxSequenceTokens }
                    : {}),
                  ...(prevRef.maxActive !== undefined ? { maxActive: prevRef.maxActive } : {}),
                  ...(prevRef.vision !== undefined ? { vision: prevRef.vision } : {}),
                  ...(prevRef.speculative !== undefined
                    ? { speculative: prevRef.speculative }
                    : {}),
                  ...(prevRef.tools !== undefined ? { tools: prevRef.tools } : {}),
                  ...(prevRef.reasoning !== undefined ? { reasoning: prevRef.reasoning } : {}),
                  ...(prevRef.recipe !== undefined ? { recipe: prevRef.recipe } : {}),
                  ...(prevRef.checkpointRepository !== undefined
                    ? { checkpointRepository: prevRef.checkpointRepository }
                    : {}),
                  ...(prevRef.deployments !== undefined
                    ? { deployments: prevRef.deployments }
                    : {}),
                }
              : {};

        const merged: HubRefMetadata = {
          ...treePart,
          ...manifestPart,
        };

        // If manifest found resident non-pool deployments, keep manifest's authoritative hasDevicePool
        if (manifestSummary && manifestSummary.deployments && manifestSummary.deployments.length > 0) {
          if (manifestSummary.hasDevicePool === undefined) {
            delete merged.hasDevicePool;
          }
        }

        if (Object.keys(merged).length > 0) {
          byRef[ref] = merged;
        }
      }

      if (Object.keys(byRef).length > 0) {
        metadata.byRef = byRef;
      }
    }
  } else if (prev?.byRef) {
    metadata.byRef = prev.byRef;
  }

  return metadata;
}

export async function fetchAllHubMetadata(
  cores: readonly NormalizedCore[],
  options: FetchHubOptions = {},
): Promise<HubMetadataFile> {
  const now = options.now ?? new Date().toISOString();
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);

  const targetsByKey = new Map<string, FetchRepoTarget>();
  for (const core of cores) {
    const existing = targetsByKey.get(core.repoKey);
    const refPath = core.explicitRefPath ?? "";
    if (existing) {
      if (core.explicitRefPath !== null) existing.needsRefs = true;
      if (existing.refPaths && !existing.refPaths.includes(refPath)) {
        existing.refPaths.push(refPath);
      }
    } else {
      targetsByKey.set(core.repoKey, {
        repoKey: core.repoKey,
        host: core.host,
        repoFullName: core.repoFullName,
        needsRefs: core.explicitRefPath !== null,
        refPaths: [refPath],
      });
    }
  }

  const targets = [...targetsByKey.values()];
  const repos: Record<string, HubRepoMetadata> = {};
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < targets.length) {
      const idx = nextIndex++;
      const target = targets[idx];
      if (!target) break;
      repos[target.repoKey] = await fetchRepoMetadata(target, { ...options, now });
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, () => worker()));

  let baseModels: Record<string, HubBaseModelMetadata> | undefined;
  if (options.releases && options.releases.length > 0) {
    const baseTargetsByKey = new Map<string, { repoKey: string; host: string; repoFullName: string }>();
    for (const rel of options.releases) {
      const parsed = parseBaseModelUrl(rel.baseModel);
      if (!parsed.ok) continue;
      if (!baseTargetsByKey.has(parsed.repoKey)) {
        baseTargetsByKey.set(parsed.repoKey, {
          repoKey: parsed.repoKey,
          host: parsed.host,
          repoFullName: `${parsed.publisher}/${parsed.repo}`,
        });
      }
    }
    const baseTargets = [...baseTargetsByKey.values()];
    const collected: Record<string, HubBaseModelMetadata> = {};
    let bmIndex = 0;

    async function baseModelWorker() {
      while (bmIndex < baseTargets.length) {
        const idx = bmIndex++;
        const t = baseTargets[idx];
        if (!t) break;
        const prevBase =
          options.fallbackBaseModels && Object.hasOwn(options.fallbackBaseModels, t.repoKey)
            ? options.fallbackBaseModels[t.repoKey]
            : undefined;
        const meta = await fetchBaseModelMetadata(t.host, t.repoFullName, {
          fetchImpl: options.fetchImpl,
          timeoutMs: options.timeoutMs,
          now,
          prev: prevBase,
        });
        if (meta) {
          collected[t.repoKey] = meta;
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, baseTargets.length) }, () => baseModelWorker()),
    );
    if (Object.keys(collected).length > 0) {
      baseModels = collected;
    }
  }

  return {
    refreshedAt: now,
    repos,
    ...(baseModels ? { baseModels } : {}),
  };
}
