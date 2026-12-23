import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import type { FetchLike } from "./hub.js";
import type {
  CatalogueData,
  NormalizedCore,
  NormalizedRelease,
  ValidationIssue,
} from "./types.js";
import { HARDWARE_LIST, type HardwareId } from "./vocab.js";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_CONCURRENCY = 2;
const DEFAULT_MODIFIED_DAYS = 7;
const MAX_RETRIES = 4;
const MAX_RETRY_SLEEP_MS = 30_000;
const MAX_AUTHOR_PAGES = 10;
const MAX_BASE_MODEL_LEN = 200;
const MAX_BRANCH_LEN = 120;
const MAX_ERROR_MSG_LEN = 300;
const MAX_DIGEST_BODY_CHARS = 60_000;
const USER_AGENT = "hyperflare-core-catalogue-discover/1.0";

const HF_ORIGIN = "https://huggingface.co";
const HF_OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;
const HF_REPO_FULL_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;
const FLARE_TAGS = new Set(["flare", "hyperflare", "flare-runtime-package"]);
const ALLOWED_CONFIG_KEYS = new Set(["publishers", "ignoreRepos", "ignoreBranches"]);
const ALLOWED_PUBLISHER_KEYS = new Set(["id", "note"]);

const HARDWARE_REGEXES: ReadonlyArray<readonly [HardwareId, RegExp]> = HARDWARE_LIST.map((h) => [
  h.id as HardwareId,
  new RegExp(`(?:^|[^a-z0-9])(?:\\d+x)?${h.id}(?:$|[^a-z0-9])`),
]);

const PURE_HW_OR_TP_BRANCH_REGEXES: ReadonlyArray<RegExp> = HARDWARE_LIST.map(
  (h) => new RegExp(`^${h.id}(?:-tp\\d+)?$`, "i"),
);

export interface TrustedPublisherEntry {
  id: string;
  note?: string;
}

export interface TrustedPublishersConfig {
  publishers: TrustedPublisherEntry[];
  ignoreRepos: string[];
  ignoreBranches: string[];
}

export interface HfAuthorModelSummary {
  id?: string;
  modelId?: string;
  lastModified?: string;
  gated?: boolean | string;
  private?: boolean;
  library_name?: string;
  tags?: string[];
  downloads?: number;
  likes?: number;
}

export interface DetectedBranchInfo {
  branch: string;
  hardware: HardwareId | null;
  tps: number[];
  hasWeights: boolean;
  deployments: string[];
  sidecars?: string[];
}

export interface DiscoveredNewRepo {
  publisher: string;
  repoFullName: string;
  url: string;
  lastModified: string | null;
  downloads: number | null;
  likes: number | null;
  baseModels: string[];
  matchedReleaseId: string | null;
  matchedReleasePath: string | null;
  branches: DetectedBranchInfo[];
  detectedHardware: HardwareId[];
  detectedTps: number[];
  sidecars?: string[];
}

export type DriftKind = "new_hardware" | "new_tp" | "new_build_branch";

export interface DriftFinding {
  kind: DriftKind;
  repoFullName: string;
  url: string;
  releaseId: string;
  releasePath: string;
  branch: string;
  branches?: string[];
  hardware: HardwareId | null;
  newTps?: number[];
  existingTps?: number[];
  details: string;
}

export interface RecentlyModifiedRepo {
  repoFullName: string;
  url: string;
  releaseId: string;
  releasePath: string;
  lastModified: string;
  latestAdded: string;
  modifiedAfterAdded: boolean;
}

export interface DiscoveryError {
  scope: "publisher" | "repo";
  target: string;
  message: string;
}

export type DiscoverMode = "all" | "new" | "drift";

export interface DiscoveryReport {
  generatedAt: string;
  mode: DiscoverMode;
  modifiedWithinDays: number;
  publishersChecked: number;
  cataloguedReposChecked: number;
  newRepos: DiscoveredNewRepo[];
  driftFindings: DriftFinding[];
  recentlyModified: RecentlyModifiedRepo[];
  errors: DiscoveryError[];
  hasActionableFindings: boolean;
}

export interface RunDiscoveryOptions {
  mode?: DiscoverMode;
  modifiedWithinDays?: number;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  concurrency?: number;
  retryDelayMs?: number;
  hfToken?: string;
  now?: Date;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function clampString(value: string, maxLen: number): string {
  const trimmed = value.trim();
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

export function encodeBranchForUrl(branch: string): string {
  return encodeURIComponent(branch).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function sanitizeMarkdownUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") {
      return `${HF_ORIGIN}/`;
    }
    return parsed
      .toString()
      .replace(/[\r\n\t ]+/g, "")
      .replace(/[()<>'"]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  } catch {
    return `${HF_ORIGIN}/`;
  }
}

function formatIsoDate(raw: string | null | undefined): string {
  if (!raw) return "—";
  const ms = Date.parse(raw);
  if (Number.isFinite(ms)) {
    return new Date(ms).toISOString().slice(0, 10);
  }
  const match = raw.match(/^\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : "—";
}

function compareTimestampDesc(a: string | null | undefined, b: string | null | undefined): number {
  const aMs = a ? Date.parse(a) : Number.NaN;
  const bMs = b ? Date.parse(b) : Number.NaN;
  const aValid = Number.isFinite(aMs);
  const bValid = Number.isFinite(bMs);
  if (aValid && bValid && aMs !== bMs) return bMs - aMs;
  if (aValid !== bValid) return aValid ? -1 : 1;
  return (b ?? "").localeCompare(a ?? "");
}

export function validateTrustedPublishersConfig(
  raw: unknown,
  fileLabel = "data/trusted-publishers.json",
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (field: string, message: string) =>
    issues.push({ file: fileLabel, field, message });

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    push("root", "Trusted publishers config must be a JSON object");
    return issues;
  }

  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_CONFIG_KEYS.has(key)) {
      push(key, `Unknown key \`${key}\``);
    }
  }

  if (!Array.isArray(record.publishers) || record.publishers.length === 0) {
    push("publishers", "`publishers` must be a non-empty array");
  } else {
    const seenPublishers = new Set<string>();
    record.publishers.forEach((entry, idx) => {
      const prefix = `publishers[${idx}]`;
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
        push(prefix, "Publisher entry must be an object with an `id` string");
        return;
      }
      const pub = entry as Record<string, unknown>;
      for (const key of Object.keys(pub)) {
        if (!ALLOWED_PUBLISHER_KEYS.has(key)) {
          push(`${prefix}.${key}`, `Unknown key \`${key}\``);
        }
      }
      if (!isNonEmptyString(pub.id) || !HF_OWNER_RE.test(pub.id) || pub.id.includes("..")) {
        push(`${prefix}.id`, "`id` must be a valid Hugging Face publisher namespace");
      } else {
        const lower = pub.id.toLowerCase();
        if (seenPublishers.has(lower)) {
          push(`${prefix}.id`, `Duplicate publisher \`${pub.id}\``);
        }
        seenPublishers.add(lower);
      }
      if (pub.note !== undefined && !isNonEmptyString(pub.note)) {
        push(`${prefix}.note`, "`note` must be a non-empty string when present");
      }
    });
  }

  if (record.ignoreRepos !== undefined) {
    if (!Array.isArray(record.ignoreRepos)) {
      push("ignoreRepos", "`ignoreRepos` must be an array of `owner/repo` strings");
    } else {
      const seenRepos = new Set<string>();
      record.ignoreRepos.forEach((item, idx) => {
        const prefix = `ignoreRepos[${idx}]`;
        if (!isNonEmptyString(item) || !HF_REPO_FULL_RE.test(item) || item.includes("..")) {
          push(prefix, "Ignore repo entry must be a valid `owner/repo` string");
        } else {
          const lower = item.toLowerCase();
          if (seenRepos.has(lower)) {
            push(prefix, `Duplicate ignoreRepos entry \`${item}\``);
          }
          seenRepos.add(lower);
        }
      });
    }
  }

  if (record.ignoreBranches !== undefined) {
    if (!Array.isArray(record.ignoreBranches)) {
      push("ignoreBranches", "`ignoreBranches` must be an array of non-empty branch patterns");
    } else {
      const seenBranches = new Set<string>();
      record.ignoreBranches.forEach((item, idx) => {
        const prefix = `ignoreBranches[${idx}]`;
        if (!isNonEmptyString(item)) {
          push(prefix, "Ignore branch entry must be a non-empty string");
          return;
        }
        const trimmed = item.trim();
        if (trimmed.includes("@")) {
          const atIdx = trimmed.indexOf("@");
          const repoPart = trimmed.slice(0, atIdx);
          const branchPart = trimmed.slice(atIdx + 1);
          if (
            !HF_REPO_FULL_RE.test(repoPart) ||
            repoPart.includes("..") ||
            branchPart.trim().length === 0
          ) {
            push(
              prefix,
              "Scoped ignoreBranches entry must have the format `owner/repo@branch`",
            );
            return;
          }
        }
        const lower = trimmed.toLowerCase();
        if (seenBranches.has(lower)) {
          push(prefix, `Duplicate ignoreBranches entry \`${item}\``);
        }
        seenBranches.add(lower);
      });
    }
  }

  return issues;
}

export function validateTrustedPublishersFile(
  filePath: string,
  options: { allowMissing?: boolean } = {},
): ValidationIssue[] {
  const relLabel = path.relative(process.cwd(), filePath) || filePath;
  if (!fs.existsSync(filePath)) {
    if (options.allowMissing) return [];
    return [
      {
        file: relLabel,
        field: "root",
        message: "Trusted publishers config file is missing",
      },
    ];
  }

  let rawText: string;
  try {
    rawText = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    return [
      {
        file: relLabel,
        field: "root",
        message: `Failed to read file: ${err instanceof Error ? err.message : String(err)}`,
      },
    ];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return [
      {
        file: relLabel,
        field: "root",
        message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
      },
    ];
  }
  return validateTrustedPublishersConfig(parsed, relLabel);
}

export function loadTrustedPublishersConfig(filePath: string): TrustedPublishersConfig {
  const raw: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const issues = validateTrustedPublishersConfig(raw, filePath);
  if (issues.length > 0) {
    const details = issues.map((i) => `${i.field}: ${i.message}`).join("; ");
    throw new Error(`Invalid trusted publishers config (${filePath}): ${details}`);
  }
  const parsed = raw as Partial<TrustedPublishersConfig>;
  return {
    publishers: parsed.publishers ?? [],
    ignoreRepos: parsed.ignoreRepos ?? [],
    ignoreBranches: parsed.ignoreBranches ?? [],
  };
}

export function extractHardwareFromName(name: string): HardwareId | null {
  const lower = name.toLowerCase();
  for (const [hw, re] of HARDWARE_REGEXES) {
    if (re.test(lower)) {
      return hw;
    }
  }
  return null;
}

function isPureHardwareOrTpBranch(branch: string): boolean {
  const trimmed = branch.trim();
  return PURE_HW_OR_TP_BRANCH_REGEXES.some((re) => re.test(trimmed));
}

export function extractTpFromName(name: string): number | null {
  const match = name.match(/(?:^|[^a-z0-9])tp(\d+)(?:$|[^a-z0-9])/i);
  if (!match?.[1]) return null;
  const parsed = Number(match[1]);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

export function isBranchIgnored(
  repoFullName: string,
  branch: string,
  ignoreBranches: readonly string[],
): boolean {
  const brLower = branch.toLowerCase();
  const isMain = brLower === "main";
  const scopedLower = `${repoFullName.toLowerCase()}@${brLower}`;
  for (const pattern of ignoreBranches) {
    const patLower = pattern.trim().toLowerCase();
    // Always allow repo-scoped ignores (including `owner/repo@main`),
    // while keeping global `main` un-ignored so default-branch weights/READMEs are inspected.
    if (patLower === scopedLower) {
      return true;
    }
    if (!isMain && !patLower.includes("@") && patLower === brLower) {
      return true;
    }
  }
  return false;
}

function isBranchExplicitlyCatalogued(branch: string, explicitRefPaths: readonly string[]): boolean {
  const brLower = branch.toLowerCase();
  for (const refPath of explicitRefPaths) {
    const refLower = refPath.toLowerCase();
    if (refLower === brLower || refLower.startsWith(`${brLower}/`)) {
      return true;
    }
  }
  return false;
}

export function isCandidateFlareRepo(model: HfAuthorModelSummary): boolean {
  const repoId = (model.id ?? model.modelId ?? "").trim();
  if (!HF_REPO_FULL_RE.test(repoId) || repoId.includes("..")) return false;
  if (model.private === true) return false;
  if (model.gated === "manual") return false;

  const repoName = repoId.split("/")[1] ?? "";
  // Standalone steering sidecar artifacts (not runnable Flare cores)
  if (/steering[-_.]?sidecar/i.test(repoName)) return false;

  if (typeof model.library_name === "string" && model.library_name.toLowerCase() === "flare") {
    return true;
  }
  if (Array.isArray(model.tags)) {
    for (const tag of model.tags) {
      if (typeof tag === "string" && FLARE_TAGS.has(tag.toLowerCase())) {
        return true;
      }
    }
  }
  return /flare/i.test(repoName);
}

export function parseReadmeFrontmatter(markdown: string): {
  baseModels: string[];
  tags: string[];
  license?: string;
} {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match?.[1]) {
    return { baseModels: [], tags: [] };
  }

  let data: unknown;
  try {
    data = parseYaml(match[1], { schema: "core", uniqueKeys: true });
  } catch {
    return { baseModels: [], tags: [] };
  }

  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return { baseModels: [], tags: [] };
  }

  const rec = data as Record<string, unknown>;
  const baseModels: string[] = [];
  if (typeof rec.base_model === "string" && rec.base_model.trim().length > 0) {
    baseModels.push(clampString(rec.base_model, MAX_BASE_MODEL_LEN));
  } else if (Array.isArray(rec.base_model)) {
    for (const entry of rec.base_model) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        baseModels.push(clampString(entry, MAX_BASE_MODEL_LEN));
      }
    }
  }

  const tags: string[] = [];
  if (Array.isArray(rec.tags)) {
    for (const entry of rec.tags) {
      if (typeof entry === "string" && entry.trim().length > 0) {
        tags.push(clampString(entry, MAX_BASE_MODEL_LEN));
      }
    }
  }

  const license =
    typeof rec.license === "string" && rec.license.trim().length > 0
      ? clampString(rec.license, 80)
      : undefined;

  return { baseModels, tags, license };
}

function normalizeHfRepoSlug(input: string): string | null {
  const trimmed = input.trim();
  const hfMatch = trimmed.match(/^https?:\/\/huggingface\.co\/([^/?#]+\/[^/?#]+)/i);
  const msMatch = trimmed.match(/^https?:\/\/(?:www\.)?modelscope\.cn\/models\/([^/?#]+\/[^/?#]+)/i);
  const slug = hfMatch?.[1] ?? msMatch?.[1] ?? trimmed;
  if (!HF_REPO_FULL_RE.test(slug) || slug.includes("..")) return null;
  return slug.toLowerCase();
}

export function matchReleaseByBaseModels(
  baseModels: readonly string[],
  releases: readonly NormalizedRelease[],
): NormalizedRelease | null {
  const byBaseSlug = new Map<string, NormalizedRelease>();
  for (const rel of releases) {
    const slug = normalizeHfRepoSlug(rel.baseModel);
    if (slug && !byBaseSlug.has(slug)) {
      byBaseSlug.set(slug, rel);
    }
  }
  // Index variant base models second so canonical release base_model takes precedence
  for (const rel of releases) {
    for (const variant of Object.values(rel.variants)) {
      if (!variant.base_model) continue;
      const slug = normalizeHfRepoSlug(variant.base_model);
      if (slug && !byBaseSlug.has(slug)) {
        byBaseSlug.set(slug, rel);
      }
    }
  }

  for (const candidate of baseModels) {
    const slug = normalizeHfRepoSlug(candidate);
    if (slug) {
      const match = byBaseSlug.get(slug);
      if (match) return match;
    }
  }
  return null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseNextLinkHeader(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  const match = linkHeader.match(/<([^>]+)>;\s*rel="next"/i);
  if (!match?.[1]) return null;
  try {
    const nextUrl = new URL(match[1]);
    if (nextUrl.origin !== HF_ORIGIN) return null;
    return nextUrl.toString();
  } catch {
    return null;
  }
}

function parseRateLimitWaitMs(headers: Headers): number {
  const retryAfterRaw = headers.get("retry-after");
  if (retryAfterRaw) {
    const sec = Number(retryAfterRaw);
    if (Number.isFinite(sec) && sec > 0) {
      return sec * 1000;
    }
  }
  const rateLimit = headers.get("ratelimit");
  if (rateLimit) {
    const match = rateLimit.match(/(?:^|[;\s,])t=(\d+)/i);
    if (match?.[1]) {
      const sec = Number(match[1]);
      if (Number.isFinite(sec) && sec > 0) {
        return sec * 1000;
      }
    }
  }
  return 0;
}

async function fetchWithRetry(
  fetchImpl: FetchLike,
  url: string,
  mode: "json" | "text",
  timeoutMs: number,
  retryDelayMs: number,
  hfToken?: string,
): Promise<
  | { ok: true; status: number; value: unknown; nextUrl: string | null }
  | { ok: false; status: number; error: string }
> {
  const headers: Record<string, string> = {
    "User-Agent": USER_AGENT,
    Accept: mode === "json" ? "application/json" : "text/plain",
  };
  if (hfToken && url.startsWith(`${HF_ORIGIN}/`)) {
    headers.Authorization = `Bearer ${hfToken}`;
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if (attempt < MAX_RETRIES) {
        if (retryDelayMs > 0) {
          await sleep(Math.min(retryDelayMs * (attempt + 1), MAX_RETRY_SLEEP_MS));
        }
        continue;
      }
      return {
        ok: false,
        status: 0,
        error: clampString(err instanceof Error ? err.message : String(err), MAX_ERROR_MSG_LEN),
      };
    }
    clearTimeout(timer);

    if (res.status === 429 || res.status >= 500) {
      const headerWaitMs = parseRateLimitWaitMs(res.headers);
      await res.body?.cancel().catch(() => {});
      if (attempt < MAX_RETRIES) {
        const waitMs = Math.min(
          Math.max(headerWaitMs, retryDelayMs * (attempt + 1)),
          MAX_RETRY_SLEEP_MS,
        );
        if (waitMs > 0) await sleep(waitMs);
        continue;
      }
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }

    const nextUrl = parseNextLinkHeader(res.headers.get("link"));
    try {
      const value = mode === "json" ? await res.json() : await res.text();
      return { ok: true, status: res.status, value, nextUrl };
    } catch (err) {
      return {
        ok: false,
        status: res.status,
        error: clampString(err instanceof Error ? err.message : String(err), MAX_ERROR_MSG_LEN),
      };
    }
  }
  return { ok: false, status: 429, error: "HTTP 429" };
}

interface HfTreeEntry {
  path?: string;
  type?: string;
}

interface HfRefsResponse {
  branches?: Array<{ name?: string }>;
}

async function inspectBranch(
  repoFullName: string,
  branch: string,
  fetchImpl: FetchLike,
  timeoutMs: number,
  retryDelayMs: number,
  hfToken?: string,
): Promise<{
  files: string[];
  deployments: string[];
  hasWeights: boolean;
  hasPublisherJson: boolean;
  hardware: HardwareId | null;
  tps: number[];
  sidecars: string[];
  error?: string;
}> {
  const encodedBranch = encodeBranchForUrl(branch);
  const treeRes = await fetchWithRetry(
    fetchImpl,
    `${HF_ORIGIN}/api/models/${repoFullName}/tree/${encodedBranch}`,
    "json",
    timeoutMs,
    retryDelayMs,
    hfToken,
  );

  if (!treeRes.ok) {
    const isTransient =
      treeRes.status === 0 || treeRes.status === 429 || treeRes.status >= 500;
    return {
      files: [],
      deployments: [],
      hasWeights: false,
      hasPublisherJson: false,
      hardware: extractHardwareFromName(branch),
      tps: [],
      sidecars: [],
      ...(isTransient ? { error: `Failed to inspect branch ${branch} tree (${treeRes.error})` } : {}),
    };
  }

  if (!Array.isArray(treeRes.value)) {
    return {
      files: [],
      deployments: [],
      hasWeights: false,
      hasPublisherJson: false,
      hardware: extractHardwareFromName(branch),
      tps: [],
      sidecars: [],
      error: `Unexpected non-array tree response on branch ${branch}`,
    };
  }

  const entries = treeRes.value as HfTreeEntry[];
  const files = entries
    .map((e) => (e.path ? `${e.path}${e.type === "directory" ? "/" : ""}` : ""))
    .filter(Boolean);

  const hasPublisherJson = files.includes("publisher.json");
  const hasDeploymentsDir = files.includes("deployments/");
  const sidecars = ["flare-catalogue.json", "astrolabe.json"].filter((f) => files.includes(f));
  const hasWeights =
    files.includes("weights/") ||
    files.some((f) => f.endsWith(".safetensors") || f.endsWith(".safetensors/"));

  let deployments: string[] = [];
  let depError: string | undefined;
  if (hasDeploymentsDir) {
    const depRes = await fetchWithRetry(
      fetchImpl,
      `${HF_ORIGIN}/api/models/${repoFullName}/tree/${encodedBranch}/deployments`,
      "json",
      timeoutMs,
      retryDelayMs,
      hfToken,
    );
    if (depRes.ok && Array.isArray(depRes.value)) {
      deployments = (depRes.value as HfTreeEntry[])
        .map((e) => (e.path ? e.path.replace(/^deployments\//, "") : ""))
        .filter(Boolean);
    } else if (!depRes.ok && (depRes.status === 0 || depRes.status === 429 || depRes.status >= 500)) {
      depError = `Failed to inspect branch ${branch} deployments (${depRes.error})`;
    }
  }

  let hardware = extractHardwareFromName(branch);
  const tpSet = new Set<number>();

  const branchTp = extractTpFromName(branch);
  if (branchTp !== null) tpSet.add(branchTp);

  for (const dep of deployments) {
    const depHw = extractHardwareFromName(dep);
    if (hardware === null && depHw !== null) {
      hardware = depHw;
    }
    const depTp = extractTpFromName(dep);
    if (depTp !== null) {
      tpSet.add(depTp);
    }
  }

  return {
    files,
    deployments,
    hasWeights: hasWeights || deployments.length > 0,
    hasPublisherJson,
    hardware,
    tps: Array.from(tpSet).sort((a, b) => a - b),
    sidecars,
    ...(depError ? { error: depError } : {}),
  };
}

async function runPool<T>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const count = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: count }, async () => {
      while (idx < items.length) {
        const current = items[idx++]!;
        await worker(current);
      }
    }),
  );
}

function orderMainFirst(branches: readonly string[]): string[] {
  const mainBranches: string[] = [];
  const otherBranches: string[] = [];
  for (const br of branches) {
    if (br.toLowerCase() === "main") {
      mainBranches.push(br);
    } else {
      otherBranches.push(br);
    }
  }
  return [...mainBranches, ...otherBranches];
}

export async function runDiscovery(
  catalogue: CatalogueData,
  config: TrustedPublishersConfig,
  options: RunDiscoveryOptions = {},
): Promise<DiscoveryReport> {
  const mode: DiscoverMode = options.mode ?? "all";
  const modifiedWithinDays = Math.max(
    1,
    Math.floor(options.modifiedWithinDays ?? DEFAULT_MODIFIED_DAYS),
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const retryDelayMs = options.retryDelayMs ?? 1200;
  const hfToken = options.hfToken ?? (process.env.HF_TOKEN?.trim() || undefined);
  const now = options.now ?? new Date();
  const generatedAt = now.toISOString();

  const ignoreRepoSet = new Set(config.ignoreRepos.map((r) => r.toLowerCase()));
  const cataloguedRepoKeys = new Set(catalogue.cores.map((c) => c.repoKey.toLowerCase()));
  const releaseById = new Map<string, NormalizedRelease>(
    catalogue.releases.map((r) => [r.releaseId, r]),
  );

  // Cache full model summaries fetched in Check 1 so Check 2 avoids duplicate `/api/models/{repo}` calls
  const modelMetaCache = new Map<string, HfAuthorModelSummary>();

  const newRepos: DiscoveredNewRepo[] = [];
  const driftFindings: DriftFinding[] = [];
  const recentlyModified: RecentlyModifiedRepo[] = [];
  const errors: DiscoveryError[] = [];

  let publishersChecked = 0;
  let cataloguedReposChecked = 0;

  // --- Check 1: New Repos from Trusted Publishers ---
  if (mode === "all" || mode === "new") {
    const candidateModels: Array<{
      publisher: string;
      model: HfAuthorModelSummary;
      repoFullName: string;
    }> = [];
    const seenCandidates = new Set<string>();

    await runPool(config.publishers, concurrency, async (pub) => {
      publishersChecked += 1;
      let nextUrl: string | null =
        `${HF_ORIGIN}/api/models?author=${encodeURIComponent(pub.id)}&sort=lastModified&direction=-1&limit=1000&full=true`;
      let pageCount = 0;

      while (nextUrl && pageCount < MAX_AUTHOR_PAGES) {
        pageCount += 1;
        const res = await fetchWithRetry(
          fetchImpl,
          nextUrl,
          "json",
          timeoutMs,
          retryDelayMs,
          hfToken,
        );
        if (!res.ok || !Array.isArray(res.value)) {
          errors.push({
            scope: "publisher",
            target: pub.id,
            message: clampString(
              res.ok ? "Unexpected non-array response from HF author API" : res.error,
              MAX_ERROR_MSG_LEN,
            ),
          });
          return;
        }

        for (const rawModel of res.value as HfAuthorModelSummary[]) {
          const repoFullName = (rawModel.id ?? rawModel.modelId ?? "").trim();
          const lower = repoFullName.toLowerCase();
          if (HF_REPO_FULL_RE.test(repoFullName) && !repoFullName.includes("..")) {
            modelMetaCache.set(lower, rawModel);
          }

          if (!isCandidateFlareRepo(rawModel)) continue;
          if (ignoreRepoSet.has(lower)) continue;
          if (cataloguedRepoKeys.has(`huggingface:${lower}`)) continue;
          if (seenCandidates.has(lower)) continue;
          seenCandidates.add(lower);
          candidateModels.push({ publisher: pub.id, model: rawModel, repoFullName });
        }

        nextUrl = res.nextUrl;
      }
    });

    await runPool(candidateModels, concurrency, async ({ publisher, model, repoFullName }) => {
      const refsRes = await fetchWithRetry(
        fetchImpl,
        `${HF_ORIGIN}/api/models/${repoFullName}/refs`,
        "json",
        timeoutMs,
        retryDelayMs,
        hfToken,
      );
      if (!refsRes.ok) {
        if (refsRes.status !== 401 && refsRes.status !== 403) {
          errors.push({
            scope: "repo",
            target: repoFullName,
            message: clampString(`Failed to fetch refs (${refsRes.error})`, MAX_ERROR_MSG_LEN),
          });
        }
        return;
      }

      const rawBranches = ((refsRes.value as HfRefsResponse).branches ?? [])
        .map((b) => (typeof b.name === "string" ? clampString(b.name, MAX_BRANCH_LEN) : ""))
        .filter(Boolean);
      const branchesToCheck = orderMainFirst(rawBranches.length > 0 ? rawBranches : ["main"]);

      const detectedBranches: DetectedBranchInfo[] = [];
      let hasFlareStructure = false;
      let readmeText: string | null = null;

      for (const branch of branchesToCheck) {
        if (isBranchIgnored(repoFullName, branch, config.ignoreBranches)) {
          continue;
        }
        const inspected = await inspectBranch(
          repoFullName,
          branch,
          fetchImpl,
          timeoutMs,
          retryDelayMs,
          hfToken,
        );
        if (inspected.error) {
          errors.push({
            scope: "repo",
            target: repoFullName,
            message: clampString(inspected.error, MAX_ERROR_MSG_LEN),
          });
          continue;
        }
        if (inspected.hasPublisherJson || inspected.deployments.length > 0) {
          hasFlareStructure = true;
        }
        if (inspected.hasWeights && inspected.hardware !== null) {
          hasFlareStructure = true;
        }
        if (inspected.hasWeights) {
          detectedBranches.push({
            branch,
            hardware: inspected.hardware ?? extractHardwareFromName(repoFullName),
            tps:
              inspected.tps.length > 0
                ? inspected.tps
                : (() => {
                    const fromRepo = extractTpFromName(repoFullName);
                    return fromRepo !== null ? [fromRepo] : [];
                  })(),
            hasWeights: true,
            deployments: inspected.deployments,
            ...(inspected.sidecars.length > 0 ? { sidecars: inspected.sidecars } : {}),
          });
        }
        if (readmeText === null && inspected.files.includes("README.md")) {
          const readmeRes = await fetchWithRetry(
            fetchImpl,
            `${HF_ORIGIN}/${repoFullName}/raw/${encodeBranchForUrl(branch)}/README.md`,
            "text",
            timeoutMs,
            retryDelayMs,
            hfToken,
          );
          if (readmeRes.ok && typeof readmeRes.value === "string") {
            readmeText = readmeRes.value;
          }
        }
      }

      if (!hasFlareStructure || detectedBranches.length === 0) {
        return;
      }

      const frontmatter = readmeText
        ? parseReadmeFrontmatter(readmeText)
        : { baseModels: [], tags: [] };
      const matchedRelease = matchReleaseByBaseModels(frontmatter.baseModels, catalogue.releases);

      const hwSet = new Set<HardwareId>();
      const tpSet = new Set<number>();
      const sidecarSet = new Set<string>();
      for (const br of detectedBranches) {
        if (br.hardware) hwSet.add(br.hardware);
        for (const tp of br.tps) tpSet.add(tp);
        for (const sc of br.sidecars ?? []) sidecarSet.add(sc);
      }

      newRepos.push({
        publisher,
        repoFullName,
        url: `${HF_ORIGIN}/${repoFullName}`,
        lastModified: typeof model.lastModified === "string" ? model.lastModified : null,
        downloads: typeof model.downloads === "number" ? model.downloads : null,
        likes: typeof model.likes === "number" ? model.likes : null,
        baseModels: frontmatter.baseModels,
        matchedReleaseId: matchedRelease?.releaseId ?? null,
        matchedReleasePath: matchedRelease?.filePath ?? null,
        branches: detectedBranches,
        detectedHardware: Array.from(hwSet),
        detectedTps: Array.from(tpSet).sort((a, b) => a - b),
        ...(sidecarSet.size > 0 ? { sidecars: Array.from(sidecarSet).sort() } : {}),
      });
    });

    newRepos.sort(
      (a, b) =>
        compareTimestampDesc(a.lastModified, b.lastModified) ||
        a.repoFullName.localeCompare(b.repoFullName),
    );
  }

  // --- Check 2: Drift & Recently Modified Check across ALL Catalogued Repos ---
  if (mode === "all" || mode === "drift") {
    // Group case-insensitively by normalized `core.repoKey`
    const byRepoKey = new Map<string, NormalizedCore[]>();
    for (const core of catalogue.cores) {
      if (core.host !== "huggingface") continue;
      const key = core.repoKey.toLowerCase();
      const list = byRepoKey.get(key) ?? [];
      list.push(core);
      byRepoKey.set(key, list);
    }

    const repoEntries = Array.from(byRepoKey.values()).sort((a, b) =>
      a[0]!.repoFullName.localeCompare(b[0]!.repoFullName),
    );
    const cutoffMs = now.getTime() - modifiedWithinDays * 24 * 60 * 60 * 1000;

    await runPool(repoEntries, concurrency, async (repoCores) => {
      cataloguedReposChecked += 1;
      const primaryCore = repoCores[0]!;
      const repoFullName = primaryCore.repoFullName;
      const release = releaseById.get(primaryCore.releaseId);
      const releasePath =
        release?.filePath ?? `cores/${primaryCore.companySlug}/${primaryCore.releaseId}.yml`;

      let meta: HfAuthorModelSummary | undefined = modelMetaCache.get(repoFullName.toLowerCase());
      if (!meta) {
        const metaRes = await fetchWithRetry(
          fetchImpl,
          `${HF_ORIGIN}/api/models/${repoFullName}`,
          "json",
          timeoutMs,
          retryDelayMs,
          hfToken,
        );
        if (!metaRes.ok) {
          errors.push({
            scope: "repo",
            target: repoFullName,
            message: clampString(`Failed to fetch metadata (${metaRes.error})`, MAX_ERROR_MSG_LEN),
          });
          return;
        }
        meta = metaRes.value as HfAuthorModelSummary;
      }

      if (typeof meta.lastModified === "string") {
        const modMs = Date.parse(meta.lastModified);
        if (Number.isFinite(modMs) && modMs >= cutoffMs) {
          let latestAdded = "";
          for (const c of repoCores) {
            if (c.added > latestAdded) latestAdded = c.added;
          }
          const modDate = new Date(modMs).toISOString().slice(0, 10);
          recentlyModified.push({
            repoFullName,
            url: `${HF_ORIGIN}/${repoFullName}`,
            releaseId: primaryCore.releaseId,
            releasePath,
            lastModified: meta.lastModified,
            latestAdded,
            modifiedAfterAdded: latestAdded.length > 0 && modDate > latestAdded,
          });
        }
      }

      if (meta.gated === "manual") {
        return;
      }

      const refsRes = await fetchWithRetry(
        fetchImpl,
        `${HF_ORIGIN}/api/models/${repoFullName}/refs`,
        "json",
        timeoutMs,
        retryDelayMs,
        hfToken,
      );
      if (!refsRes.ok) {
        if (refsRes.status !== 401 && refsRes.status !== 403) {
          errors.push({
            scope: "repo",
            target: repoFullName,
            message: clampString(`Failed to fetch refs (${refsRes.error})`, MAX_ERROR_MSG_LEN),
          });
        }
        return;
      }

      const branches = ((refsRes.value as HfRefsResponse).branches ?? [])
        .map((b) => (typeof b.name === "string" ? clampString(b.name, MAX_BRANCH_LEN) : ""))
        .filter(Boolean);

      const knownHardware = new Set<HardwareId>(repoCores.map((c) => c.hardware));
      const knownTpsByHw = new Map<HardwareId, Set<number>>();
      const explicitRefPaths: string[] = [];
      let hasRepoRootEntry = false;

      for (const c of repoCores) {
        let tpSet = knownTpsByHw.get(c.hardware);
        if (!tpSet) {
          tpSet = new Set<number>();
          knownTpsByHw.set(c.hardware, tpSet);
        }
        for (const tp of c.tp) tpSet.add(tp);
        if (c.explicitRefPath) {
          explicitRefPaths.push(c.explicitRefPath);
        } else {
          hasRepoRootEntry = true;
        }
      }

      const seenHardwareDrift = new Set<HardwareId>();
      const newTpsByHw = new Map<HardwareId, { branches: Set<string>; tps: Set<number> }>();

      for (const branch of branches) {
        const isMain = branch.toLowerCase() === "main";
        if (isBranchIgnored(repoFullName, branch, config.ignoreBranches)) {
          continue;
        }

        const inspected = await inspectBranch(
          repoFullName,
          branch,
          fetchImpl,
          timeoutMs,
          retryDelayMs,
          hfToken,
        );
        if (inspected.error) {
          errors.push({
            scope: "repo",
            target: repoFullName,
            message: clampString(inspected.error, MAX_ERROR_MSG_LEN),
          });
          continue;
        }
        if (!inspected.hasWeights) continue;

        const isExplicit = isBranchExplicitlyCatalogued(branch, explicitRefPaths);
        const branchHwToken = extractHardwareFromName(branch);
        const effectiveHw =
          inspected.hardware ??
          (knownHardware.size === 1 && (isMain || isExplicit)
            ? Array.from(knownHardware)[0]!
            : null);

        // 1. New hardware branch not yet catalogued for this repo
        if (effectiveHw !== null && !knownHardware.has(effectiveHw)) {
          if (!seenHardwareDrift.has(effectiveHw)) {
            seenHardwareDrift.add(effectiveHw);
            const tpNote =
              inspected.tps.length > 0
                ? ` (${inspected.tps.map((t) => `TP${t}`).join(", ")})`
                : "";
            driftFindings.push({
              kind: "new_hardware",
              repoFullName,
              url: `${HF_ORIGIN}/${repoFullName}/tree/${encodeBranchForUrl(branch)}`,
              releaseId: primaryCore.releaseId,
              releasePath,
              branch,
              hardware: effectiveHw,
              newTps: inspected.tps.length > 0 ? inspected.tps : undefined,
              details: `New ${effectiveHw} branch ${branch}${tpNote} not yet listed in ${releasePath}`,
            });
          }
          continue;
        }

        // 2. New TP size inside deployments/ or branch name for an existing hardware target
        if (effectiveHw !== null && knownHardware.has(effectiveHw) && inspected.tps.length > 0) {
          const existingTps = knownTpsByHw.get(effectiveHw) ?? new Set<number>();
          for (const tp of inspected.tps) {
            if (!existingTps.has(tp)) {
              let bucket = newTpsByHw.get(effectiveHw);
              if (!bucket) {
                bucket = { branches: new Set<string>(), tps: new Set<number>() };
                newTpsByHw.set(effectiveHw, bucket);
              }
              bucket.branches.add(branch);
              bucket.tps.add(tp);
            }
          }
        }

        // 3. New unlisted variant/build branch (including hardware-prefixed build branches like `gb10-nvfp4`)
        const coveredByPureHwBranch =
          branchHwToken !== null &&
          knownHardware.has(branchHwToken) &&
          isPureHardwareOrTpBranch(branch) &&
          (hasRepoRootEntry || isExplicit || knownHardware.has(branchHwToken));

        if (!isMain && !isExplicit && !coveredByPureHwBranch) {
          driftFindings.push({
            kind: "new_build_branch",
            repoFullName,
            url: `${HF_ORIGIN}/${repoFullName}/tree/${encodeBranchForUrl(branch)}`,
            releaseId: primaryCore.releaseId,
            releasePath,
            branch,
            hardware: effectiveHw,
            details: `Unlisted build/variant branch ${branch} with compiled weights`,
          });
        }
      }

      for (const [hw, { branches: tpBranches, tps }] of newTpsByHw.entries()) {
        const sortedNew = Array.from(tps).sort((a, b) => a - b);
        const existing = Array.from(knownTpsByHw.get(hw) ?? []).sort((a, b) => a - b);
        const sortedBranches = Array.from(tpBranches).sort((a, b) => a.localeCompare(b));
        const primaryBranch = sortedBranches[0]!;
        const branchDesc =
          sortedBranches.length === 1
            ? `branch ${primaryBranch}`
            : `branches ${sortedBranches.join(", ")}`;
        driftFindings.push({
          kind: "new_tp",
          repoFullName,
          url: `${HF_ORIGIN}/${repoFullName}/tree/${encodeBranchForUrl(primaryBranch)}`,
          releaseId: primaryCore.releaseId,
          releasePath,
          branch: primaryBranch,
          branches: sortedBranches,
          hardware: hw,
          newTps: sortedNew,
          existingTps: existing,
          details: `Detected ${sortedNew.map((t) => `TP${t}`).join(", ")} on ${hw} (${branchDesc}; catalogued: ${existing.map((t) => `TP${t}`).join(", ")})`,
        });
      }
    });

    driftFindings.sort(
      (a, b) =>
        a.repoFullName.localeCompare(b.repoFullName) ||
        a.kind.localeCompare(b.kind) ||
        a.branch.localeCompare(b.branch),
    );
    recentlyModified.sort(
      (a, b) =>
        compareTimestampDesc(a.lastModified, b.lastModified) ||
        a.repoFullName.localeCompare(b.repoFullName),
    );
  }

  const hasActionableFindings = newRepos.length > 0 || driftFindings.length > 0;

  return {
    generatedAt,
    mode,
    modifiedWithinDays,
    publishersChecked,
    cataloguedReposChecked,
    newRepos,
    driftFindings,
    recentlyModified,
    errors,
    hasActionableFindings,
  };
}

/**
 * Escapes untrusted Hugging Face strings for safe inclusion in bot-authored
 * GitHub Issue Markdown table cells (neutralizes @mentions, #refs, GH-refs,
 * autolinks, table pipes, backticks, HTML tags, formatting, and line breaks).
 */
export function escapeMarkdownCell(input: string): string {
  return input
    .replace(/[\r\n]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/([|[\]()*_~])/g, "\\$1")
    .replace(/`/g, "'")
    .replace(/[<>]/g, (ch) => (ch === "<" ? "&lt;" : "&gt;"))
    .replace(/:\/\//g, ":\u200B//")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B")
    .replace(/\b(GH-)(\d+)/gi, "$1\u200B$2");
}

/**
 * Escapes untrusted text placed inside an inline code span in a GFM table cell.
 * Replaces `|` with fullwidth `｜` so preceding backslashes can never form `\\|`
 * and break out of a GFM table cell.
 */
export function escapeMarkdownCode(input: string): string {
  return input
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "'")
    .replace(/\|/g, "\uFF5C")
    .replace(/[<>]/g, (ch) => (ch === "<" ? "&lt;" : "&gt;"))
    .replace(/:\/\//g, ":\u200B//")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B")
    .replace(/\b(GH-)(\d+)/gi, "$1\u200B$2");
}

function formatDriftDetailsCell(finding: DriftFinding): string {
  if (finding.kind === "new_hardware") {
    const hwCode = finding.hardware ? `\`${escapeMarkdownCode(finding.hardware)}\`` : "unknown";
    const tpPart =
      finding.newTps && finding.newTps.length > 0
        ? ` (${finding.newTps.map((t) => `TP${t}`).join(", ")})`
        : "";
    return `New ${hwCode} branch \`${escapeMarkdownCode(finding.branch)}\`${tpPart} not yet listed in \`${escapeMarkdownCode(finding.releasePath)}\``;
  }

  if (finding.kind === "new_tp") {
    const newTps = (finding.newTps ?? []).map((t) => `TP${t}`).join(", ");
    const hwCode = finding.hardware ? `\`${escapeMarkdownCode(finding.hardware)}\`` : "unknown";
    const branchList =
      finding.branches && finding.branches.length > 0 ? finding.branches : [finding.branch];
    const branchCodes = branchList.map((b) => `\`${escapeMarkdownCode(b)}\``).join(", ");
    const branchLabel = branchList.length === 1 ? "branch" : "branches";
    const existingPart =
      finding.existingTps && finding.existingTps.length > 0
        ? `; catalogued: ${finding.existingTps.map((t) => `TP${t}`).join(", ")}`
        : "";
    return `Detected ${newTps} on ${hwCode} (${branchLabel} ${branchCodes}${existingPart})`;
  }

  return `Unlisted build/variant branch \`${escapeMarkdownCode(finding.branch)}\` with compiled weights`;
}

function appendCappedRows(
  target: string[],
  rows: readonly string[],
  budgetChars: number,
  remainingLabel: string,
): number {
  let used = 0;
  let shown = 0;
  for (const row of rows) {
    const needed = row.length + 1;
    if (used + needed > budgetChars && shown > 0) {
      break;
    }
    target.push(row);
    used += needed;
    shown += 1;
  }
  const omitted = rows.length - shown;
  if (omitted > 0) {
    const note = `\n_…and ${omitted} more ${remainingLabel} omitted to stay within GitHub's issue size limit. Run \`npm run discover\` locally for the full report._`;
    target.push(note);
    used += note.length + 1;
  }
  return used;
}

export function formatDiscoveryMarkdown(
  report: DiscoveryReport,
  siteBaseUrl = "https://kyonjova.github.io/hyperflare-core-catalogue/",
): string {
  const normalizedSite = siteBaseUrl.endsWith("/") ? siteBaseUrl : `${siteBaseUrl}/`;
  const submitUrl = sanitizeMarkdownUrl(`${normalizedSite}submit/`);
  const lines: string[] = [];
  let charBudget = MAX_DIGEST_BODY_CHARS;

  const pushLines = (...items: string[]) => {
    for (const line of items) {
      lines.push(line);
      charBudget -= line.length + 1;
    }
  };

  pushLines(
    "# Catalogue Sync Digest",
    "",
    `> Automated scan run at \`${escapeMarkdownCode(report.generatedAt)}\` · Mode: \`${escapeMarkdownCode(report.mode)}\` · Trusted publishers checked: **${report.publishersChecked}** · Catalogued repos checked: **${report.cataloguedReposChecked}**`,
    "",
  );

  // Section 1: New Repos from Trusted Publishers
  pushLines(`## 1. New Cores from Trusted Publishers (${report.newRepos.length})`, "");
  if (report.mode === "drift") {
    pushLines("_Skipped (mode: `drift`)._", "");
  } else if (report.newRepos.length === 0) {
    pushLines("No new uncatalogued Flare core repositories found from trusted publishers.", "");
  } else {
    pushLines(
      "| Repository | Matched Release | Detected Hardware / TP | Last Modified | Action |",
      "| --- | --- | --- | --- | --- |",
    );
    const rows = report.newRepos.map((item) => {
      const repoLink = `[${escapeMarkdownCell(item.repoFullName)}](${sanitizeMarkdownUrl(item.url)})`;
      const releaseCell = item.matchedReleasePath
        ? `\`${escapeMarkdownCode(item.matchedReleasePath)}\``
        : item.baseModels.length > 0
          ? `New release (base: \`${escapeMarkdownCode(item.baseModels[0]!)}\`)`
          : "Unmatched (check model card)";
      const hwPart =
        item.detectedHardware.length > 0
          ? item.detectedHardware.map((h) => `\`${escapeMarkdownCode(h)}\``).join(", ")
          : "unknown";
      const tpPart =
        item.detectedTps.length > 0
          ? ` · ${item.detectedTps.map((t) => `TP${t}`).join(", ")}`
          : "";
      const sidecarPart =
        item.sidecars && item.sidecars.length > 0
          ? ` · sidecars: ${item.sidecars.map((s) => `\`${escapeMarkdownCode(s)}\``).join(", ")}`
          : "";
      const modDate = formatIsoDate(item.lastModified);
      return `| ${repoLink} | ${releaseCell} | ${hwPart}${tpPart}${sidecarPart} | \`${modDate}\` | [Submit](${submitUrl}) |`;
    });
    const used = appendCappedRows(lines, rows, Math.max(4_000, Math.floor(charBudget * 0.4)), "new repo(s)");
    charBudget -= used;
    pushLines("");
  }

  // Section 2: Structural Drift on Existing Cores
  pushLines(`## 2. Structural Updates on Existing Cores (${report.driftFindings.length})`, "");
  if (report.mode === "new") {
    pushLines("_Skipped (mode: `new`)._", "");
  } else if (report.driftFindings.length === 0) {
    pushLines("No new hardware branches, TP deployments, or unlisted build branches detected.", "");
  } else {
    pushLines(
      "| Repository | Release File | Change | Details |",
      "| --- | --- | --- | --- |",
    );
    const rows = report.driftFindings.map((finding) => {
      const repoLink = `[${escapeMarkdownCell(finding.repoFullName)}](${sanitizeMarkdownUrl(finding.url)})`;
      const kindLabel =
        finding.kind === "new_hardware"
          ? "New hardware"
          : finding.kind === "new_tp"
            ? "New TP size"
            : "New build branch";
      return `| ${repoLink} | \`${escapeMarkdownCode(finding.releasePath)}\` | ${kindLabel} | ${formatDriftDetailsCell(finding)} |`;
    });
    const used = appendCappedRows(lines, rows, Math.max(4_000, Math.floor(charBudget * 0.5)), "structural update(s)");
    charBudget -= used;
    pushLines("");
  }

  // Section 3: Recently Modified Repos (collapsible)
  if (report.recentlyModified.length > 0) {
    pushLines(
      "<details>",
      `<summary>3. Recently Modified Catalogued Repos — last ${report.modifiedWithinDays} days (${report.recentlyModified.length})</summary>`,
      "",
      "Repos with recent Hugging Face commits (useful for spotting updated READMEs, v2→v3 rebuilds, or new publisher benchmarks):",
      "",
      "| Repository | Release File | HF Last Modified | Latest `added` |",
      "| --- | --- | --- | --- |",
    );
    const rows = report.recentlyModified.map((mod) => {
      const repoLink = `[${escapeMarkdownCell(mod.repoFullName)}](${sanitizeMarkdownUrl(mod.url)})`;
      const marker = mod.modifiedAfterAdded ? " *(updated after `added`)*" : "";
      return `| ${repoLink} | \`${escapeMarkdownCode(mod.releasePath)}\` | \`${formatIsoDate(mod.lastModified)}\`${marker} | \`${escapeMarkdownCode(mod.latestAdded || "—")}\` |`;
    });
    const used = appendCappedRows(lines, rows, Math.max(2_000, Math.floor(charBudget * 0.6)), "recently modified repo(s)");
    charBudget -= used;
    pushLines("", "</details>", "");
  }

  // Section 4: Transient Errors (if any)
  if (report.errors.length > 0) {
    pushLines("<details>", `<summary>Scan warnings (${report.errors.length})</summary>`, "");
    const rows = report.errors.map(
      (err) =>
        `- \`${escapeMarkdownCode(err.scope)}\` \`${escapeMarkdownCode(err.target)}\`: ${escapeMarkdownCell(err.message)}`,
    );
    const used = appendCappedRows(lines, rows, Math.max(1_500, charBudget - 400), "warning(s)");
    charBudget -= used;
    pushLines("", "</details>", "");
  }

  pushLines(
    "---",
    "To add/remove trusted publishers or dismiss non-core repos/branches, edit `data/trusted-publishers.json`. Run `npm run discover` locally to refresh on demand.",
  );

  return lines.join("\n");
}
