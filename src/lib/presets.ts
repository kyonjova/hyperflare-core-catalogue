import {
  CAPABILITY_LABELS,
  formatComponentPrecisionLabel,
  type FilterState,
} from "./filter.js";
import { formatLicenseLabel } from "./format.js";
import type { NormalizedCore } from "./types.js";
import { parseUrlState, serializeUrlState, type CatalogueViewState } from "./url-state.js";
import { HARDWARE_MAP, PRECISION_LABELS, RELEASE_TYPE_LABELS, type HardwareId } from "./vocab.js";

export interface HardwarePreset {
  readonly id: string;
  readonly label: string;
  readonly hardware: readonly HardwareId[];
  readonly tp: readonly number[];
}

export interface AvailableHardwarePreset extends HardwarePreset {
  readonly count: number;
}

export const HARDWARE_PRESETS: readonly HardwarePreset[] = [
  { id: "1x-gb202", label: "1× RTX 5090 / 6000", hardware: ["gb202"], tp: [1] },
  { id: "2x-gb202", label: "2× RTX PRO 6000", hardware: ["gb202"], tp: [2] },
  { id: "4x-gb202", label: "4× RTX PRO 6000", hardware: ["gb202"], tp: [4] },
  { id: "1x-gb10", label: "1× DGX Spark", hardware: ["gb10"], tp: [1] },
  { id: "2x-gb10", label: "2× DGX Spark", hardware: ["gb10"], tp: [2] },
  { id: "4x-gb10", label: "4× DGX Spark", hardware: ["gb10"], tp: [4] },
  { id: "1x-gb300", label: "1× GB300", hardware: ["gb300"], tp: [1] },
  { id: "1x-ga10b", label: "Jetson Orin", hardware: ["ga10b"], tp: [1] },
];

export const SAVED_VIEWS_STORAGE_KEY = "hf-catalogue-saved-views-v1";
export const MAX_SAVED_VIEWS = 20;
export const MAX_SAVED_VIEW_NAME_LENGTH = 60;

export interface SavedFilterView {
  readonly id: string;
  readonly name: string;
  readonly queryString: string;
  readonly createdAt: string;
}

export function getAvailableHardwarePresets(
  cores: readonly NormalizedCore[],
): AvailableHardwarePreset[] {
  const out: AvailableHardwarePreset[] = [];
  for (const preset of HARDWARE_PRESETS) {
    let count = 0;
    for (const core of cores) {
      if (
        preset.hardware.includes(core.hardware) &&
        core.tp.some((t) => preset.tp.includes(t))
      ) {
        count += 1;
      }
    }
    if (count > 0) {
      out.push({ ...preset, count });
    }
  }
  return out;
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  if (set.size !== b.length) return false;
  return b.every((item) => set.has(item));
}

function sameNumberSet(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  if (set.size !== b.length) return false;
  return b.every((item) => set.has(item));
}

export function isHardwarePresetActive(
  filters: FilterState,
  preset: HardwarePreset,
): boolean {
  return (
    sameStringSet(filters.hardware, preset.hardware) &&
    sameNumberSet(filters.tp, preset.tp)
  );
}

export function toggleHardwarePreset(
  filters: FilterState,
  preset: HardwarePreset,
): Partial<FilterState> {
  if (isHardwarePresetActive(filters, preset)) {
    return { hardware: [], tp: [] };
  }
  return {
    hardware: [...preset.hardware],
    tp: [...preset.tp],
  };
}

/**
 * Normalize a view state into a canonical query string for saved-view storage:
 * resets transient page number and compare selection so re-applying a saved
 * view lands cleanly on page 1 without reopening stale compare modals.
 */
export function normalizeSavedViewQuery(state: CatalogueViewState): string {
  return serializeUrlState({
    ...state,
    page: 1,
    compare: [],
  });
}

export function makeDefaultSavedViewName(state: CatalogueViewState): string {
  const parts: string[] = [];
  const f = state.filters;

  if (f.type !== "all") {
    parts.push(RELEASE_TYPE_LABELS[f.type]);
  }
  if (f.hardware.length > 0) {
    parts.push(f.hardware.map((hw) => HARDWARE_MAP[hw].display).join("/"));
  }
  if (f.tp.length > 0) {
    parts.push(f.tp.map((t) => `TP${t}`).join("/"));
  }
  if (f.vramMaxGiB !== null) {
    parts.push(`≤${f.vramMaxGiB}GB`);
  }
  if (f.pureVramOnly) {
    parts.push("Pure VRAM");
  }
  if (f.recentDays !== null) {
    parts.push(`New ${f.recentDays}d`);
  }
  if (f.quant.length > 0) {
    parts.push(f.quant.map((q) => PRECISION_LABELS[q]).join("/"));
  }
  if (f.components.length > 0) {
    parts.push(f.components.slice(0, 2).map((c) => formatComponentPrecisionLabel(c)).join(", "));
  }
  if (f.capabilities.length > 0) {
    parts.push(f.capabilities.map((c) => CAPABILITY_LABELS[c].split(" ")[0]).join("/"));
  }
  if (f.license.length > 0) {
    parts.push(f.license.slice(0, 2).map((l) => formatLicenseLabel(l)).join(", "));
  }
  if (f.publisher.length > 0) {
    parts.push(f.publisher.slice(0, 2).join(", "));
  }
  if (f.query.trim()) {
    parts.push(`"${f.query.trim()}"`);
  }

  const candidate = parts.length > 0 ? parts.join(" · ") : "Custom view";
  return candidate.slice(0, MAX_SAVED_VIEW_NAME_LENGTH);
}

export function parseSavedViewsJson(raw: string | null): SavedFilterView[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const result: SavedFilterView[] = [];
  const seenIds = new Set<string>();
  for (const item of parsed) {
    if (result.length >= MAX_SAVED_VIEWS) break;
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === "string" ? obj.id.trim() : "";
    const name = typeof obj.name === "string" ? obj.name.trim() : "";
    const queryString = typeof obj.queryString === "string" ? obj.queryString.trim() : "";
    const createdAt =
      typeof obj.createdAt === "string" && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : new Date(0).toISOString();

    if (!id || !name || seenIds.has(id)) continue;
    if (queryString !== "" && !queryString.startsWith("?")) continue;

    // Canonicalize stored query through parseUrlState so stale/invalid params are sanitized
    const normalizedQuery = normalizeSavedViewQuery(parseUrlState(queryString));
    seenIds.add(id);
    result.push({
      id: id.slice(0, 80),
      name: name.slice(0, MAX_SAVED_VIEW_NAME_LENGTH),
      queryString: normalizedQuery,
      createdAt,
    });
  }
  return result;
}

export function addSavedView(
  existing: readonly SavedFilterView[],
  name: string,
  state: CatalogueViewState,
  now = new Date(),
): SavedFilterView[] {
  const cleanName = name.trim().slice(0, MAX_SAVED_VIEW_NAME_LENGTH);
  if (!cleanName) return [...existing];

  const queryString = normalizeSavedViewQuery(state);
  const lowerName = cleanName.toLowerCase();
  const filtered = existing.filter((v) => v.name.toLowerCase() !== lowerName);

  const entry: SavedFilterView = {
    id: `view-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    queryString,
    createdAt: now.toISOString(),
  };

  return [entry, ...filtered].slice(0, MAX_SAVED_VIEWS);
}

export function removeSavedView(
  existing: readonly SavedFilterView[],
  id: string,
): SavedFilterView[] {
  return existing.filter((v) => v.id !== id);
}

export function loadSavedViews(storage?: Pick<Storage, "getItem"> | null): SavedFilterView[] {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return [];
    return parseSavedViewsJson(store.getItem(SAVED_VIEWS_STORAGE_KEY));
  } catch {
    return [];
  }
}

export function persistSavedViews(
  views: readonly SavedFilterView[],
  storage?: Pick<Storage, "setItem"> | null,
): boolean {
  try {
    const store = storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return false;
    store.setItem(SAVED_VIEWS_STORAGE_KEY, JSON.stringify(views.slice(0, MAX_SAVED_VIEWS)));
    return true;
  } catch {
    return false;
  }
}
