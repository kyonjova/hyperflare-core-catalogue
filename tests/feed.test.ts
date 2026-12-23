import { describe, expect, it } from "vitest";
import { buildCoreFeedSummary, buildRssXml, escapeXml } from "../src/pages/feed.xml.js";
import type { NormalizedCore } from "../src/lib/types.js";

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare:gb10:",
    repoKey: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare",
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
    url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
    host: "huggingface",
    publisher: "local-inference-lab",
    repo: "DeepSeek-V4.1-Flash-1214-FLARE",
    repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
    explicitRefPath: "gb10/README.md",
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: null,
    tp: [3, 4],
    added: "2026-12-23",
    quant: { method: "mxfp4" },
    techniques: ["csf"],
    notes: "4x DGX Spark & RoCE <v2>",
    searchText: "deepseek gb10 mxfp4",
    ...overrides,
  };
}

describe("RSS feed builder (src/pages/feed.xml.ts)", () => {
  it("escapes XML special characters and strips illegal XML 1.0 control characters", () => {
    expect(escapeXml(`A & B <tag attr="x">'y'</tag>\u0000\u001b\u000c`)).toBe(
      "A &amp; B &lt;tag attr=&quot;x&quot;&gt;&apos;y&apos;&lt;/tag&gt;",
    );
  });

  it("emits valid RSS 2.0 XML sorted newest-first with model page links and escaped content", () => {
    const older = makeCore({
      id: "huggingface:pub/older:gb202:",
      releaseId: "older-model",
      releaseName: "Older Model",
      hardware: "gb202",
      hardwareDisplay: "GB202",
      architecture: "SM120",
      added: "2026-12-10",
    });
    const newer = makeCore({
      metrics: {
        decode_c1_tps: 42.1,
        prefill_tps: 4520,
        kv_cache_tokens: 131072,
        source: "astrolabe",
      },
    });

    const xml = buildRssXml(
      [older, newer],
      "https://kyonjova.github.io/hyperflare-core-catalogue/",
      new Date("2026-12-23T12:00:00Z"),
    );

    expect(xml).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(xml).toContain(
      '<atom:link href="https://kyonjova.github.io/hyperflare-core-catalogue/feed.xml" rel="self" type="application/rss+xml" />',
    );
    expect(xml).toContain(
      "<link>https://kyonjova.github.io/hyperflare-core-catalogue/models/deepseek-v4-1-flash-1214/</link>",
    );
    expect(xml).toContain("4x DGX Spark &amp; RoCE &lt;v2&gt;");
    expect(xml).toContain("Decode C1: 42.1 t/s");
    expect(xml).toContain("KV: 128K");

    // Newer item appears before older item
    const newerIdx = xml.indexOf("DeepSeek V4.1 Flash 1214");
    const olderIdx = xml.indexOf("Older Model");
    expect(newerIdx).toBeGreaterThan(-1);
    expect(olderIdx).toBeGreaterThan(newerIdx);

    const summary = buildCoreFeedSummary(newer);
    expect(summary).toContain("Target: GB10 (SM121) · TP3/TP4 · MXFP4 · CSF.");
  });
});
