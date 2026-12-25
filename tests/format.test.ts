import { describe, expect, it } from "vitest";
import {
  buildFlareDownloadCommand,
  buildFlareRunCommand,
  copyToClipboard,
  formatBpw,
  formatCompactNumber,
  formatHostLabel,
  formatHostShortLabel,
  formatKld,
  formatMetricsSource,
  formatParameterCount,
  formatPipelineTag,
  formatTimestamp,
  formatTokens,
  formatTps,
  getAlertHealth,
} from "../src/lib/format.js";
import type { HubRepoMetadata } from "../src/lib/types.js";
import {
  COMPONENT_SCOPES,
  COMPONENT_SCOPE_LABELS,
  METRICS_SOURCES,
  PRECISION_LABELS,
  PRECISION_METHODS,
  TECHNIQUES,
  TECHNIQUE_LABELS,
  UNQUANTIZED_PRECISION_METHODS,
} from "../src/lib/vocab.js";

describe("format helpers", () => {
  it("formats compact numbers", () => {
    expect(formatCompactNumber(undefined)).toBe("—");
    expect(formatCompactNumber(0)).toBe("0");
    expect(formatCompactNumber(999)).toBe("999");
    expect(formatCompactNumber(1_000)).toBe("1k");
    expect(formatCompactNumber(1_250)).toBe("1.3k");
    expect(formatCompactNumber(1_000_000)).toBe("1M");
    expect(formatCompactNumber(2_450_000)).toBe("2.5M");
  });

  it("formats BPW values cleanly", () => {
    expect(formatBpw(4)).toBe("4 bpw");
    expect(formatBpw(2.35)).toBe("2.35 bpw");
    expect(formatBpw(4.5)).toBe("4.5 bpw");
    expect(formatBpw(2.345)).toBe("2.35 bpw");
  });

  it("formats ISO timestamps in UTC and handles empty or invalid values", () => {
    expect(formatTimestamp(undefined)).toBe("—");
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("")).toBe("—");
    expect(formatTimestamp("2026-12-20T05:07:30Z")).toBe("2026-12-20 05:07 UTC");
    expect(formatTimestamp("not-a-date")).toBe("not-a-date");
  });

  it("formats host labels", () => {
    expect(formatHostLabel("huggingface")).toBe("Hugging Face");
    expect(formatHostLabel("modelscope")).toBe("ModelScope");
    expect(formatHostLabel("custom")).toBe("Custom");
    expect(formatHostLabel("")).toBe("");
    expect(formatHostShortLabel("huggingface")).toBe("HF");
    expect(formatHostShortLabel("modelscope")).toBe("ModelScope");
  });

  it("computes alert health with >= 2 errorCount threshold for transient errors", () => {
    const baseHub: HubRepoMetadata = {
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00Z",
    };
    expect(getAlertHealth(undefined)).toBeNull();
    expect(getAlertHealth(baseHub)).toBeNull();
    expect(getAlertHealth({ ...baseHub, health: "missing" })).toBe("missing");
    expect(getAlertHealth({ ...baseHub, health: "restricted" })).toBe("restricted");
    expect(getAlertHealth({ ...baseHub, health: "error", errorCount: 1 })).toBeNull();
    expect(getAlertHealth({ ...baseHub, health: "error", errorCount: 2 })).toBe("error");
  });

  it("returns false from copyToClipboard when neither clipboard API nor DOM is available", async () => {
    expect(await copyToClipboard("hello")).toBe(false);
  });

  it("builds safe flare download commands with optional @revision", () => {
    const okHub = (refs?: string[]): HubRepoMetadata => ({
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00Z",
      ...(refs ? { refs } : {}),
    });

    expect(
      buildFlareDownloadCommand({
        repoFullName: "kyonjova/DeepSeek-V4.1-Flash-1214-FLARE",
        explicitRefPath: null,
      }),
    ).toBe("flare download kyonjova/DeepSeek-V4.1-Flash-1214-FLARE");

    expect(
      buildFlareDownloadCommand({
        repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
        explicitRefPath: "gb10/README.md",
        hub: okHub(["main", "gb10"]),
      }),
    ).toBe("flare download local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE@gb10");

    // Prefers longest matching ref when nested branch names exist
    expect(
      buildFlareDownloadCommand({
        repoFullName: "org/Nested-FLARE",
        explicitRefPath: "release/gb10/README.md",
        hub: okHub(["main", "release", "release/gb10"]),
      }),
    ).toBe("flare download org/Nested-FLARE@release/gb10");

    // Falls back to first path segment when hub.refs is unavailable or has no match
    expect(
      buildFlareDownloadCommand({
        repoFullName: "JMNI-Labs/Qwen4-35B-A3B-FLARE",
        explicitRefPath: "gb202-tp1",
      }),
    ).toBe("flare download JMNI-Labs/Qwen4-35B-A3B-FLARE@gb202-tp1");

    expect(
      buildFlareDownloadCommand({
        repoFullName: "JMNI-Labs/Qwen4-35B-A3B-FLARE",
        explicitRefPath: "gb202-tp1/config.json",
        hub: okHub(["other-branch"]),
      }),
    ).toBe("flare download JMNI-Labs/Qwen4-35B-A3B-FLARE@gb202-tp1");

    // Ignores main branch
    expect(
      buildFlareDownloadCommand({
        repoFullName: "org/Main-FLARE",
        explicitRefPath: "main/README.md",
        hub: okHub(["main"]),
      }),
    ).toBe("flare download org/Main-FLARE");

    // Rejects unsafe shell metacharacters or path traversal
    expect(
      buildFlareDownloadCommand({
        repoFullName: "org/Unsafe-FLARE",
        explicitRefPath: "gb10;rm -rf /",
      }),
    ).toBe("flare download org/Unsafe-FLARE");

    expect(
      buildFlareDownloadCommand({
        repoFullName: "org/Unsafe-FLARE",
        explicitRefPath: "../escape",
      }),
    ).toBe("flare download org/Unsafe-FLARE");

    expect(
      buildFlareDownloadCommand({
        repoFullName: "org/Unsafe-FLARE",
        explicitRefPath: "a..b/README.md",
        hub: okHub(["a..b"]),
      }),
    ).toBe("flare download org/Unsafe-FLARE");

    // Rejects leading hyphens, leading dots, and empty path segments in revision
    for (const badRef of ["--flag", "-f", ".hidden", "release/-flag", "release/.hidden", "a//b"]) {
      expect(
        buildFlareDownloadCommand({
          repoFullName: "org/Unsafe-FLARE",
          explicitRefPath: `${badRef}/README.md`,
          hub: okHub([badRef]),
        }),
      ).toBe("flare download org/Unsafe-FLARE");
    }

    // Returns null for non-Hugging Face hosts (prevents cross-host namespace confusion)
    expect(
      buildFlareDownloadCommand({
        host: "modelscope",
        repoFullName: "Qwen/Qwen3-FLARE",
        explicitRefPath: null,
      }),
    ).toBeNull();

    // Throws cleanly on invalid or unsafe repoFullName
    for (const badRepo of ["org/repo;rm -rf /", "-org/repo", "org/repo..bad", "noslash", "a/b/c"]) {
      expect(() =>
        buildFlareDownloadCommand({
          repoFullName: badRepo,
          explicitRefPath: null,
        }),
      ).toThrow(/Invalid repository name/);
    }
  });

  it("formats token counts cleanly (preserving both decimal and binary conventions)", () => {
    expect(formatTokens(1_048_576)).toBe("1M");
    expect(formatTokens(2_097_152)).toBe("2M");
    expect(formatTokens(1_000_000)).toBe("1M");
    expect(formatTokens(2_000_000)).toBe("2M");
    expect(formatTokens(262_144)).toBe("256K");
    expect(formatTokens(131_072)).toBe("128K");
    expect(formatTokens(65_536)).toBe("64K");
    expect(formatTokens(256_000)).toBe("256K");
    expect(formatTokens(128_000)).toBe("128K");
    expect(formatTokens(64_000)).toBe("64K");
    expect(formatTokens(130_000)).toBe("130K");
    expect(formatTokens(8_192)).toBe("8K");
    expect(formatTokens(512)).toBe("512");
  });

  it("formats metrics source labels consistently", () => {
    expect(formatMetricsSource("astrolabe")).toBe("Reported (Astrolabe)");
    expect(formatMetricsSource("publisher")).toBe("Publisher-reported");
    expect(formatMetricsSource(undefined)).toBe("Publisher-reported");
  });

  it("formats TPS values cleanly", () => {
    expect(formatTps(4520)).toBe("4.5k t/s");
    expect(formatTps(1000)).toBe("1k t/s");
    expect(formatTps(210.4)).toBe("210 t/s");
    expect(formatTps(100)).toBe("100 t/s");
    expect(formatTps(42.1)).toBe("42.1 t/s");
    expect(formatTps(42)).toBe("42 t/s");
  });

  it("formats KLD values cleanly up to 4 decimal places", () => {
    expect(formatKld(0.0082)).toBe("0.0082");
    expect(formatKld(0.01)).toBe("0.01");
    expect(formatKld(0)).toBe("0");
    expect(formatKld(0.12346)).toBe("0.1235");
    expect(formatKld(10)).toBe("10");
  });

  it("formats parameter counts and pipeline tags cleanly", () => {
    expect(formatParameterCount(undefined)).toBe("—");
    expect(formatParameterCount(0)).toBe("—");
    expect(formatParameterCount(-10)).toBe("—");
    expect(formatParameterCount(Number.NaN)).toBe("—");
    expect(formatParameterCount(1_200_000_000_000)).toBe("1.2T");
    expect(formatParameterCount(999_600_000_000)).toBe("1T");
    expect(formatParameterCount(671_000_000_000)).toBe("671B");
    expect(formatParameterCount(35_400_000_000)).toBe("35.4B");
    expect(formatParameterCount(2_274_069_824)).toBe("2.3B");
    expect(formatParameterCount(999_500_000)).toBe("1B");
    expect(formatParameterCount(920_000_000)).toBe("920M");
    expect(formatParameterCount(999_950)).toBe("1M");
    expect(formatCompactNumber(999_950)).toBe("1M");
    expect(formatPipelineTag("image-text-to-text")).toBe("Vision-Language");
    expect(formatPipelineTag("text-generation")).toBe("Text Generation");
    expect(formatPipelineTag("document-question-answering")).toBe("Document Question Answering");
    expect(formatPipelineTag("visual question answering")).toBe("Visual Question Answering");
    expect(formatPipelineTag("---")).toBe("");
    expect(formatPipelineTag("   ")).toBe("");
  });

  it("synthesizes safe flare run commands and rejects unsafe deployment/host/numeric inputs", () => {
    expect(
      buildFlareRunCommand({
        repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
        explicitRefPath: "gb202",
      }),
    ).toBe("flare run local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE@gb202");

    expect(
      buildFlareRunCommand(
        {
          repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
          explicitRefPath: "gb202",
        },
        {
          deployment: "gb202-tp2-dcp2",
          host: "0.0.0.0",
          port: 8080,
          maxConcurrency: 16,
        },
      ),
    ).toBe(
      "flare run local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE@gb202 --deployment gb202-tp2-dcp2 --host 0.0.0.0 --port 8080 --max-concurrency 16",
    );

    // Unsafe deployment IDs, out-of-range ports/concurrency, or non-allowlisted hosts are silently omitted
    expect(
      buildFlareRunCommand(
        {
          repoFullName: "org/Safe-FLARE",
          explicitRefPath: null,
        },
        {
          deployment: "bad;rm -rf /",
          host: "evil.example.com" as "0.0.0.0",
          port: 99999,
          maxConcurrency: 0,
        },
      ),
    ).toBe("flare run org/Safe-FLARE");

    // Non-HF hosts return null
    expect(
      buildFlareRunCommand({
        host: "modelscope",
        repoFullName: "Qwen/Qwen3-FLARE",
        explicitRefPath: null,
      }),
    ).toBeNull();
  });
});

describe("vocab label maps", () => {
  it("exports unquantized precision methods and metrics sources", () => {
    expect([...UNQUANTIZED_PRECISION_METHODS].sort()).toEqual(["bf16", "fp16", "fp32"]);
    expect(METRICS_SOURCES).toEqual(["astrolabe", "publisher"]);
  });
  it("provides exhaustive non-empty labels for all precision methods, techniques, and component scopes", () => {
    for (const method of PRECISION_METHODS) {
      expect(PRECISION_LABELS[method]).toBeTruthy();
    }
    expect(Object.keys(PRECISION_LABELS).sort()).toEqual([...PRECISION_METHODS].sort());
    expect(PRECISION_LABELS.trellismx).toBe("TrellisMX");
    expect(PRECISION_LABELS.nvfp4).toBe("NVFP4");

    for (const tech of TECHNIQUES) {
      expect(TECHNIQUE_LABELS[tech.id]).toBe(tech.display);
    }

    for (const scope of COMPONENT_SCOPES) {
      expect(COMPONENT_SCOPE_LABELS[scope.id]).toBe(scope.display);
    }
  });
});
