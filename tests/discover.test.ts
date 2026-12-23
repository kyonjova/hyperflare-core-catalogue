import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseDiscoverArgs } from "../scripts/discover.js";
import {
  encodeBranchForUrl,
  escapeMarkdownCell,
  escapeMarkdownCode,
  extractHardwareFromName,
  extractTpFromName,
  formatDiscoveryMarkdown,
  isBranchIgnored,
  isCandidateFlareRepo,
  matchReleaseByBaseModels,
  parseReadmeFrontmatter,
  runDiscovery,
  validateTrustedPublishersConfig,
  validateTrustedPublishersFile,
  type DiscoveryReport,
  type TrustedPublishersConfig,
} from "../src/lib/discover.js";
import type { FetchLike } from "../src/lib/hub.js";
import type { CatalogueData, NormalizedCore, NormalizedRelease } from "../src/lib/types.js";

function makeRelease(overrides: Partial<NormalizedRelease> = {}): NormalizedRelease {
  return {
    releaseId: "qwen3-5-2b",
    name: "Qwen3.5 2B",
    company: "Qwen",
    companySlug: "qwen",
    family: "Qwen",
    type: "llm",
    baseModel: "https://huggingface.co/Qwen/Qwen3.5-2B",
    variants: {},
    filePath: "cores/qwen/qwen3-5-2b.yml",
    coreCount: 0,
    ...overrides,
  };
}

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:local-inference-lab/dots.mocr-flare:gb202:",
    repoKey: "huggingface:local-inference-lab/dots.mocr-flare",
    releaseId: "dots-mocr",
    releaseName: "dots.mocr",
    company: "dots.studio",
    companySlug: "dots-studio",
    family: "dots.mocr",
    type: "ocr",
    baseModel: "https://huggingface.co/dots-studio/dots.mocr",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/local-inference-lab/dots.mocr-FLARE/tree/gb202",
    host: "huggingface",
    publisher: "local-inference-lab",
    repo: "dots.mocr-FLARE",
    repoFullName: "local-inference-lab/dots.mocr-FLARE",
    explicitRefPath: "gb202",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090", "RTX Pro 6000"],
    build: null,
    tp: [1],
    added: "2026-12-20",
    quant: { method: "bf16" },
    techniques: [],
    notes: null,
    searchText: "dots.mocr ocr gb202",
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function textResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain" },
  });
}

describe("trusted publishers validation and helpers", () => {
  it("validates the real data/trusted-publishers.json file and rejects missing/malformed configs", () => {
    expect(validateTrustedPublishersFile(path.resolve("data/trusted-publishers.json"))).toEqual([]);
    expect(validateTrustedPublishersFile(path.resolve("data/does-not-exist.json"))).toHaveLength(1);
    expect(
      validateTrustedPublishersFile(path.resolve("data/does-not-exist.json"), {
        allowMissing: true,
      }),
    ).toEqual([]);

    expect(
      validateTrustedPublishersConfig({
        publishers: [
          { id: "local-inference-lab", note: "LIL" },
          { id: "JMNI-Labs" },
        ],
        ignoreRepos: ["local-inference-lab/Qwen4-35B-A3B"],
        ignoreBranches: ["gb10-default", "kyonjova/DeepSeek-V4.1-Flash-1214-FLARE@gb10-1214"],
      }),
    ).toEqual([]);

    const bad = validateTrustedPublishersConfig({
      publishers: [
        { id: "local-inference-lab" },
        { id: "LOCAL-INFERENCE-LAB", extra: true },
        { id: "bad/slash" },
      ],
      ignoreRepos: ["not-a-repo"],
      ignoreBranches: ["bad-scoped@branch", "owner/repo@"],
      unknownField: 123,
    });
    expect(bad.some((i) => i.field === "unknownField")).toBe(true);
    expect(bad.some((i) => i.field === "publishers[1].id")).toBe(true);
    expect(bad.some((i) => i.field === "publishers[1].extra")).toBe(true);
    expect(bad.some((i) => i.field === "publishers[2].id")).toBe(true);
    expect(bad.some((i) => i.field === "ignoreRepos[0]")).toBe(true);
    expect(bad.some((i) => i.field === "ignoreBranches[0]")).toBe(true);
    expect(bad.some((i) => i.field === "ignoreBranches[1]")).toBe(true);
  });

  it("extracts hardware IDs (including 2xGB10), TP sizes, and handles global vs repo-scoped branch ignores", () => {
    expect(extractHardwareFromName("gb10-tp3-cluster")).toBe("gb10");
    expect(extractHardwareFromName("deployments/gb202-tp4/")).toBe("gb202");
    expect(extractHardwareFromName("ga10b")).toBe("ga10b");
    expect(extractHardwareFromName("ad102-tp1")).toBe("ad102");
    expect(extractHardwareFromName("deployments/ga100-tp2/")).toBe("ga100");
    expect(extractHardwareFromName("Model-FLARE-2xGA102")).toBe("ga102");
    expect(extractHardwareFromName("DeepSeek-V4.1-Flash-1214-EXL3-Flare-2xGB10")).toBe("gb10");
    expect(extractHardwareFromName("text-only")).toBeNull();

    expect(extractTpFromName("gb10-tp3-cluster")).toBe(3);
    expect(extractTpFromName("gb202-tp16")).toBe(16);
    expect(extractTpFromName("gb10")).toBeNull();

    const ignores = ["main", "gb10-default", "owner/repo-a@archive", "owner/repo-a@main"];
    // Global `main` never suppresses default-branch inspection, but repo-scoped `owner/repo-a@main` works
    expect(isBranchIgnored("owner/repo-b", "main", ignores)).toBe(false);
    expect(isBranchIgnored("owner/repo-a", "MAIN", ignores)).toBe(true);
    expect(isBranchIgnored("owner/repo-a", "archive", ignores)).toBe(true);
    expect(isBranchIgnored("owner/repo-b", "archive", ignores)).toBe(false);
  });

  it("identifies candidate Flare repos and filters private, gated, non-Flare, and steering-sidecar repos", () => {
    expect(isCandidateFlareRepo({ id: "local-inference-lab/Qwen3.5-2B-FLARE" })).toBe(true);
    expect(isCandidateFlareRepo({ id: "pub/model", library_name: "flare" })).toBe(true);
    expect(isCandidateFlareRepo({ id: "pub/model", tags: ["hyperflare"] })).toBe(true);
    expect(isCandidateFlareRepo({ id: "local-inference-lab/Qwen4-35B-A3B", tags: ["nvfp4"] })).toBe(false);
    expect(isCandidateFlareRepo({ id: "pub/model-FLARE", private: true })).toBe(false);
    expect(isCandidateFlareRepo({ id: "pub/model-FLARE", gated: "manual" })).toBe(false);
    expect(
      isCandidateFlareRepo({
        id: "jcartu/WARMIND-1214-Steering-Sidecar",
        library_name: "flare",
      }),
    ).toBe(false);
  });

  it("parses README YAML frontmatter and matches canonical and variant base_model entries", () => {
    const md = [
      "---",
      "base_model:",
      "  - Qwen/Qwen-Image-2.1-Turbo",
      "  - other/sidecar",
      "license: apache-2.0",
      "tags:",
      "  - flare",
      "---",
      "# Title",
    ].join("\n");

    const fm = parseReadmeFrontmatter(md);
    expect(fm.baseModels).toEqual(["Qwen/Qwen-Image-2.1-Turbo", "other/sidecar"]);
    expect(fm.license).toBe("apache-2.0");

    const matched = matchReleaseByBaseModels(fm.baseModels, [
      makeRelease({
        releaseId: "qwen-image-2-1",
        name: "Qwen Image 2.1",
        type: "diffusion",
        baseModel: "https://huggingface.co/Qwen/Qwen-Image-2.1",
        variants: {
          turbo: {
            name: "Qwen Image 2.1 Turbo",
            base_model: "https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo",
          },
        },
        filePath: "cores/qwen/qwen-image-2-1.yml",
      }),
    ]);
    expect(matched?.releaseId).toBe("qwen-image-2-1");
    expect(matched?.filePath).toBe("cores/qwen/qwen-image-2-1.yml");
  });
});

describe("runDiscovery", () => {
  it("discovers new trusted-publisher Flare repos and detects hardware, TP, hardware-prefixed build branches, and recent updates", async () => {
    const catalogue: CatalogueData = {
      generatedAt: "2026-12-22T00:00:00Z",
      hubRefreshedAt: null,
      releases: [
        makeRelease(),
        makeRelease({
          releaseId: "dots-mocr",
          name: "dots.mocr",
          company: "dots.studio",
          companySlug: "dots-studio",
          family: "dots.mocr",
          type: "ocr",
          baseModel: "https://huggingface.co/dots-studio/dots.mocr",
          filePath: "cores/dots-studio/dots-mocr.yml",
          coreCount: 1,
        }),
        makeRelease({
          releaseId: "deepseek-v4-1-flash-1214",
          name: "DeepSeek V4.1 Flash 1214",
          company: "DeepSeek",
          companySlug: "deepseek",
          family: "DeepSeek",
          type: "llm",
          baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
          filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
          coreCount: 1,
        }),
      ],
      cores: [
        // Existing OCR repo only has gb202 catalogued; mock exposes gb10 + c2 + gb202-nvfp4 build branch
        makeCore(),
        // Case-variant duplicate entry on same repo must group together (no duplicate scan / mutual drift)
        makeCore({
          id: "huggingface:local-inference-lab/dots.mocr-flare:gb202:alt",
          repoFullName: "local-inference-lab/dots.mocr-flare",
          explicitRefPath: "builds/alt",
          build: "alt",
        }),
        // Existing DeepSeek repo only has tp=[4]; mock exposes tp3 + tp4 + ignored dated branch
        makeCore({
          id: "huggingface:kyonjova/deepseek-v4.1-flash-1214-flare:gb10:",
          repoKey: "huggingface:kyonjova/deepseek-v4.1-flash-1214-flare",
          releaseId: "deepseek-v4-1-flash-1214",
          releaseName: "DeepSeek V4.1 Flash 1214",
          company: "DeepSeek",
          companySlug: "deepseek",
          family: "DeepSeek",
          type: "llm",
          url: "https://huggingface.co/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE",
          publisher: "kyonjova",
          repo: "DeepSeek-V4.1-Flash-1214-FLARE",
          repoFullName: "kyonjova/DeepSeek-V4.1-Flash-1214-FLARE",
          explicitRefPath: null,
          hardware: "gb10",
          hardwareDisplay: "GB10",
          architecture: "SM121",
          tp: [4],
          added: "2026-12-17",
        }),
      ],
    };

    const config: TrustedPublishersConfig = {
      publishers: [{ id: "local-inference-lab" }],
      ignoreRepos: ["local-inference-lab/Ignored-FLARE"],
      ignoreBranches: ["gb10-1214"],
    };

    let retriedOnce = false;
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);

      // Author listing for local-inference-lab (tests 429 retry + Check 1→2 metadata cache)
      if (url.includes("/api/models?author=local-inference-lab")) {
        if (!retriedOnce) {
          retriedOnce = true;
          return new Response("rate limited", {
            status: 429,
            headers: { ratelimit: '"api";r=0;t=0' },
          });
        }
        return jsonResponse([
          {
            id: "local-inference-lab/Qwen3.5-2B-FLARE",
            library_name: "flare",
            lastModified: "2026-12-22T10:00:00Z",
            downloads: 42,
            likes: 5,
          },
          {
            id: "local-inference-lab/Ignored-FLARE",
            library_name: "flare",
          },
          {
            id: "local-inference-lab/Not-Compiled-FLARE-Notes",
            tags: ["flare"],
          },
          {
            id: "local-inference-lab/dots.mocr-FLARE",
            library_name: "flare",
            lastModified: "2026-12-21T21:17:37Z",
            gated: false,
          },
        ]);
      }

      // New repo: Qwen3.5-2B-FLARE (branches returned alphabetically, main README must be read first)
      if (url.endsWith("/api/models/local-inference-lab/Qwen3.5-2B-FLARE/refs")) {
        return jsonResponse({ branches: [{ name: "gb202" }, { name: "main" }] });
      }
      if (url.endsWith("/api/models/local-inference-lab/Qwen3.5-2B-FLARE/tree/main")) {
        return jsonResponse([
          { path: "README.md", type: "file" },
          { path: "publisher.json", type: "file" },
        ]);
      }
      if (url.endsWith("/api/models/local-inference-lab/Qwen3.5-2B-FLARE/tree/gb202")) {
        return jsonResponse([
          { path: "deployments", type: "directory" },
          { path: "weights", type: "directory" },
          { path: "README.md", type: "file" },
        ]);
      }
      if (url.endsWith("/api/models/local-inference-lab/Qwen3.5-2B-FLARE/tree/gb202/deployments")) {
        return jsonResponse([{ path: "deployments/gb202-tp1", type: "directory" }]);
      }
      if (url.endsWith("/local-inference-lab/Qwen3.5-2B-FLARE/raw/main/README.md")) {
        return textResponse("---\nbase_model: Qwen/Qwen3.5-2B\n---\n# Qwen3.5 2B");
      }
      if (url.endsWith("/local-inference-lab/Qwen3.5-2B-FLARE/raw/gb202/README.md")) {
        return textResponse("# Branch README without frontmatter");
      }

      // Non-compiled false-positive repo
      if (url.endsWith("/api/models/local-inference-lab/Not-Compiled-FLARE-Notes/refs")) {
        return jsonResponse({ branches: [{ name: "main" }] });
      }
      if (url.endsWith("/api/models/local-inference-lab/Not-Compiled-FLARE-Notes/tree/main")) {
        return jsonResponse([{ path: "README.md", type: "file" }]);
      }

      // Drift repo 1: dots.mocr-FLARE (gains gb10 + c2 + gb202-nvfp4; slash branch builds/alt is already catalogued)
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/refs")) {
        return jsonResponse({
          branches: [
            { name: "main" },
            { name: "gb202" },
            { name: "builds/alt" },
            { name: "gb10" },
            { name: "c2" },
            { name: "gb202-nvfp4" },
          ],
        });
      }
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/main")) {
        return jsonResponse([{ path: "README.md", type: "file" }]);
      }
      if (
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb202") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/builds%2Falt") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb10") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/c2") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb202-nvfp4")
      ) {
        return jsonResponse([
          { path: "deployments", type: "directory" },
          { path: "weights", type: "directory" },
        ]);
      }
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb10/deployments")) {
        return jsonResponse([{ path: "deployments/gb10-tp1", type: "directory" }]);
      }
      if (
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb202/deployments") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/builds%2Falt/deployments") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/c2/deployments") ||
        url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb202-nvfp4/deployments")
      ) {
        return jsonResponse([{ path: "deployments/gb202-tp1", type: "directory" }]);
      }

      // Drift repo 2: kyonjova/DeepSeek-V4.1-Flash-1214-FLARE (gains tp3 + has ignored gb10-1214)
      if (url.endsWith("/api/models/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE")) {
        return jsonResponse({ lastModified: "2026-12-21T03:53:54Z", gated: false });
      }
      if (url.endsWith("/api/models/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE/refs")) {
        return jsonResponse({
          branches: [{ name: "main" }, { name: "gb10" }, { name: "gb10-1214" }],
        });
      }
      if (url.endsWith("/api/models/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE/tree/main")) {
        return jsonResponse([{ path: "README.md", type: "file" }]);
      }
      if (url.endsWith("/api/models/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10")) {
        return jsonResponse([
          { path: "deployments", type: "directory" },
          { path: "weights", type: "directory" },
        ]);
      }
      if (url.endsWith("/api/models/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10/deployments")) {
        return jsonResponse([
          { path: "deployments/gb10-tp3-cluster", type: "directory" },
          { path: "deployments/gb10-tp4-cluster", type: "directory" },
        ]);
      }

      return new Response("not found", { status: 404 });
    };

    const report = await runDiscovery(catalogue, config, {
      mode: "all",
      modifiedWithinDays: 7,
      fetchImpl: mockFetch,
      retryDelayMs: 0,
      now: new Date("2026-12-22T12:00:00Z"),
    });

    expect(report.errors).toEqual([]);
    expect(report.hasActionableFindings).toBe(true);
    expect(report.publishersChecked).toBe(1);
    // Deduplicated case-insensitively to 2 repos (not 3)
    expect(report.cataloguedReposChecked).toBe(2);

    // Check 1: Qwen3.5-2B-FLARE matched via main README frontmatter
    expect(report.newRepos).toHaveLength(1);
    expect(report.newRepos[0]).toMatchObject({
      repoFullName: "local-inference-lab/Qwen3.5-2B-FLARE",
      matchedReleaseId: "qwen3-5-2b",
      matchedReleasePath: "cores/qwen/qwen3-5-2b.yml",
      detectedHardware: ["gb202"],
      detectedTps: [1],
    });

    // Check 2: new_hardware (gb10), new_build_branch (c2 & gb202-nvfp4, NOT builds/alt), new_tp (TP3)
    expect(report.driftFindings).toHaveLength(4);
    expect(report.driftFindings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "new_hardware",
          repoFullName: "local-inference-lab/dots.mocr-FLARE",
          branch: "gb10",
          hardware: "gb10",
        }),
        expect.objectContaining({
          kind: "new_build_branch",
          repoFullName: "local-inference-lab/dots.mocr-FLARE",
          branch: "c2",
        }),
        expect.objectContaining({
          kind: "new_build_branch",
          repoFullName: "local-inference-lab/dots.mocr-FLARE",
          branch: "gb202-nvfp4",
        }),
        expect.objectContaining({
          kind: "new_tp",
          repoFullName: "kyonjova/DeepSeek-V4.1-Flash-1214-FLARE",
          hardware: "gb10",
          newTps: [3],
        }),
      ]),
    );

    const md = formatDiscoveryMarkdown(report);
    expect(md).toContain("## 1. New Cores from Trusted Publishers (1)");
    expect(md).toContain("cores/qwen/qwen3-5-2b.yml");
    expect(md).toContain("## 2. Structural Updates on Existing Cores (4)");
    // Section 2 renders proper inline backtick code spans (not single quotes)
    expect(md).toContain("New `gb10` branch `gb10` (TP1) not yet listed in `cores/dots-studio/dots-mocr.yml`");
    expect(md).toContain("3. Recently Modified Catalogued Repos — last 7 days (2)");
  });

  it("records transient /tree/ 5xx/429 errors in report.errors instead of swallowing them", async () => {
    const catalogue: CatalogueData = {
      generatedAt: "2026-12-22T00:00:00Z",
      hubRefreshedAt: null,
      releases: [makeRelease()],
      cores: [makeCore()],
    };
    const config: TrustedPublishersConfig = {
      publishers: [{ id: "local-inference-lab" }],
      ignoreRepos: [],
      ignoreBranches: [],
    };
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE")) {
        return jsonResponse({ lastModified: "2026-12-21T00:00:00Z", gated: false });
      }
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/refs")) {
        return jsonResponse({ branches: [{ name: "gb202" }] });
      }
      if (url.endsWith("/api/models/local-inference-lab/dots.mocr-FLARE/tree/gb202")) {
        return new Response("server error", { status: 503 });
      }
      return new Response("not found", { status: 404 });
    };

    const report = await runDiscovery(catalogue, config, {
      mode: "drift",
      fetchImpl: mockFetch,
      retryDelayMs: 0,
    });
    expect(report.errors).toHaveLength(1);
    expect(report.errors[0]?.message).toContain("503");

    const md = formatDiscoveryMarkdown(report);
    expect(md).toContain("_Skipped (mode: `drift`)._");
  });

  it("escapes GFM pipes, backslash-pipe breakouts, parenthesized branch URLs, mentions, refs, and caps body length under 65,536 chars", () => {
    // Pipe escaping must produce single `\|` (not `\\|` which splits GFM cells)
    expect(escapeMarkdownCell("a | b")).toBe("a \\| b");
    expect(escapeMarkdownCell("a\\|b")).toBe("a\\\\\\|b");

    const escaped = escapeMarkdownCell("hello @admin #42 GH-99 | <script> `code` https://evil.test [link](x)\nline2");
    expect(escaped).toContain("@\u200Badmin");
    expect(escaped).toContain("#\u200B42");
    expect(escaped).toContain("GH-\u200B99");
    expect(escaped).toContain(":\u200B//");
    expect(escaped).toContain("&lt;script&gt;");
    expect(escaped).not.toContain("\n");

    // Inline code cell escaping replaces `|` with fullwidth `｜` and strips tags/mentions
    const codeEscaped = escapeMarkdownCode("x\\|[Phish](https://evil.test) </details> @owner #7");
    expect(codeEscaped).not.toContain("|");
    expect(codeEscaped).not.toContain("</details>");
    expect(codeEscaped).toContain("@\u200Bowner");
    expect(codeEscaped).toContain("#\u200B7");

    // Parenthesized branch names are percent-encoded so they cannot break out of `[text](url)`
    const encodedBranch = encodeBranchForUrl("feat)__SPOOF__(");
    expect(encodedBranch).not.toContain("(");
    expect(encodedBranch).not.toContain(")");
    expect(encodedBranch).toContain("%28");
    expect(encodedBranch).toContain("%29");

    // Oversized reports are truncated safely below GitHub's 65,536-char issue limit
    const hugeReport: DiscoveryReport = {
      generatedAt: "2026-12-22T12:00:00Z",
      mode: "all",
      modifiedWithinDays: 7,
      publishersChecked: 6,
      cataloguedReposChecked: 70,
      newRepos: Array.from({ length: 400 }, (_, i) => ({
        publisher: "local-inference-lab",
        repoFullName: `local-inference-lab/Model-${i}-FLARE`,
        url: `https://huggingface.co/local-inference-lab/Model-${i}-FLARE`,
        lastModified: "2026-12-22T00:00:00Z",
        downloads: 10,
        likes: 1,
        baseModels: [`org/Base-Model-${i}-${"x".repeat(120)}`],
        matchedReleaseId: null,
        matchedReleasePath: null,
        branches: [],
        detectedHardware: ["gb202"],
        detectedTps: [1],
      })),
      driftFindings: [],
      recentlyModified: [],
      errors: [],
      hasActionableFindings: true,
    };
    const hugeMd = formatDiscoveryMarkdown(hugeReport);
    expect(hugeMd.length).toBeLessThan(65_536);
    expect(hugeMd).toContain("omitted to stay within GitHub's issue size limit");
  });

  it("parses discover CLI arguments cleanly and rejects missing/malformed options", () => {
    expect(
      parseDiscoverArgs(["--only", "drift", "--modified-days", "14", "--format", "json"]),
    ).toMatchObject({
      mode: "drift",
      modifiedDays: 14,
      format: "json",
      help: false,
    });
    expect(parseDiscoverArgs(["--help"]).help).toBe(true);

    expect(() => parseDiscoverArgs(["--only"])).toThrow(/Missing value/);
    expect(() => parseDiscoverArgs(["--out", "--format", "json"])).toThrow(/Missing value/);
    expect(() => parseDiscoverArgs(["--only", "bogus"])).toThrow(/Invalid --only/);
    expect(() => parseDiscoverArgs(["--modified-days", "0"])).toThrow(/Invalid --modified-days/);
    expect(() => parseDiscoverArgs(["--modified-days", "0x10"])).toThrow(/Invalid --modified-days/);
  });
});
