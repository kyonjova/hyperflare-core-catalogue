import { describe, expect, it } from "vitest";
import {
  buildPublisherPageUrl,
  buildPublisherProfileUrl,
  buildPublisherSummaries,
  getPublisherSlug,
} from "../src/lib/publishers.js";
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
    publisher: "local-inference-lab",
    repo: "repo",
    repoFullName: "local-inference-lab/repo",
    explicitRefPath: null,
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090"],
    build: null,
    tp: [2],
    added: "2026-12-20",
    quant: { method: "mxfp4" },
    techniques: [],
    notes: null,
    searchText: "",
    ...overrides,
  };
}

describe("publishers helpers", () => {
  it("builds deterministic publisher slugs, page URLs, and profile URLs", () => {
    expect(getPublisherSlug("JMNI-Labs")).toBe("jmni-labs");
    expect(getPublisherSlug("FujitsuPolycom")).toBe("fujitsupolycom");
    expect(buildPublisherPageUrl("/hyperflare-core-catalogue", "JMNI-Labs")).toBe(
      "/hyperflare-core-catalogue/publishers/jmni-labs/",
    );
    expect(buildPublisherProfileUrl("local-inference-lab", "huggingface")).toBe(
      "https://huggingface.co/local-inference-lab",
    );
    expect(buildPublisherProfileUrl("Qwen", "modelscope")).toBe(
      "https://modelscope.cn/organization/Qwen",
    );
    expect(buildPublisherProfileUrl("../bad", "huggingface")).toBeNull();
    expect(buildPublisherProfileUrl(".", "huggingface")).toBeNull();
    expect(buildPublisherPageUrl("/hyperflare-core-catalogue", "")).toBe(
      "/hyperflare-core-catalogue/publishers/",
    );
  });

  it("aggregates publisher stats with deduplicated repo downloads and likes", () => {
    const cores: NormalizedCore[] = [
      makeCore({
        id: "huggingface:local-inference-lab/r1:gb202:",
        repoKey: "huggingface:local-inference-lab/r1",
        publisher: "local-inference-lab",
        hardware: "gb202",
        type: "llm",
        added: "2026-12-20",
        hub: {
          downloads: 500,
          likes: 20,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-25T00:00:00Z",
        },
      }),
      // Second branch of the SAME repo should NOT double-count repo downloads/likes
      makeCore({
        id: "huggingface:local-inference-lab/r1:gb10:",
        repoKey: "huggingface:local-inference-lab/r1",
        publisher: "local-inference-lab",
        hardware: "gb10",
        type: "llm",
        added: "2026-12-25",
        hub: {
          downloads: 500,
          likes: 20,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-25T00:00:00Z",
        },
      }),
      makeCore({
        id: "huggingface:local-inference-lab/r2:gb202:",
        repoKey: "huggingface:local-inference-lab/r2",
        releaseId: "dots-mocr",
        publisher: "local-inference-lab",
        hardware: "gb202",
        type: "ocr",
        added: "2026-12-22",
        hub: {
          downloads: 120,
          likes: 5,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-25T00:00:00Z",
        },
      }),
      makeCore({
        id: "huggingface:eidonix/r3:gb202:",
        repoKey: "huggingface:eidonix/r3",
        publisher: "eidonix",
        hardware: "gb202",
        added: "2026-12-24",
      }),
    ];

    const summaries = buildPublisherSummaries(cores);
    expect(summaries.map((s) => s.publisher)).toEqual(["local-inference-lab", "eidonix"]);
    expect(summaries[0]!.coreCount).toBe(3);
    expect(summaries[0]!.releaseCount).toBe(2);
    expect(summaries[0]!.totalDownloads).toBe(620);
    expect(summaries[0]!.totalLikes).toBe(25);
    expect(summaries[0]!.latestAdded).toBe("2026-12-25");
    expect(summaries[0]!.types).toEqual(["llm", "ocr"]);
    expect(summaries[1]!.totalDownloads).toBeUndefined();
  });
});
