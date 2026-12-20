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

  it("reports validation errors for invalid fixtures", () => {
    const badDate = loadCatalogue(path.join(fixturesDir, "invalid/bad-date"));
    expect(badDate.issues.some((i) => i.field.includes("added"))).toBe(true);
    expect(badDate.catalogue.cores).toEqual([]);

    const badQuant = loadCatalogue(path.join(fixturesDir, "invalid/bad-quant"));
    expect(badQuant.issues.some((i) => i.field.includes("quant.details"))).toBe(true);
    expect(badQuant.catalogue.cores).toEqual([]);

    const badDup = loadCatalogue(path.join(fixturesDir, "invalid/bad-duplicate"));
    expect(badDup.issues.some((i) => i.message.includes("Duplicate core identity"))).toBe(true);
    expect(badDup.catalogue.cores).toEqual([]);
  });
});
