import { describe, expect, it } from "vitest";
import {
  handleMcpMessage,
  isValidGitHubRepoSlug,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  MCP_TOOLS,
  type JsonRpcResponse,
  type McpContext,
  type McpToolResult,
} from "../src/lib/mcp.js";
import { SUBMISSION_END_MARKER, SUBMISSION_START_MARKER } from "../src/lib/submission.js";
import type { CatalogueData, NormalizedCore, NormalizedRelease } from "../src/lib/types.js";

const sampleRelease: NormalizedRelease = {
  releaseId: "deepseek-v4-1-flash-1214",
  name: "DeepSeek V4.1 Flash 1214",
  company: "DeepSeek",
  companySlug: "deepseek",
  family: "DeepSeek",
  type: "llm",
  baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
  variants: {},
  filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
  coreCount: 2,
};

const emptyRelease: NormalizedRelease = {
  releaseId: "flux-2-klein",
  name: "FLUX.2 Klein",
  company: "Black Forest Labs",
  companySlug: "black-forest-labs",
  family: "FLUX",
  type: "diffusion",
  baseModel: "https://huggingface.co/black-forest-labs/FLUX.2-klein",
  variants: {},
  filePath: "cores/black-forest-labs/flux-2-klein.yml",
  coreCount: 0,
};

const sampleCore: NormalizedCore = {
  id: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare:gb202:",
  repoKey: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare",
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
  url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb202",
  host: "huggingface",
  publisher: "local-inference-lab",
  repo: "DeepSeek-V4.1-Flash-1214-FLARE",
  repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
  explicitRefPath: "gb202",
  hardware: "gb202",
  hardwareDisplay: "GB202",
  architecture: "SM120",
  hardwareAliases: ["RTX 5090", "RTX Pro 6000"],
  build: null,
  tp: [1, 2],
  added: "2026-12-20",
  quant: {
    method: "nvfp4",
    components: [{ scope: "kv_cache", method: "fp8" }],
  },
  techniques: ["qad"],
  notes: "Fast SM120 build",
  hub: {
    downloads: 900,
    likes: 42,
    license: "mit",
    health: "ok",
    errorCount: 0,
    checkedAt: "2026-12-23T00:00:00Z",
    refs: ["main", "gb202"],
  },
  searchText:
    "deepseek v4.1 flash 1214 huggingface local-inference-lab gb202 sm120 nvfp4 kv_cache fp8 kv_cache:fp8 qad mit",
};

const modelScopeCore: NormalizedCore = {
  ...sampleCore,
  id: "modelscope:mirror-org/deepseek-v4.1-flash-1214-flare:gb10:",
  repoKey: "modelscope:mirror-org/deepseek-v4.1-flash-1214-flare",
  url: "https://modelscope.cn/models/mirror-org/DeepSeek-V4.1-Flash-1214-FLARE",
  host: "modelscope",
  publisher: "mirror-org",
  repoFullName: "mirror-org/DeepSeek-V4.1-Flash-1214-FLARE",
  explicitRefPath: null,
  hardware: "gb10",
  hardwareDisplay: "GB10",
  architecture: "SM121",
  quant: { method: "mxfp4" },
  techniques: [],
  searchText: "deepseek v4.1 flash 1214 modelscope mirror-org gb10 sm121 mxfp4",
};

const sampleCatalogue: CatalogueData = {
  generatedAt: "2026-12-23T00:00:00.000Z",
  hubRefreshedAt: "2026-12-23T00:00:00.000Z",
  releases: [sampleRelease, emptyRelease],
  cores: [sampleCore, modelScopeCore],
};

function makeCtx(overrides: Partial<McpContext> = {}): McpContext {
  return {
    getCatalogue: async () => sampleCatalogue,
    getGitHubToken: () => null,
    now: () => new Date("2026-12-23T12:00:00.000Z"),
    ...overrides,
  };
}

function asSingle(res: JsonRpcResponse | JsonRpcResponse[] | null): JsonRpcResponse {
  expect(res).not.toBeNull();
  expect(Array.isArray(res)).toBe(false);
  return res as JsonRpcResponse;
}

function parseToolJson(result: unknown): Record<string, unknown> {
  const toolResult = result as McpToolResult;
  expect(toolResult.content[0]?.type).toBe("text");
  return JSON.parse(toolResult.content[0]!.text) as Record<string, unknown>;
}

describe("MCP JSON-RPC 2.0 server", () => {
  it("handles initialize, notifications/initialized, ping, tools/list, and JSON-RPC batch arrays", async () => {
    const ctx = makeCtx();

    const initRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: { protocolVersion: "2024-11-05" },
        },
        ctx,
      ),
    );
    expect(initRes).toEqual({
      jsonrpc: "2.0",
      id: 1,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      },
    });

    // Notifications produce no response
    expect(
      await handleMcpMessage({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx),
    ).toBeNull();

    // Batch requests process all requests and omit notifications
    const batchRes = await handleMcpMessage(
      [
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "ping" },
      ],
      ctx,
    );
    expect(batchRes).toEqual([{ jsonrpc: "2.0", id: 2, result: {} }]);

    // Empty batch array is invalid request
    const emptyBatch = asSingle(await handleMcpMessage([], ctx));
    expect(emptyBatch.error?.code).toBe(-32600);

    const listRes = asSingle(
      await handleMcpMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" }, ctx),
    );
    expect(listRes.error).toBeUndefined();
    const tools = (listRes.result as { tools: typeof MCP_TOOLS }).tools;
    expect(tools.map((t) => t.name)).toEqual([
      "search_cores",
      "list_releases",
      "parse_astrolabe",
      "validate_submission",
      "submit_core",
      "inspect_hf_repo",
    ]);
  });

  it("returns spec-compliant JSON-RPC errors for malformed requests, non-scalar ids, unknown methods, and unknown tools", async () => {
    const ctx = makeCtx();

    expect(asSingle(await handleMcpMessage("not-an-object", ctx)).error?.code).toBe(-32600);
    // Malformed object without id MUST return -32600 (never silent null)
    expect(asSingle(await handleMcpMessage({}, ctx)).error?.code).toBe(-32600);
    expect(
      asSingle(await handleMcpMessage({ jsonrpc: "1.0", method: "ping" }, ctx)).error?.code,
    ).toBe(-32600);
    // Non-scalar id rejected
    expect(
      asSingle(await handleMcpMessage({ jsonrpc: "2.0", id: {}, method: "ping" }, ctx)).error?.code,
    ).toBe(-32600);

    expect(
      asSingle(await handleMcpMessage({ jsonrpc: "2.0", id: 10, method: "resources/list" }, ctx))
        .error?.code,
    ).toBe(-32601);

    // Unknown tool returns -32602 (Invalid params), not -32601
    expect(
      asSingle(
        await handleMcpMessage(
          { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "nope", arguments: {} } },
          ctx,
        ),
      ).error?.code,
    ).toBe(-32602);

    expect(
      asSingle(
        await handleMcpMessage(
          {
            jsonrpc: "2.0",
            id: 12,
            method: "tools/call",
            params: { name: "search_cores", arguments: "not-an-object" },
          },
          ctx,
        ),
      ).error?.code,
    ).toBe(-32602);
  });

  it("searches cores case-insensitively, rejects invalid filters instead of silently dropping them, and nulls downloadCommand on ModelScope", async () => {
    const ctx = makeCtx();
    const res = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 20,
          method: "tools/call",
          params: {
            name: "search_cores",
            arguments: {
              company: ["deepseek"],
              hardware: ["GB202"],
              components: ["KV_CACHE:FP8"],
              license: ["MIT"],
            },
          },
        },
        ctx,
      ),
    );

    const data = parseToolJson(res.result);
    expect(data.totalMatches).toBe(1);
    const cores = data.cores as Array<Record<string, unknown>>;
    expect(cores[0]?.id).toBe(sampleCore.id);
    expect(cores[0]?.downloadCommand).toBe(
      "flare download local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE@gb202",
    );

    // ModelScope core returns downloadCommand: null (prevents cross-host HF confusion)
    const msRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 21,
          method: "tools/call",
          params: { name: "search_cores", arguments: { host: ["modelscope"] } },
        },
        ctx,
      ),
    );
    const msCores = parseToolJson(msRes.result).cores as Array<Record<string, unknown>>;
    expect(msCores).toHaveLength(1);
    expect(msCores[0]?.downloadCommand).toBeNull();

    // Invalid enum or unknown argument fails cleanly instead of returning the unfiltered catalogue
    const badFilter = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 22,
          method: "tools/call",
          params: { name: "search_cores", arguments: { hardware: ["rtx9090"] } },
        },
        ctx,
      ),
    );
    expect((badFilter.result as McpToolResult).isError).toBe(true);

    const unknownArg = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 23,
          method: "tools/call",
          params: { name: "search_cores", arguments: { bogus: 123 } },
        },
        ctx,
      ),
    );
    expect((unknownArg.result as McpToolResult).isError).toBe(true);
  });

  it("lists releases including filtering to barebones recipe skeletons", async () => {
    const ctx = makeCtx();
    const res = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 24,
          method: "tools/call",
          params: {
            name: "list_releases",
            arguments: { onlyEmpty: true },
          },
        },
        ctx,
      ),
    );
    const data = parseToolJson(res.result);
    expect(data.totalReleases).toBe(2);
    expect(data.totalMatches).toBe(1);
    const releases = data.releases as Array<Record<string, unknown>>;
    expect(releases[0]?.releaseId).toBe("flux-2-klein");
  });

  it("parses Astrolabe summaries via parse_astrolabe", async () => {
    const ctx = makeCtx();
    const res = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 25,
          method: "tools/call",
          params: {
            name: "parse_astrolabe",
            arguments: {
              input: JSON.stringify({
                provenance: {
                  model: { max_model_len: 131072 },
                  config: { profile: "Standard" },
                },
                decode: {
                  cells: [{ concurrency: 1, overlap_agg_tok_s: 45.2, ok: true }],
                },
                prefill: {
                  points: [
                    { prompt_tokens: 8192, prefill_tok_s: 4200, ok: true, verified_cold: true },
                  ],
                },
              }),
            },
          },
        },
        ctx,
      ),
    );
    const toolResult = res.result as McpToolResult;
    expect(toolResult.isError).toBeUndefined();
    const data = parseToolJson(toolResult);
    expect(data.ok).toBe(true);
    expect((data.metrics as Record<string, unknown>).decode_c1_tps).toBe(45.2);
    expect((data.metrics as Record<string, unknown>).prefill_tps).toBe(4200);
  });

  it("validates payloads strictly (rejects unknown keys, partial shapes without throwing, duplicates, and prototype keys)", async () => {
    const ctx = makeCtx();

    const validPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://modelscope.cn/models/publisher/DeepSeek-V4.1-Flash-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [2],
          quant: { method: "mxfp4" },
        },
      ],
    };

    const okRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 30,
          method: "tools/call",
          params: { name: "validate_submission", arguments: { payload: validPayload } },
        },
        ctx,
      ),
    );
    const okTool = okRes.result as McpToolResult;
    expect(okTool.isError).toBeUndefined();
    const okData = parseToolJson(okTool);
    expect(okData.valid).toBe(true);
    expect(okData.targetPath).toBe("cores/deepseek/deepseek-v4-1-flash-1214.yml");

    // Typo'd extra key must fail validation rather than silently stripping data
    const typoPayload = {
      ...validPayload,
      cores: [{ ...validPayload.cores[0], technique: ["qad"] }],
    };
    const typoRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 31,
          method: "tools/call",
          params: { name: "validate_submission", arguments: { payload: typoPayload } },
        },
        ctx,
      ),
    );
    expect((typoRes.result as McpToolResult).isError).toBe(true);
    const typoData = parseToolJson(typoRes.result);
    expect(typoData.valid).toBe(false);
    expect(JSON.stringify(typoData.issues)).toContain("unknown property");

    // Partial payload missing releaseId returns structured validation issues, never throws TypeError
    const partialRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 32,
          method: "tools/call",
          params: {
            name: "validate_submission",
            arguments: {
              payload: { schemaVersion: 1, release: { mode: "existing" }, variant: { mode: "base" }, cores: [] },
            },
          },
        },
        ctx,
      ),
    );
    expect((partialRes.result as McpToolResult).isError).toBe(true);
    const partialData = parseToolJson(partialRes.result);
    expect(partialData.valid).toBe(false);
    expect(Array.isArray(partialData.issues)).toBe(true);

    // Reject duplicate core identity
    const dupPayload = {
      ...validPayload,
      cores: [
        {
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb202",
          hardware: "gb202",
          tp: [1],
          quant: { method: "nvfp4" },
        },
      ],
    };
    const dupRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 33,
          method: "tools/call",
          params: { name: "validate_submission", arguments: { payload: dupPayload } },
        },
        ctx,
      ),
    );
    expect((dupRes.result as McpToolResult).isError).toBe(true);

    // Reject prototype-polluting payload
    const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"schemaVersion":1}');
    const protoRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 34,
          method: "tools/call",
          params: { name: "validate_submission", arguments: { payload: protoPayload } },
        },
        ctx,
      ),
    );
    expect((protoRes.result as McpToolResult).isError).toBe(true);
  });

  it("enforces operator-controlled repo slug, dryRun mode, and safe GitHub Issue creation", async () => {
    // Tightened GitHub repo slug validation rejects single-dot, double-dot, and malformed owner
    expect(isValidGitHubRepoSlug("kyonjova/hyperflare-core-catalogue")).toBe(true);
    expect(isValidGitHubRepoSlug("owner/.")).toBe(false);
    expect(isValidGitHubRepoSlug("./repo")).toBe(false);
    expect(isValidGitHubRepoSlug("owner/..")).toBe(false);
    expect(isValidGitHubRepoSlug("-owner/repo")).toBe(false);
    expect(isValidGitHubRepoSlug("owner/repo/extra")).toBe(false);

    const payload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/new-pub/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [2],
          quant: { method: "trellismx", bpw: 2.35 },
        },
      ],
    };

    // LLM cannot override target repo via tool arguments (prevents confused-deputy prompt injection)
    const injectedRepoRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 39,
          method: "tools/call",
          params: { name: "submit_core", arguments: { payload, repo: "victim/private-repo" } },
        },
        makeCtx({ getGitHubToken: () => "ghp_secret_token" }),
      ),
    );
    expect((injectedRepoRes.result as McpToolResult).isError).toBe(true);
    expect(String(parseToolJson(injectedRepoRes.result).error)).toContain("Unknown argument");

    // Dry run succeeds without token or network
    const dryRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 40,
          method: "tools/call",
          params: { name: "submit_core", arguments: { payload, dryRun: true } },
        },
        makeCtx(),
      ),
    );
    const dryData = parseToolJson(dryRes.result);
    expect(dryData.dryRun).toBe(true);
    expect(dryData.valid).toBe(true);
    expect(String(dryData.body)).toContain(SUBMISSION_START_MARKER);
    expect(String(dryData.body)).toContain(SUBMISSION_END_MARKER);

    // Missing token fails cleanly
    const noAuthRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 41,
          method: "tools/call",
          params: { name: "submit_core", arguments: { payload } },
        },
        makeCtx(),
      ),
    );
    expect((noAuthRes.result as McpToolResult).isError).toBe(true);
    expect(String(parseToolJson(noAuthRes.result).error)).toContain("GITHUB_TOKEN");

    // Mocked live POST to GitHub Issues API
    let capturedUrl = "";
    let capturedAuth = "";
    let capturedBody: { title?: string; body?: string } = {};
    const mockFetch: McpContext["fetchImpl"] = async (input, init) => {
      capturedUrl = String(input);
      const headers = init?.headers as Record<string, string>;
      capturedAuth = headers.Authorization ?? "";
      capturedBody = JSON.parse(String(init?.body ?? "{}")) as { title?: string; body?: string };
      return new Response(
        JSON.stringify({
          number: 99,
          html_url: "https://github.com/kyonjova/hyperflare-core-catalogue/issues/99",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      );
    };

    const liveRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 43,
          method: "tools/call",
          params: {
            name: "submit_core",
            arguments: { payload, title: "Add GB10 core\nfor DeepSeek" },
          },
        },
        makeCtx({
          getGitHubToken: () => "ghp_test_secret_123",
          fetchImpl: mockFetch,
        }),
      ),
    );

    const liveTool = liveRes.result as McpToolResult;
    expect(liveTool.isError).toBeUndefined();
    expect(capturedUrl).toBe(
      "https://api.github.com/repos/kyonjova/hyperflare-core-catalogue/issues",
    );
    expect(capturedAuth).toBe("Bearer ghp_test_secret_123");
    expect(capturedBody.title).toBe("Add GB10 core for DeepSeek");
    expect(capturedBody.body).toContain(SUBMISSION_START_MARKER);

    const liveData = parseToolJson(liveTool);
    expect(liveData.submitted).toBe(true);
    expect(liveData.issueNumber).toBe(99);
    // Token must never appear in returned tool output
    expect(liveTool.content[0]!.text).not.toContain("ghp_test_secret_123");
  });

  it("supports inspect_hf_repo with strict HF URL enforcement and sidecar/tree digestion", async () => {
    // Reject non-HF or arbitrary URLs (SSRF guard)
    const badHostRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 50,
          method: "tools/call",
          params: {
            name: "inspect_hf_repo",
            arguments: { url: "https://modelscope.cn/models/org/repo" },
          },
        },
        makeCtx(),
      ),
    );
    expect((badHostRes.result as McpToolResult).isError).toBe(true);

    const ssrfRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 51,
          method: "tools/call",
          params: {
            name: "inspect_hf_repo",
            arguments: { url: "http://127.0.0.1:8080/internal" },
          },
        },
        makeCtx(),
      ),
    );
    expect((ssrfRes.result as McpToolResult).isError).toBe(true);

    const mockFetch: McpContext["fetchImpl"] = async (input) => {
      const url = String(input);
      if (url === "https://huggingface.co/api/models/local-inference-lab/Demo-FLARE") {
        return new Response(
          JSON.stringify({
            tags: ["flare", "nvfp4", "qad"],
            cardData: { base_model: "deepseek-ai/DeepSeek-V4.1-Flash-1214" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://huggingface.co/api/models/local-inference-lab/Demo-FLARE/refs") {
        return new Response(
          JSON.stringify({ branches: [{ name: "main" }, { name: "gb202" }] }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url ===
        "https://huggingface.co/api/models/local-inference-lab/Demo-FLARE/tree/gb202/deployments"
      ) {
        return new Response(
          JSON.stringify([{ path: "deployments/gb202-tp2", type: "directory" }]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url ===
        "https://huggingface.co/local-inference-lab/Demo-FLARE/raw/gb202/flare-catalogue.json"
      ) {
        return new Response(
          JSON.stringify({
            schema_version: 1,
            quant: { method: "trellismx", bpw: 2.35 },
            metrics: { decode_c1_tps: 325, kld: 0.085, kld_origin: "upstream" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (
        url ===
        "https://huggingface.co/api/models/local-inference-lab/Demo-FLARE/tree/gb202?recursive=true"
      ) {
        return new Response(
          JSON.stringify([
            { path: "model.safetensors", type: "file", size: 15_000_000 },
            { path: "weights/layer-0.safetensors", type: "file", size: 100_000_000 },
            { path: "flare-catalogue.json", type: "file", size: 256 },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const okRes = asSingle(
      await handleMcpMessage(
        {
          jsonrpc: "2.0",
          id: 52,
          method: "tools/call",
          params: {
            name: "inspect_hf_repo",
            arguments: {
              url: "https://huggingface.co/local-inference-lab/Demo-FLARE/tree/gb202",
            },
          },
        },
        makeCtx({ fetchImpl: mockFetch }),
      ),
    );
    const toolRes = okRes.result as McpToolResult;
    expect(toolRes.isError).toBeUndefined();
    const data = parseToolJson(toolRes);
    expect(data.ok).toBe(true);
    expect(data.ref).toBe("gb202");
    const hints = data.hints as Record<string, unknown>;
    expect(hints.quantMethod).toBe("trellismx");
    expect(hints.bpw).toBe(2.35);
    expect(hints.sidecarsDetected).toEqual(["flare-catalogue.json"]);
    const treeStats = data.treeStats as Record<string, unknown>;
    expect(treeStats.packageBytes).toBe(115_000_256);
    expect(treeStats.hasCatalogueJson).toBe(true);
    const matched = data.matchedRelease as Record<string, unknown>;
    expect(matched.releaseId).toBe("deepseek-v4-1-flash-1214");
  });
});
