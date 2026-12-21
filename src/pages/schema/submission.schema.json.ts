import path from "node:path";
import type { APIRoute } from "astro";
import { loadCatalogue } from "../../lib/loader.js";
import { MAX_LONG_TEXT_LENGTH, MAX_METRICS_NOTES_LENGTH, MAX_SHORT_TEXT_LENGTH } from "../../lib/schema.js";
import { MAX_SLUG_LENGTH } from "../../lib/slug.js";
import { MAX_CORES_PER_SUBMISSION, MAX_TP_ENTRIES } from "../../lib/submission.js";
import {
  ALLOWED_HOSTS,
  COMPONENT_SCOPE_IDS,
  HARDWARE_LIST,
  METRICS_SOURCES,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
  UNQUANTIZED_PRECISION_METHODS,
} from "../../lib/vocab.js";

export const GET: APIRoute = () => {
  const { catalogue } = loadCatalogue(path.resolve(process.cwd(), "cores"));
  const existingReleaseIds = catalogue.releases.map((r) => r.releaseId);

  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "https://kyonjova.github.io/hyperflare-core-catalogue/schema/submission.schema.json",
    title: "Hyperflare Core Catalogue Submission Payload",
    description:
      "Structured JSON payload embedded between <!-- hyperflare-submission-start --> and <!-- hyperflare-submission-end --> markers in a GitHub Issue on kyonjova/hyperflare-core-catalogue.",
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "release", "variant", "cores"],
    properties: {
      schemaVersion: { const: 1 },
      release: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["mode", "releaseId"],
            properties: {
              mode: { const: "existing" },
              releaseId: {
                type: "string",
                enum: existingReleaseIds,
              },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["mode", "name", "company", "family", "type", "base_model"],
            properties: {
              mode: { const: "new" },
              name: { type: "string", minLength: 1, maxLength: MAX_SHORT_TEXT_LENGTH },
              company: { type: "string", minLength: 1, maxLength: MAX_SHORT_TEXT_LENGTH },
              family: { type: "string", minLength: 1, maxLength: MAX_SHORT_TEXT_LENGTH },
              type: { type: "string", enum: [...RELEASE_TYPES] },
              base_model: {
                type: "string",
                format: "uri",
                description: `Two-segment HTTPS repository URL on an allowed host (${Object.keys(ALLOWED_HOSTS).join(", ")}).`,
              },
            },
          },
        ],
      },
      variant: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["mode"],
            properties: { mode: { const: "base" } },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["mode", "variantId"],
            properties: {
              mode: { const: "existing" },
              variantId: {
                type: "string",
                pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
                maxLength: MAX_SLUG_LENGTH,
              },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["mode", "id", "name"],
            properties: {
              mode: { const: "new" },
              id: {
                type: "string",
                pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
                maxLength: MAX_SLUG_LENGTH,
                not: { const: "base" },
              },
              name: { type: "string", minLength: 1, maxLength: MAX_SHORT_TEXT_LENGTH },
              base_model: { type: "string", format: "uri" },
            },
          },
        ],
      },
      cores: {
        type: "array",
        minItems: 1,
        maxItems: MAX_CORES_PER_SUBMISSION,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["url", "hardware", "tp", "quant"],
          properties: {
            url: {
              type: "string",
              format: "uri",
              description: `HTTPS repository, /tree/<ref>, or /blob/<ref>/<file> URL on ${Object.keys(ALLOWED_HOSTS).join(", ")}.`,
            },
            hardware: {
              type: "string",
              enum: HARDWARE_LIST.map((h) => h.id),
            },
            build: {
              type: "string",
              pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
              maxLength: MAX_SLUG_LENGTH,
            },
            tp: {
              type: "array",
              minItems: 1,
              maxItems: MAX_TP_ENTRIES,
              uniqueItems: true,
              items: { type: "integer", minimum: 1 },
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
                details: { type: "string", minLength: 1, maxLength: MAX_LONG_TEXT_LENGTH },
              },
            },
            techniques: {
              type: "array",
              uniqueItems: true,
              items: { type: "string", enum: [...TECHNIQUE_IDS] },
            },
            notes: { type: "string", minLength: 1, maxLength: MAX_LONG_TEXT_LENGTH },
            metrics: {
              type: "object",
              additionalProperties: false,
              description: `Optional reported performance & quality metrics. Note: kld is rejected when quant.method is unquantized (${[...UNQUANTIZED_PRECISION_METHODS].join(", ")}).`,
              properties: {
                decode_c1_tps: { type: "number", exclusiveMinimum: 0 },
                decode_peak_tps: { type: "number", exclusiveMinimum: 0 },
                decode_peak_concurrency: { type: "integer", minimum: 1 },
                prefill_tps: { type: "number", exclusiveMinimum: 0 },
                kld: { type: "number", minimum: 0 },
                context_tokens: { type: "integer", minimum: 1 },
                kv_cache_tokens: { type: "integer", minimum: 1 },
                source: { type: "string", enum: [...METRICS_SOURCES] },
                notes: { type: "string", minLength: 1, maxLength: MAX_METRICS_NOTES_LENGTH },
              },
              dependentRequired: {
                decode_peak_concurrency: ["decode_peak_tps"],
              },
            },
          },
        },
      },
    },
    "x-vocabularies": {
      hardware: HARDWARE_LIST,
      unquantizedPrecisionMethods: [...UNQUANTIZED_PRECISION_METHODS],
    },
  };

  return new Response(`${JSON.stringify(schema, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
