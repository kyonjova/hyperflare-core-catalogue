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

const TEXT_ONLY_RE = /\btext[-\s]?only\b|--no-vision\b/i;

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
    !state.publisher.includes(core.publisher)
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

export function filterCores(cores: readonly NormalizedCore[], state: FilterState): NormalizedCore[] {
  const tokens = tokenizeQuery(state.query);
  return cores.filter((core) => matchesFilter(core, state, tokens));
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
): FacetCounts {
  const tokens = tokenizeQuery(state.query);
  const typeCounts = createCountMap<ReleaseType>();
  for (const t of RELEASE_TYPES) typeCounts[t] = 0;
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
    lineage: { base: 0, derivative: 0 },
    variant: createCountMap(),
    host: createCountMap(),
  };

  for (const core of cores) {
    if (matchesFilter(core, state, tokens, "type") && Object.hasOwn(counts.type, core.type)) {
      counts.type[core.type] += 1;
    }
    if (matchesFilter(core, state, tokens, "hardware")) inc(counts.hardware, core.hardware);
    if (matchesFilter(core, state, tokens, "architecture")) {
      inc(counts.architecture, core.architecture);
    }
    if (matchesFilter(core, state, tokens, "tp")) {
      for (const t of core.tp) counts.tp[t] = (counts.tp[t] ?? 0) + 1;
    }
    if (matchesFilter(core, state, tokens, "company")) inc(counts.company, core.company);
    if (matchesFilter(core, state, tokens, "family")) inc(counts.family, core.family);
    if (matchesFilter(core, state, tokens, "release")) inc(counts.release, core.releaseId);
    if (matchesFilter(core, state, tokens, "publisher")) inc(counts.publisher, core.publisher);
    if (matchesFilter(core, state, tokens, "quant")) inc(counts.quant, core.quant.method);
    if (matchesFilter(core, state, tokens, "components")) {
      for (const comp of getCoreComponentPrecisions(core)) {
        inc(counts.components, comp);
      }
    }
    if (matchesFilter(core, state, tokens, "techniques")) {
      for (const tech of core.techniques) inc(counts.techniques, tech);
    }
    if (matchesFilter(core, state, tokens, "capabilities")) {
      for (const cap of getCoreCapabilities(core)) {
        counts.capabilities[cap] += 1;
      }
    }
    if (matchesFilter(core, state, tokens, "license") && core.hub?.license) {
      inc(counts.license, core.hub.license);
    }
    if (matchesFilter(core, state, tokens, "lineage")) {
      counts.lineage[core.isDerivative ? "derivative" : "base"] += 1;
    }
    if (matchesFilter(core, state, tokens, "variant")) inc(counts.variant, core.variantId);
    if (matchesFilter(core, state, tokens, "host")) inc(counts.host, core.host);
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
