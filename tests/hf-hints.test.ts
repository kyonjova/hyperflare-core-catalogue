import { describe, expect, it } from "vitest";
import {
  fetchHuggingFaceCoreHints,
  inferHardwareFromName,
  matchReleaseByBaseModels,
  parseDeploymentsHints,
  parseReadmeHints,
  parseTagHints,
  resolveExplicitBranch,
} from "../src/lib/hf-hints.js";
import type { NormalizedRelease } from "../src/lib/types.js";

const sampleReleases: NormalizedRelease[] = [
  {
    releaseId: "deepseek-v4-1-flash-1214",
    name: "DeepSeek V4.1 Flash 1214",
    company: "DeepSeek",
    companySlug: "deepseek",
    family: "DeepSeek",
    type: "llm",
    baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
    variants: {
      "warmind-duo": {
        name: "Warmind Duo 1214",
        base_model: "https://huggingface.co/jcartu/WARMIND-1214",
      },
    },
    filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
    coreCount: 1,
  },
];

describe("Hugging Face auto-fill hints", () => {
  it("infers hardware die IDs from branch and deployment names", () => {
    expect(inferHardwareFromName("gb202-tp1")).toBe("gb202");
    expect(inferHardwareFromName("ga10b")).toBe("ga10b");
    expect(inferHardwareFromName("ad102-fp8")).toBe("ad102");
    expect(inferHardwareFromName("main")).toBeNull();
  });

  it("resolves explicit branch paths including slash branches", () => {
    expect(resolveExplicitBranch("gb202/README.md", ["main", "gb202", "gb10"])).toEqual({
      requestedBranch: "gb202",
      verified: true,
    });
    expect(resolveExplicitBranch("releases/gb10", ["main", "releases/gb10"])).toEqual({
      requestedBranch: "releases/gb10",
      verified: true,
    });
    expect(resolveExplicitBranch("missing-branch", ["main", "gb202"])).toEqual({
      requestedBranch: "missing-branch",
      verified: false,
    });
  });

  it("extracts hardware and sorted TP ranks from deployments directory paths", () => {
    expect(
      parseDeploymentsHints([
        "deployments/gb202-tp2-pool",
        "deployments/gb202-tp1-pool",
        "deployments/gb202-tp2",
      ]),
    ).toEqual({
      hardware: "gb202",
      tp: [1, 2],
      source: "deployments/gb202-tp2-pool, gb202-tp1-pool, gb202-tp2",
    });
  });

  it("parses structured HF tags for quant method, techniques, and hardware", () => {
    expect(parseTagHints(["flare", "bvt-v3", "gb202", "csf", "qad"])).toEqual({
      quantMethod: "bvt",
      quantTag: "bvt-v3",
      techniques: ["csf", "qad"],
      hardware: "gb202",
    });
  });

  it("parses README prose conservatively, ignoring code blocks and zero/without QAD/QAT disclaimers", () => {
    const readme = `
# DeepSeek BVT v3.1 (2.42 bpw, zero QAD, without QAT)
Compressed with BVT v3.1 at 2.42 bpw with lossless inline CSF scales.
~~~bash
flare run foo/bar --quant mxfp4 --qad --qat
~~~
`;
    expect(parseReadmeHints(readme)).toEqual({
      bpw: 2.42,
      quantMethod: "bvt",
      techniques: ["csf"],
    });
  });

  it("matches HF card base_model strings against existing releases and variants", () => {
    expect(
      matchReleaseByBaseModels(["deepseek-ai/DeepSeek-V4.1-Flash-1214"], sampleReleases),
    ).toEqual({
      release: sampleReleases[0],
      variantId: null,
    });
    expect(
      matchReleaseByBaseModels(
        ["deepseek-ai/DeepSeek-V4.1-Flash-1214", "https://huggingface.co/jcartu/WARMIND-1214"],
        sampleReleases,
      ),
    ).toEqual({
      release: sampleReleases[0],
      variantId: "warmind-duo",
    });
    expect(matchReleaseByBaseModels(["unknown/model"], sampleReleases)).toBeNull();
  });

  it("rejects non-Hugging Face URLs (including ModelScope) without issuing any network call", async () => {
    let called = false;
    const mockFetch: typeof fetch = async () => {
      called = true;
      return new Response("{}", { status: 200 });
    };

    const result = await fetchHuggingFaceCoreHints("https://example.com/a/b", mockFetch);
    expect(called).toBe(false);
    expect(result.status).toBe("error");

    const msResult = await fetchHuggingFaceCoreHints(
      "https://modelscope.cn/models/Qwen/Qwen3-FLARE",
      mockFetch,
    );
    expect(called).toBe(false);
    expect(msResult.status).toBe("error");
    expect(msResult.statusMessage).toContain("ModelScope");
  });

  it("fetches model metadata, refs, deployments, and README hints end-to-end", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url === "https://huggingface.co/api/models/eidonix/Test-BVT-FLARE") {
        return new Response(
          JSON.stringify({
            tags: ["flare", "bvt-v3", "gb202", "csf"],
            cardData: { base_model: "deepseek-ai/DeepSeek-V4.1-Flash-1214" },
            gated: false,
          }),
          { status: 200 },
        );
      }
      if (url === "https://huggingface.co/api/models/eidonix/Test-BVT-FLARE/refs") {
        return new Response(
          JSON.stringify({
            branches: [{ name: "main" }, { name: "gb202" }, { name: "gb10" }, { name: "source" }],
          }),
          { status: 200 },
        );
      }
      if (url === "https://huggingface.co/api/models/eidonix/Test-BVT-FLARE/tree/gb202/deployments") {
        return new Response(
          JSON.stringify([{ path: "deployments/gb202-tp2", type: "directory" }]),
          { status: 200 },
        );
      }
      if (url === "https://huggingface.co/eidonix/Test-BVT-FLARE/raw/gb202/README.md") {
        return new Response("BVT v3.1 2.42 bpw pure PTQ (zero QAD).", { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const hints = await fetchHuggingFaceCoreHints(
      "https://huggingface.co/eidonix/Test-BVT-FLARE/tree/gb202",
      mockFetch,
    );

    expect(hints.status).toBe("ok");
    expect(hints.branchVerified).toBe(true);
    expect(hints.branches).toEqual(["gb10", "gb202"]);
    expect(hints.hardware).toBe("gb202");
    expect(hints.tp).toEqual([2]);
    expect(hints.quantMethod).toBe("bvt");
    expect(hints.bpw).toBe(2.42);
    expect(hints.techniques).toEqual(["csf"]);
    expect(hints.baseModels).toEqual(["deepseek-ai/DeepSeek-V4.1-Flash-1214"]);
  });

  it("flags missing branch without polluting hints from another hardware branch", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/refs")) {
        return new Response(JSON.stringify({ branches: [{ name: "main" }, { name: "gb10" }] }), {
          status: 200,
        });
      }
      if (url.endsWith("/Test-Repo")) {
        return new Response(JSON.stringify({ tags: ["flare", "nvfp4", "gb10"], gated: false }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const hints = await fetchHuggingFaceCoreHints(
      "https://huggingface.co/pub/Test-Repo/tree/gb202",
      mockFetch,
    );
    expect(hints.status).toBe("missing");
    expect(hints.branchVerified).toBe(false);
    expect(hints.branches).toEqual(["gb10"]);
    expect(hints.hardware).toBeNull();
    expect(hints.quantMethod).toBeNull();
  });

  it("reports an honest status message when /refs is unavailable", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.endsWith("/refs")) {
        return new Response("rate limited", { status: 429 });
      }
      if (url.endsWith("/Test-Repo")) {
        return new Response(JSON.stringify({ tags: ["flare"], gated: false }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const hints = await fetchHuggingFaceCoreHints(
      "https://huggingface.co/pub/Test-Repo/tree/gb202",
      mockFetch,
    );
    expect(hints.status).toBe("ok");
    expect(hints.branchVerified).toBeNull();
    expect(hints.statusMessage).toContain("could not verify branch @gb202");
  });
});
