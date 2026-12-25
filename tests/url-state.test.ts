import { describe, expect, it } from "vitest";
import { DEFAULT_FILTER_STATE } from "../src/lib/filter.js";
import {
  createDefaultFilterState,
  createDefaultViewState,
  DEFAULT_VIEW_STATE,
  parseUrlState,
  serializeUrlState,
  type CatalogueViewState,
} from "../src/lib/url-state.js";

describe("url-state", () => {
  it("serializes default state to an empty string and parses empty search to defaults", () => {
    expect(serializeUrlState(DEFAULT_VIEW_STATE)).toBe("");
    expect(parseUrlState("")).toEqual(DEFAULT_VIEW_STATE);
    expect(parseUrlState("?")).toEqual(DEFAULT_VIEW_STATE);
  });

  it("returns fresh arrays from parseUrlState without aliasing defaults", () => {
    const parsed = parseUrlState("");
    parsed.filters.hardware.push("gb10");
    parsed.filters.tp.push(2);
    expect(DEFAULT_VIEW_STATE.filters.hardware).toEqual([]);
    expect(DEFAULT_VIEW_STATE.filters.tp).toEqual([]);
    expect(DEFAULT_FILTER_STATE.hardware).toEqual([]);
  });

  it("round-trips a populated CatalogueViewState with multi-value facets and view controls", () => {
    const state: CatalogueViewState = {
      mode: "explorer",
      filters: {
        query: "5090 trellismx",
        type: "llm",
        hardware: ["gb10", "gb202"],
        architecture: ["SM121", "SM120"],
        tp: [2, 4],
        company: ["DeepSeek", "Qwen"],
        family: ["DeepSeek", "Qwen Image"],
        release: ["deepseek-v4-1-flash-1214"],
        publisher: ["local-inference-lab", "eidonix"],
        quant: ["mxfp4", "trellismx"],
        components: ["kv_cache:fp8", "lm_head:bf12"],
        techniques: ["qad", "csf"],
        capabilities: ["vision"],
        license: ["mit"],
        bpwMin: 2.25,
        bpwMax: 4.5,
        includeUnlistedBpw: false,
        vramMaxGiB: 96,
        pureVramOnly: true,
        recentDays: 7,
        lineage: ["base", "derivative"],
        variant: ["warmind-duo"],
        host: ["huggingface"],
      },
      sort: "downloads",
      view: "table",
      groupByModel: false,
      page: 2,
      pageSize: 36,
      compare: [
        "huggingface:local-inference-lab/core-a:gb10:",
        "huggingface:local-inference-lab/core-a:gb202:",
      ],
    };

    const serialized = serializeUrlState(state);
    expect(serialized.startsWith("?")).toBe(true);
    expect(serialized).toContain("hardware=gb10,gb202");
    expect(serialized).toContain("tp=2,4");
    expect(serialized).toContain("quant=mxfp4,trellismx");
    expect(serialized).toContain("components=kv_cache%3Afp8,lm_head%3Abf12");
    expect(serialized).toContain("unlistedBpw=0");
    expect(serialized).toContain("view=table");
    expect(serialized).toContain("page=2");
    expect(serialized).toContain("perPage=36");
    expect(serialized).toContain("compare=");

    expect(parseUrlState(serialized)).toEqual(state);
    expect(parseUrlState(serialized.slice(1))).toEqual(state);
  });

  it("round-trips pageSize='all' and omits default page=1 / sort='newest' / view='models'", () => {
    const state: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      filters: { ...DEFAULT_FILTER_STATE, type: "diffusion" },
      pageSize: "all",
    };

    const serialized = serializeUrlState(state);
    expect(serialized).toBe("?type=diffusion&perPage=all");
    expect(parseUrlState(serialized)).toEqual(state);

    const ocrState: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      filters: { ...DEFAULT_FILTER_STATE, type: "ocr" },
    };
    expect(serializeUrlState(ocrState)).toBe("?type=ocr");
    expect(parseUrlState("?type=ocr")).toEqual(ocrState);
  });

  it("defaults view to 'models', auto-switches to 'cards' for release deep links, and serializes group=1 only in cards view", () => {
    expect(DEFAULT_VIEW_STATE.view).toBe("models");
    expect(DEFAULT_VIEW_STATE.groupByModel).toBe(false);

    // Deep link with release=... and no explicit view defaults to cards
    const deepLink = parseUrlState("?release=deepseek-v4-1-flash-1214");
    expect(deepLink.filters.release).toEqual(["deepseek-v4-1-flash-1214"]);
    expect(deepLink.view).toBe("cards");
    expect(deepLink.groupByModel).toBe(false);

    // Explicit view=models with release=... stays in models view and round-trips cleanly
    const explicitModels = parseUrlState("?release=deepseek-v4-1-flash-1214&view=models");
    expect(explicitModels.view).toBe("models");
    expect(serializeUrlState(explicitModels)).toBe("?release=deepseek-v4-1-flash-1214&view=models");

    // group=1 serialized only when groupByModel=true AND view==='cards'
    const groupedCards: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      view: "cards",
      groupByModel: true,
    };
    expect(serializeUrlState(groupedCards)).toBe("?view=cards&group=1");
    expect(parseUrlState("?view=cards&group=1")).toEqual(groupedCards);

    // group=1 ignored/omitted outside cards view
    expect(
      serializeUrlState({
        ...DEFAULT_VIEW_STATE,
        view: "models",
        groupByModel: true,
      }),
    ).toBe("");
    expect(
      serializeUrlState({
        ...DEFAULT_VIEW_STATE,
        view: "table",
        groupByModel: true,
      }),
    ).toBe("?view=table");
    expect(parseUrlState("?view=models&group=1").groupByModel).toBe(false);
    expect(parseUrlState("?view=table&group=1").groupByModel).toBe(false);
  });

  it("supports both comma-separated and repeated query parameters and deduplicates values", () => {
    const parsed = parseUrlState(
      "?hardware=gb10,gb202&hardware=gb10&tp=2,4&tp=2&quant=mxfp4&quant=mxfp4,fp8&components=KV_CACHE:FP8,kv_cache:fp8,bad:fp8,lm_head:bogus,__proto__:fp8&capabilities=vision,speculative,bogus&license=Apache-2.0,apache-2.0,MIT,mit&host=ModelScope,modelscope,bogus,__proto__",
    );
    expect(parsed.filters.hardware).toEqual(["gb10", "gb202"]);
    expect(parsed.filters.tp).toEqual([2, 4]);
    expect(parsed.filters.quant).toEqual(["mxfp4", "fp8"]);
    expect(parsed.filters.components).toEqual(["kv_cache:fp8"]);
    expect(parsed.filters.capabilities).toEqual(["vision", "speculative"]);
    expect(parsed.filters.license).toEqual(["apache-2.0", "mit"]);
    expect(parsed.filters.host).toEqual(["modelscope"]);
    expect(serializeUrlState(parsed)).toContain("components=kv_cache%3Afp8");
    expect(serializeUrlState(parsed)).toContain("capabilities=vision,speculative");
    expect(serializeUrlState(parsed)).toContain("license=apache-2.0,mit");
    expect(serializeUrlState(parsed)).toContain("host=modelscope");
  });

  it("falls back cleanly to safe defaults on invalid enums, prototype keys, and bad numbers", () => {
    const parsed = parseUrlState(
      [
        "?type=audio",
        "hardware=rtx4090,constructor,__proto__,toString,gb10",
        "quant=gguf,mxfp4,bogus",
        "techniques=flashattn,qad",
        "lineage=fork,derivative",
        "tp=0,-2,2.5,abc,1e2,4,Infinity",
        "bpwMin=-1.5",
        "bpwMax=0",
        "unlistedBpw=maybe",
        "sort=random",
        "view=grid",
        "page=-3",
        "perPage=99",
        "unknownParam=ignored",
      ].join("&"),
    );

    expect(parsed).toEqual({
      mode: "explorer",
      filters: {
        ...DEFAULT_FILTER_STATE,
        hardware: ["gb10"],
        quant: ["mxfp4"],
        techniques: ["qad"],
        lineage: ["derivative"],
        tp: [4],
        bpwMin: null,
        bpwMax: null,
        includeUnlistedBpw: true,
      },
      sort: "newest",
      view: "models",
      groupByModel: false,
      page: 1,
      pageSize: 18,
      compare: [],
    });
  });

  it("round-trips mode=guided (with explicit rig preset or custom) and view=chart cleanly", () => {
    const guidedState: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      mode: "guided",
      rig: "1x-pro6000",
      filters: { ...DEFAULT_FILTER_STATE, hardware: ["gb202"], tp: [1] },
    };
    const serializedGuided = serializeUrlState(guidedState);
    expect(serializedGuided).toBe("?mode=guided&rig=1x-pro6000&hardware=gb202&tp=1");
    expect(parseUrlState(serializedGuided)).toEqual(guidedState);

    const customRigState: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      mode: "guided",
      rig: "custom",
      filters: { ...DEFAULT_FILTER_STATE, hardware: ["gb202"], tp: [1] },
    };
    expect(parseUrlState(serializeUrlState(customRigState))).toEqual(customRigState);

    const chartState: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      view: "chart",
      filters: { ...DEFAULT_FILTER_STATE, release: ["deepseek-v4-1-flash-1214"] },
    };
    const serializedChart = serializeUrlState(chartState);
    expect(serializedChart).toBe("?release=deepseek-v4-1-flash-1214&view=chart");
    expect(parseUrlState(serializedChart)).toEqual(chartState);
  });

  it("rejects non-finite, zero, negative, and non-decimal values for bpwMin, bpwMax, and page", () => {
    const cases = [
      "?bpwMin=NaN&bpwMax=Infinity&page=0",
      "?bpwMin=0x10&bpwMax=2.5px&page=1.5",
      "?bpwMin=&bpwMax=%20%20&page=abc",
      "?bpwMin=-0.1&bpwMax=-Infinity&page=1e3",
    ];

    for (const search of cases) {
      const parsed = parseUrlState(search);
      expect(parsed.filters.bpwMin).toBeNull();
      expect(parsed.filters.bpwMax).toBeNull();
      expect(parsed.page).toBe(1);
    }
  });

  it("handles whitespace-only query and false/0 unlistedBpw encodings cleanly", () => {
    expect(
      serializeUrlState({
        ...DEFAULT_VIEW_STATE,
        filters: { ...DEFAULT_FILTER_STATE, query: "   " },
      }),
    ).toBe("");

    expect(parseUrlState("?q=%20%20&unlistedBpw=false")).toEqual({
      ...DEFAULT_VIEW_STATE,
      filters: {
        ...DEFAULT_FILTER_STATE,
        query: "",
        includeUnlistedBpw: false,
      },
    });
  });

  it("strips invalid values when serializing defensively", () => {
    const dirty: CatalogueViewState = {
      mode: "explorer",
      filters: {
        ...DEFAULT_FILTER_STATE,
        tp: [0, -1, 2.5, 3, 3],
        bpwMin: -2,
        bpwMax: Number.POSITIVE_INFINITY,
      },
      sort: "newest",
      view: "models",
      groupByModel: false,
      page: 0,
      pageSize: 18,
      compare: ["", "  "],
    };

    expect(serializeUrlState(dirty)).toBe("?tp=3");
  });

  it("deduplicates and caps compare core IDs at 4 in parseUrlState and serializeUrlState", () => {
    const parsed = parseUrlState("?compare=id1,id2,id1,id3,id4,id5");
    expect(parsed.compare).toEqual(["id1", "id2", "id3", "id4"]);

    const repeated = parseUrlState(
      "?compare=huggingface:pub/repo:gb10:&compare=huggingface:pub/repo:gb202:vision",
    );
    expect(repeated.compare).toEqual([
      "huggingface:pub/repo:gb10:",
      "huggingface:pub/repo:gb202:vision",
    ]);

    const serialized = serializeUrlState({
      ...DEFAULT_VIEW_STATE,
      compare: ["id1", "id2", "id1", "id3", "id4", "id5"],
    });
    expect(serialized).toBe("?compare=id1,id2,id3,id4");
  });

  it("round-trips vramMax, pureVram, and recent filters and rejects out-of-range values", () => {
    const state: CatalogueViewState = {
      ...DEFAULT_VIEW_STATE,
      filters: {
        ...DEFAULT_FILTER_STATE,
        vramMaxGiB: 32,
        pureVramOnly: true,
        recentDays: 7,
      },
    };
    const serialized = serializeUrlState(state);
    expect(serialized).toBe("?vramMax=32&pureVram=1&recent=7");
    expect(parseUrlState(serialized)).toEqual(state);

    const invalid = parseUrlState("?vramMax=9999&pureVram=0&recent=500");
    expect(invalid.filters.vramMaxGiB).toBeNull();
    expect(invalid.filters.pureVramOnly).toBe(false);
    expect(invalid.filters.recentDays).toBeNull();
  });

  it("swaps inverted bpwMin and bpwMax in parseUrlState", () => {
    const parsed = parseUrlState("?bpwMin=6.5&bpwMax=2.25");
    expect(parsed.filters.bpwMin).toBe(2.25);
    expect(parsed.filters.bpwMax).toBe(6.5);
  });

  it("exports createDefaultFilterState and createDefaultViewState returning fresh unaliased copies", () => {
    const f1 = createDefaultFilterState();
    const f2 = createDefaultFilterState();
    f1.hardware.push("gb10");
    expect(f2.hardware).toEqual([]);
    expect(DEFAULT_FILTER_STATE.hardware).toEqual([]);

    const v1 = createDefaultViewState();
    const v2 = createDefaultViewState();
    v1.filters.company.push("DeepSeek");
    v1.compare.push("id1");
    v1.page = 3;
    expect(v2.filters.company).toEqual([]);
    expect(v2.compare).toEqual([]);
    expect(v2.page).toBe(1);
    expect(DEFAULT_VIEW_STATE.filters.company).toEqual([]);
    expect(DEFAULT_VIEW_STATE.compare).toEqual([]);
  });
});
