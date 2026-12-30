import { describe, expect, it } from "vitest";
import {
  DEFAULT_PUBLIC_SITE_URL,
  formatCoreShareText,
  formatReleaseShareText,
  resolveShareUrl,
} from "../src/lib/share.js";
import type { NormalizedCore } from "../src/lib/types.js";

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
    url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb202",
    host: "huggingface",
    publisher: "local-inference-lab",
    repo: "DeepSeek-V4.1-Flash-1214-FLARE",
    repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
    repoKey: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare",
    explicitRefPath: "gb202",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090", "RTX Pro 6000"],
    build: null,
    tp: [3, 4],
    added: "2026-12-20",
    quant: { method: "mxfp4", components: [] },
    techniques: ["csf"],
    notes: null,
    searchText: "",
    ...overrides,
  };
}

describe("share formatters", () => {
  it("resolves canonical public URLs cleanly", () => {
    expect(resolveShareUrl("models/bge-m3/")).toBe(`${DEFAULT_PUBLIC_SITE_URL}models/bge-m3/`);
    expect(
      resolveShareUrl("/models/bge-m3/", { siteRoot: "https://example.com/catalogue" }),
    ).toBe("https://example.com/catalogue/models/bge-m3/");
  });

  it("formats a full derivative core with metrics, build slug, and unbracketed URLs (no bolding)", () => {
    const core = makeCore({
      id: "huggingface:jcartu/warmind-1214-v41:gb202:speed",
      variantId: "warmind-duo",
      variantName: "Warmind Duo 1214",
      isDerivative: true,
      publisher: "jcartu",
      build: "speed",
      tp: [2],
      quant: { method: "bvt", bpw: 2.6, components: [] },
      techniques: ["qad"],
      url: "https://huggingface.co/jcartu/WARMIND-1214-BVT33-PAIR8K-DUO-v4.1-TP2-FLARE-gb202/tree/gb202",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-29T00:00:00Z",
        staticVramBytes: 87.1 * GiB,
      },
      metrics: {
        decode_c1_tps: 290.5,
        decode_peak_tps: 1509.9,
        decode_peak_concurrency: 16,
        prefill_tps: 36802,
        kld: 0.02582,
        kld_origin: "upstream",
        context_tokens: 1048576,
        kv_cache_tokens: 1805824,
        source: "publisher",
      },
    });

    const text = formatCoreShareText(core, { siteRoot: DEFAULT_PUBLIC_SITE_URL });
    expect(text).not.toContain("**");
    expect(text).not.toContain("<https://");
    expect(text).toContain("Warmind Duo 1214 · DeepSeek V4.1 Flash 1214 [speed] (jcartu)");
    expect(text).toContain("`GB202 · SM120` · `TP2` · `BVT 2.6 bpw` · `QAD` · `87.1 GiB/GPU`");
    expect(text).toContain(
      "Decode C1: 291 t/s · Peak: 1.5k t/s (C16) · Prefill: 36.8k t/s · KV: 1.8M · KLD: 0.0258 (upstream)",
    );
    expect(text).toContain(
      "HF: https://huggingface.co/jcartu/WARMIND-1214-BVT33-PAIR8K-DUO-v4.1-TP2-FLARE-gb202/tree/gb202",
    );
    expect(text).toContain(
      "Catalogue: https://kyonjova.github.io/hyperflare-core-catalogue/models/deepseek-v4-1-flash-1214/",
    );
  });

  it("adapts labels for stateless embedding/reranker cores and omits empty metrics lines", () => {
    const embedCore = makeCore({
      id: "huggingface:local-inference-lab/bge-m3-flare:gb202:",
      releaseId: "bge-m3",
      releaseName: "BGE-M3",
      company: "BAAI",
      type: "embedding",
      tp: [1],
      quant: { method: "bf16", components: [] },
      techniques: [],
      url: "https://huggingface.co/local-inference-lab/bge-m3-FLARE/tree/gb202",
      metrics: {
        prefill_tps: 445411,
        context_tokens: 8192,
        source: "publisher",
      },
    });

    const embedText = formatCoreShareText(embedCore, { siteRoot: DEFAULT_PUBLIC_SITE_URL });
    expect(embedText).toContain("BGE-M3 (local-inference-lab)");
    expect(embedText).toContain("Encode: 445.4k t/s · Context: 8K");

    const bareCore = makeCore({
      id: "modelscope:org/repo:gb10:",
      host: "modelscope",
      hardware: "gb10",
      hardwareDisplay: "GB10",
      architecture: "SM121",
      url: "https://modelscope.cn/models/org/repo",
      metrics: undefined,
    });
    const bareLines = formatCoreShareText(bareCore, { siteRoot: DEFAULT_PUBLIC_SITE_URL }).split("\n");
    expect(bareLines).toHaveLength(4);
    expect(bareLines[2]).toBe("ModelScope: https://modelscope.cn/models/org/repo");
  });

  it("formats a multi-platform release summary grouped by hardware die with active filter label", () => {
    const cores = [
      makeCore({
        id: "c1",
        hardware: "gb202",
        tp: [3, 4],
        quant: { method: "mxfp4", components: [] },
        metrics: { decode_c1_tps: 453.8, kld: 0.01485, kv_cache_tokens: 23080000, source: "publisher" },
      }),
      makeCore({
        id: "c2",
        hardware: "gb202",
        tp: [2],
        quant: { method: "bvt", bpw: 2.6, components: [] },
        metrics: { decode_c1_tps: 303.3, kld: 0.0258, kv_cache_tokens: 4281600, source: "publisher" },
      }),
      makeCore({
        id: "c3",
        hardware: "gb10",
        hardwareDisplay: "GB10",
        architecture: "SM121",
        tp: [2],
        quant: { method: "bvt", bpw: 2.6, components: [] },
        metrics: {
          decode_c1_tps: 75.4,
          kld: 0.0258,
          kld_origin: "upstream",
          kv_cache_tokens: 14811136,
          source: "publisher",
        },
      }),
    ];

    const fullText = formatReleaseShareText({
      releaseId: "deepseek-v4-1-flash-1214",
      releaseName: "DeepSeek V4.1 Flash 1214",
      cores,
      siteRoot: DEFAULT_PUBLIC_SITE_URL,
    });
    expect(fullText).not.toContain("**");
    expect(fullText).toContain("DeepSeek V4.1 Flash 1214 (DeepSeek · LLM · 3 cores)");
    expect(fullText).toContain(
      "- `GB202` (SM120) · 2 cores · TP2–4 · BVT, MXFP4 · up to 454 t/s C1 · best 0.0149 KLD · up to 23.1M KV",
    );
    expect(fullText).toContain(
      "- `GB10` (SM121) · 1 core · TP2 · BVT · up to 75.4 t/s C1 · best 0.0258 KLD (upstream) · up to 14.8M KV",
    );
    expect(fullText.endsWith(`${DEFAULT_PUBLIC_SITE_URL}models/deepseek-v4-1-flash-1214/`)).toBe(true);

    const filteredText = formatReleaseShareText({
      releaseId: "deepseek-v4-1-flash-1214",
      releaseName: "DeepSeek V4.1 Flash 1214",
      cores: [cores[2]!],
      filterLabel: "GB10",
      siteRoot: DEFAULT_PUBLIC_SITE_URL,
    });
    expect(filteredText).toContain("DeepSeek V4.1 Flash 1214 · GB10 (DeepSeek · LLM · 1 core)");
  });

  it("handles edge cases: 0 cores, RAM offload, encode releases, KLD tie-breaking, >4 quants, and unsafe siteRoot", () => {
    // Unsafe siteRoot falls back to canonical public URL
    expect(resolveShareUrl("models/bge-m3/", { siteRoot: "javascript:alert(1)" })).toBe(
      `${DEFAULT_PUBLIC_SITE_URL}models/bge-m3/`,
    );

    // RAM offload annotations on per-core share
    const offloadWithVram = makeCore({
      id: "offload-vram",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-29T00:00:00Z",
        staticVramBytes: 22.4 * GiB,
        hasDevicePool: true,
      },
    });
    expect(formatCoreShareText(offloadWithVram, { siteRoot: DEFAULT_PUBLIC_SITE_URL })).toContain(
      "`22.4 GiB/GPU + RAM`",
    );

    const offloadOnly = makeCore({
      id: "offload-only",
      hub: {
        health: "ok",
        errorCount: 0,
        checkedAt: "2026-12-29T00:00:00Z",
        hasDevicePool: true,
      },
    });
    expect(formatCoreShareText(offloadOnly, { siteRoot: DEFAULT_PUBLIC_SITE_URL })).toContain(
      "`RAM offload`",
    );

    // 0 cores release summary
    const emptyRelease = formatReleaseShareText({
      releaseId: "demo-skeleton",
      releaseName: "Demo Skeleton",
      company: "Demo",
      type: "llm",
      cores: [],
      siteRoot: DEFAULT_PUBLIC_SITE_URL,
    });
    expect(emptyRelease).toBe(
      `Demo Skeleton (Demo · LLM · 0 cores)\n${DEFAULT_PUBLIC_SITE_URL}models/demo-skeleton/`,
    );

    // Embedding release summary shows encode throughput
    const embedRelease = formatReleaseShareText({
      releaseId: "bge-m3",
      releaseName: "BGE-M3",
      company: "BAAI",
      type: "embedding",
      cores: [
        makeCore({
          id: "bge-m3-gb202",
          releaseId: "bge-m3",
          releaseName: "BGE-M3",
          company: "BAAI",
          type: "embedding",
          tp: [1],
          quant: { method: "bf16", components: [] },
          metrics: { prefill_tps: 445411, context_tokens: 8192, source: "publisher" },
        }),
      ],
      siteRoot: DEFAULT_PUBLIC_SITE_URL,
    });
    expect(embedRelease).toContain("- `GB202` (SM120) · 1 core · TP1 · BF16 · up to 445.4k t/s encode");

    // KLD tie-breaking prefers measured over upstream + >4 quant methods shows +N overflow
    const manyQuantCores = (["bvt", "mxfp4", "trellismx", "exl3", "prq"] as const).map(
      (method, idx) =>
        makeCore({
          id: `q-${idx}`,
          quant: { method, components: [] },
          metrics:
            idx === 0
              ? { kld: 0.025, kld_origin: "upstream", source: "publisher" }
              : idx === 1
                ? { kld: 0.025, kld_origin: "measured", source: "publisher" }
                : undefined,
        }),
    );
    const manyText = formatReleaseShareText({
      releaseId: "deepseek-v4-1-flash-1214",
      releaseName: "DeepSeek V4.1 Flash 1214",
      cores: manyQuantCores,
      siteRoot: DEFAULT_PUBLIC_SITE_URL,
    });
    expect(manyText).toContain("+1");
    expect(manyText).toContain("best 0.025 KLD");
    expect(manyText).not.toContain("best 0.025 KLD (upstream)");
  });
});
