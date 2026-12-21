import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubRepoMetadata } from "../src/lib/types.js";

const fixturesDir = path.resolve("tests/fixtures");

describe("loadCatalogue", () => {
  it("loads and normalizes valid YAML fixtures without date coercion", () => {
    const result = loadCatalogue(path.join(fixturesDir, "valid"));
    expect(result.issues).toEqual([]);
    expect(result.catalogue.cores).toHaveLength(2);

    const first = result.catalogue.cores[0]!;
    expect(first.added).toBe("2026-12-20");
    expect(first.architecture).toBe("SM121");
    expect(first.hardwareAliases).toContain("DGX Spark");
    expect(first.publisher).toBe("local-inference-lab");
    expect(first.explicitRefPath).toBe("gb10/README.md");
    expect(first.isDerivative).toBe(false);

    const second = result.catalogue.cores[1]!;
    expect(second.isDerivative).toBe(true);
    expect(second.variantName).toBe("Warmind Duo 1214");
    expect(second.architecture).toBe("SM120");

    expect(result.catalogue.releases).toEqual([
      {
        releaseId: "deepseek-v4-1-flash-1214",
        name: "DeepSeek V4.1 Flash 1214",
        company: "DeepSeek",
        companySlug: "deepseek",
        family: "DeepSeek",
        type: "llm",
        baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
        variants: {
          "warmind-duo": { name: "Warmind Duo 1214" },
        },
        filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        coreCount: 2,
      },
    ]);
  });

  it("exposes 0-core barebones skeletons in releases sorted by company and name while keeping cores strictly populated", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-loader-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "qwen"), { recursive: true });
      fs.mkdirSync(path.join(tmpDir, "amazon"), { recursive: true });

      fs.writeFileSync(
        path.join(tmpDir, "qwen", "qwen4-35b-a3b.yml"),
        [
          "name: Qwen4-35B-A3B",
          "company: Qwen",
          "family: Qwen",
          "type: llm",
          "base_model: https://huggingface.co/Qwen/Qwen4-35B-A3B",
          "cores:",
          "  - url: https://huggingface.co/example/Qwen4-35B-A3B-FLARE",
          "    hardware: gb10",
          "    tp: [1]",
          "    added: 2026-12-20",
          "    quant:",
          "      method: nvfp4",
          "",
        ].join("\n"),
      );

      fs.writeFileSync(
        path.join(tmpDir, "amazon", "ergo.yml"),
        [
          "# Barebones release skeleton",
          "name: Amazon Ergo",
          "company: Amazon",
          "family: Ergo",
          "type: llm",
          "base_model: https://huggingface.co/Amazon-FMR/Ergo",
          "cores: []",
          "",
        ].join("\n"),
      );

      const result = loadCatalogue(tmpDir);
      expect(result.issues).toEqual([]);
      expect(result.catalogue.cores).toHaveLength(1);
      expect(result.catalogue.cores[0]?.releaseId).toBe("qwen4-35b-a3b");
      expect(result.catalogue.releases).toEqual([
        {
          releaseId: "ergo",
          name: "Amazon Ergo",
          company: "Amazon",
          companySlug: "amazon",
          family: "Ergo",
          type: "llm",
          baseModel: "https://huggingface.co/Amazon-FMR/Ergo",
          variants: {},
          filePath: "cores/amazon/ergo.yml",
          coreCount: 0,
        },
        {
          releaseId: "qwen4-35b-a3b",
          name: "Qwen4-35B-A3B",
          company: "Qwen",
          companySlug: "qwen",
          family: "Qwen",
          type: "llm",
          baseModel: "https://huggingface.co/Qwen/Qwen4-35B-A3B",
          variants: {},
          filePath: "cores/qwen/qwen4-35b-a3b.yml",
          coreCount: 1,
        },
      ]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("attaches optional hub metadata by repoKey and preserves hubRefreshedAt", () => {
    const hubMeta: HubRepoMetadata = {
      downloads: 420,
      likes: 12,
      lastModified: "2026-12-20T00:00:00Z",
      gated: false,
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T01:00:00Z",
    };
    const result = loadCatalogue(
      path.join(fixturesDir, "valid"),
      { "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare": hubMeta },
      "2026-12-20T01:00:00Z",
    );
    expect(result.issues).toEqual([]);
    expect(result.catalogue.hubRefreshedAt).toBe("2026-12-20T01:00:00Z");
    expect(result.catalogue.cores[0]?.hub).toEqual(hubMeta);
    expect(result.catalogue.cores[1]?.hub).toBeUndefined();
  });

  it("clones optional core metrics onto NormalizedCore and omits undefined fields", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-loader-metrics-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "qwen"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "qwen", "qwen4-35b-a3b.yml"),
        [
          "name: Qwen4-35B-A3B",
          "company: Qwen",
          "family: Qwen",
          "type: llm",
          "base_model: https://huggingface.co/Qwen/Qwen4-35B-A3B",
          "cores:",
          "  - url: https://huggingface.co/example/Qwen4-35B-A3B-FLARE/tree/gb10",
          "    hardware: gb10",
          "    tp: [1]",
          "    added: 2026-12-20",
          "    quant:",
          "      method: nvfp4",
          "    metrics:",
          "      decode_c1_tps: 42.1",
          "      prefill_tps: 4520",
          "      context_tokens: 262144",
          "      source: astrolabe",
          "  - url: https://huggingface.co/example/Qwen4-35B-A3B-FLARE/tree/gb202",
          "    hardware: gb202",
          "    tp: [1]",
          "    added: 2026-12-20",
          "    quant:",
          "      method: nvfp4",
          "",
        ].join("\n"),
      );

      const result = loadCatalogue(tmpDir);
      expect(result.issues).toEqual([]);
      expect(result.catalogue.cores).toHaveLength(2);
      expect(result.catalogue.cores[0]?.metrics).toEqual({
        decode_c1_tps: 42.1,
        prefill_tps: 4520,
        context_tokens: 262144,
        source: "astrolabe",
      });
      expect(Object.keys(result.catalogue.cores[0]?.metrics ?? {}).sort()).toEqual([
        "context_tokens",
        "decode_c1_tps",
        "prefill_tps",
        "source",
      ]);
      expect(result.catalogue.cores[1]?.metrics).toBeUndefined();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("reports validation errors for invalid fixtures", () => {
    const badDate = loadCatalogue(path.join(fixturesDir, "invalid/bad-date"));
    expect(badDate.issues.some((i) => i.field.includes("added"))).toBe(true);
    expect(badDate.catalogue.cores).toEqual([]);
    expect(badDate.catalogue.releases).toEqual([]);

    const badQuant = loadCatalogue(path.join(fixturesDir, "invalid/bad-quant"));
    expect(badQuant.issues.some((i) => i.field.includes("quant.details"))).toBe(true);
    expect(badQuant.catalogue.cores).toEqual([]);

    const badDup = loadCatalogue(path.join(fixturesDir, "invalid/bad-duplicate"));
    expect(badDup.issues.some((i) => i.message.includes("Duplicate core identity"))).toBe(true);
    expect(badDup.catalogue.cores).toEqual([]);
  });
});
