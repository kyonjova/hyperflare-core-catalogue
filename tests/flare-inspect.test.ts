import { describe, expect, it } from "vitest";
import { MAX_FLARE_INSPECT_BYTES, parseFlareInspectJson } from "../src/lib/flare-inspect.js";

describe("flare-inspect parser", () => {
  it("extracts hardware, TP, context, VRAM, offload, capabilities, and checkpoint from flare inspect JSON", () => {
    const GiB = 1024 ** 3;
    const sample = JSON.stringify({
      deployments: [
        {
          deployment_id: "gb202-tp2",
          architecture: [12, 0],
          tensor_parallel: 2,
          contract: {
            max_sequence_tokens: 262144,
            max_active: 16,
            speculative_widths: [3],
          },
          vision: { patch_size: 14 },
          frontend: { tools: { kind: "deepseek" }, reasoning: { kind: "think" } },
          preparation: {
            recipe: "deepseek41",
            checkpoint_repository: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
          },
          memory_map: {
            allocations: [
              { memory: "device", nbytes: 72 * GiB },
              { memory: "device", nbytes: 4 * GiB, sizing: { capacity: "device_pool" } },
            ],
          },
        },
      ],
    });

    const res = parseFlareInspectJson(sample);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.hardware).toBe("gb202");
    expect(res.data.architecture).toBe("SM120");
    expect(res.data.tp).toEqual([2]);
    expect(res.data.maxSequenceTokens).toBe(262144);
    expect(res.data.maxActive).toBe(16);
    expect(res.data.staticVramBytes).toBe(72 * GiB);
    expect(res.data.hasDevicePool).toBe(true);
    expect(res.data.vision).toBe(true);
    expect(res.data.speculative).toBe(true);
    expect(res.data.tools).toBe(true);
    expect(res.data.reasoning).toBe(true);
    expect(res.data.recipe).toBe("deepseek41");
    expect(res.data.checkpointRepository).toBe("deepseek-ai/DeepSeek-V4.1-Flash-1214");
  });

  it("rejects empty, oversized, prototype-polluted, or unrelated JSON", () => {
    expect(parseFlareInspectJson("").ok).toBe(false);
    expect(parseFlareInspectJson("not json").ok).toBe(false);
    expect(parseFlareInspectJson('{"__proto__": {"x": 1}, "hardware": "gb202"}').ok).toBe(false);
    expect(parseFlareInspectJson('{"foo": "bar"}').ok).toBe(false);
    expect(parseFlareInspectJson(" ".repeat(MAX_FLARE_INSPECT_BYTES + 10)).ok).toBe(false);
  });
});
