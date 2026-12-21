import { describe, expect, it } from "vitest";
import { validateCatalogueFiles, validateReleaseFile } from "../src/lib/schema.js";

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
  it("accepts a valid release file", () => {
    const issues = validateReleaseFile(
      "cores/deepseek/deepseek-v4-1-flash-1214.yml",
      "deepseek",
      "deepseek-v4-1-flash-1214",
      validRelease,
    );
    expect(issues).toEqual([]);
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
