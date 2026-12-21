import { describe, expect, it } from "vitest";
import { MAX_ASTROLABE_INPUT_BYTES, parseAstrolabeInput } from "../src/lib/astrolabe.js";

describe("parseAstrolabeInput", () => {
  describe("Path A: AstrolabeReport JSON", () => {
    it("parses a full AstrolabeReport JSON preferring verified_cold prefill and overlap_agg_tok_s decode", () => {
      const report = {
        provenance: {
          model: {
            id: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
            max_model_len: 1048576,
          },
          config: {
            profile: "Standard",
          },
          topology: "4x DGX Spark (GB10) RoCEv2",
        },
        prefill: {
          points: [
            { prompt_tokens: 4096, prefill_tok_s: 9999.9, ok: false, verified_cold: true },
            { prompt_tokens: 4096, prefill_tok_s: 6100.4, ok: true, verified_cold: false },
            { prompt_tokens: 8192, prefill_tok_s: 4120.23, ok: true, verified_cold: true },
            { prompt_tokens: 16384, prefill_tok_s: 4520.46, ok: true, verified_cold: true },
          ],
        },
        decode: {
          cells: [
            {
              concurrency: 1,
              overlap_agg_tok_s: 42.14,
              sustained_agg_tok_s: 40.0,
              aggregate_tok_s: 39.2,
              ok: true,
            },
            {
              concurrency: 4,
              sustained_agg_tok_s: 120.5,
              aggregate_tok_s: 118.0,
              ok: true,
            },
            {
              concurrency: 16,
              overlap_agg_tok_s: 210.44,
              sustained_agg_tok_s: 201.1,
              aggregate_tok_s: 195.0,
              ok: true,
            },
            {
              concurrency: 32,
              overlap_agg_tok_s: 500.0,
              ok: false,
            },
          ],
        },
      };

      const res = parseAstrolabeInput(JSON.stringify(report));
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.metrics).toEqual({
        decode_c1_tps: 42.1,
        decode_peak_tps: 210.4,
        decode_peak_concurrency: 16,
        prefill_tps: 4520.5,
        context_tokens: 1048576,
        source: "astrolabe",
        notes: "4x DGX Spark (GB10) RoCEv2, Astrolabe Standard profile",
      });
      expect(res.extractedFields).toContain("decode_c1_tps");
      expect(res.extractedFields).toContain("decode_peak_tps");
      expect(res.extractedFields).toContain("decode_peak_concurrency");
      expect(res.extractedFields).toContain("prefill_tps");
      expect(res.extractedFields).toContain("context_tokens");
      expect(res.extractedFields).toContain("notes");
    });

    it("falls back across decode tok/s fields and non-cold prefill points, and handles object topology", () => {
      const report = {
        provenance: {
          model: { max_model_len: 262144 },
          config: { profile: "quick" },
          topology: {
            gpu_count: 2,
            gpu_name: "RTX 5090",
            tp: 2,
          },
        },
        prefill: {
          points: [
            { prompt_tokens: 4096, prefill_tok_s: 3200.78, ok: true, verified_cold: false },
          ],
        },
        decode: {
          cells: [
            { concurrency: 1, sustained_agg_tok_s: 55.66 },
            { concurrency: 8, aggregate_tok_s: 184.32 },
          ],
        },
      };

      const res = parseAstrolabeInput(JSON.stringify(report));
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.metrics.decode_c1_tps).toBe(55.7);
      expect(res.metrics.decode_peak_tps).toBe(184.3);
      expect(res.metrics.decode_peak_concurrency).toBe(8);
      expect(res.metrics.prefill_tps).toBe(3200.8);
      expect(res.metrics.context_tokens).toBe(262144);
      expect(res.metrics.source).toBe("astrolabe");
      expect(res.metrics.notes).toContain("2x RTX 5090");
      expect(res.metrics.notes).toContain("Astrolabe quick profile");
    });

    it("rejects malformed JSON and JSON without recognizable metrics", () => {
      expect(parseAstrolabeInput("{bad json").ok).toBe(false);
      expect(parseAstrolabeInput("{}").ok).toBe(false);
      expect(
        parseAstrolabeInput(
          JSON.stringify({ provenance: { config: { profile: "Standard" } }, prefill: { points: [] } }),
        ).ok,
      ).toBe(false);
    });
  });

  describe("Path B: Astrolabe y Discord Markdown summary", () => {
    it("parses a full Astrolabe Discord summary card", () => {
      const discordCard = [
        "### DeepSeek-V4.1-Flash-1214-FLARE",
        "> 4x DGX Spark (GB10) · RoCEv2 · TP4",
        "`Standard` · seed `42` · think `off` · agg `median` · T `0.0` · chunk `8192` · ctx `1M`",
        "**Prefill** `4,520 t/s` · **C1** `42.1` *(48.3 pk)* · **C16** `210.4` *(235.0 pk)*",
      ].join("\n");

      const res = parseAstrolabeInput(discordCard);
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.metrics).toEqual({
        decode_c1_tps: 42.1,
        decode_peak_tps: 210.4,
        decode_peak_concurrency: 16,
        prefill_tps: 4520,
        context_tokens: 1048576,
        source: "astrolabe",
        notes: "4x DGX Spark (GB10) · RoCEv2 · TP4, Astrolabe Standard profile",
      });
      expect(res.extractedFields).toEqual(
        expect.arrayContaining([
          "decode_c1_tps",
          "decode_peak_tps",
          "decode_peak_concurrency",
          "prefill_tps",
          "context_tokens",
          "notes",
        ]),
      );
    });

    it("parses a compact Discord card with k-suffixed prefill, multiple concurrency cells, and K context tokens", () => {
      const compactCard = [
        "> 2x RTX 5090",
        "`Quick` · ctx `256K`",
        "**Prefill** `4.5k t/s`",
        "**C1** `38.5` | **C4** `112.0` | **C8** `198.7` | **C16** `185.2`",
      ].join("\n");

      const res = parseAstrolabeInput(compactCard);
      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.metrics).toEqual({
        decode_c1_tps: 38.5,
        decode_peak_tps: 198.7,
        decode_peak_concurrency: 8,
        prefill_tps: 4500,
        context_tokens: 262144,
        source: "astrolabe",
        notes: "2x RTX 5090, Astrolabe Quick profile",
      });
    });

    it("converts binary ctx suffixes and raw integer ctx values accurately", () => {
      const cases: Array<[string, number]> = [
        ["1M", 1048576],
        ["256K", 262144],
        ["128K", 131072],
        ["64K", 65536],
        ["32K", 32768],
        ["16K", 16384],
        ["8K", 8192],
        ["131072", 131072],
      ];

      for (const [tokenStr, expected] of cases) {
        const res = parseAstrolabeInput(`ctx \`${tokenStr}\` · **C1** \`40.0\``);
        expect(res.ok).toBe(true);
        if (res.ok) {
          expect(res.metrics.context_tokens).toBe(expected);
        }
      }
    });

    it("caps extracted notes at 500 characters", () => {
      const longHw = `> ${"H".repeat(600)}\n**C1** \`42.1\``;
      const res = parseAstrolabeInput(longHw);
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.metrics.notes?.length).toBeLessThanOrEqual(500);
    });
  });

  describe("Validation & bounds", () => {
    it("rejects empty, whitespace, garbage, blockquote-only, and oversized inputs", () => {
      expect(parseAstrolabeInput("").ok).toBe(false);
      expect(parseAstrolabeInput("   \n\t  ").ok).toBe(false);
      expect(parseAstrolabeInput("just some random text with no benchmarks").ok).toBe(false);
      expect(parseAstrolabeInput("> 4x DGX Spark\n`Standard`").ok).toBe(false);

      const oversized = "a".repeat(MAX_ASTROLABE_INPUT_BYTES + 1);
      const res = parseAstrolabeInput(oversized);
      expect(res.ok).toBe(false);
    });
  });
});
