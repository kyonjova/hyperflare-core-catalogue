import type { HubMetadataFile, HubRepoMetadata, NormalizedCore } from "./types.js";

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

export function resolveCoreHubMetadata(
  hub: HubRepoMetadata,
  explicitRefPath: string | null,
): HubRepoMetadata {
  if (
    hub.health === "ok" &&
    explicitRefPath !== null &&
    hub.refs !== undefined &&
    !matchesAnyRef(explicitRefPath, hub.refs)
  ) {
    return { ...hub, health: "missing" };
  }
  return hub;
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

export async function fetchLiveFallbackMetadata(
  url: string,
  fetchImpl: FetchLike = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Record<string, HubRepoMetadata>> {
  try {
    const res = await fetchWithTimeout(fetchImpl, url, timeoutMs);
    if (!res.ok) return {};
    const parsed = (await res.json()) as Partial<HubMetadataFile>;
    if (parsed && typeof parsed.repos === "object" && parsed.repos !== null) {
      return parsed.repos;
    }
    return {};
  } catch {
    return {};
  }
}

interface HfModelApiResponse {
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean | string;
  pipeline_tag?: string;
  tags?: string[];
  cardData?: {
    license?: string;
    license_name?: string;
    pipeline_tag?: string;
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
}

export interface FetchHubOptions {
  fetchImpl?: FetchLike;
  fallbackRepos?: Record<string, HubRepoMetadata>;
  timeoutMs?: number;
  concurrency?: number;
  now?: string;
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
    if (existing) {
      if (core.explicitRefPath !== null) existing.needsRefs = true;
    } else {
      targetsByKey.set(core.repoKey, {
        repoKey: core.repoKey,
        host: core.host,
        repoFullName: core.repoFullName,
        needsRefs: core.explicitRefPath !== null,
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

  return {
    refreshedAt: now,
    repos,
  };
}
