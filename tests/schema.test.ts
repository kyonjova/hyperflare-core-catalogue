import { describe, expect, it } from "vitest";
import {
  MAX_LONG_TEXT_LENGTH,
  MAX_SHORT_TEXT_LENGTH,
  validateCatalogueFiles,
  validateReleaseFile,
} from "../src/lib/schema.js";

const validRelease = {
  name: "DeepSeek V4.1 Flash 1214",
  company: "DeepSeek",
  family: "DeepSeek",
  type: "llm",
  base_model: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
  variants: {
    "warmind-duo": { name: "Warmind Duo 1214" },
  },
  cores: [
    {
      url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
      hardware: "gb10",
      tp: [3, 4],
      added: "2026-12-20",
      quant: {
        method: "mxfp4",
        components: [{ scope: "lm_head", method: "bf12" }],
      },
      techniques: ["csf"],
    },
  ],
};

describe("validateReleaseFile", () => {
  it("accepts a valid release file (including ocr and tts types and bvt/cptc/vlce8 precisions)", () => {
    const issues = validateReleaseFile(
      "cores/deepseek/deepseek-v4-1-flash-1214.yml",
      "deepseek",
      "deepseek-v4-1-flash-1214",
      validRelease,
    );
    expect(issues).toEqual([]);

    const ocrIssues = validateReleaseFile(
      "cores/nvidia/nemotron-3-5-parse.yml",
      "nvidia",
      "nemotron-3-5-parse",
      { ...validRelease, type: "ocr" },
    );
    expect(ocrIssues).toEqual([]);

    const ttsIssues = validateReleaseFile(
      "cores/qwen/qwen3-tts-0-6b.yml",
      "qwen",
      "qwen3-tts-0-6b",
      { ...validRelease, type: "tts" },
    );
    expect(ttsIssues).toEqual([]);

    const embeddingIssues = validateReleaseFile(
      "cores/baai/bge-m3.yml",
      "baai",
      "bge-m3",
      { ...validRelease, type: "embedding" },
    );
    expect(embeddingIssues).toEqual([]);

    const rerankerIssues = validateReleaseFile(
      "cores/baai/bge-reranker-v2-m3.yml",
      "baai",
      "bge-reranker-v2-m3",
      { ...validRelease, type: "reranker" },
    );
    expect(rerankerIssues).toEqual([]);

    for (const method of ["bvt", "cptc", "vlce8"] as const) {
      const quantIssues = validateReleaseFile(
        "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        "deepseek",
        "deepseek-v4-1-flash-1214",
        {
          ...validRelease,
          cores: [{ ...validRelease.cores[0]!, quant: { method, bpw: 2.42 } }],
        },
      );
      expect(quantIssues).toEqual([]);
    }
  });

  it("rejects reserved variant id 'base' and unknown variant references", () => {
    const withBase = {
      ...validRelease,
      variants: { base: { name: "Base" } },
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withBase).some((i) =>
        i.message.includes("reserved"),
      ),
    ).toBe(true);

    const withMissingVariant = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, variant: "nonexistent" }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withMissingVariant).some((i) =>
        i.field.includes("variant"),
      ),
    ).toBe(true);
  });

  it("enforces ISO date string and rejects invalid calendar dates or Date objects", () => {
    const withDateObj = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, added: new Date("2026-12-20") }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withDateObj).length).toBeGreaterThan(0);

    const withBadDate = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, added: "2026-02-30" }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withBadDate).length).toBeGreaterThan(0);
  });

  it("requires quant.details when method is mixed/other or component scope is other", () => {
    const mixedNoDetails = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, quant: { method: "mixed" } }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", mixedNoDetails).some((i) =>
        i.field.includes("quant.details"),
      ),
    ).toBe(true);

    const otherScopeNoDetails = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          quant: { method: "mxfp4", components: [{ scope: "other", method: "fp16" }] },
        },
      ],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", otherScopeNoDetails).some((i) =>
        i.field.includes("quant.details"),
      ),
    ).toBe(true);
  });

  it("rejects duplicate or non-positive TP values and invalid vocab entries", () => {
    const badTp = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, tp: [2, 2] }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badTp).length).toBeGreaterThan(0);

    const badScope = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          quant: { method: "mxfp4", components: [{ scope: "free-text-scope", method: "bf16" }] },
        },
      ],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badScope).length).toBeGreaterThan(0);
  });

  it("accepts a barebones release skeleton with empty cores array", () => {
    const skeleton = {
      name: "Amazon Ergo",
      company: "Amazon",
      family: "Ergo",
      type: "llm",
      base_model: "https://huggingface.co/Amazon-FMR/Ergo",
      cores: [],
    };
    expect(validateReleaseFile("cores/amazon/ergo.yml", "amazon", "ergo", skeleton)).toEqual([]);
  });

  it("rejects missing or non-array cores", () => {
    const missingCores = {
      name: "Amazon Ergo",
      company: "Amazon",
      family: "Ergo",
      type: "llm",
      base_model: "https://huggingface.co/Amazon-FMR/Ergo",
    };
    expect(
      validateReleaseFile("cores/amazon/ergo.yml", "amazon", "ergo", missingCores).some(
        (i) => i.field === "cores",
      ),
    ).toBe(true);

    const stringCores = { ...missingCores, cores: "not-a-list" };
    expect(
      validateReleaseFile("cores/amazon/ergo.yml", "amazon", "ergo", stringCores).some(
        (i) => i.field === "cores",
      ),
    ).toBe(true);
  });

  it("rejects prototype property names as hardware ids", () => {
    const protoHardware = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, hardware: "toString" }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", protoHardware).some((i) =>
        i.field.includes("hardware"),
      ),
    ).toBe(true);
  });

  it("rejects prototype-polluting variant keys (__proto__, constructor, prototype)", () => {
    const variantsWithProto = Object.create(null) as Record<string, unknown>;
    variantsWithProto["__proto__"] = { name: "Evil Proto" };
    variantsWithProto["constructor"] = { name: "Evil Constructor" };
    variantsWithProto["prototype"] = { name: "Evil Prototype" };

    const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", {
      ...validRelease,
      variants: variantsWithProto,
    });
    expect(issues.some((i) => i.field === "variants.__proto__")).toBe(true);
    expect(issues.some((i) => i.field === "variants.constructor")).toBe(true);
    expect(issues.some((i) => i.field === "variants.prototype")).toBe(true);
  });

  it("rejects unknown/misspelled keys across release, variant, core, quant, and quant.components", () => {
    const unknownFields = {
      ...validRelease,
      extraRoot: "oops",
      variants: {
        "warmind-duo": { name: "Warmind Duo 1214", extraVariant: true },
      },
      cores: [
        {
          ...validRelease.cores[0]!,
          note: "typo for notes",
          quant: {
            method: "mxfp4",
            extraQuant: 1,
            components: [{ scope: "lm_head", method: "bf12", extraComp: "x" }],
          },
        },
      ],
    };
    const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", unknownFields);
    expect(issues.some((i) => i.field === "extraRoot")).toBe(true);
    expect(issues.some((i) => i.field === "variants.warmind-duo.extraVariant")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].note")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].quant.extraQuant")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].quant.components[0].extraComp")).toBe(true);
  });

  it("enforces maximum lengths for short text fields and long text fields", () => {
    const tooLongShort = "x".repeat(MAX_SHORT_TEXT_LENGTH + 1);
    const tooLongText = "y".repeat(MAX_LONG_TEXT_LENGTH + 1);
    const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", {
      ...validRelease,
      name: tooLongShort,
      company: tooLongShort,
      family: tooLongShort,
      variants: {
        "warmind-duo": { name: tooLongShort },
      },
      cores: [
        {
          ...validRelease.cores[0]!,
          quant: { method: "mixed", details: tooLongText },
          notes: tooLongText,
        },
      ],
    });
    expect(issues.some((i) => i.field === "name")).toBe(true);
    expect(issues.some((i) => i.field === "company")).toBe(true);
    expect(issues.some((i) => i.field === "family")).toBe(true);
    expect(issues.some((i) => i.field === "variants.warmind-duo.name")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].quant.details")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].notes")).toBe(true);
  });

  it("accepts valid optional metrics on quantized cores", () => {
    const withMetrics = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: {
            decode_c1_tps: 42.1,
            decode_peak_tps: 210.4,
            decode_peak_concurrency: 16,
            prefill_tps: 4520,
            kld: 0.0082,
            context_tokens: 1048576,
            kv_cache_tokens: 131072,
            source: "astrolabe",
            notes: "4x DGX Spark RoCEv2, Astrolabe Standard profile",
          },
        },
      ],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withMetrics)).toEqual([]);

    const withZeroKld = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { kld: 0, source: "publisher" },
        },
      ],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withZeroKld)).toEqual([]);
  });

  it("rejects non-mapping metrics and unknown metric keys", () => {
    const nonMapping = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, metrics: "fast" }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", nonMapping).some(
        (i) => i.field === "cores[0].metrics",
      ),
    ).toBe(true);

    const unknownMetricKey = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { decode_c1_tps: 42.1, ttft_ms: 120 },
        },
      ],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", unknownMetricKey).some(
        (i) => i.field === "cores[0].metrics.ttft_ms",
      ),
    ).toBe(true);
  });

  it("rejects metrics.kld on unquantized precision methods (bf16, fp16, fp32)", () => {
    for (const method of ["bf16", "fp16", "fp32"] as const) {
      const unquantizedWithKld = {
        ...validRelease,
        cores: [
          {
            ...validRelease.cores[0]!,
            quant: { method },
            metrics: { kld: 0.001, decode_c1_tps: 35.5 },
          },
        ],
      };
      const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", unquantizedWithKld);
      expect(
        issues.some(
          (i) =>
            i.field === "cores[0].metrics.kld" &&
            i.message.toLowerCase().includes("unquantized"),
        ),
      ).toBe(true);
    }
  });

  it("rejects empty metrics or metrics without any numeric measurement", () => {
    for (const metrics of [{}, { source: "astrolabe" }, { notes: "4x DGX Spark" }]) {
      const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", {
        ...validRelease,
        cores: [{ ...validRelease.cores[0]!, metrics }],
      });
      expect(
        issues.some(
          (i) => i.field === "cores[0].metrics" && i.message.includes("at least one numeric metric"),
        ),
      ).toBe(true);
    }
  });

  it("rejects decode_peak_concurrency without decode_peak_tps", () => {
    const concurrencyOnly = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { decode_peak_concurrency: 16 },
        },
      ],
    };
    const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", concurrencyOnly);
    expect(issues.some((i) => i.field === "cores[0].metrics.decode_peak_concurrency")).toBe(true);
  });

  it("rejects negative, zero, non-finite, non-integer, or out-of-range metric values", () => {
    const badMetrics = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: {
            decode_c1_tps: 0,
            decode_peak_tps: -10,
            decode_peak_concurrency: 2.5,
            prefill_tps: Number.POSITIVE_INFINITY,
            kld: -0.01,
            context_tokens: 1024.5,
            kv_cache_tokens: 0,
            source: "manual",
            notes: "x".repeat(501),
          },
        },
      ],
    };
    const issues = validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badMetrics);
    expect(issues.some((i) => i.field === "cores[0].metrics.decode_c1_tps")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.decode_peak_tps")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.decode_peak_concurrency")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.prefill_tps")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.kld")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.context_tokens")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.kv_cache_tokens")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.source")).toBe(true);
    expect(issues.some((i) => i.field === "cores[0].metrics.notes")).toBe(true);

    const blankNotes = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, metrics: { notes: "   " } }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", blankNotes).some(
        (i) => i.field === "cores[0].metrics.notes",
      ),
    ).toBe(true);
  });

  it("validates metrics.kld_origin (allowed with kld on quantized cores, rejected without kld or with invalid enum)", () => {
    const validUpstream = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { kld: 0.042, kld_origin: "upstream" },
        },
      ],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", validUpstream)).toEqual([]);

    const originWithoutKld = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { decode_c1_tps: 100, kld_origin: "upstream" },
        },
      ],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", originWithoutKld).some(
        (i) => i.field === "cores[0].metrics.kld_origin",
      ),
    ).toBe(true);

    const badOrigin = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          metrics: { kld: 0.042, kld_origin: "guessed" },
        },
      ],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badOrigin).some(
        (i) => i.field === "cores[0].metrics.kld_origin",
      ),
    ).toBe(true);
  });

  it("accepts Ada Lovelace (SM89) and Ampere (SM80/SM86) hardware dies", () => {
    for (const hardware of [
      "ad102",
      "ad103",
      "ad104",
      "ad106",
      "ad107",
      "ga100",
      "ga102",
      "ga103",
      "ga104",
      "ga106",
      "ga107",
    ] as const) {
      const release = {
        ...validRelease,
        cores: [{ ...validRelease.cores[0]!, hardware }],
      };
      expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", release)).toEqual([]);
    }
  });
});

describe("validateCatalogueFiles cross-file invariants", () => {
  it("detects duplicate release IDs across different company folders", () => {
    const issues = validateCatalogueFiles([
      { file: "cores/a/shared-id.yml", companySlug: "a", releaseId: "shared-id", data: validRelease },
      { file: "cores/b/shared-id.yml", companySlug: "b", releaseId: "shared-id", data: validRelease },
    ]);
    expect(issues.some((i) => i.message.includes("Duplicate release id"))).toBe(true);
  });

  it("enforces distinct non-empty build slugs when sharing (host, publisher, repo, hardware)", () => {
    const dupWithoutBuild = {
      ...validRelease,
      cores: [
        validRelease.cores[0]!,
        {
          ...validRelease.cores[0]!,
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/main",
        },
      ],
    };
    const issues = validateCatalogueFiles([
      { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: dupWithoutBuild },
    ]);
    expect(issues.some((i) => i.message.includes("build"))).toBe(true);

    const oneWithBuildOneWithout = {
      ...validRelease,
      cores: [
        validRelease.cores[0]!,
        { ...validRelease.cores[0]!, build: "tp2-trellismx" },
      ],
    };
    const partialIssues = validateCatalogueFiles([
      { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: oneWithBuildOneWithout },
    ]);
    expect(partialIssues.some((i) => i.message.includes("must specify a non-empty `build` slug"))).toBe(true);

    const bothWithDistinctBuilds = {
      ...validRelease,
      cores: [
        { ...validRelease.cores[0]!, build: "tp4-mxfp4" },
        { ...validRelease.cores[0]!, build: "tp2-trellismx", tp: [2], quant: { method: "trellismx", bpw: 2.35 } },
      ],
    };
    expect(
      validateCatalogueFiles([
        { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: bothWithDistinctBuilds },
      ]),
    ).toEqual([]);
  });
});
