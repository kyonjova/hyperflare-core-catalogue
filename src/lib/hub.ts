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
}

interface HfRefsApiResponse {
  branches?: Array<{ name?: string }>;
  tags?: Array<{ name?: string }>;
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
  const metadata: HubRepoMetadata = {
    ...(typeof data.downloads === "number" ? { downloads: data.downloads } : {}),
    ...(typeof data.likes === "number" ? { likes: data.likes } : {}),
    ...(typeof data.lastModified === "string" ? { lastModified: data.lastModified } : {}),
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
