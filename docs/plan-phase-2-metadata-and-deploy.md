# Phase 2: Unified Hugging Face Metadata, Link Health & PR Advisory Check Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and test the unified Hugging Face Hub metadata + link-health fetcher (with live-site JSON fallback and `error_count` persistence), per-branch `/refs` verification, and the PR advisory link-health check wired into `ci.yml`.

**Architecture:** All Hugging Face API logic lives in a pure, dependency-injected module (`src/lib/hub.ts`) that accepts a `fetch` implementation so every status transition (`ok`, `missing` 404, `missing` branch, slashed branch refs, `restricted` 401/403 or `gated`, and transient `error` fallback preserving previous metadata) is unit-tested deterministically without network access. `src/lib/loader.ts` resolves per-core branch health from the repo's fetched `refs` list when attaching `HubRepoMetadata`. Two thin CLI scripts (`scripts/fetch-hub-metadata.ts` and `scripts/check-changed-links.ts`) expose the workflow steps for `deploy.yml` (Phase 3) and `ci.yml`.

**Tech Stack:** Node 22+ (native `fetch`), TypeScript 5, Vitest, `tsx`, GitHub Actions.

---

## File Structure

- Modify: `src/lib/types.ts` — add optional `refs?: string[]` to `HubRepoMetadata` and export `HubMetadataFile`.
- Modify: `src/lib/loader.ts` — when attaching `HubRepoMetadata` to a `NormalizedCore`, check `core.explicitRefPath` against `hub.refs` via `matchesAnyRef` so a missing branch flags only that core entry as `missing`.
- Create: `src/lib/hub.ts` — `matchesAnyRef`, `fetchLiveFallbackMetadata`, `fetchRepoMetadata`, `fetchAllHubMetadata`, and `checkCoreLinks`.
- Create: `tests/hub.test.ts` — deterministic unit tests covering all HF API responses, slashed branch matching, gated strings (`"manual"`/`"auto"`), fallback caching, `errorCount` increment/reset, and per-branch health resolution in `loadCatalogue`.
- Create: `scripts/fetch-hub-metadata.ts` — CLI script (`npm run fetch:hub`) that loads `cores/`, optionally fetches live `hub-metadata.json` fallback, queries unique HF repos with bounded concurrency, and writes `dist/hub-metadata.json`.
- Create: `scripts/check-changed-links.ts` — CLI script (`npm run check:links`) for PR advisory link checks on changed `cores/**/*.yml` files, writing a clean Markdown table to stdout and `GITHUB_STEP_SUMMARY` without failing on transient `error`s.
- Modify: `package.json` — add `fetch:hub` and `check:links` scripts.
- Modify: `.github/workflows/ci.yml` — add PR advisory link-health check step (using `continue-on-error: true` and zero secrets).

---

### Task 1: Core Hub Metadata, Ref Matching & Link-Health Engine

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/loader.ts`
- Create: `src/lib/hub.ts`
- Test: `tests/hub.test.ts`

- [ ] **Step 1: Write the failing tests in `tests/hub.test.ts`**

```ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  fetchAllHubMetadata,
  fetchLiveFallbackMetadata,
  matchesAnyRef,
  type FetchLike,
} from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubMetadataFile, HubRepoMetadata, NormalizedCore } from "../src/lib/types.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:org/model:gb10:",
    repoKey: "huggingface:org/model",
    releaseId: "model",
    releaseName: "Model",
    company: "Org",
    companySlug: "org",
    family: "Model",
    type: "llm",
    baseModel: "https://huggingface.co/org/base",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/org/model",
    host: "huggingface",
    publisher: "org",
    repo: "model",
    repoFullName: "org/model",
    explicitRefPath: null,
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark"],
    build: null,
    tp: [1],
    added: "2026-12-20",
    quant: { method: "fp8" },
    techniques: [],
    notes: null,
    searchText: "model",
    ...overrides,
  };
}

describe("matchesAnyRef", () => {
  it("matches exact branches, file paths under a branch, and slashed branch names", () => {
    const refs = ["main", "gb10", "releases/gb202"];
    expect(matchesAnyRef("gb10", refs)).toBe(true);
    expect(matchesAnyRef("gb10/README.md", refs)).toBe(true);
    expect(matchesAnyRef("releases/gb202", refs)).toBe(true);
    expect(matchesAnyRef("releases/gb202/README.md", refs)).toBe(true);
    expect(matchesAnyRef("gb10-tp2", refs)).toBe(false);
    expect(matchesAnyRef("gb300", refs)).toBe(false);
  });
});

describe("fetchAllHubMetadata", () => {
  it("fetches repo metadata once per unique repo and only queries /refs when an explicit ref exists", async () => {
    const calls: string[] = [];
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://huggingface.co/api/models/org/model") {
        return jsonResponse({
          downloads: 420,
          likes: 15,
          lastModified: "2026-12-19T12:00:00.000Z",
          gated: false,
        });
      }
      if (url === "https://huggingface.co/api/models/org/model/refs") {
        return jsonResponse({
          branches: [{ name: "main" }, { name: "gb10" }],
          tags: [{ name: "v1" }],
        });
      }
      return new Response("not found", { status: 404 });
    };

    const cores = [
      makeCore({ id: "1", explicitRefPath: "gb10/README.md" }),
      makeCore({ id: "2", hardware: "gb202", explicitRefPath: "gb202" }),
    ];

    const result = await fetchAllHubMetadata(cores, {
      fetchImpl: fakeFetch,
      now: "2026-12-20T00:00:00.000Z",
    });

    expect(calls).toEqual([
      "https://huggingface.co/api/models/org/model",
      "https://huggingface.co/api/models/org/model/refs",
    ]);
    expect(result.repos["huggingface:org/model"]).toEqual({
      downloads: 420,
      likes: 15,
      lastModified: "2026-12-19T12:00:00.000Z",
      gated: false,
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00.000Z",
      refs: ["main", "gb10", "v1"],
    });
  });

  it("classifies 404 as missing, 401/403 as restricted, and gated strings as restricted with stats", async () => {
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/org/gone")) return new Response("missing", { status: 404 });
      if (url.endsWith("/org/private")) return new Response("unauth", { status: 401 });
      if (url.endsWith("/org/gated")) {
        return jsonResponse({ downloads: 99, likes: 7, lastModified: "2026-12-18T00:00:00Z", gated: "manual" });
      }
      return new Response("unexpected", { status: 500 });
    };

    const cores = [
      makeCore({ id: "1", repoKey: "huggingface:org/gone", repo: "gone", repoFullName: "org/gone" }),
      makeCore({ id: "2", repoKey: "huggingface:org/private", repo: "private", repoFullName: "org/private" }),
      makeCore({ id: "3", repoKey: "huggingface:org/gated", repo: "gated", repoFullName: "org/gated" }),
    ];

    const result = await fetchAllHubMetadata(cores, {
      fetchImpl: fakeFetch,
      now: "2026-12-20T00:00:00.000Z",
    });

    expect(result.repos["huggingface:org/gone"]?.health).toBe("missing");
    expect(result.repos["huggingface:org/private"]?.health).toBe("restricted");
    expect(result.repos["huggingface:org/gated"]).toMatchObject({
      health: "restricted",
      gated: true,
      downloads: 99,
      likes: 7,
      errorCount: 0,
    });
  });

  it("preserves fallback metadata and increments errorCount on 5xx/network errors, resetting on recovery", async () => {
    const previous: Record<string, HubRepoMetadata> = {
      "huggingface:org/flaky": {
        downloads: 300,
        likes: 10,
        lastModified: "2026-12-15T00:00:00Z",
        gated: false,
        health: "ok",
        errorCount: 1,
        checkedAt: "2026-12-19T00:00:00Z",
        refs: ["main", "gb10"],
      },
    };

    const failingFetch: FetchLike = async () => new Response("server error", { status: 503 });
    const core = makeCore({
      repoKey: "huggingface:org/flaky",
      repo: "flaky",
      repoFullName: "org/flaky",
      explicitRefPath: "gb10",
    });

    const failed = await fetchAllHubMetadata([core], {
      fetchImpl: failingFetch,
      fallbackRepos: previous,
      now: "2026-12-20T00:00:00Z",
    });

    expect(failed.repos["huggingface:org/flaky"]).toEqual({
      downloads: 300,
      likes: 10,
      lastModified: "2026-12-15T00:00:00Z",
      gated: false,
      health: "error",
      errorCount: 2,
      checkedAt: "2026-12-20T00:00:00Z",
      refs: ["main", "gb10"],
    });

    const recoveringFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/refs")) return jsonResponse({ branches: [{ name: "main" }, { name: "gb10" }] });
      return jsonResponse({ downloads: 350, likes: 12, lastModified: "2026-12-20T00:00:00Z", gated: false });
    };

    const recovered = await fetchAllHubMetadata([core], {
      fetchImpl: recoveringFetch,
      fallbackRepos: failed.repos,
      now: "2026-12-21T00:00:00Z",
    });

    expect(recovered.repos["huggingface:org/flaky"]).toMatchObject({
      downloads: 350,
      health: "ok",
      errorCount: 0,
    });
  });

  it("handles missing or unreachable live fallback JSON gracefully", async () => {
    const missingFetch: FetchLike = async () => new Response("not found", { status: 404 });
    expect(await fetchLiveFallbackMetadata("https://example.com/hub-metadata.json", missingFetch)).toEqual({});

    const validFile: HubMetadataFile = {
      refreshedAt: "2026-12-19T00:00:00Z",
      repos: {
        "huggingface:a/b": { health: "ok", errorCount: 0, checkedAt: "2026-12-19T00:00:00Z" },
      },
    };
    const okFetch: FetchLike = async () => jsonResponse(validFile);
    expect(await fetchLiveFallbackMetadata("https://example.com/hub-metadata.json", okFetch)).toEqual(
      validFile.repos,
    );
  });
});

describe("loadCatalogue per-branch health resolution", () => {
  it("marks only the entry whose referenced branch is absent from hub.refs as missing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-branch-health-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "org"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "org", "test-model.yml"),
        `name: Test Model
company: Org
family: Test
type: llm
base_model: https://huggingface.co/org/base
cores:
  - url: https://huggingface.co/org/repo/tree/gb10
    hardware: gb10
    tp: [1]
    added: 2026-12-20
    quant:
      method: fp8
  - url: https://huggingface.co/org/repo/tree/gb202
    hardware: gb202
    tp: [1]
    added: 2026-12-20
    quant:
      method: fp8
`,
      );

      const hubMap: Record<string, HubRepoMetadata> = {
        "huggingface:org/repo": {
          downloads: 100,
          likes: 5,
          lastModified: "2026-12-20T00:00:00Z",
          gated: false,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-20T00:00:00Z",
          refs: ["main", "gb10"],
        },
      };

      const { catalogue, issues } = loadCatalogue(tmpDir, hubMap, "2026-12-20T00:00:00Z");
      expect(issues).toEqual([]);
      const gb10 = catalogue.cores.find((c) => c.hardware === "gb10");
      const gb202 = catalogue.cores.find((c) => c.hardware === "gb202");
      expect(gb10?.hub?.health).toBe("ok");
      expect(gb202?.hub?.health).toBe("missing");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/hub.test.ts`
Expected: FAIL — cannot resolve `../src/lib/hub.js`.

- [ ] **Step 3: Update `src/lib/types.ts`, implement `src/lib/hub.ts`, and update `src/lib/loader.ts`**

Add `refs?: string[]` and `HubMetadataFile` to `src/lib/types.ts`:
```ts
export interface HubRepoMetadata {
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean;
  health: LinkHealthStatus;
  errorCount: number;
  checkedAt: string;
  refs?: string[];
}

export interface HubMetadataFile {
  refreshedAt: string;
  repos: Record<string, HubRepoMetadata>;
}
```

Implement `src/lib/hub.ts`:
```ts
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
```

In `src/lib/loader.ts`, import `resolveCoreHubMetadata` from `./hub.js` and use:
```ts
if (Object.hasOwn(hubMetadataMap, parsed.repoKey)) {
  const hub = hubMetadataMap[parsed.repoKey];
  if (hub) normalized.hub = resolveCoreHubMetadata(hub, parsed.explicitRefPath);
}
```

- [ ] **Step 4: Run tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS (all existing 28 tests + 5 new hub tests = 33 tests, 0 TS errors).

- [ ] **Step 5: Commit**

```bash
git add src/lib/types.ts src/lib/hub.ts src/lib/loader.ts tests/hub.test.ts
git commit -m "feat: add unified HF metadata fetcher and per-branch link health"
```

---

### Task 2: Unified Hub Fetch CLI Script (`scripts/fetch-hub-metadata.ts`)

**Files:**
- Create: `scripts/fetch-hub-metadata.ts`
- Modify: `package.json`

- [ ] **Step 1: Create `scripts/fetch-hub-metadata.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { fetchAllHubMetadata, fetchLiveFallbackMetadata } from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubRepoMetadata } from "../src/lib/types.js";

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

  const { catalogue, issues } = loadCatalogue(coresDir);
  if (issues.length > 0) {
    console.error(`Cannot fetch Hub metadata: ${issues.length} validation error(s) in ${coresDir}`);
    for (const issue of issues) {
      console.error(`  - ${issue.file} [${issue.field}]: ${issue.message}`);
    }
    process.exit(1);
  }

  let fallbackRepos: Record<string, HubRepoMetadata> = {};
  if (!skipFallback && fallbackUrl) {
    fallbackRepos = await fetchLiveFallbackMetadata(fallbackUrl);
    const cachedCount = Object.keys(fallbackRepos).length;
    if (cachedCount > 0) {
      console.log(`Loaded ${cachedCount} fallback repo record(s) from ${fallbackUrl}`);
    }
  }

  const metadata = await fetchAllHubMetadata(catalogue.cores, { fallbackRepos });
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(metadata, null, 2)}\n`);

  const counts = { ok: 0, missing: 0, restricted: 0, error: 0 };
  for (const repo of Object.values(metadata.repos)) {
    counts[repo.health] += 1;
  }

  console.log(
    `Wrote ${outFile} for ${Object.keys(metadata.repos).length} repo(s): ` +
      `ok=${counts.ok}, restricted=${counts.restricted}, missing=${counts.missing}, error=${counts.error}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
```

- [ ] **Step 2: Add `fetch:hub` and `check:links` scripts to `package.json`**

Add to `"scripts"` in `package.json`:
```json
"fetch:hub": "tsx scripts/fetch-hub-metadata.ts",
"check:links": "tsx scripts/check-changed-links.ts"
```

- [ ] **Step 3: Typecheck**

Run: `npm run typecheck`
Expected: exits 0.

- [ ] **Step 4: Commit**

```bash
git add scripts/fetch-hub-metadata.ts package.json
git commit -m "feat: add unified Hub metadata and link-health CLI script"
```

---

### Task 3: PR Advisory Link-Health Script & CI Wiring

**Files:**
- Create: `scripts/check-changed-links.ts`
- Modify: `.github/workflows/ci.yml`
- Test: `tests/check-changed-links.test.ts`

- [ ] **Step 1: Write failing unit test in `tests/check-changed-links.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { formatAdvisorySummary, type CoreLinkCheckRow } from "../scripts/check-changed-links.js";

describe("formatAdvisorySummary", () => {
  it("formats a markdown summary table of checked core links", () => {
    const rows: CoreLinkCheckRow[] = [
      {
        file: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
        hardware: "gb10",
        url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
        health: "ok",
      },
      {
        file: "cores/deepseek/deepseek-v4-1-flash-1017.yml",
        repoFullName: "JMNI-Labs/DeepSeek-V4.1-Flash-1017-WARMIND-FLARE-GB10",
        hardware: "gb10",
        url: "https://huggingface.co/JMNI-Labs/DeepSeek-V4.1-Flash-1017-WARMIND-FLARE-GB10",
        health: "restricted",
      },
    ];

    const md = formatAdvisorySummary(rows);
    expect(md).toContain("## Advisory Link Health Check");
    expect(md).toContain("`ok`");
    expect(md).toContain("`restricted`");
    expect(md).toContain("local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE");
  });

  it("handles empty core lists cleanly", () => {
    expect(formatAdvisorySummary([])).toContain("No changed core files");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/check-changed-links.test.ts`
Expected: FAIL — cannot resolve `../scripts/check-changed-links.js`.

- [ ] **Step 3: Implement `scripts/check-changed-links.ts`**

```ts
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAllHubMetadata, resolveCoreHubMetadata } from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type { LinkHealthStatus } from "../src/lib/types.js";

export interface CoreLinkCheckRow {
  file: string;
  repoFullName: string;
  hardware: string;
  url: string;
  health: LinkHealthStatus;
}

export function formatAdvisorySummary(rows: readonly CoreLinkCheckRow[]): string {
  if (rows.length === 0) {
    return "## Advisory Link Health Check\n\nNo changed core files to check.\n";
  }

  const lines = [
    "## Advisory Link Health Check",
    "",
    "| Core | Hardware | Status | URL |",
    "| --- | --- | --- | --- |",
  ];

  for (const row of rows) {
    lines.push(`| \`${row.repoFullName}\` | \`${row.hardware}\` | \`${row.health}\` | ${row.url} |`);
  }

  const nonOk = rows.filter((r) => r.health !== "ok");
  lines.push("");
  if (nonOk.length > 0) {
    lines.push(
      `> **Advisory:** ${nonOk.length} checked link(s) returned non-\`ok\` status. Verify before merging (transient network errors do not block CI).`,
    );
  } else {
    lines.push(`All ${rows.length} checked core link(s) resolved cleanly.`);
  }
  lines.push("");

  return lines.join("\n");
}

function getChangedCoreFiles(baseRef: string): string[] {
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-only", "--diff-filter=ACMR", `${baseRef}...HEAD`, "--", "cores/"],
      { encoding: "utf8" },
    );
    return out
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.endsWith(".yml"));
  } catch {
    return [];
  }
}

async function main() {
  const args = process.argv.slice(2);
  let targetFiles: string[] = [];

  const baseIdx = args.indexOf("--base");
  if (baseIdx !== -1 && args[baseIdx + 1]) {
    targetFiles = getChangedCoreFiles(args[baseIdx + 1]!);
  } else {
    targetFiles = args.filter((a) => a.endsWith(".yml"));
  }

  const { catalogue, issues } = loadCatalogue(path.resolve("cores"));
  if (issues.length > 0) {
    console.error("Skipping advisory link check because schema validation failed.");
    process.exit(0);
  }

  const targetSet = new Set(targetFiles.map((f) => f.replace(/^cores\//, "")));
  const targetCores =
    targetSet.size > 0
      ? catalogue.cores.filter((c) => targetSet.has(`${c.companySlug}/${c.releaseId}.yml`))
      : [];

  const rows: CoreLinkCheckRow[] = [];
  if (targetCores.length > 0) {
    const metadata = await fetchAllHubMetadata(targetCores);
    for (const core of targetCores) {
      const repoMeta = metadata.repos[core.repoKey];
      const resolved = repoMeta ? resolveCoreHubMetadata(repoMeta, core.explicitRefPath) : undefined;
      rows.push({
        file: `cores/${core.companySlug}/${core.releaseId}.yml`,
        repoFullName: core.repoFullName,
        hardware: core.hardware,
        url: core.url,
        health: resolved?.health ?? "error",
      });
    }
  }

  const markdown = formatAdvisorySummary(rows);
  console.log(markdown);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntrypoint) {
  main().catch((err) => {
    console.warn("Advisory link check encountered an unexpected error:", err);
    process.exit(0);
  });
}
```

- [ ] **Step 4: Wire PR advisory step into `.github/workflows/ci.yml`**

Add `fetch-depth: 0` on PR checkout and add an advisory step (no secrets, `continue-on-error: true`):
```yaml
name: Validate Catalogue

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
        with:
          fetch-depth: 0
      - uses: actions/setup-node@39370e3970a6d050c480ffad7ff0ed4d3fdee5af # v4.1.0
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: npm run validate
      - name: Advisory link health check (changed cores)
        if: github.event_name == 'pull_request'
        continue-on-error: true
        run: npm run check:links -- --base origin/${{ github.base_ref }}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS (all tests including `tests/check-changed-links.test.ts`).

- [ ] **Step 6: Commit**

```bash
git add scripts/check-changed-links.ts tests/check-changed-links.test.ts .github/workflows/ci.yml
git commit -m "feat: add PR advisory link-health checker and wire into CI"
```

---

### Task 4: Live Dry-Run Verification & TODO Update

**Files:**
- Modify: `docs/TODO.md`

- [ ] **Step 1: Run live dry-run of unified fetcher + build**

Run: `npm run fetch:hub -- --no-fallback && npm run build:data && npm run check:links -- cores/deepseek/deepseek-v4-1-flash-1214.yml`
Expected:
- `dist/hub-metadata.json` written for all 35 unique repos (`ok=34, restricted=1, missing=0, error=0`, where the 1 `restricted` is manually gated `JMNI-Labs/DeepSeek-V4.1-Flash-1017-WARMIND-FLARE-GB10`).
- `dist/catalogue.json` written with 48 cores including live `hub` downloads/likes/`lastModified` and per-branch health.
- Advisory check outputs clean Markdown summary table for `deepseek-v4-1-flash-1214.yml`.

- [ ] **Step 2: Run full test suite & typecheck**

Run: `npm run typecheck && npm test && npm run validate`
Expected: all pass, 0 errors.

- [ ] **Step 3: Update `docs/TODO.md` Phase 2 checkboxes and commit**
