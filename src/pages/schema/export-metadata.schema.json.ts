import type { APIRoute } from "astro";
import { MAX_LONG_TEXT_LENGTH, MAX_METRICS_NOTES_LENGTH, MAX_SHORT_TEXT_LENGTH } from "../../lib/schema.js";
import { MAX_SLUG_LENGTH } from "../../lib/slug.js";
import { resolveSiteBaseUrl } from "../../lib/url.js";
import {
  COMPONENT_SCOPE_IDS,
  KLD_ORIGINS,
  METRICS_SOURCES,
  PRECISION_METHODS,
  TECHNIQUE_IDS,
  UNQUANTIZED_PRECISION_METHODS,
} from "../../lib/vocab.js";

export const GET: APIRoute = ({ site }) => {
  const root = resolveSiteBaseUrl(site, process.env.BASE_PATH);

  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${root}schema/export-metadata.schema.json`,
    title: "Hyperflare Catalogue Optional Empirical Sidecar (flare-catalogue.json)",
    description:
      "Optional lightweight companion JSON placed at the root of a Hyperflare core repository branch to publish post-export benchmarks (tok/s, KV cache, KLD + kld_origin) and external pre-quantizer metadata (EXL3, BVT, PRQ, TrellisMX, BPW, components) that model.safetensors does not store. Structural metadata (hardware, TP, VRAM, offload, capabilities) is already extracted directly from model.safetensors.",
    type: "object",
    additionalProperties: false,
    required: ["schema_version"],
    properties: {
      schema_version: { const: 1 },
      base_model: {
        type: "string",
        format: "uri",
        description: "Upstream base model repository root URL on Hugging Face or ModelScope.",
      },
      variant: {
        type: "object",
        additionalProperties: false,
        required: ["id", "name"],
        properties: {
          id: {
            type: "string",
            pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
            maxLength: MAX_SLUG_LENGTH,
            not: { const: "base" },
          },
          name: {
            type: "string",
            minLength: 1,
            maxLength: MAX_SHORT_TEXT_LENGTH,
            pattern: "\\S",
          },
          base_model: { type: "string", format: "uri" },
        },
      },
      quant: {
        type: "object",
        additionalProperties: false,
        required: ["method"],
        properties: {
          method: { type: "string", enum: [...PRECISION_METHODS] },
          bpw: { type: "number", exclusiveMinimum: 0 },
          components: {
            type: "array",
            maxItems: 32,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["scope", "method"],
              properties: {
                scope: { type: "string", enum: [...COMPONENT_SCOPE_IDS] },
                method: { type: "string", enum: [...PRECISION_METHODS] },
                bpw: { type: "number", exclusiveMinimum: 0 },
              },
            },
          },
          details: {
            type: "string",
            minLength: 1,
            maxLength: MAX_LONG_TEXT_LENGTH,
            pattern: "\\S",
          },
        },
        allOf: [
          {
            if: {
              anyOf: [
                { properties: { method: { enum: ["mixed", "other"] } }, required: ["method"] },
                {
                  properties: {
                    components: {
                      contains: { properties: { scope: { const: "other" } }, required: ["scope"] },
                    },
                  },
                  required: ["components"],
                },
              ],
            },
            then: { required: ["details"] },
          },
        ],
      },
      techniques: {
        type: "array",
        maxItems: 16,
        uniqueItems: true,
        items: { type: "string", enum: [...TECHNIQUE_IDS] },
      },
      metrics: {
        type: "object",
        additionalProperties: false,
        description: `Empirical performance and quality metrics. Note: kld is rejected on unquantized precisions (${[...UNQUANTIZED_PRECISION_METHODS].join(", ")}).`,
        properties: {
          decode_c1_tps: { type: "number", exclusiveMinimum: 0 },
          decode_peak_tps: { type: "number", exclusiveMinimum: 0 },
          decode_peak_concurrency: { type: "integer", minimum: 1 },
          prefill_tps: { type: "number", exclusiveMinimum: 0 },
          kld: { type: "number", minimum: 0 },
          kld_origin: { type: "string", enum: [...KLD_ORIGINS] },
          context_tokens: { type: "integer", minimum: 1 },
          kv_cache_tokens: { type: "integer", minimum: 1 },
          source: { type: "string", enum: [...METRICS_SOURCES] },
          notes: {
            type: "string",
            minLength: 1,
            maxLength: MAX_METRICS_NOTES_LENGTH,
            pattern: "\\S",
          },
        },
        dependentRequired: {
          decode_peak_concurrency: ["decode_peak_tps"],
          kld_origin: ["kld"],
        },
        anyOf: [
          { required: ["decode_c1_tps"] },
          { required: ["decode_peak_tps"] },
          { required: ["prefill_tps"] },
          { required: ["kld"] },
          { required: ["context_tokens"] },
          { required: ["kv_cache_tokens"] },
        ],
      },
      notes: {
        type: "string",
        minLength: 1,
        maxLength: MAX_LONG_TEXT_LENGTH,
        pattern: "\\S",
      },
    },
    allOf: [
      {
        if: {
          properties: {
            quant: {
              properties: { method: { enum: [...UNQUANTIZED_PRECISION_METHODS] } },
              required: ["method"],
            },
          },
          required: ["quant"],
        },
        then: {
          properties: {
            metrics: {
              not: { required: ["kld"] },
            },
          },
        },
      },
    ],
  };

  return new Response(`${JSON.stringify(schema, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
