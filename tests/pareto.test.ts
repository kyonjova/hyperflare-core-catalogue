import { describe, expect, it } from "vitest";
import {
  computePareto,
  pickBestDefaultPreset,
  shouldUseLogScale,
} from "../src/lib/pareto.js";
import type { NormalizedCore } from "../src/lib/types.js";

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
    tp: [2],
    build: null,
    quant: { method: "trellismx", bpw: 2.5 },
    techniques: [],
    added: "2026-12-23",
    notes: null,
    searchText: "",
    ...overrides,
  };
}

describe("pareto frontier and knee detection", () => {
  it("computes the exact Pareto frontier and utopia-knee point for decode vs KLD", () => {
    const a = makeCore({
      id: "a",
      metrics: { decode_c1_tps: 100, kld: 0.01, kld_origin: "measured" },
    });
    const b = makeCore({
      id: "b",
      metrics: { decode_c1_tps: 300, kld: 0.03, kld_origin: "measured" },
    });
    const c = makeCore({
      id: "c",
      metrics: { decode_c1_tps: 340, kld: 0.12, kld_origin: "upstream" },
    });
    const dominated = makeCore({
      id: "d",
      metrics: { decode_c1_tps: 200, kld: 0.06, kld_origin: "measured" },
    });
    const unplotted = makeCore({
      id: "e",
      metrics: { decode_c1_tps: 250 },
    });

    const res = computePareto([a, b, c, dominated, unplotted], "kld", "decode_c1_tps", {
      includeUpstreamKld: true,
    });

    expect(res.points).toHaveLength(4);
    expect(res.unplotted).toHaveLength(1);
    expect(res.unplotted[0]?.id).toBe("e");

    const frontierIds = res.frontier.map((p) => p.core.id);
    expect(frontierIds).toEqual(["a", "b", "c"]);
    expect(res.points.find((p) => p.core.id === "d")?.onFrontier).toBe(false);
    expect(res.knee?.core.id).toBe("b");
    expect(res.points.find((p) => p.core.id === "c")?.isUpstreamKld).toBe(true);
  });

  it("filters out upstream-origin KLD points when includeUpstreamKld is false", () => {
    const measured = makeCore({
      id: "m",
      metrics: { decode_c1_tps: 200, kld: 0.04, kld_origin: "measured" },
    });
    const upstream = makeCore({
      id: "u",
      metrics: { decode_c1_tps: 320, kld: 0.08, kld_origin: "upstream" },
    });

    const res = computePareto([measured, upstream], "kld", "decode_c1_tps", {
      includeUpstreamKld: false,
    });
    expect(res.points.map((p) => p.core.id)).toEqual(["m"]);
    expect(res.unplotted.map((c) => c.id)).toEqual(["u"]);
    expect(res.excludedUpstreamCount).toBe(1);
  });

  it("selects the highest-coverage preset when KLD is sparse and detects log-scale ratios", () => {
    const cores = [
      makeCore({
        id: "c1",
        tp: [1],
        metrics: { decode_c1_tps: 120, kv_cache_tokens: 500_000 },
      }),
      makeCore({
        id: "c2",
        tp: [2],
        metrics: { decode_c1_tps: 300, kv_cache_tokens: 22_000_000 },
      }),
    ];

    const best = pickBestDefaultPreset(cores);
    expect(best.presetId).not.toBe("speed_kld");
    expect(shouldUseLogScale([500_000, 22_000_000])).toBe(true);
    expect(shouldUseLogScale([100, 300])).toBe(false);
  });
});
