import { bytesToGiB } from "./format.js";
import type { NormalizedCore } from "./types.js";
import {
  CAPABILITIES,
  CAPABILITY_IDS,
  CAPABILITY_LABELS,
  COMPONENT_SCOPE_IDS,
  COMPONENT_SCOPE_LABELS,
  PRECISION_LABELS,
  PRECISION_METHODS,
  RELEASE_TYPES,
  type CapabilityId,
  type ComponentScope,
  type HardwareId,
  type PrecisionMethod,
  type ReleaseType,
  type TechniqueId,
} from "./vocab.js";

export { CAPABILITIES, CAPABILITY_IDS, CAPABILITY_LABELS, type CapabilityId };

const COMPONENT_SCOPE_SET = new Set<string>(COMPONENT_SCOPE_IDS);
const PRECISION_METHOD_SET = new Set<string>(PRECISION_METHODS);

export function parseComponentPrecisionKey(
  key: string,
): { scope: ComponentScope; method: PrecisionMethod } | null {
  const parts = key.trim().toLowerCase().split(":");
  if (parts.length !== 2) return null;
  const [scope, method] = parts;
  if (!scope || !method) return null;
  if (!COMPONENT_SCOPE_SET.has(scope) || !PRECISION_METHOD_SET.has(method)) return null;
  return {
    scope: scope as ComponentScope,
    method: method as PrecisionMethod,
  };
}

export function getCoreComponentPrecisions(core: NormalizedCore): string[] {
  const components = core.quant.components;
  if (!components || components.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const comp of components) {
    const key = `${comp.scope}:${comp.method}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function formatComponentPrecisionLabel(key: string): string {
  const parsed = parseComponentPrecisionKey(key);
  if (!parsed) return key;
  return `${COMPONENT_SCOPE_LABELS[parsed.scope]} · ${PRECISION_LABELS[parsed.method]}`;
}

export type LineageFilter = "base" | "derivative";
export type SortMode = "newest" | "updated" | "downloads" | "likes" | "name";

export const VRAM_BUDGET_TIERS = [8, 24, 32, 96, 128] as const;
export type VramBudgetGiB = (typeof VRAM_BUDGET_TIERS)[number];
export const RECENT_DAYS = 7;

const TEXT_ONLY_RE = /\btext[-\s]?only\b|--no-vision\b/i;
const RAM_OFFLOAD_FALLBACK_RE =
  /\btp\d+-pool\b|\btiered\s+moe\s+offload\b|\bhost\s+ram\s+expert\s+offload\b|offload-flare|\bram[-\s]offload\b/i;
const ZERO_OFFLOAD_RE = /\b(?:zero|no|0(?:\.0)?\s*gib\s+host)\s+(?:ram\s+|host\s+)?(?:offload|spill)\b/i;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function getScopedDeployments(
  core: NormalizedCore,
  activeTps?: readonly number[],
) {
  const deps = core.hub?.deployments;
  if (!deps || deps.length === 0) return [];
  if (activeTps && activeTps.length > 0) {
    const matching = deps.filter((d) => d.tp !== undefined && activeTps.includes(d.tp));
    if (matching.length > 0) return matching;
  }
  return deps;
}

/**
 * Authoritative host-RAM offload detection:
 * - When manifest `deployments` exist, a core is RAM-offload-only iff EVERY
 *   matching deployment (scoped to `activeTps` when specified) sets `hasDevicePool`.
 * - Otherwise falls back to `hasDevicePool` or conservative repo/notes markers,
 *   recognizing unified resident+pool packages that ship pure-VRAM deployments.
 */
export function isCoreRamOffload(
  core: NormalizedCore,
  activeTps?: readonly number[],
): boolean {
  const scopedDeps = getScopedDeployments(core, activeTps);
  if (scopedDeps.length > 0) {
    return scopedDeps.every((d) => d.hasDevicePool === true);
  }
  if (core.hub?.hasDevicePool === true) {
    return true;
  }

  const repoAndBuild = `${core.repo} ${core.build ?? ""}`;
  const notes = core.notes ?? "";
  const haystack = `${repoAndBuild} ${notes}`;
  if (!RAM_OFFLOAD_FALLBACK_RE.test(haystack)) {
    return false;
  }
  if (ZERO_OFFLOAD_RE.test(notes) && !/\btp\d+-pool\b|offload-flare/i.test(repoAndBuild)) {
    return false;
  }

  // Unified packages (e.g. "gb202-tp2-dcp2, gb202-tp2, gb202-tp1-pool") are pure-VRAM
  // unless the user specifically scoped to a TP that only appears as `-pool`.
  const nonPoolTpMatches = Array.from(
    notes.matchAll(/\b(?:gb\d+-)?tp(\d+)(?!-pool)\b(?:\s*(?:resident|-dcp\d+|\+|,))/gi),
  ).map((m) => Number(m[1]));
  if (nonPoolTpMatches.length > 0) {
    if (activeTps && activeTps.length > 0) {
      return !activeTps.some((tp) => nonPoolTpMatches.includes(tp));
    }
    return false;
  }

  return true;
}

/**
 * Extracts a monotonic per-GPU VRAM requirement estimate (GiB) from verified YAML
 * metadata when `flare.manifest` `staticVramBytes` is not present.
 */
function estimateFallbackVramGiB(core: NormalizedCore): number {
  const notes = core.notes ?? "";
  const metricsNotes = core.metrics?.notes ?? "";
  const combined = `${notes} ${metricsNotes}`;

  // 1. Explicit MiB fixed VRAM annotations (e.g., "706 MiB fixed VRAM", "764 MiB fixed VRAM")
  const mibMatch = /(?<![.\d])(\d+(?:\.\d+)?)\s*mib\s+(?:fixed\s+|static\s+)?vram\b/i.exec(combined);
  if (mibMatch) {
    return Number(mibMatch[1]) / 1024;
  }

  // 2. Explicit per-GPU GiB/GB VRAM/loaded/footprint annotations (never matches decimal tails like ".8 GiB")
  const explicitVramPatterns = [
    /(?<![.\d])(\d+(?:\.\d+)?)\s*(?:gib|gb)\s*(?:fixed\s+|static\s+)?vram\b/i,
    /(?<![.\d])(\d+(?:\.\d+)?)\s*(?:gib|gb)\s*\/\s*(?:gpu|rank)\b/i,
    /(?<![.\d])(\d+(?:\.\d+)?)\s*(?:gib|gb)\s+(?:fixed|loaded|resident|gpu)\b/i,
    /(?<![.\d])(\d+(?:\.\d+)?)\s*(?:gib|gb)\s+bf16\b/i,
  ];
  for (const re of explicitVramPatterns) {
    const match = re.exec(combined);
    if (match) {
      const val = Number(match[1]);
      if (Number.isFinite(val) && val > 0) return val;
    }
  }

  // 3. Hardware & modality defaults (strictly monotonic across all VRAM tiers)
  if (core.hardware === "ga10b") return 6.5;
  if (core.hardware === "gb300") return 192;
  if (
    core.type === "ocr" ||
    core.type === "tts" ||
    core.type === "embedding" ||
    core.type === "reranker"
  ) {
    return 4;
  }

  if (core.hardware === "gb10") {
    return 100;
  }

  const lower = `${core.repo} ${core.build ?? ""} ${notes}`.toLowerCase();
  if (/\b5090\b|\b32\s*(?:gb|gib)\b/.test(lower)) return 28;
  if (/\b24\s*(?:gb|gib)\b/.test(lower)) return 22;
  return 64;
}

/**
 * Checks whether a core fits within a per-GPU VRAM budget (GiB).
 * Strictly monotonic: if a core fits `X GiB`, it always fits any `Y > X GiB`.
 * Uses exact `flare.manifest` per-deployment static VRAM when available.
 */
export function coreFitsVramBudget(
  core: NormalizedCore,
  vramLimitGiB?: number | null,
  activeTps?: readonly number[],
): boolean {
  if (vramLimitGiB === undefined || vramLimitGiB === null) return true;
  if (!Number.isFinite(vramLimitGiB) || vramLimitGiB <= 0) return false;

  const reserveGiB =
    core.type === "llm" ? (vramLimitGiB <= 12 ? 1 : 2) : 0.5;
  const usableGiB = Math.min(vramLimitGiB, Math.max(0.5, vramLimitGiB - reserveGiB));

  const scopedDeps = getScopedDeployments(core, activeTps).filter(
    (d) => d.staticVramBytes !== undefined && d.staticVramBytes > 0,
  );
  if (scopedDeps.length > 0) {
    return scopedDeps.some((d) => bytesToGiB(d.staticVramBytes!) <= usableGiB);
  }

  const staticVramBytes = core.hub?.staticVramBytes;
  if (staticVramBytes !== undefined && staticVramBytes > 0) {
    return bytesToGiB(staticVramBytes) <= usableGiB;
  }

  return estimateFallbackVramGiB(core) <= usableGiB;
}

function parseIsoDateUtcMs(isoDate: string): number | null {
  const match = ISO_DATE_RE.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  return Number.isFinite(ms) ? ms : null;
}

export function isCoreAddedWithinDays(
  added: string,
  days: number,
  referenceDateIso?: string,
): boolean {
  if (!Number.isFinite(days) || days <= 0) return false;
  const addedMs = parseIsoDateUtcMs(added);
  if (addedMs === null) return false;
  const refIso = referenceDateIso ?? new Date().toISOString().slice(0, 10);
  const refMs = parseIsoDateUtcMs(refIso);
  if (refMs === null) return false;
  const diffDays = (refMs - addedMs) / 86_400_000;
  // Allow +1 day grace for timezone differences across UTC boundaries
  return diffDays >= -1 && diffDays <= days;
}

export function coreHasBenchmarkMetrics(core: NormalizedCore): boolean {
  const m = core.metrics;
  if (!m) return false;
  return (
    m.decode_c1_tps !== undefined ||
    m.decode_peak_tps !== undefined ||
    m.prefill_tps !== undefined ||
    m.kld !== undefined
  );
}

/**
 * Returns catalogued cores still missing speed/KLD benchmark metrics,
 * prioritized by repository downloads, likes, and recency so Astrolabe
 * contributors can target the highest-impact cores first.
 */
export function getCoresMissingBenchmarks(
  cores: readonly NormalizedCore[],
  limit = 12,
): NormalizedCore[] {
  return cores
    .filter((c) => !coreHasBenchmarkMetrics(c) && c.hub?.health !== "missing")
    .sort(
      (a, b) =>
        compareNullableDesc(a.hub?.downloads, b.hub?.downloads) ||
        compareNullableDesc(a.hub?.likes, b.hub?.likes) ||
        b.added.localeCompare(a.added) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, Math.max(0, limit));
}

export function getCoreCapabilities(core: NormalizedCore): CapabilityId[] {
  const caps: CapabilityId[] = [];
  const hasVisionComponent =
    core.quant.components?.some((comp) => comp.scope === "vision_tower") ?? false;
  const isTextOnly =
    !hasVisionComponent &&
    (TEXT_ONLY_RE.test(core.build ?? "") ||
      TEXT_ONLY_RE.test(core.notes ?? "") ||
      TEXT_ONLY_RE.test(core.quant.details ?? ""));
  if (!isTextOnly && (core.hub?.vision === true || hasVisionComponent)) {
    caps.push("vision");
  }

  const hasMtpComponent =
    core.quant.components?.some((comp) => comp.scope === "mtp_head") ?? false;
  if (core.hub?.speculative === true || hasMtpComponent) {
    caps.push("speculative");
  }

  return caps;
}

export interface FilterState {
  query: string;
  type: ReleaseType | "all";
  hardware: HardwareId[];
  architecture: string[];
  tp: number[];
  company: string[];
  family: string[];
  release: string[];
  publisher: string[];
  quant: PrecisionMethod[];
  components: string[];
  techniques: TechniqueId[];
  capabilities: CapabilityId[];
  license: string[];
  bpwMin: number | null;
  bpwMax: number | null;
  includeUnlistedBpw: boolean;
  vramMaxGiB: number | null;
  pureVramOnly: boolean;
  recentDays: number | null;
  lineage: LineageFilter[];
  variant: string[];
  host: string[];
}

export const DEFAULT_FILTER_STATE: FilterState = {
  query: "",
  type: "all",
  hardware: [],
  architecture: [],
  tp: [],
  company: [],
  family: [],
  release: [],
  publisher: [],
  quant: [],
  components: [],
  techniques: [],
  capabilities: [],
  license: [],
  bpwMin: null,
  bpwMax: null,
  includeUnlistedBpw: true,
  vramMaxGiB: null,
  pureVramOnly: false,
  recentDays: null,
  lineage: [],
  variant: [],
  host: [],
};

type DimensionKey =
  | "query"
  | "type"
  | "hardware"
  | "architecture"
  | "tp"
  | "company"
  | "family"
  | "release"
  | "publisher"
  | "quant"
  | "components"
  | "techniques"
  | "capabilities"
  | "license"
  | "bpw"
  | "vram"
  | "pureVram"
  | "recent"
  | "lineage"
  | "variant"
  | "host";

function tokenizeQuery(query: string): string[] {
  const trimmed = query.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed.split(/\s+/) : [];
}

function matchesFilter(
  core: NormalizedCore,
  state: FilterState,
  queryTokens: readonly string[],
  exclude?: DimensionKey,
  referenceDateIso?: string,
): boolean {
  if (exclude !== "query" && queryTokens.length > 0) {
    for (const token of queryTokens) {
      if (!core.searchText.includes(token)) return false;
    }
  }

  if (exclude !== "type" && state.type !== "all" && core.type !== state.type) {
    return false;
  }

  if (
    exclude !== "hardware" &&
    state.hardware.length > 0 &&
    !state.hardware.includes(core.hardware)
  ) {
    return false;
  }

  if (
    exclude !== "architecture" &&
    state.architecture.length > 0 &&
    !state.architecture.includes(core.architecture)
  ) {
    return false;
  }

  if (exclude !== "tp" && state.tp.length > 0 && !core.tp.some((t) => state.tp.includes(t))) {
    return false;
  }

  if (exclude !== "company" && state.company.length > 0 && !state.company.includes(core.company)) {
    return false;
  }

  if (exclude !== "family" && state.family.length > 0 && !state.family.includes(core.family)) {
    return false;
  }

  if (
    exclude !== "release" &&
    state.release.length > 0 &&
    !state.release.includes(core.releaseId)
  ) {
    return false;
  }

  if (
    exclude !== "publisher" &&
    state.publisher.length > 0 &&
    !state.publisher.some((p) => p.toLowerCase() === core.publisher.toLowerCase())
  ) {
    return false;
  }

  if (exclude !== "quant" && state.quant.length > 0 && !state.quant.includes(core.quant.method)) {
    return false;
  }

  if (exclude !== "components" && state.components.length > 0) {
    const coreComponents = getCoreComponentPrecisions(core);
    if (!coreComponents.some((comp) => state.components.includes(comp))) {
      return false;
    }
  }

  if (
    exclude !== "techniques" &&
    state.techniques.length > 0 &&
    !core.techniques.some((t) => state.techniques.includes(t))
  ) {
    return false;
  }

  if (exclude !== "capabilities" && state.capabilities.length > 0) {
    const coreCaps = getCoreCapabilities(core);
    if (!coreCaps.some((cap) => state.capabilities.includes(cap))) {
      return false;
    }
  }

  if (exclude !== "license" && state.license.length > 0) {
    const coreLicense = core.hub?.license;
    if (!coreLicense || !state.license.includes(coreLicense)) {
      return false;
    }
  }

  if (
    exclude !== "bpw" &&
    (state.bpwMin !== null || state.bpwMax !== null || !state.includeUnlistedBpw)
  ) {
    const bpw = core.quant.bpw;
    if (bpw === undefined) {
      if (!state.includeUnlistedBpw) return false;
    } else {
      if (state.bpwMin !== null && bpw < state.bpwMin) return false;
      if (state.bpwMax !== null && bpw > state.bpwMax) return false;
    }
  }

  if (exclude !== "vram" && state.vramMaxGiB !== null) {
    if (!coreFitsVramBudget(core, state.vramMaxGiB, state.tp)) return false;
  }

  if (exclude !== "pureVram" && state.pureVramOnly) {
    if (isCoreRamOffload(core, state.tp)) return false;
  }

  if (exclude !== "recent" && state.recentDays !== null) {
    if (!isCoreAddedWithinDays(core.added, state.recentDays, referenceDateIso)) return false;
  }

  if (exclude !== "lineage" && state.lineage.length > 0) {
    const kind: LineageFilter = core.isDerivative ? "derivative" : "base";
    if (!state.lineage.includes(kind)) return false;
  }

  if (
    exclude !== "variant" &&
    state.variant.length > 0 &&
    !state.variant.includes(core.variantId)
  ) {
    return false;
  }

  if (exclude !== "host" && state.host.length > 0 && !state.host.includes(core.host)) {
    return false;
  }

  return true;
}

export function filterCores(
  cores: readonly NormalizedCore[],
  state: FilterState,
  referenceDateIso?: string,
): NormalizedCore[] {
  const tokens = tokenizeQuery(state.query);
  return cores.filter((core) => matchesFilter(core, state, tokens, undefined, referenceDateIso));
}

export interface FacetCounts {
  type: Record<ReleaseType, number>;
  hardware: Record<string, number>;
  architecture: Record<string, number>;
  tp: Record<number, number>;
  company: Record<string, number>;
  family: Record<string, number>;
  release: Record<string, number>;
  publisher: Record<string, number>;
  quant: Record<string, number>;
  components: Record<string, number>;
  techniques: Record<string, number>;
  capabilities: Record<CapabilityId, number>;
  license: Record<string, number>;
  vram: Record<number, number>;
  pureVram: number;
  recent7d: number;
  lineage: Record<LineageFilter, number>;
  variant: Record<string, number>;
  host: Record<string, number>;
}

function inc(map: Record<string, number>, key: string) {
  map[key] = (map[key] ?? 0) + 1;
}

function createCountMap<K extends string | number = string>(): Record<K, number> {
  return Object.create(null) as Record<K, number>;
}

export function computeFacetCounts(
  cores: readonly NormalizedCore[],
  state: FilterState,
  referenceDateIso?: string,
): FacetCounts {
  const tokens = tokenizeQuery(state.query);
  const typeCounts = createCountMap<ReleaseType>();
  for (const t of RELEASE_TYPES) typeCounts[t] = 0;
  const vramCounts = createCountMap<number>();
  for (const tier of VRAM_BUDGET_TIERS) vramCounts[tier] = 0;
  const counts: FacetCounts = {
    type: typeCounts,
    hardware: createCountMap(),
    architecture: createCountMap(),
    tp: createCountMap<number>(),
    company: createCountMap(),
    family: createCountMap(),
    release: createCountMap(),
    publisher: createCountMap(),
    quant: createCountMap(),
    components: createCountMap(),
    techniques: createCountMap(),
    capabilities: { vision: 0, speculative: 0 },
    license: createCountMap(),
    vram: vramCounts,
    pureVram: 0,
    recent7d: 0,
    lineage: { base: 0, derivative: 0 },
    variant: createCountMap(),
    host: createCountMap(),
  };

  for (const core of cores) {
    if (
      matchesFilter(core, state, tokens, "type", referenceDateIso) &&
      Object.hasOwn(counts.type, core.type)
    ) {
      counts.type[core.type] += 1;
    }
    if (matchesFilter(core, state, tokens, "hardware", referenceDateIso)) {
      inc(counts.hardware, core.hardware);
    }
    if (matchesFilter(core, state, tokens, "architecture", referenceDateIso)) {
      inc(counts.architecture, core.architecture);
    }
    if (matchesFilter(core, state, tokens, "tp", referenceDateIso)) {
      for (const t of core.tp) counts.tp[t] = (counts.tp[t] ?? 0) + 1;
    }
    if (matchesFilter(core, state, tokens, "company", referenceDateIso)) {
      inc(counts.company, core.company);
    }
    if (matchesFilter(core, state, tokens, "family", referenceDateIso)) {
      inc(counts.family, core.family);
    }
    if (matchesFilter(core, state, tokens, "release", referenceDateIso)) {
      inc(counts.release, core.releaseId);
    }
    if (matchesFilter(core, state, tokens, "publisher", referenceDateIso)) {
      inc(counts.publisher, core.publisher);
    }
    if (matchesFilter(core, state, tokens, "quant", referenceDateIso)) {
      inc(counts.quant, core.quant.method);
    }
    if (matchesFilter(core, state, tokens, "components", referenceDateIso)) {
      for (const comp of getCoreComponentPrecisions(core)) {
        inc(counts.components, comp);
      }
    }
    if (matchesFilter(core, state, tokens, "techniques", referenceDateIso)) {
      for (const tech of core.techniques) inc(counts.techniques, tech);
    }
    if (matchesFilter(core, state, tokens, "capabilities", referenceDateIso)) {
      for (const cap of getCoreCapabilities(core)) {
        counts.capabilities[cap] += 1;
      }
    }
    if (matchesFilter(core, state, tokens, "license", referenceDateIso) && core.hub?.license) {
      inc(counts.license, core.hub.license);
    }
    if (matchesFilter(core, state, tokens, "vram", referenceDateIso)) {
      for (const tier of VRAM_BUDGET_TIERS) {
        if (coreFitsVramBudget(core, tier, state.tp)) {
          counts.vram[tier] = (counts.vram[tier] ?? 0) + 1;
        }
      }
    }
    if (
      matchesFilter(core, state, tokens, "pureVram", referenceDateIso) &&
      !isCoreRamOffload(core, state.tp)
    ) {
      counts.pureVram += 1;
    }
    if (
      matchesFilter(core, state, tokens, "recent", referenceDateIso) &&
      isCoreAddedWithinDays(core.added, RECENT_DAYS, referenceDateIso)
    ) {
      counts.recent7d += 1;
    }
    if (matchesFilter(core, state, tokens, "lineage", referenceDateIso)) {
      counts.lineage[core.isDerivative ? "derivative" : "base"] += 1;
    }
    if (matchesFilter(core, state, tokens, "variant", referenceDateIso)) {
      inc(counts.variant, core.variantId);
    }
    if (matchesFilter(core, state, tokens, "host", referenceDateIso)) {
      inc(counts.host, core.host);
    }
  }

  return counts;
}

function parseTimestamp(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function compareNullableDesc(a: number | undefined, b: number | undefined): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return b - a;
}

function compareNameAsc(a: NormalizedCore, b: NormalizedCore): number {
  return (
    a.releaseName.localeCompare(b.releaseName) ||
    (a.variantName ?? "").localeCompare(b.variantName ?? "") ||
    a.publisher.localeCompare(b.publisher) ||
    a.repo.localeCompare(b.repo) ||
    a.id.localeCompare(b.id)
  );
}

export function sortCores(cores: readonly NormalizedCore[], mode: SortMode): NormalizedCore[] {
  return [...cores].sort((a, b) => {
    switch (mode) {
      case "newest":
        return (
          b.added.localeCompare(a.added) ||
          compareNullableDesc(a.hub?.downloads, b.hub?.downloads) ||
          compareNameAsc(a, b)
        );
      case "updated": {
        const ta = parseTimestamp(a.hub?.lastModified);
        const tb = parseTimestamp(b.hub?.lastModified);
        return compareNullableDesc(ta, tb) || compareNameAsc(a, b);
      }
      case "downloads":
        return compareNullableDesc(a.hub?.downloads, b.hub?.downloads) || compareNameAsc(a, b);
      case "likes":
        return compareNullableDesc(a.hub?.likes, b.hub?.likes) || compareNameAsc(a, b);
      case "name":
        return compareNameAsc(a, b);
    }
  });
}
