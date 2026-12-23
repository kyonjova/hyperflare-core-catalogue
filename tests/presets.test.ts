import { describe, expect, it } from "vitest";
import {
  addSavedView,
  getAvailableHardwarePresets,
  HARDWARE_PRESETS,
  isHardwarePresetActive,
  loadSavedViews,
  makeDefaultSavedViewName,
  MAX_SAVED_VIEWS,
  normalizeSavedViewQuery,
  parseSavedViewsJson,
  persistSavedViews,
  removeSavedView,
  SAVED_VIEWS_STORAGE_KEY,
  toggleHardwarePreset,
} from "../src/lib/presets.js";
import type { NormalizedCore } from "../src/lib/types.js";
import { createDefaultFilterState, createDefaultViewState } from "../src/lib/url-state.js";

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:pub/repo:gb202:",
    repoKey: "huggingface:pub/repo",
    releaseId: "test-model",
    releaseName: "Test Model",
    company: "TestCo",
    companySlug: "testco",
    family: "Test",
    type: "llm",
    baseModel: "https://huggingface.co/test/model",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/pub/repo/tree/gb202",
    host: "huggingface",
    publisher: "pub",
    repo: "repo",
    repoFullName: "pub/repo",
    explicitRefPath: "gb202",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090"],
    build: null,
    tp: [1, 2],
    added: "2026-12-23",
    quant: { method: "nvfp4" },
    techniques: [],
    notes: null,
    searchText: "test",
    ...overrides,
  };
}

describe("hardware presets and saved filter views", () => {
  it("exposes only hardware presets with matching catalogued cores and accurate counts", () => {
    const cores = [
      makeCore({ id: "1", hardware: "gb202", tp: [1, 2] }),
      makeCore({ id: "2", hardware: "gb202", tp: [2] }),
      makeCore({ id: "3", hardware: "ga10b", tp: [1] }),
    ];

    const available = getAvailableHardwarePresets(cores);
    expect(available.map((p) => [p.id, p.count])).toEqual([
      ["1x-gb202", 1],
      ["2x-gb202", 2],
      ["1x-ga10b", 1],
    ]);
  });

  it("toggles hardware presets on and off cleanly", () => {
    const preset = HARDWARE_PRESETS.find((p) => p.id === "2x-gb202")!;
    const base = createDefaultFilterState();
    expect(isHardwarePresetActive(base, preset)).toBe(false);

    const applied = { ...base, ...toggleHardwarePreset(base, preset) };
    expect(applied.hardware).toEqual(["gb202"]);
    expect(applied.tp).toEqual([2]);
    expect(isHardwarePresetActive(applied, preset)).toBe(true);

    const toggledOff = { ...applied, ...toggleHardwarePreset(applied, preset) };
    expect(toggledOff.hardware).toEqual([]);
    expect(toggledOff.tp).toEqual([]);
    expect(isHardwarePresetActive(toggledOff, preset)).toBe(false);
  });

  it("strips transient page and compare state when saving a view", () => {
    const state = {
      ...createDefaultViewState(),
      view: "cards" as const,
      page: 4,
      compare: ["a", "b"],
      filters: {
        ...createDefaultFilterState(),
        hardware: ["gb202" as const],
        quant: ["bvt" as const],
      },
    };

    const query = normalizeSavedViewQuery(state);
    expect(query).toContain("view=cards");
    expect(query).toContain("hardware=gb202");
    expect(query).toContain("quant=bvt");
    expect(query).not.toContain("page=");
    expect(query).not.toContain("compare=");

    expect(makeDefaultSavedViewName(state)).toBe("GB202 · BVT");
  });

  it("adds, deduplicates by case-insensitive name, caps count, and removes saved views", () => {
    const baseState = createDefaultViewState();
    const stateA = {
      ...baseState,
      filters: { ...createDefaultFilterState(), hardware: ["gb10" as const] },
    };
    const stateB = {
      ...baseState,
      filters: { ...createDefaultFilterState(), hardware: ["gb202" as const] },
    };

    let list = addSavedView([], "My Spark Rig", stateA, new Date("2026-12-23T01:00:00Z"));
    expect(list).toHaveLength(1);
    expect(list[0]!.queryString).toBe("?hardware=gb10");

    // Same name (different case) replaces existing entry at the top
    list = addSavedView(list, "my spark rig", stateB, new Date("2026-12-23T02:00:00Z"));
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe("my spark rig");
    expect(list[0]!.queryString).toBe("?hardware=gb202");

    // Removing deletes cleanly
    list = removeSavedView(list, list[0]!.id);
    expect(list).toEqual([]);

    // Enforces MAX_SAVED_VIEWS
    let many = list;
    for (let i = 0; i < MAX_SAVED_VIEWS + 5; i++) {
      many = addSavedView(many, `View ${i}`, stateA);
    }
    expect(many).toHaveLength(MAX_SAVED_VIEWS);
  });

  it("sanitizes corrupt or untrusted localStorage JSON gracefully", () => {
    expect(parseSavedViewsJson(null)).toEqual([]);
    expect(parseSavedViewsJson("{not json")).toEqual([]);
    expect(parseSavedViewsJson(JSON.stringify({ not: "array" }))).toEqual([]);

    const dirty = JSON.stringify([
      { id: "ok1", name: "  GB10  ", queryString: "?hardware=gb10&page=9&compare=foo&evil=1", createdAt: "2026-12-23T00:00:00Z" },
      { id: "bad-query", name: "Bad", queryString: "javascript:alert(1)" },
      { id: "", name: "Missing ID", queryString: "" },
      { id: "ok1", name: "Duplicate ID", queryString: "?hardware=gb202" },
    ]);

    const parsed = parseSavedViewsJson(dirty);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.name).toBe("GB10");
    expect(parsed[0]!.queryString).toBe("?hardware=gb10");
  });

  it("persists and reloads saved views via Storage interface", () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    };

    const views = addSavedView([], "Spark", {
      ...createDefaultViewState(),
      filters: { ...createDefaultFilterState(), hardware: ["gb10" as const] },
    });

    expect(persistSavedViews(views, fakeStorage)).toBe(true);
    expect(store.has(SAVED_VIEWS_STORAGE_KEY)).toBe(true);
    expect(loadSavedViews(fakeStorage)).toEqual(views);
  });
});
