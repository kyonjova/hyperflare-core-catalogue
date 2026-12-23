import { describe, expect, it } from "vitest";
import { compareCores, getCoreDisplayName, MAX_COMPARE_CORES } from "../src/lib/compare.js";
import type { NormalizedCore } from "../src/lib/types.js";

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:local-inference-lab/core-a:gb10:",
    repoKey: "huggingface:local-inference-lab/core-a",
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
    url: "https://huggingface.co/local-inference-lab/core-a/tree/gb10",
    host: "huggingface",
    publisher: "local-inference-lab",
    repo: "core-a",
    repoFullName: "local-inference-lab/core-a",
    explicitRefPath: "gb10",
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: null,
    tp: [3, 4],
    added: "2026-12-20",
    quant: {
      method: "mxfp4",
      components: [{ scope: "mtp_head", method: "nvfp4" }],
      details: "MXFP4 routed experts with 1-bit CSF scales",
    },
    techniques: ["csf"],
    notes: "Unified TP3/TP4 core.",
    searchText: "deepseek v4.1 flash 1214",
    ...overrides,
  };
}

describe("compareCores", () => {
  it("returns empty comparison for empty input", () => {
    const result = compareCores([]);
    expect(result).toEqual({
      cores: [],
      keyDeltas: [],
      rows: [],
      diffCount: 0,
      totalCount: 0,
    });
    expect(MAX_COMPARE_CORES).toBe(4);
  });

  it("reports zero deltas for identical cores", () => {
    const core = makeCore();
    const result = compareCores([core, core]);
    expect(result.diffCount).toBe(0);
    expect(result.keyDeltas).toEqual([]);
    expect(result.rows.every((r) => !r.isDifferent)).toBe(true);
  });

  it("computes deltas across hardware, TP, quant, aligned component scopes, techniques, and metrics", () => {
    const coreA = makeCore({
      id: "huggingface:eidonix/nemochonk:gb10:",
      releaseId: "nemochonk-nano-95b-a7b-preview",
      releaseName: "NemoChonk-Nano-95B-A7B-Preview",
      publisher: "eidonix",
      repo: "nemochonk",
      repoFullName: "eidonix/nemochonk",
      hardware: "gb10",
      hardwareDisplay: "GB10",
      architecture: "SM121",
      tp: [1, 2],
      quant: {
        method: "mxfp4",
        components: [
          { scope: "lm_head", method: "bf12" },
          { scope: "mtp_head", method: "nvfp4" },
        ],
      },
      techniques: ["csf"],
      metrics: {
        decode_c1_tps: 100,
        decode_peak_tps: 500,
        decode_peak_concurrency: 32,
        prefill_tps: 6000,
        kld: 0.008,
        context_tokens: 1048576,
        kv_cache_tokens: 24000000,
        source: "publisher",
      },
    });

    const coreB = makeCore({
      id: "huggingface:eidonix/nemochonk:gb202:",
      releaseId: "nemochonk-nano-95b-a7b-preview",
      releaseName: "NemoChonk-Nano-95B-A7B-Preview",
      publisher: "eidonix",
      repo: "nemochonk",
      repoFullName: "eidonix/nemochonk",
      explicitRefPath: "gb202",
      hardware: "gb202",
      hardwareDisplay: "GB202",
      architecture: "SM120",
      hardwareAliases: ["RTX 5090", "RTX Pro 6000"],
      tp: [2],
      quant: {
        method: "trellismx",
        bpw: 2.35,
        components: [
          { scope: "lm_head", method: "bf12" },
          { scope: "mtp_head", method: "mxfp8" },
          { scope: "vision_tower", method: "bf16" },
        ],
      },
      techniques: ["qad", "csf"],
      metrics: {
        decode_c1_tps: 200,
        decode_peak_tps: 2000,
        decode_peak_concurrency: 64,
        prefill_tps: 18000,
        kld: 0.01,
        context_tokens: 1048576,
        kv_cache_tokens: 19200000,
        source: "astrolabe",
      },
    });

    const result = compareCores([coreA, coreB]);
    const rowById = new Map(result.rows.map((r) => [r.id, r]));

    // Release is identical; hardware, TP, quant, bpw, techniques differ
    expect(rowById.get("release")?.isDifferent).toBe(false);
    expect(rowById.get("hardware")?.isDifferent).toBe(true);
    expect(rowById.get("tp")?.isDifferent).toBe(true);
    expect(rowById.get("quant_method")?.isDifferent).toBe(true);
    expect(rowById.get("bpw")?.isDifferent).toBe(true);
    expect(rowById.get("techniques")?.isDifferent).toBe(true);

    // Unique TP and technique badges get "unique" tone while shared ones keep standard tone
    expect(rowById.get("tp")?.cells[0]?.badges).toEqual([
      expect.objectContaining({ label: "TP1", tone: "unique" }),
      expect.objectContaining({ label: "TP2", tone: "tp" }),
    ]);
    expect(rowById.get("techniques")?.cells[1]?.badges).toEqual([
      expect.objectContaining({ label: "CSF", tone: "technique" }),
      expect.objectContaining({ label: "QAD", tone: "unique" }),
    ]);

    // Component alignment: lm_head identical, mtp_head differs, vision_tower missing on A
    expect(rowById.get("component:lm_head")?.isDifferent).toBe(false);
    expect(rowById.get("component:mtp_head")?.isDifferent).toBe(true);
    expect(rowById.get("component:vision_tower")?.isDifferent).toBe(true);
    expect(rowById.get("component:vision_tower")?.cells[0]?.isMissing).toBe(true);
    expect(rowById.get("component:vision_tower")?.cells[1]?.text).toBe("BF16");

    // Metrics: higher is best for decode_c1/prefill/kv_cache; lower is best for kld; tie has no isBest
    const decodeRow = rowById.get("metrics_decode_c1")!;
    expect(decodeRow.cells[0]?.isBest).toBe(false);
    expect(decodeRow.cells[1]?.isBest).toBe(true);
    expect(decodeRow.cells[1]?.subtext).toBe("+100%");

    const kldRow = rowById.get("metrics_kld")!;
    expect(kldRow.cells[0]?.isBest).toBe(true);
    expect(kldRow.cells[1]?.isBest).toBe(false);
    expect(kldRow.cells[1]?.subtext).toBe("+25%");

    const kvRow = rowById.get("metrics_kv_cache")!;
    expect(kvRow.cells[0]?.isBest).toBe(true);
    expect(kvRow.cells[1]?.isBest).toBe(false);
    expect(kvRow.cells[1]?.subtext).toBe("-20%");

    const ctxRow = rowById.get("metrics_context")!;
    expect(ctxRow.isDifferent).toBe(false);
    expect(ctxRow.cells[0]?.isBest).toBe(false);
    expect(ctxRow.cells[1]?.isBest).toBe(false);

    // Headline key deltas include hardware, tp, quant, techniques, components, decode_c1, kld, kv_cache
    const deltaIds = result.keyDeltas.map((d) => d.id);
    expect(deltaIds).toEqual(
      expect.arrayContaining([
        "hardware",
        "tp",
        "quant",
        "techniques",
        "components",
        "decode_c1",
        "kld",
        "kv_cache",
      ]),
    );
  });

  it("supports 3-core comparisons without 2-core percentage deltas and honors variant display names", () => {
    const a = makeCore({
      id: "a",
      build: "vision",
      metrics: { decode_c1_tps: 20, source: "publisher" },
    });
    const b = makeCore({
      id: "b",
      build: "text-only",
      isDerivative: true,
      variantId: "warmind-duo",
      variantName: "Warmind Duo 1214",
      metrics: { decode_c1_tps: 30, source: "publisher" },
    });
    const c = makeCore({
      id: "c",
      build: null,
      metrics: undefined,
    });

    expect(getCoreDisplayName(a)).toBe("DeepSeek V4.1 Flash 1214");
    expect(getCoreDisplayName(b)).toBe("Warmind Duo 1214");

    const result = compareCores([a, b, c]);
    const rowById = new Map(result.rows.map((r) => [r.id, r]));

    expect(rowById.get("build")?.isDifferent).toBe(true);
    expect(rowById.get("build")?.cells[2]?.isMissing).toBe(true);

    const decodeRow = rowById.get("metrics_decode_c1")!;
    expect(decodeRow.cells[0]?.isBest).toBe(false);
    expect(decodeRow.cells[1]?.isBest).toBe(true);
    expect(decodeRow.cells[1]?.subtext).toBeUndefined();
    expect(decodeRow.cells[2]?.isMissing).toBe(true);
  });

  it("does not flag Lineage/Variant as different for two base models from different releases", () => {
    const a = makeCore({
      id: "a",
      releaseId: "nemotron-3-5-parse",
      releaseName: "Nemotron 3.5 Parse",
      isDerivative: false,
      variantId: "base",
    });
    const b = makeCore({
      id: "b",
      releaseId: "ovisocr3",
      releaseName: "OvisOCR3",
      isDerivative: false,
      variantId: "base",
    });

    const result = compareCores([a, b]);
    const rowById = new Map(result.rows.map((r) => [r.id, r]));

    expect(rowById.get("release")?.isDifferent).toBe(true);
    expect(rowById.get("variant")?.isDifferent).toBe(false);
    expect(result.keyDeltas.some((d) => d.id === "variant")).toBe(false);
  });

  it("flags Peak Decode as different when decode_peak_tps matches but concurrency differs", () => {
    const a = makeCore({
      id: "a",
      metrics: { decode_peak_tps: 500, decode_peak_concurrency: 16, source: "publisher" },
    });
    const b = makeCore({
      id: "b",
      metrics: { decode_peak_tps: 500, decode_peak_concurrency: 64, source: "publisher" },
    });

    const result = compareCores([a, b]);
    const peakRow = result.rows.find((r) => r.id === "metrics_decode_peak")!;
    expect(peakRow.isDifferent).toBe(true);
    expect(peakRow.cells[0]?.text).toBe("500 t/s (C=16)");
    expect(peakRow.cells[1]?.text).toBe("500 t/s (C=64)");
  });

  it("canonicalizes technique order, handles multiple entries per component scope, ties, and zero baseline KLD", () => {
    const a = makeCore({
      id: "a",
      publisher: "pub-a",
      build: "vision",
      techniques: ["qad", "csf"],
      quant: {
        method: "mixed",
        components: [
          { scope: "other", method: "mxfp8" },
          { scope: "other", method: "bf16" },
        ],
      },
      metrics: { decode_c1_tps: 200, kld: 0, source: "publisher" },
    });
    const b = makeCore({
      id: "b",
      publisher: "pub-b",
      build: "text-only",
      techniques: ["csf", "qad"],
      quant: {
        method: "mixed",
        components: [
          { scope: "other", method: "bf16" },
          { scope: "other", method: "mxfp8" },
        ],
      },
      metrics: { decode_c1_tps: 200, kld: 0.01, source: "publisher" },
    });

    const pair = compareCores([a, b]);
    const pairMap = new Map(pair.rows.map((r) => [r.id, r]));

    expect(pairMap.get("techniques")?.isDifferent).toBe(false);
    expect(pairMap.get("component:other")?.isDifferent).toBe(false);
    expect(pairMap.get("component:other")?.cells[0]?.text).toBe("MXFP8, BF16");
    // Zero baseline KLD should not divide by zero or emit Infinity%
    expect(pairMap.get("metrics_kld")?.cells[0]?.isBest).toBe(true);
    expect(pairMap.get("metrics_kld")?.cells[1]?.subtext).toBeUndefined();
    expect(pairMap.get("metrics_kld")?.cells[1]?.isDeltaSubtext).toBe(false);
    // Build & publisher show in keyDeltas
    expect(pair.keyDeltas.map((d) => d.id)).toEqual(expect.arrayContaining(["build", "publisher"]));

    // 3-core tie: both 200s marked isBest over 100, and techniques canonicalized in keyDeltas
    const c = makeCore({
      id: "c",
      techniques: ["csf"],
      metrics: { decode_c1_tps: 100, source: "publisher" },
    });
    const trio = compareCores([a, b, c]);
    const trioDecode = trio.rows.find((r) => r.id === "metrics_decode_c1")!;
    expect(trioDecode.cells.map((cell) => cell.isBest)).toEqual([true, true, false]);
    const techDelta = trio.keyDeltas.find((d) => d.id === "techniques")!;
    expect(techDelta.label).toBe("Techniques: CSF+QAD vs CSF");
  });
});
