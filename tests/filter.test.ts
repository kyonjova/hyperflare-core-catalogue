import { describe, expect, it } from "vitest";
import {
  computeFacetCounts,
  coreFitsVramBudget,
  DEFAULT_FILTER_STATE,
  filterCores,
  formatComponentPrecisionLabel,
  getCoreComponentPrecisions,
  getCoresMissingBenchmarks,
  isCoreAddedWithinDays,
  isCoreRamOffload,
  parseComponentPrecisionKey,
  sortCores,
  type FilterState,
} from "../src/lib/filter.js";
import type { NormalizedCore } from "../src/lib/types.js";

function makeCore(overrides: Partial<NormalizedCore>): NormalizedCore {
  return {
    id: "huggingface:pub/repo:gb10:",
    repoKey: "huggingface:pub/repo",
    releaseId: "deepseek-v4-1-flash-1214",
    releaseName: "DeepSeek V4.1 Flash 1214",
    company: "DeepSeek",
    companySlug: "deepseek",
    family: "DeepSeek",
    type: "llm",
    baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/pub/repo",
    host: "huggingface",
    publisher: "pub",
    repo: "repo",
    repoFullName: "pub/repo",
    explicitRefPath: null,
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: null,
    tp: [2],
    added: "2026-12-20",
    quant: { method: "mxfp4" },
    techniques: [],
    notes: null,
    searchText: "deepseek v4.1 flash 1214 deepseek pub repo gb10 sm121 dgx spark mxfp4",
    ...overrides,
  };
}

const sampleCores: NormalizedCore[] = [
  makeCore({
    id: "1",
    hardware: "gb10",
    tp: [3, 4],
    added: "2026-12-20",
    quant: { method: "mxfp4" },
    techniques: ["csf"],
    hub: {
      downloads: 500,
      likes: 20,
      lastModified: "2026-12-19T00:00:00Z",
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00Z",
    },
  }),
  makeCore({
    id: "2",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090"],
    tp: [2],
    added: "2026-12-20",
    quant: { method: "trellismx", bpw: 2.35 },
    techniques: ["qad", "csf"],
    searchText: "deepseek v4.1 flash 1214 trellismx rtx 5090 gb202 sm120 qad csf",
    hub: {
      downloads: 1200,
      likes: 50,
      lastModified: "2026-12-20T00:00:00Z",
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00Z",
    },
  }),
  makeCore({
    id: "3",
    releaseId: "qwen-image-2-1",
    releaseName: "Qwen Image 2.1",
    company: "Qwen",
    companySlug: "qwen",
    family: "Qwen Image",
    type: "diffusion",
    variantId: "turbo",
    variantName: "Qwen Image 2.1 Turbo",
    isDerivative: true,
    publisher: "other-pub",
    repo: "qwen-image-flare",
    repoFullName: "other-pub/qwen-image-flare",
    hardware: "gb10",
    tp: [1],
    added: "2026-12-18",
    quant: { method: "fp8" },
    searchText: "qwen image 2.1 turbo qwen gb10 sm121 dgx spark fp8",
  }),
  makeCore({
    id: "4",
    releaseId: "nemotron-3-5-parse",
    releaseName: "Nemotron 3.5 Parse",
    company: "NVIDIA",
    companySlug: "nvidia",
    family: "Nemotron",
    type: "ocr",
    publisher: "local-inference-lab",
    repo: "Nemotron-3.5-Parse-FLARE",
    repoFullName: "local-inference-lab/Nemotron-3.5-Parse-FLARE",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090", "RTX Pro 6000"],
    tp: [1],
    added: "2026-12-21",
    quant: { method: "bf16" },
    searchText: "nemotron 3.5 parse nvidia nemotron ocr local-inference-lab gb202 sm120 bf16",
  }),
];

describe("filterCores and computeFacetCounts", () => {
  it("returns all cores with default filter state", () => {
    expect(filterCores(sampleCores, DEFAULT_FILTER_STATE).map((c) => c.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);
  });

  it("combines OR within a dimension and AND across dimensions", () => {
    const state: FilterState = {
      ...DEFAULT_FILTER_STATE,
      hardware: ["gb10", "gb202"],
      techniques: ["qad"],
    };
    expect(filterCores(sampleCores, state).map((c) => c.id)).toEqual(["2"]);
  });

  it("filters across type, architecture, tp, company, family, release, publisher, quant, lineage, variant, and host", () => {
    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, type: "diffusion" }).map((c) => c.id),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, type: "ocr" }).map((c) => c.id),
    ).toEqual(["4"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, architecture: ["SM120"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["2", "4"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, tp: [4] }).map((c) => c.id),
    ).toEqual(["1"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, company: ["Qwen"] }).map((c) => c.id),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, family: ["DeepSeek"] }).map((c) => c.id),
    ).toEqual(["1", "2"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, release: ["qwen-image-2-1"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, publisher: ["other-pub"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, quant: ["fp8", "mxfp4"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["1", "3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, lineage: ["derivative"] }).map(
        (c) => c.id,
      ),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, lineage: ["base"] }).map((c) => c.id),
    ).toEqual(["1", "2", "4"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, variant: ["turbo"] }).map((c) => c.id),
    ).toEqual(["3"]);

    expect(
      filterCores(sampleCores, { ...DEFAULT_FILTER_STATE, host: ["huggingface"] }).map((c) => c.id),
    ).toEqual(["1", "2", "3", "4"]);
  });

  it("computes disjunctive facet counts so sibling hardware options stay visible", () => {
    const state: FilterState = { ...DEFAULT_FILTER_STATE, hardware: ["gb10"] };
    const counts = computeFacetCounts(sampleCores, state);
    expect(counts.hardware.gb10).toBe(2);
    expect(counts.hardware.gb202).toBe(2);
    expect(counts.type.llm).toBe(1);
    expect(counts.type.diffusion).toBe(1);
    expect(counts.type.ocr).toBe(0);
    expect(counts.tp[1]).toBe(1);
    expect(counts.tp[3]).toBe(1);
    expect(counts.tp[4]).toBe(1);
    expect(counts.tp[2]).toBeUndefined();
    expect(counts.lineage.base).toBe(1);
    expect(counts.lineage.derivative).toBe(1);
    expect(counts.techniques.csf).toBe(1);
    expect(counts.techniques.qad).toBeUndefined();
  });

  it("supports tokenized AND search across hardware aliases, type, and quant methods", () => {
    const state: FilterState = { ...DEFAULT_FILTER_STATE, query: "  5090   TRELLISMX  " };
    expect(filterCores(sampleCores, state).map((c) => c.id)).toEqual(["2"]);

    const ocrSearch: FilterState = { ...DEFAULT_FILTER_STATE, query: "ocr" };
    expect(filterCores(sampleCores, ocrSearch).map((c) => c.id)).toEqual(["4"]);

    const noMatch: FilterState = { ...DEFAULT_FILTER_STATE, query: "5090 fp8" };
    expect(filterCores(sampleCores, noMatch)).toEqual([]);
  });

  it("filters BPW range and honors includeUnlistedBpw", () => {
    const rangeOnly: FilterState = {
      ...DEFAULT_FILTER_STATE,
      bpwMin: 2.0,
      bpwMax: 3.0,
      includeUnlistedBpw: false,
    };
    expect(filterCores(sampleCores, rangeOnly).map((c) => c.id)).toEqual(["2"]);

    const rangePlusUnlisted: FilterState = {
      ...rangeOnly,
      includeUnlistedBpw: true,
    };
    expect(filterCores(sampleCores, rangePlusUnlisted).map((c) => c.id)).toEqual([
      "1",
      "2",
      "3",
      "4",
    ]);

    const outOfRangePlusUnlisted: FilterState = {
      ...DEFAULT_FILTER_STATE,
      bpwMin: 4.0,
      bpwMax: null,
      includeUnlistedBpw: true,
    };
    expect(filterCores(sampleCores, outOfRangePlusUnlisted).map((c) => c.id)).toEqual([
      "1",
      "3",
      "4",
    ]);

    const noBoundsUnlistedFalse: FilterState = {
      ...DEFAULT_FILTER_STATE,
      bpwMin: null,
      bpwMax: null,
      includeUnlistedBpw: false,
    };
    expect(filterCores(sampleCores, noBoundsUnlistedFalse).map((c) => c.id)).toEqual(["2"]);
  });

  it("uses null-prototype count maps so prototype keys return undefined", () => {
    const counts = computeFacetCounts(sampleCores, DEFAULT_FILTER_STATE);
    expect(counts.company["constructor"]).toBeUndefined();
    expect(counts.company["toString"]).toBeUndefined();
    expect(counts.family["__proto__"]).toBeUndefined();
    expect(counts.publisher["valueOf"]).toBeUndefined();
    expect(counts.host["hasOwnProperty"]).toBeUndefined();
    expect(Object.getPrototypeOf(counts.type)).toBeNull();
    expect(Object.getPrototypeOf(counts.company)).toBeNull();
    expect(Object.getPrototypeOf(counts.hardware)).toBeNull();
    expect(Object.getPrototypeOf(counts.tp)).toBeNull();
  });
});

describe("sortCores", () => {
  it("sorts newly added with downloads tie-breaker and puts missing Hub metadata last", () => {
    expect(sortCores(sampleCores, "newest").map((c) => c.id)).toEqual(["4", "2", "1", "3"]);
    expect(sortCores(sampleCores, "downloads").map((c) => c.id)).toEqual(["2", "1", "4", "3"]);
    expect(sortCores(sampleCores, "name").map((c) => c.id)).toEqual(["1", "2", "4", "3"]);
  });

  it("supports updated and likes sort modes with missing Hub metadata last", () => {
    const extraCores: NormalizedCore[] = [
      makeCore({
        id: "a",
        releaseName: "Alpha",
        hub: {
          downloads: 10,
          likes: 100,
          lastModified: "2026-12-18T12:00:00Z",
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-20T00:00:00Z",
        },
      }),
      makeCore({
        id: "b",
        releaseName: "Beta",
        hub: {
          downloads: 999,
          likes: 5,
          lastModified: "2026-12-20T12:00:00Z",
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-20T00:00:00Z",
        },
      }),
      makeCore({
        id: "c",
        releaseName: "Gamma",
      }),
    ];

    expect(sortCores(extraCores, "updated").map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(sortCores(extraCores, "likes").map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  it("does not mutate the input array", () => {
    const snapshot = sampleCores.map((c) => c.id);
    sortCores(sampleCores, "downloads");
    expect(sampleCores.map((c) => c.id)).toEqual(snapshot);
  });

  it("filters by Hub-derived capabilities and license and excludes text-only builds from vision", () => {
    const visionCore = makeCore({
      id: "v1",
      hub: {
        license: "apache-2.0",
        vision: true,
        speculative: true,
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
      },
    });
    const textOnlyBuild = makeCore({
      id: "v2",
      build: "rtx5090",
      notes: "Single-GPU RTX 5090 text-only build",
      hub: {
        license: "apache-2.0",
        vision: true,
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
      },
    });
    const mitMtpComponentCore = makeCore({
      id: "v3",
      quant: {
        method: "nvfp4",
        components: [{ scope: "mtp_head", method: "nvfp4" }],
      },
      hub: {
        license: "mit",
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
      },
    });

    const list = [visionCore, textOnlyBuild, mitMtpComponentCore];
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, capabilities: ["vision"] }).map((c) => c.id),
    ).toEqual(["v1"]);
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, capabilities: ["speculative"] }).map((c) => c.id),
    ).toEqual(["v1", "v3"]);
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, license: ["mit"] }).map((c) => c.id),
    ).toEqual(["v3"]);

    const counts = computeFacetCounts(list, DEFAULT_FILTER_STATE);
    expect(counts.capabilities.vision).toBe(1);
    expect(counts.capabilities.speculative).toBe(2);
    expect(counts.license["apache-2.0"]).toBe(2);
    expect(counts.license.mit).toBe(1);
  });

  it("filters and computes disjunctive facet counts for component-level precision overrides", () => {
    const coreA = makeCore({
      id: "ca",
      quant: {
        method: "nvfp4",
        components: [
          { scope: "kv_cache", method: "fp8" },
          { scope: "lm_head", method: "bf12" },
          { scope: "kv_cache", method: "fp8" },
        ],
      },
    });
    const coreB = makeCore({
      id: "cb",
      quant: {
        method: "mxfp4",
        components: [{ scope: "mtp_head", method: "nvfp4" }],
      },
    });
    const coreC = makeCore({ id: "cc", quant: { method: "fp8" } });

    expect(parseComponentPrecisionKey("KV_CACHE:FP8")).toEqual({
      scope: "kv_cache",
      method: "fp8",
    });
    expect(parseComponentPrecisionKey("invalid:fp8")).toBeNull();
    expect(parseComponentPrecisionKey("kv_cache:bogus")).toBeNull();
    expect(parseComponentPrecisionKey("kv_cache")).toBeNull();
    expect(formatComponentPrecisionLabel("kv_cache:fp8")).toBe("KV cache · FP8");
    expect(getCoreComponentPrecisions(coreA)).toEqual(["kv_cache:fp8", "lm_head:bf12"]);

    const list = [coreA, coreB, coreC];
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, components: ["kv_cache:fp8"] }).map((c) => c.id),
    ).toEqual(["ca"]);
    expect(
      filterCores(list, {
        ...DEFAULT_FILTER_STATE,
        components: ["kv_cache:fp8", "mtp_head:nvfp4"],
      }).map((c) => c.id),
    ).toEqual(["ca", "cb"]);

    const counts = computeFacetCounts(list, {
      ...DEFAULT_FILTER_STATE,
      components: ["kv_cache:fp8"],
    });
    expect(counts.components["kv_cache:fp8"]).toBe(1);
    expect(counts.components["lm_head:bf12"]).toBe(1);
    expect(counts.components["mtp_head:nvfp4"]).toBe(1);
    expect(counts.components["constructor"]).toBeUndefined();
    expect(Object.getPrototypeOf(counts.components)).toBeNull();
  });

  it("filters by VRAM budget, pure VRAM only, and recentDays with disjunctive facet counts", () => {
    const GIB = 1024 ** 3;
    const jetson = makeCore({
      id: "j1",
      hardware: "ga10b",
      added: "2026-12-24",
      hub: {
        staticVramBytes: Math.round(6.07 * GIB),
        hasDevicePool: false,
        downloads: 120,
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-25T00:00:00Z",
      },
    });
    const rtx5090 = makeCore({
      id: "r5090",
      hardware: "gb202",
      added: "2026-12-22",
      notes: "Pure-VRAM 32 GB RTX 5090 build with zero offload",
      hub: {
        staticVramBytes: 27 * GIB,
        hasDevicePool: false,
        downloads: 400,
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-25T00:00:00Z",
      },
    });
    const pro6000Pool = makeCore({
      id: "p6000-pool",
      hardware: "gb202",
      added: "2026-12-10",
      repo: "Model-Offload-FLARE",
      hub: {
        staticVramBytes: 76 * GIB,
        hasDevicePool: true,
        downloads: 900,
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-25T00:00:00Z",
      },
    });
    const pureVramNoManifest = makeCore({
      id: "pure-text",
      hardware: "gb202",
      added: "2026-12-25",
      notes: "2x 96 GB pure VRAM, zero RAM offload",
    });

    expect(coreFitsVramBudget(jetson, 8)).toBe(true);
    expect(coreFitsVramBudget(rtx5090, 32)).toBe(true);
    expect(coreFitsVramBudget(rtx5090, 24)).toBe(false);
    expect(coreFitsVramBudget(pro6000Pool, 96)).toBe(true);
    expect(coreFitsVramBudget(pro6000Pool, 32)).toBe(false);

    expect(isCoreRamOffload(rtx5090)).toBe(false);
    expect(isCoreRamOffload(pro6000Pool)).toBe(true);
    expect(isCoreRamOffload(pureVramNoManifest)).toBe(false);

    expect(isCoreAddedWithinDays("2026-12-24", 7, "2026-12-25")).toBe(true);
    expect(isCoreAddedWithinDays("2026-12-10", 7, "2026-12-25")).toBe(false);

    const list = [jetson, rtx5090, pro6000Pool, pureVramNoManifest];
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, vramMaxGiB: 32 }, "2026-12-25").map((c) => c.id),
    ).toEqual(["j1", "r5090"]);
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, pureVramOnly: true }, "2026-12-25").map(
        (c) => c.id,
      ),
    ).toEqual(["j1", "r5090", "pure-text"]);
    expect(
      filterCores(list, { ...DEFAULT_FILTER_STATE, recentDays: 7 }, "2026-12-25").map((c) => c.id),
    ).toEqual(["j1", "r5090", "pure-text"]);

    const counts = computeFacetCounts(list, DEFAULT_FILTER_STATE, "2026-12-25");
    expect(counts.vram[8]).toBe(1);
    expect(counts.vram[32]).toBe(2);
    expect(counts.pureVram).toBe(3);
    expect(counts.recent7d).toBe(3);

    // Missing benchmarks queue sorts by downloads desc and skips cores that already have speed/KLD
    const benchmarked = makeCore({
      id: "bench",
      metrics: { decode_c1_tps: 100 },
      hub: { downloads: 5000, health: "ok", errorCount: 0, checkedAt: "2026-12-25T00:00:00Z" },
    });
    expect(getCoresMissingBenchmarks([jetson, rtx5090, pro6000Pool, benchmarked], 3).map((c) => c.id)).toEqual([
      "p6000-pool",
      "r5090",
      "j1",
    ]);

    // Regression checks from Carbon audit:
    // 1. Decimal tails like "96.8 GiB/rank" or "+2.8 GiB host RAM" must NEVER match <= 8 GB
    const bigGb10 = makeCore({
      id: "big-gb10",
      hardware: "gb10",
      notes: "2x DGX Spark (96.8 GiB/rank)",
    });
    expect(coreFitsVramBudget(bigGb10, 8)).toBe(false);
    expect(coreFitsVramBudget(bigGb10, 96)).toBe(false);
    expect(coreFitsVramBudget(bigGb10, 128)).toBe(true);

    // 2. OCR, embedding, and reranker cores fit <= 8, <= 24, <= 32, <= 96 GB monotonically
    const ocrOn6000 = makeCore({
      id: "ocr-6000",
      type: "ocr",
      hardware: "gb202",
      notes: "1.3 GB BF16 OCR core benchmarked on RTX PRO 6000",
    });
    const embedOn6000 = makeCore({
      id: "embed-6000",
      type: "embedding",
      hardware: "gb202",
      notes: "Stateless ENCODE embedding core",
    });
    const rerankOn6000 = makeCore({
      id: "rerank-6000",
      type: "reranker",
      hardware: "gb202",
      notes: "Stateless ENCODE reranker core",
    });
    for (const core of [ocrOn6000, embedOn6000, rerankOn6000]) {
      for (const tier of [8, 24, 32, 96, 128]) {
        expect(coreFitsVramBudget(core, tier)).toBe(true);
      }
    }

    // 3. Small URL budget (?vramMax=2) must NOT floor upward to 4 GiB
    const threeGbCore = makeCore({
      id: "three-gb",
      hub: { staticVramBytes: 3 * GIB, health: "ok", errorCount: 0, checkedAt: "2026-12-25T00:00:00Z" },
    });
    expect(coreFitsVramBudget(threeGbCore, 2)).toBe(false);

    // 4. Unified resident+pool package is NOT treated as RAM-offload-only at TP2
    const unifiedCore = makeCore({
      id: "unified",
      hardware: "gb202",
      tp: [1, 2],
      notes: "Unified 3-deployment core (gb202-tp2-dcp2, gb202-tp2, gb202-tp1-pool)",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-25T00:00:00Z",
        deployments: [
          { id: "gb202-tp2-dcp2", tp: 2, staticVramBytes: 84 * GIB, hasDevicePool: false },
          { id: "gb202-tp1-pool", tp: 1, staticVramBytes: 64 * GIB, hasDevicePool: true },
        ],
      },
    });
    expect(isCoreRamOffload(unifiedCore, [2])).toBe(false);
    expect(isCoreRamOffload(unifiedCore, [1])).toBe(true);
    expect(isCoreRamOffload(unifiedCore)).toBe(false);
  });
});
