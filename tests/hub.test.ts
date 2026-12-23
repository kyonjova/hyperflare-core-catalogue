import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  extractHubBaseModelMetadata,
  extractHubCapabilities,
  extractHubLicense,
  fetchAllHubMetadata,
  fetchBaseModelMetadata,
  fetchLiveFallbackFile,
  fetchLiveFallbackMetadata,
  matchesAnyRef,
  type FetchLike,
} from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type {
  HubBaseModelMetadata,
  HubMetadataFile,
  HubRepoMetadata,
  NormalizedCore,
  NormalizedRelease,
} from "../src/lib/types.js";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeCore(overrides: Partial<NormalizedCore> = {}): NormalizedCore {
  return {
    id: "huggingface:org/model:gb10:",
    repoKey: "huggingface:org/model",
    releaseId: "model",
    releaseName: "Model",
    company: "Org",
    companySlug: "org",
    family: "Model",
    type: "llm",
    baseModel: "https://huggingface.co/org/base",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/org/model",
    host: "huggingface",
    publisher: "org",
    repo: "model",
    repoFullName: "org/model",
    explicitRefPath: null,
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark"],
    build: null,
    tp: [1],
    added: "2026-12-20",
    quant: { method: "fp8" },
    techniques: [],
    notes: null,
    searchText: "model",
    ...overrides,
  };
}

describe("matchesAnyRef", () => {
  it("matches exact branches, file paths under a branch, and slashed branch names", () => {
    const refs = ["main", "gb10", "releases/gb202"];
    expect(matchesAnyRef("gb10", refs)).toBe(true);
    expect(matchesAnyRef("gb10/README.md", refs)).toBe(true);
    expect(matchesAnyRef("releases/gb202", refs)).toBe(true);
    expect(matchesAnyRef("releases/gb202/README.md", refs)).toBe(true);
    expect(matchesAnyRef("gb10-tp2", refs)).toBe(false);
    expect(matchesAnyRef("gb300", refs)).toBe(false);
  });
});

describe("fetchAllHubMetadata", () => {
  it("fetches repo metadata once per unique repo and only queries /refs when an explicit ref exists", async () => {
    const calls: string[] = [];
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://huggingface.co/api/models/org/model") {
        return jsonResponse({
          downloads: 420,
          likes: 15,
          lastModified: "2026-12-19T12:00:00.000Z",
          gated: false,
        });
      }
      if (url === "https://huggingface.co/api/models/org/model/refs") {
        return jsonResponse({
          branches: [{ name: "main" }, { name: "gb10" }],
          tags: [{ name: "v1" }],
        });
      }
      return new Response("not found", { status: 404 });
    };

    const cores = [
      makeCore({ id: "1", explicitRefPath: "gb10/README.md" }),
      makeCore({ id: "2", hardware: "gb202", explicitRefPath: "gb202" }),
    ];

    const result = await fetchAllHubMetadata(cores, {
      fetchImpl: fakeFetch,
      now: "2026-12-20T00:00:00.000Z",
    });

    expect(calls).toEqual([
      "https://huggingface.co/api/models/org/model",
      "https://huggingface.co/api/models/org/model/refs",
    ]);
    expect(result.repos["huggingface:org/model"]).toEqual({
      downloads: 420,
      likes: 15,
      lastModified: "2026-12-19T12:00:00.000Z",
      gated: false,
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00.000Z",
      refs: ["main", "gb10", "v1"],
    });
  });

  it("classifies 404 as missing, 401/403 as restricted, and gated strings as restricted with stats", async () => {
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/org/gone")) return new Response("missing", { status: 404 });
      if (url.endsWith("/org/private")) return new Response("unauth", { status: 401 });
      if (url.endsWith("/org/gated")) {
        return jsonResponse({
          downloads: 99,
          likes: 7,
          lastModified: "2026-12-18T00:00:00Z",
          gated: "manual",
        });
      }
      return new Response("unexpected", { status: 500 });
    };

    const cores = [
      makeCore({ id: "1", repoKey: "huggingface:org/gone", repo: "gone", repoFullName: "org/gone" }),
      makeCore({
        id: "2",
        repoKey: "huggingface:org/private",
        repo: "private",
        repoFullName: "org/private",
      }),
      makeCore({
        id: "3",
        repoKey: "huggingface:org/gated",
        repo: "gated",
        repoFullName: "org/gated",
      }),
    ];

    const result = await fetchAllHubMetadata(cores, {
      fetchImpl: fakeFetch,
      now: "2026-12-20T00:00:00.000Z",
    });

    expect(result.repos["huggingface:org/gone"]?.health).toBe("missing");
    expect(result.repos["huggingface:org/private"]?.health).toBe("restricted");
    expect(result.repos["huggingface:org/gated"]).toMatchObject({
      health: "restricted",
      gated: true,
      downloads: 99,
      likes: 7,
      errorCount: 0,
    });
  });

  it("preserves fallback metadata and increments errorCount on 5xx/network errors, resetting on recovery", async () => {
    const previous: Record<string, HubRepoMetadata> = {
      "huggingface:org/flaky": {
        downloads: 300,
        likes: 10,
        lastModified: "2026-12-15T00:00:00Z",
        gated: false,
        health: "ok",
        errorCount: 1,
        checkedAt: "2026-12-19T00:00:00Z",
        refs: ["main", "gb10"],
      },
    };

    const failingFetch: FetchLike = async () => new Response("server error", { status: 503 });
    const core = makeCore({
      repoKey: "huggingface:org/flaky",
      repo: "flaky",
      repoFullName: "org/flaky",
      explicitRefPath: "gb10",
    });

    const failed = await fetchAllHubMetadata([core], {
      fetchImpl: failingFetch,
      fallbackRepos: previous,
      now: "2026-12-20T00:00:00Z",
    });

    expect(failed.repos["huggingface:org/flaky"]).toEqual({
      downloads: 300,
      likes: 10,
      lastModified: "2026-12-15T00:00:00Z",
      gated: false,
      health: "error",
      errorCount: 2,
      checkedAt: "2026-12-20T00:00:00Z",
      refs: ["main", "gb10"],
    });

    const recoveringFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith("/refs"))
        return jsonResponse({ branches: [{ name: "main" }, { name: "gb10" }] });
      return jsonResponse({
        downloads: 350,
        likes: 12,
        lastModified: "2026-12-20T00:00:00Z",
        gated: false,
      });
    };

    const recovered = await fetchAllHubMetadata([core], {
      fetchImpl: recoveringFetch,
      fallbackRepos: failed.repos,
      now: "2026-12-21T00:00:00Z",
    });

    expect(recovered.repos["huggingface:org/flaky"]).toMatchObject({
      downloads: 350,
      health: "ok",
      errorCount: 0,
    });
  });

  it("handles missing or unreachable live fallback JSON gracefully", async () => {
    const missingFetch: FetchLike = async () => new Response("not found", { status: 404 });
    expect(
      await fetchLiveFallbackMetadata("https://example.com/hub-metadata.json", missingFetch),
    ).toEqual({});

    const validFile: HubMetadataFile = {
      refreshedAt: "2026-12-19T00:00:00Z",
      repos: {
        "huggingface:a/b": { health: "ok", errorCount: 0, checkedAt: "2026-12-19T00:00:00Z" },
      },
    };
    const okFetch: FetchLike = async () => jsonResponse(validFile);
    expect(
      await fetchLiveFallbackMetadata("https://example.com/hub-metadata.json", okFetch),
    ).toEqual(validFile.repos);
  });
});

describe("loadCatalogue per-branch health resolution", () => {
  it("marks only the entry whose referenced branch is absent from hub.refs as missing", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-branch-health-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "org"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "org", "test-model.yml"),
        `name: Test Model
company: Org
family: Test
type: llm
base_model: https://huggingface.co/org/base
cores:
  - url: https://huggingface.co/org/repo/tree/gb10
    hardware: gb10
    tp: [1]
    added: 2026-12-20
    quant:
      method: fp8
  - url: https://huggingface.co/org/repo/tree/gb202
    hardware: gb202
    tp: [1]
    added: 2026-12-20
    quant:
      method: fp8
`,
      );

      const hubMap: Record<string, HubRepoMetadata> = {
        "huggingface:org/repo": {
          downloads: 100,
          likes: 5,
          lastModified: "2026-12-20T00:00:00Z",
          gated: false,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-20T00:00:00Z",
          refs: ["main", "gb10"],
        },
      };

      const { catalogue, issues } = loadCatalogue(tmpDir, hubMap, "2026-12-20T00:00:00Z");
      expect(issues).toEqual([]);
      const gb10 = catalogue.cores.find((c) => c.hardware === "gb10");
      const gb202 = catalogue.cores.find((c) => c.hardware === "gb202");
      expect(gb10?.hub?.health).toBe("ok");
      expect(gb202?.hub?.health).toBe("missing");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("extractHubLicense and extractHubCapabilities", () => {
  it("extracts and canonicalizes SPDX, custom license_name, and tag fallback licenses", () => {
    expect(extractHubLicense({ cardData: { license: "apache-2.0" } })).toBe("apache-2.0");
    expect(extractHubLicense({ cardData: { license: "other", license_name: "apache-license-2.0" } })).toBe(
      "apache-2.0",
    );
    expect(
      extractHubLicense({
        cardData: { license: "other", license_name: "NVIDIA Open Model, Agreement" },
      }),
    ).toBe("nvidia-open-model-agreement");
    expect(extractHubLicense({ tags: ["flare", "license:mit"] })).toBe("mit");
    expect(extractHubLicense({ cardData: { license: "other" }, tags: ["license:other"] })).toBeUndefined();
  });

  it("extracts vision and speculative capabilities from pipeline_tag and HF tags", () => {
    expect(
      extractHubCapabilities({
        pipeline_tag: "image-text-to-text",
        tags: ["flare", "dflash-2"],
      }),
    ).toEqual({
      pipelineTag: "image-text-to-text",
      vision: true,
      speculative: true,
    });

    expect(
      extractHubCapabilities({
        pipeline_tag: "text-generation",
        tags: ["flare", "mtp"],
      }),
    ).toEqual({
      pipelineTag: "text-generation",
      speculative: true,
    });
  });
});

describe("ModelScope metadata fetching", () => {
  it("fetches downloads, likes, timestamp, license, and capabilities from ModelScope API", async () => {
    const calls: string[] = [];
    const fakeFetch: FetchLike = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://modelscope.cn/api/v1/models/Qwen/Qwen3-FLARE") {
        return jsonResponse({
          Code: 200,
          Data: {
            Downloads: 1234,
            Stars: 88,
            LastUpdatedTime: 1797724800,
            License: "Apache License 2.0",
            Tags: ["vision", "mtp"],
          },
        });
      }
      if (url === "https://modelscope.cn/api/v1/models/Qwen/Qwen3-FLARE/revisions") {
        return jsonResponse({
          Code: 200,
          Data: {
            RevisionMap: {
              Branches: [{ RevisionName: "master" }, { RevisionName: "gb202" }],
              Tags: [{ RevisionName: "v1.0" }],
            },
          },
        });
      }
      if (url === "https://modelscope.cn/api/v1/models/Qwen/Missing-Core") {
        return jsonResponse({ Code: 10010203001, Message: "模型不存在" });
      }
      if (url === "https://modelscope.cn/api/v1/models/Qwen/Private-Core") {
        return new Response("forbidden", { status: 403 });
      }
      return new Response("error", { status: 502 });
    };

    const cores = [
      makeCore({
        id: "ms1",
        host: "modelscope",
        repoKey: "modelscope:qwen/qwen3-flare",
        publisher: "Qwen",
        repo: "Qwen3-FLARE",
        repoFullName: "Qwen/Qwen3-FLARE",
        explicitRefPath: "gb202",
        url: "https://modelscope.cn/models/Qwen/Qwen3-FLARE/tree/gb202",
      }),
      makeCore({
        id: "ms2",
        host: "modelscope",
        repoKey: "modelscope:qwen/missing-core",
        publisher: "Qwen",
        repo: "Missing-Core",
        repoFullName: "Qwen/Missing-Core",
        url: "https://modelscope.cn/models/Qwen/Missing-Core",
      }),
      makeCore({
        id: "ms3",
        host: "modelscope",
        repoKey: "modelscope:qwen/private-core",
        publisher: "Qwen",
        repo: "Private-Core",
        repoFullName: "Qwen/Private-Core",
        url: "https://modelscope.cn/models/Qwen/Private-Core",
      }),
    ];

    const result = await fetchAllHubMetadata(cores, {
      fetchImpl: fakeFetch,
      now: "2026-12-23T00:00:00.000Z",
    });

    expect(calls).toContain("https://modelscope.cn/api/v1/models/Qwen/Qwen3-FLARE");
    expect(calls).toContain("https://modelscope.cn/api/v1/models/Qwen/Qwen3-FLARE/revisions");
    expect(result.repos["modelscope:qwen/qwen3-flare"]).toEqual({
      downloads: 1234,
      likes: 88,
      lastModified: new Date(1797724800 * 1000).toISOString(),
      license: "apache-2.0",
      vision: true,
      speculative: true,
      gated: false,
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-23T00:00:00.000Z",
      refs: ["master", "gb202", "v1.0"],
    });
    expect(result.repos["modelscope:qwen/missing-core"]?.health).toBe("missing");
    expect(result.repos["modelscope:qwen/private-core"]?.health).toBe("restricted");
  });

  it("resolves per-ref manifest & package size metadata cleanly onto multi-branch cores", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-byref-merge-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "org"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "org", "multi.yml"),
        `name: Multi Branch
company: Org
family: Multi
type: llm
base_model: https://huggingface.co/org/base
cores:
  - url: https://huggingface.co/org/repo/tree/gb10
    hardware: gb10
    tp: [2]
    added: 2026-12-23
    quant:
      method: mxfp4
  - url: https://huggingface.co/org/repo/tree/gb202
    hardware: gb202
    tp: [3]
    added: 2026-12-23
    quant:
      method: mxfp4
`,
      );

      const GiB = 1024 ** 3;
      const hubMap: Record<string, HubRepoMetadata> = {
        "huggingface:org/repo": {
          downloads: 50,
          likes: 5,
          health: "ok",
          errorCount: 0,
          checkedAt: "2026-12-23T00:00:00Z",
          refs: ["main", "gb10", "gb202"],
          byRef: {
            gb10: {
              packageBytes: 200 * GiB,
              staticVramBytes: 100 * GiB,
              hasDevicePool: false,
            },
            gb202: {
              packageBytes: 300 * GiB,
              staticVramBytes: 85 * GiB,
              hasDevicePool: true,
              vision: true,
            },
          },
        },
      };

      const { catalogue, issues } = loadCatalogue(tmpDir, hubMap, "2026-12-23T00:00:00Z");
      expect(issues).toEqual([]);
      const gb10 = catalogue.cores.find((c) => c.hardware === "gb10");
      const gb202 = catalogue.cores.find((c) => c.hardware === "gb202");
      expect(gb10?.hub?.packageBytes).toBe(200 * GiB);
      expect(gb10?.hub?.staticVramBytes).toBe(100 * GiB);
      expect(gb10?.hub?.hasDevicePool).toBe(false);
      expect(gb202?.hub?.packageBytes).toBe(300 * GiB);
      expect(gb202?.hub?.staticVramBytes).toBe(85 * GiB);
      expect(gb202?.hub?.hasDevicePool).toBe(true);
      expect(gb202?.hub?.vision).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("extracts and merges upstream parent base-model metadata (params, dtype, license, arxivId)", async () => {
    const extracted = extractHubBaseModelMetadata(
      {
        downloads: 2_199_321,
        likes: 536,
        createdAt: "2026-02-28T23:56:16.000Z",
        lastModified: "2026-03-02T11:26:29.000Z",
        pipeline_tag: "image-text-to-text",
        tags: ["transformers", "arxiv:2602.12345", "arxiv:bad/id"],
        safetensors: {
          total: 2_274_069_824,
          parameters: { F32: 2592, BF16: 2_274_067_232 },
        },
        config: {
          model_type: "qwen3_5",
          architectures: ["Qwen3_5ForConditionalGeneration"],
        },
        cardData: { license: "apache-2.0" },
        gated: false,
      },
      "2026-12-23T00:00:00.000Z",
    );

    expect(extracted).toEqual({
      downloads: 2_199_321,
      likes: 536,
      createdAt: "2026-02-28T23:56:16.000Z",
      lastModified: "2026-03-02T11:26:29.000Z",
      license: "apache-2.0",
      pipelineTag: "image-text-to-text",
      parameterCount: 2_274_069_824,
      nativeDtype: "BF16",
      modelType: "qwen3_5",
      architectureClass: "Qwen3_5ForConditionalGeneration",
      arxivId: "2602.12345",
      gated: false,
      checkedAt: "2026-12-23T00:00:00.000Z",
    });

    const release: NormalizedRelease = {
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
    };

    const fakeFetch: FetchLike = async (input) => {
      if (String(input) === "https://huggingface.co/api/models/Qwen/Qwen3.5-2B") {
        return jsonResponse({
          downloads: 500_000,
          likes: 200,
          pipeline_tag: "image-text-to-text",
          safetensors: { total: 2_274_069_824, parameters: { BF16: 2_274_069_824 } },
          cardData: { license: "apache-2.0" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const hubFile = await fetchAllHubMetadata([], {
      releases: [release],
      fetchImpl: fakeFetch,
      now: "2026-12-23T00:00:00.000Z",
    });
    expect(hubFile.baseModels?.["huggingface:qwen/qwen3.5-2b"]?.parameterCount).toBe(2_274_069_824);

    // Fallback file loader returns both repos and baseModels
    const fb = await fetchLiveFallbackFile(
      "https://example.com/hub-metadata.json",
      async () => jsonResponse(hubFile),
    );
    expect(fb.baseModels["huggingface:qwen/qwen3.5-2b"]?.nativeDtype).toBe("BF16");

    // loadCatalogue attaches baseModelHub onto NormalizedRelease
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-basemodel-hub-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "qwen"), { recursive: true });
      fs.writeFileSync(
        path.join(tmpDir, "qwen", "qwen3-5-2b.yml"),
        `name: Qwen3.5 2B
company: Qwen
family: Qwen
type: llm
base_model: https://huggingface.co/Qwen/Qwen3.5-2B
cores: []
`,
      );
      const baseMap: Record<string, HubBaseModelMetadata> = hubFile.baseModels ?? {};
      const { catalogue, issues } = loadCatalogue(tmpDir, {}, "2026-12-23T00:00:00Z", baseMap);
      expect(issues).toEqual([]);
      expect(catalogue.releases[0]?.baseModelHub?.parameterCount).toBe(2_274_069_824);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    // Packed sub-byte/CSF checkpoints (U8/I32) must omit misleading parameterCount & nativeDtype
    const packedNvfp4 = extractHubBaseModelMetadata(
      {
        safetensors: {
          total: 15_000_000_000,
          parameters: { U8: 14_500_000_000, BF16: 500_000_000 },
        },
        cardData: { license: "apache-2.0" },
      },
      "2026-12-23T00:00:00.000Z",
    );
    expect(packedNvfp4.parameterCount).toBeUndefined();
    expect(packedNvfp4.nativeDtype).toBeUndefined();
    expect(packedNvfp4.license).toBe("apache-2.0");

    // fetchBaseModelMetadata evicts on 404, marks gated on 403, preserves prev on 503, rejects path traversal
    const prevBase: HubBaseModelMetadata = {
      downloads: 100,
      checkedAt: "2026-12-22T00:00:00.000Z",
    };
    expect(
      await fetchBaseModelMetadata("huggingface", "../evil", {
        fetchImpl: async () => jsonResponse({}),
        prev: prevBase,
      }),
    ).toBeNull();
    expect(
      await fetchBaseModelMetadata("huggingface", "org/deleted", {
        fetchImpl: async () => new Response("not found", { status: 404 }),
        prev: prevBase,
      }),
    ).toBeNull();
    expect(
      await fetchBaseModelMetadata("huggingface", "org/gated", {
        fetchImpl: async () => new Response("forbidden", { status: 403 }),
        now: "2026-12-23T00:00:00.000Z",
        prev: prevBase,
      }),
    ).toEqual({ gated: true, checkedAt: "2026-12-23T00:00:00.000Z" });
    expect(
      await fetchBaseModelMetadata("huggingface", "org/transient", {
        fetchImpl: async () => new Response("unavailable", { status: 503 }),
        prev: prevBase,
      }),
    ).toEqual(prevBase);
  });
});
