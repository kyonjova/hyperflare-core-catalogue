import { describe, expect, it } from "vitest";
import {
  computeAutoTradeoffPicks,
  coreFitsVramBudget,
  filterCoresForGuided,
  formatCoreOutcomeSummary,
  matchCuratedRecommendations,
  validateRecommendationsData,
  type CuratedRecommendationPick,
} from "../src/lib/recommend.js";
import type { NormalizedCore, NormalizedRelease } from "../src/lib/types.js";

const GiB = 1024 ** 3;

function makeCore(overrides: Partial<NormalizedCore> & { id: string }): NormalizedCore {
  return {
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
    url: "https://huggingface.co/org/repo",
    host: "huggingface",
    publisher: "org",
    repo: "repo",
    repoFullName: "org/repo",
    repoKey: "huggingface:org/repo",
    explicitRefPath: null,
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090", "RTX PRO 6000"],
    tp: [1],
    build: null,
    quant: { method: "nvfp4" },
    techniques: [],
    added: "2026-12-23",
    notes: null,
    searchText: "",
    ...overrides,
  };
}

const sampleRelease: NormalizedRelease = {
  releaseId: "deepseek-v4-1-flash-1214",
  name: "DeepSeek V4.1 Flash 1214",
  company: "DeepSeek",
  companySlug: "deepseek",
  family: "DeepSeek",
  type: "llm",
  baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
  variants: {},
  coreCount: 2,
  filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
};

describe("recommend engine", () => {
  it("enforces per-GPU VRAM fit budget for 32 GB RTX 5090 vs 96 GB PRO 6000", () => {
    const fits5090 = makeCore({
      id: "fits-5090",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
        staticVramBytes: 24 * GiB,
      },
    });
    const tooBigFor5090 = makeCore({
      id: "needs-96",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
        staticVramBytes: 75 * GiB,
      },
    });
    const offloadCore = makeCore({
      id: "offload",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-23T00:00:00Z",
        staticVramBytes: 22 * GiB,
        hasDevicePool: true,
      },
    });

    expect(coreFitsVramBudget(fits5090, 32)).toBe(true);
    expect(coreFitsVramBudget(tooBigFor5090, 32)).toBe(false);
    expect(coreFitsVramBudget(tooBigFor5090, 96)).toBe(true);
    expect(coreFitsVramBudget(offloadCore, 32)).toBe(true);
  });

  it("computes deduplicated trade-off picks and honest sparsity fallback", () => {
    const fastAndLossless = makeCore({
      id: "fast",
      quant: { method: "bf16" },
      metrics: { decode_c1_tps: 400, kv_cache_tokens: 1_000_000 },
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", downloads: 50 },
    });
    const hugeKv = makeCore({
      id: "kv",
      metrics: { decode_c1_tps: 200, kv_cache_tokens: 20_000_000 },
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", downloads: 500 },
    });

    const picks = computeAutoTradeoffPicks([fastAndLossless, hugeKv]);
    expect(picks.isSparsityFallback).toBe(false);
    const fastPick = picks.picks.find((p) => p.core.id === "fast");
    expect(fastPick?.badges.map((b) => b.slot)).toEqual(["fastest", "fidelity"]);

    // Sparsity fallback when zero metrics exist
    const noMetrics = makeCore({
      id: "nm",
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", downloads: 120 },
    });
    const sparse = computeAutoTradeoffPicks([noMetrics]);
    expect(sparse.isSparsityFallback).toBe(true);
    expect(sparse.picks[0]?.badges[0]?.slot).toBe("adopted");
  });

  it("validates recommendations.json strictly and catches unknown keys and stale core IDs", () => {
    const c1 = makeCore({ id: "huggingface:org/repo:gb202:" });
    const validRaw = {
      schema_version: 1,
      picks: [
        {
          id: "gb202-tp1-demo",
          rig: { hardware: "gb202", tp: 1 },
          use_case: "llm",
          release_id: "deepseek-v4-1-flash-1214",
          tiers: [
            {
              tier: "best",
              label: "Best · Demo",
              core_id: c1.id,
              summary: "Verified core.",
            },
          ],
        },
      ],
    };

    const liveCoreIds = new Set([c1.id]);
    const liveReleaseIds = new Set([sampleRelease.releaseId]);
    expect(validateRecommendationsData(validRaw, liveCoreIds, liveReleaseIds)).toEqual([]);

    const staleRaw = structuredClone(validRaw);
    staleRaw.picks[0]!.tiers[0]!.core_id = "huggingface:missing/core:gb202:";
    const staleIssues = validateRecommendationsData(staleRaw, liveCoreIds, liveReleaseIds);
    expect(staleIssues.some((i) => i.message.includes("does not match any live NormalizedCore.id"))).toBe(
      true,
    );

    const coreMap = new Map([[c1.id, c1]]);
    const matched = matchCuratedRecommendations(
      validRaw.picks as CuratedRecommendationPick[],
      coreMap,
      {
        hardware: "gb202",
        tp: 1,
        task: "llm",
        releaseId: "deepseek-v4-1-flash-1214",
      },
    );
    expect(matched).toHaveLength(1);
    expect(matched[0]?.pick.id).toBe("gb202-tp1-demo");

    // A 32 GB VRAM pick should also match a 96 GB RTX PRO 6000 rig, while a 96 GB core must not leak into a 32 GB RTX 5090
    const smallCore = makeCore({
      id: "huggingface:org/small-ocr:gb202:",
      type: "ocr",
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", staticVramBytes: 4 * GiB },
    });
    const bigCore = makeCore({
      id: "huggingface:org/big-llm:gb202:",
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", staticVramBytes: 72 * GiB },
    });
    const budgetPicks: CuratedRecommendationPick[] = [
      {
        id: "ocr-32gb",
        rig: { hardware: "gb202", tp: 1, vram_limit_gib: 32 },
        use_case: "ocr",
        tiers: [{ tier: "best", label: "Best", core_id: smallCore.id, summary: "Fits in 4 GB" }],
      },
      {
        id: "llm-unbounded",
        rig: { hardware: "gb202", tp: 1 },
        use_case: "llm",
        tiers: [{ tier: "best", label: "Best", core_id: bigCore.id, summary: "Needs 72 GB" }],
      },
    ];
    const budgetMap = new Map([
      [smallCore.id, smallCore],
      [bigCore.id, bigCore],
    ]);
    // 96 GB PRO 6000 sees the 32 GB OCR pick
    expect(
      matchCuratedRecommendations(budgetPicks, budgetMap, {
        hardware: "gb202",
        tp: 1,
        vramLimitGiB: 96,
        task: "ocr",
        releaseId: null,
      }).map((r) => r.pick.id),
    ).toEqual(["ocr-32gb"]);
    // 32 GB RTX 5090 filters out the 72 GB core even when vram_limit_gib is omitted on the pick
    expect(
      matchCuratedRecommendations(budgetPicks, budgetMap, {
        hardware: "gb202",
        tp: 1,
        vramLimitGiB: 32,
        task: "llm",
        releaseId: null,
      }),
    ).toEqual([]);

    // 96 GB PRO 6000 deduplicates overlapping (use_case, release_id) so a 96 GB pick shadows a 32 GB pick
    const smallLlm = makeCore({
      id: "huggingface:org/small-llm:gb202:",
      type: "llm",
      hub: { health: "ok", errorCount: 0, checkedAt: "2026-12-23T00:00:00Z", staticVramBytes: 24 * GiB },
    });
    const dedupePicks: CuratedRecommendationPick[] = [
      {
        id: "llm-32gb",
        rig: { hardware: "gb202", tp: 1, vram_limit_gib: 32 },
        use_case: "llm",
        tiers: [{ tier: "best", label: "Best 32GB", core_id: smallLlm.id, summary: "32 GB" }],
      },
      {
        id: "llm-96gb",
        rig: { hardware: "gb202", tp: 1, vram_limit_gib: 96 },
        use_case: "llm",
        tiers: [{ tier: "best", label: "Best 96GB", core_id: bigCore.id, summary: "96 GB" }],
      },
    ];
    const dedupeMap = new Map([
      [smallLlm.id, smallLlm],
      [bigCore.id, bigCore],
    ]);
    expect(
      matchCuratedRecommendations(dedupePicks, dedupeMap, {
        hardware: "gb202",
        tp: 1,
        vramLimitGiB: 96,
        task: "llm",
        releaseId: null,
      }).map((r) => r.pick.id),
    ).toEqual(["llm-96gb"]);
  });

  it("supports embedding and reranker tasks with encode throughput fallback", () => {
    const embedCore = makeCore({
      id: "huggingface:local-inference-lab/bge-m3-flare:gb202:",
      type: "embedding",
      hardware: "gb202",
      tp: [1],
      quant: { method: "bf16", components: [] },
      metrics: {
        prefill_tps: 445411,
        context_tokens: 8192,
        source: "publisher",
      },
    });
    const rerankCore = makeCore({
      id: "huggingface:local-inference-lab/bge-reranker-v2-m3-flare:gb202:",
      type: "reranker",
      hardware: "gb202",
      tp: [1],
      quant: { method: "bf16", components: [] },
      metrics: {
        prefill_tps: 473013,
        context_tokens: 8192,
        source: "publisher",
      },
    });

    expect(
      filterCoresForGuided([embedCore, rerankCore], {
        hardware: "gb202",
        tp: 1,
        vramLimitGiB: 32,
        task: "embedding",
        releaseId: null,
      }).map((c) => c.id),
    ).toEqual([embedCore.id]);

    expect(
      filterCoresForGuided([embedCore, rerankCore], {
        hardware: "gb202",
        tp: 1,
        vramLimitGiB: 32,
        task: "reranker",
        releaseId: null,
      }).map((c) => c.id),
    ).toEqual([rerankCore.id]);

    const auto = computeAutoTradeoffPicks([embedCore]);
    expect(auto.isSparsityFallback).toBe(false);
    const fastest = auto.picks[0]?.badges.find((b) => b.slot === "fastest");
    expect(fastest?.reason).toContain("encode throughput");
    expect(formatCoreOutcomeSummary(embedCore)).toContain("encode");
    expect(formatCoreOutcomeSummary(embedCore)).toContain("8K ctx");
  });
});
