import { MAX_COMPARE_CORES } from "./compare.js";
import {
  CAPABILITY_IDS,
  DEFAULT_FILTER_STATE,
  parseComponentPrecisionKey,
  type CapabilityId,
  type FilterState,
  type LineageFilter,
  type SortMode,
} from "./filter.js";
import { GUIDED_RIG_PRESET_IDS } from "./recommend.js";
import {
  ALLOWED_HOSTS,
  HARDWARE_MAP,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
  type HardwareId,
  type PrecisionMethod,
  type ReleaseType,
  type TechniqueId,
} from "./vocab.js";

export type CatalogMode = "explorer" | "guided";
export type ViewMode = "models" | "cards" | "table" | "chart";
export type PageSize = 18 | 36 | "all";

export interface CatalogueViewState {
  mode: CatalogMode;
  /** Optional Guided Mode rig preset ID (e.g. "1x-rtx5090", "1x-pro6000") or "custom" */
  rig?: string | null;
  filters: FilterState;
  sort: SortMode;
  view: ViewMode;
  groupByModel: boolean;
  page: number;
  pageSize: PageSize;
  compare: string[];
}

const VALID_RELEASE_TYPES = new Set<string>(RELEASE_TYPES);
const VALID_HARDWARE = new Set<string>(Object.keys(HARDWARE_MAP));
const VALID_QUANT = new Set<string>(PRECISION_METHODS);
const VALID_TECHNIQUES = new Set<string>(TECHNIQUE_IDS);
const VALID_CAPABILITIES = new Set<string>(CAPABILITY_IDS);
const VALID_HOSTS = new Set<string>(Object.values(ALLOWED_HOSTS));
const VALID_LINEAGE = new Set<string>(["base", "derivative"] satisfies readonly LineageFilter[]);
const VALID_SORT_MODES = new Set<string>([
  "newest",
  "updated",
  "downloads",
  "likes",
  "name",
] satisfies readonly SortMode[]);
const VALID_CATALOG_MODES = new Set<string>(["explorer", "guided"] satisfies readonly CatalogMode[]);
const VALID_VIEW_MODES = new Set<string>([
  "models",
  "cards",
  "table",
  "chart",
] satisfies readonly ViewMode[]);

const POSITIVE_INT_RE = /^\d+$/;
const POSITIVE_DECIMAL_RE = /^(?:\d+\.?\d*|\.\d+)$/;

export function createDefaultFilterState(): FilterState {
  return {
    ...DEFAULT_FILTER_STATE,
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
    lineage: [],
    variant: [],
    host: [],
  };
}

export function createDefaultViewState(): CatalogueViewState {
  return {
    mode: "explorer",
    filters: createDefaultFilterState(),
    sort: "newest",
    view: "models",
    groupByModel: false,
    page: 1,
    pageSize: 18,
    compare: [],
  };
}

export const DEFAULT_VIEW_STATE: CatalogueViewState = createDefaultViewState();

function dedupe<T>(values: readonly T[]): T[] {
  const seen = new Set<T>();
  const out: T[] = [];
  for (const value of values) {
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function readRawList(params: URLSearchParams, key: string): string[] {
  const rawValues = params.getAll(key);
  const items: string[] = [];
  for (const raw of rawValues) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        items.push(trimmed);
      }
    }
  }
  return dedupe(items);
}

function readEnumList<T extends string>(
  params: URLSearchParams,
  key: string,
  allowed: ReadonlySet<string>,
): T[] {
  return readRawList(params, key).filter((item): item is T => allowed.has(item));
}

function parsePositiveInt(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!POSITIVE_INT_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveNumber(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (!POSITIVE_DECIMAL_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parsePageSize(raw: string | null): PageSize {
  if (raw === "18") return 18;
  if (raw === "36") return 36;
  if (raw === "all") return "all";
  return DEFAULT_VIEW_STATE.pageSize;
}

function parseIncludeUnlistedBpw(raw: string | null): boolean {
  if (raw === "0" || raw === "false") return false;
  return DEFAULT_FILTER_STATE.includeUnlistedBpw;
}

export function parseUrlState(search: string): CatalogueViewState {
  const params = new URLSearchParams(search);

  const query = (params.get("q") ?? "").trim();

  const rawType = params.get("type");
  const type: ReleaseType | "all" =
    rawType !== null && VALID_RELEASE_TYPES.has(rawType)
      ? (rawType as ReleaseType)
      : DEFAULT_FILTER_STATE.type;

  const hardware = readEnumList<HardwareId>(params, "hardware", VALID_HARDWARE);
  const architecture = readRawList(params, "architecture");

  const tpValues: number[] = [];
  for (const token of readRawList(params, "tp")) {
    const parsed = parsePositiveInt(token);
    if (parsed !== null) tpValues.push(parsed);
  }
  const tp = dedupe(tpValues);

  const company = readRawList(params, "company");
  const family = readRawList(params, "family");
  const release = readRawList(params, "release");
  const publisher = readRawList(params, "publisher");
  const quant = readEnumList<PrecisionMethod>(params, "quant", VALID_QUANT);
  const components = dedupe(
    readRawList(params, "components")
      .map((item) => item.toLowerCase())
      .filter((item) => parseComponentPrecisionKey(item) !== null),
  );
  const techniques = readEnumList<TechniqueId>(params, "techniques", VALID_TECHNIQUES);
  const capabilities = readEnumList<CapabilityId>(params, "capabilities", VALID_CAPABILITIES);
  const license = dedupe(readRawList(params, "license").map((l) => l.toLowerCase()));
  let bpwMin = parsePositiveNumber(params.get("bpwMin"));
  let bpwMax = parsePositiveNumber(params.get("bpwMax"));
  if (bpwMin !== null && bpwMax !== null && bpwMin > bpwMax) {
    [bpwMin, bpwMax] = [bpwMax, bpwMin];
  }
  const includeUnlistedBpw = parseIncludeUnlistedBpw(params.get("unlistedBpw"));
  const rawVramMax = parsePositiveNumber(params.get("vramMax"));
  const vramMaxGiB = rawVramMax !== null && rawVramMax <= 1024 ? rawVramMax : null;
  const rawPureVram = params.get("pureVram");
  const pureVramOnly = rawPureVram === "1" || rawPureVram === "true";
  const rawRecent = parsePositiveInt(params.get("recent"));
  const recentDays = rawRecent !== null && rawRecent <= 365 ? rawRecent : null;
  const lineage = readEnumList<LineageFilter>(params, "lineage", VALID_LINEAGE);
  const variant = readRawList(params, "variant");
  const host = dedupe(
    readRawList(params, "host")
      .map((item) => item.toLowerCase())
      .filter((item) => VALID_HOSTS.has(item)),
  );

  const rawMode = params.get("mode");
  const mode: CatalogMode =
    rawMode !== null && VALID_CATALOG_MODES.has(rawMode)
      ? (rawMode as CatalogMode)
      : DEFAULT_VIEW_STATE.mode;

  const rawRig = params.get("rig")?.trim() ?? "";
  const rig: string | undefined =
    rawRig === "custom" || GUIDED_RIG_PRESET_IDS.has(rawRig) ? rawRig : undefined;

  const rawSort = params.get("sort");
  const sort: SortMode =
    rawSort !== null && VALID_SORT_MODES.has(rawSort)
      ? (rawSort as SortMode)
      : DEFAULT_VIEW_STATE.sort;

  const rawView = params.get("view");
  const view: ViewMode =
    rawView !== null && VALID_VIEW_MODES.has(rawView)
      ? (rawView as ViewMode)
      : release.length > 0
        ? "cards"
        : DEFAULT_VIEW_STATE.view;

  const rawGroup = params.get("group");
  const groupByModel = view === "cards" && (rawGroup === "1" || rawGroup === "true");

  const page = parsePositiveInt(params.get("page")) ?? DEFAULT_VIEW_STATE.page;
  const pageSize = parsePageSize(params.get("perPage"));
  const compare = readRawList(params, "compare").slice(0, MAX_COMPARE_CORES);

  return {
    mode,
    ...(rig !== undefined ? { rig } : {}),
    filters: {
      query,
      type,
      hardware,
      architecture,
      tp,
      company,
      family,
      release,
      publisher,
      quant,
      components,
      techniques,
      capabilities,
      license,
      bpwMin,
      bpwMax,
      includeUnlistedBpw,
      vramMaxGiB,
      pureVramOnly,
      recentDays,
      lineage,
      variant,
      host,
    },
    sort,
    view,
    groupByModel,
    page,
    pageSize,
    compare,
  };
}

function setListParam(params: URLSearchParams, key: string, values: readonly string[]): void {
  const cleaned = dedupe(values.map((v) => v.trim()).filter((v) => v.length > 0));
  if (cleaned.length > 0) {
    params.set(key, cleaned.join(","));
  }
}

export function serializeUrlState(state: CatalogueViewState): string {
  const params = new URLSearchParams();
  const { filters } = state;

  if (state.mode !== DEFAULT_VIEW_STATE.mode && VALID_CATALOG_MODES.has(state.mode)) {
    params.set("mode", state.mode);
  }
  if (
    state.rig &&
    (state.rig === "custom" || GUIDED_RIG_PRESET_IDS.has(state.rig))
  ) {
    params.set("rig", state.rig);
  }

  const query = filters.query.trim();
  if (query.length > 0) {
    params.set("q", query);
  }

  if (filters.type !== DEFAULT_FILTER_STATE.type && VALID_RELEASE_TYPES.has(filters.type)) {
    params.set("type", filters.type);
  }

  setListParam(
    params,
    "hardware",
    filters.hardware.filter((item) => VALID_HARDWARE.has(item)),
  );
  setListParam(params, "architecture", filters.architecture);

  const validTp = dedupe(
    filters.tp.filter((n) => Number.isSafeInteger(n) && n > 0),
  ).map((n) => String(n));
  if (validTp.length > 0) {
    params.set("tp", validTp.join(","));
  }

  setListParam(params, "company", filters.company);
  setListParam(params, "family", filters.family);
  const cleanRelease = dedupe(
    filters.release.map((v) => v.trim()).filter((v) => v.length > 0),
  );
  if (cleanRelease.length > 0) {
    params.set("release", cleanRelease.join(","));
  }
  setListParam(params, "publisher", filters.publisher);
  setListParam(
    params,
    "quant",
    filters.quant.filter((item) => VALID_QUANT.has(item)),
  );
  setListParam(
    params,
    "components",
    filters.components
      .map((item) => item.toLowerCase())
      .filter((item) => parseComponentPrecisionKey(item) !== null),
  );
  setListParam(
    params,
    "techniques",
    filters.techniques.filter((item) => VALID_TECHNIQUES.has(item)),
  );
  setListParam(
    params,
    "capabilities",
    filters.capabilities.filter((item) => VALID_CAPABILITIES.has(item)),
  );
  setListParam(
    params,
    "license",
    filters.license.map((item) => item.toLowerCase()),
  );

  if (filters.bpwMin !== null && Number.isFinite(filters.bpwMin) && filters.bpwMin > 0) {
    params.set("bpwMin", String(filters.bpwMin));
  }
  if (filters.bpwMax !== null && Number.isFinite(filters.bpwMax) && filters.bpwMax > 0) {
    params.set("bpwMax", String(filters.bpwMax));
  }
  if (!filters.includeUnlistedBpw) {
    params.set("unlistedBpw", "0");
  }
  if (
    filters.vramMaxGiB !== null &&
    Number.isFinite(filters.vramMaxGiB) &&
    filters.vramMaxGiB > 0 &&
    filters.vramMaxGiB <= 1024
  ) {
    params.set("vramMax", String(filters.vramMaxGiB));
  }
  if (filters.pureVramOnly) {
    params.set("pureVram", "1");
  }
  if (
    filters.recentDays !== null &&
    Number.isSafeInteger(filters.recentDays) &&
    filters.recentDays > 0 &&
    filters.recentDays <= 365
  ) {
    params.set("recent", String(filters.recentDays));
  }

  setListParam(
    params,
    "lineage",
    filters.lineage.filter((item) => VALID_LINEAGE.has(item)),
  );
  setListParam(params, "variant", filters.variant);
  setListParam(
    params,
    "host",
    filters.host
      .map((item) => item.toLowerCase())
      .filter((item) => VALID_HOSTS.has(item)),
  );

  if (state.sort !== DEFAULT_VIEW_STATE.sort && VALID_SORT_MODES.has(state.sort)) {
    params.set("sort", state.sort);
  }

  if (
    VALID_VIEW_MODES.has(state.view) &&
    (state.view !== DEFAULT_VIEW_STATE.view || cleanRelease.length > 0)
  ) {
    params.set("view", state.view);
  }

  if (state.groupByModel && state.view === "cards") {
    params.set("group", "1");
  }

  if (Number.isSafeInteger(state.page) && state.page > DEFAULT_VIEW_STATE.page) {
    params.set("page", String(state.page));
  }

  if (
    state.pageSize !== DEFAULT_VIEW_STATE.pageSize &&
    (state.pageSize === 18 || state.pageSize === 36 || state.pageSize === "all")
  ) {
    params.set("perPage", String(state.pageSize));
  }

  const cleanCompare = dedupe(
    state.compare.map((v) => v.trim()).filter((v) => v.length > 0),
  ).slice(0, MAX_COMPARE_CORES);
  if (cleanCompare.length > 0) {
    params.set("compare", cleanCompare.join(","));
  }

  const serialized = params.toString().replace(/%2C/gi, ",");
  return serialized.length > 0 ? `?${serialized}` : "";
}
