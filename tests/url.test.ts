import { describe, expect, it } from "vitest";
import {
  coreIdentityKey,
  coreRepoHardwareKey,
  parseBaseModelUrl,
  parseCoreUrl,
  resolveSiteBaseUrl,
} from "../src/lib/url.js";

describe("parseCoreUrl", () => {
  it("parses bare Hugging Face repository URLs", () => {
    const parsed = parseCoreUrl("https://huggingface.co/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE");
    expect(parsed).toEqual({
      ok: true,
      host: "huggingface",
      hostname: "huggingface.co",
      publisher: "kyonjova",
      repo: "DeepSeek-V4.1-Flash-1214-FLARE",
      repoKey: "huggingface:kyonjova/deepseek-v4.1-flash-1214-flare",
      explicitRefPath: null,
    });
  });

  it("extracts explicit ref paths from /tree/ and /blob/ URLs including slashed branches", () => {
    const blob = parseCoreUrl(
      "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
    );
    expect(blob.ok).toBe(true);
    if (blob.ok) {
      expect(blob.publisher).toBe("local-inference-lab");
      expect(blob.repo).toBe("DeepSeek-V4.1-Flash-1214-FLARE");
      expect(blob.explicitRefPath).toBe("gb10/README.md");
    }

    const tree = parseCoreUrl(
      "https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/releases/gb202",
    );
    expect(tree.ok).toBe(true);
    if (tree.ok) {
      expect(tree.explicitRefPath).toBe("releases/gb202");
    }
  });

  it("parses valid ModelScope /models/{owner}/{repo} URLs and subpaths", () => {
    expect(parseCoreUrl("https://modelscope.cn/models/Qwen/Qwen3-32B-FLARE")).toEqual({
      ok: true,
      host: "modelscope",
      hostname: "modelscope.cn",
      publisher: "Qwen",
      repo: "Qwen3-32B-FLARE",
      repoKey: "modelscope:qwen/qwen3-32b-flare",
      explicitRefPath: null,
    });

    expect(parseCoreUrl("https://modelscope.cn/models/Qwen/Qwen3-32B-FLARE/files")).toEqual({
      ok: true,
      host: "modelscope",
      hostname: "modelscope.cn",
      publisher: "Qwen",
      repo: "Qwen3-32B-FLARE",
      repoKey: "modelscope:qwen/qwen3-32b-flare",
      explicitRefPath: null,
    });

    const tree = parseCoreUrl("https://modelscope.cn/models/Qwen/Qwen3-32B-FLARE/tree/gb202");
    expect(tree.ok).toBe(true);
    if (tree.ok) {
      expect(tree.host).toBe("modelscope");
      expect(tree.explicitRefPath).toBe("gb202");
    }

    const view = parseCoreUrl(
      "https://modelscope.cn/models/Qwen/Qwen3-32B-FLARE/file/view/gb10/README.md",
    );
    expect(view.ok).toBe(true);
    if (view.ok) {
      expect(view.explicitRefPath).toBe("gb10/README.md");
    }

    expect(parseCoreUrl("https://www.modelscope.cn/models/Qwen/Qwen3-32B-FLARE/summary")).toEqual({
      ok: true,
      host: "modelscope",
      hostname: "www.modelscope.cn",
      publisher: "Qwen",
      repo: "Qwen3-32B-FLARE",
      repoKey: "modelscope:qwen/qwen3-32b-flare",
      explicitRefPath: null,
    });

    // Rejects invalid ModelScope paths, double slashes, and reserved namespaces
    expect(parseCoreUrl("https://modelscope.cn/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/datasets/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/only-owner").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/api/repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn//models///Qwen//Qwen3").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co//org//repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/org/repo/extra").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/org/repo/tree").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/org/repo/file/view").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/models/org/repo?tab=files").ok).toBe(false);
  });

  it("rejects non-https, disallowed hosts, credentials, ports, query/hash, and incomplete repo URLs", () => {
    expect(parseCoreUrl("http://huggingface.co/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/only-org").ok).toBe(false);
    expect(parseCoreUrl("not-a-url").ok).toBe(false);
    expect(parseCoreUrl("https://user:pass@huggingface.co/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://user@huggingface.co/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co:8443/org/repo").ok).toBe(false);
    expect(
      parseCoreUrl(
        "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md?foo=1",
      ).ok,
    ).toBe(false);
    expect(
      parseCoreUrl(
        "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md#top",
      ).ok,
    ).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo?foo=1#top").ok).toBe(false);
  });

  it("rejects encoded slashes, traversal, reserved HF routes, and unsupported path structures", () => {
    expect(parseCoreUrl("https://huggingface.co/org%2fother/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo%2fsub").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org..bad/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo..bad").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/-org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/datasets/my-dataset").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/Spaces/my-space").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/api/models").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo/resolve/main/model.safetensors").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo/raw/main/README.md").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo/tree").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/org/repo/extra").ok).toBe(false);
  });
});

describe("identity keys", () => {
  it("normalizes case and distinguishes hardware and build discriminator", () => {
    const a = coreIdentityKey("huggingface", "Eidonix", "My-Repo", "gb10");
    const b = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb10");
    const c = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb202");
    const d = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb10", "tp2-nvfp4");

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(coreRepoHardwareKey("huggingface", "Eidonix", "My-Repo", "gb10")).toBe(
      "huggingface:eidonix/my-repo:gb10",
    );
  });
});

describe("parseBaseModelUrl", () => {
  it("accepts plain Hugging Face and ModelScope root repo URLs and rejects subpaths or other hosts", () => {
    expect(parseBaseModelUrl("https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214").ok).toBe(true);
    expect(parseBaseModelUrl("https://modelscope.cn/models/deepseek-ai/DeepSeek-V4.1-Flash-1214").ok).toBe(true);
    expect(
      parseBaseModelUrl("https://modelscope.cn/models/deepseek-ai/DeepSeek-V4.1-Flash-1214/files").ok,
    ).toBe(false);
    expect(
      parseBaseModelUrl("https://modelscope.cn/models/deepseek-ai/DeepSeek-V4.1-Flash-1214/tree/main").ok,
    ).toBe(false);
    expect(parseBaseModelUrl("https://example.com/org/model").ok).toBe(false);
    expect(
      parseBaseModelUrl("https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214/tree/main").ok,
    ).toBe(false);
    expect(
      parseBaseModelUrl("https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214/blob/main/README.md").ok,
    ).toBe(false);
  });
});

describe("resolveSiteBaseUrl", () => {
  it("normalizes origin and base path combinations with a single trailing slash", () => {
    expect(resolveSiteBaseUrl(new URL("https://kyonjova.github.io"), "/hyperflare-core-catalogue")).toBe(
      "https://kyonjova.github.io/hyperflare-core-catalogue/",
    );
    expect(resolveSiteBaseUrl("https://example.com/", "catalogue")).toBe(
      "https://example.com/catalogue/",
    );
    expect(resolveSiteBaseUrl("https://example.com///", "/sub/path///")).toBe(
      "https://example.com/sub/path/",
    );
    expect(resolveSiteBaseUrl("https://example.com/", "/")).toBe("https://example.com/");
    expect(resolveSiteBaseUrl("https://example.com", "")).toBe("https://example.com/");
  });
});
