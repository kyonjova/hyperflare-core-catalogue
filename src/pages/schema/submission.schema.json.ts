import type { APIRoute } from "astro";
import { loadProjectCatalogue } from "../../lib/loader.js";
import { MAX_LONG_TEXT_LENGTH, MAX_METRICS_NOTES_LENGTH, MAX_SHORT_TEXT_LENGTH } from "../../lib/schema.js";
import { MAX_SLUG_LENGTH } from "../../lib/slug.js";
import {
  MAX_CORES_PER_SUBMISSION,
  MAX_QUANT_COMPONENTS,
  MAX_TECHNIQUES,
  MAX_TP_ENTRIES,
} from "../../lib/submission.js";
import { resolveSiteBaseUrl } from "../../lib/url.js";
import {
  ALLOWED_HOSTS,
  COMPONENT_SCOPE_IDS,
  HARDWARE_LIST,
  KLD_ORIGINS,
  METRICS_SOURCES,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
  UNQUANTIZED_PRECISION_METHODS,
} from "../../lib/vocab.js";

export const GET: APIRoute = ({ site }) => {
  const catalogue = loadProjectCatalogue({ includeHubMetadata: false });
  const existingReleaseIds = catalogue.releases.map((r) => r.releaseId);
  const root = resolveSiteBaseUrl(site, process.env.BASE_PATH);

  const metricsSchema = {
    type: "object",
    additionalProperties: false,
    description: `Reported performance & quality metrics. Note: kld is rejected when quant.method is unquantized (${[...UNQUANTIZED_PRECISION_METHODS].join(", ")}).`,
    properties: {
      decode_c1_tps: { type: "number", exclusiveMinimum: 0 },
      decode_peak_tps: { type: "number", exclusiveMinimum: 0 },
      decode_peak_concurrency: { type: "integer", minimum: 1 },
      prefill_tps: { type: "number", exclusiveMinimum: 0 },
      kld: { type: "number", minimum: 0 },
      kld_origin: {
        type: "string",
        enum: [...KLD_ORIGINS],
        description:
          'Provenance of `kld`: "measured" (measured directly on the Flare core) or "upstream" (inherited from the source quantized checkpoint). Requires `kld`.',
      },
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
    anyOf: [
      { required: ["decode_c1_tps"] },
      { required: ["decode_peak_tps"] },
      { required: ["prefill_tps"] },
      { required: ["kld"] },
      { required: ["context_tokens"] },
      { required: ["kv_cache_tokens"] },
    ],
    dependentRequired: {
      decode_peak_concurrency: ["decode_peak_tps"],
      kld_origin: ["kld"],
    },
  };

  const addCoresPayloadSchema = {
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "release", "variant", "cores"],
    allOf: [
      {
        if: {
          properties: {
            release: {
              type: "object",
              properties: { mode: { const: "new" } },
              required: ["mode"],
            },
          },
          required: ["release"],
        },
        then: {
          not: {
            properties: {
              variant: {
                properties: { mode: { const: "existing" } },
                required: ["mode"],
              },
            },
            required: ["variant"],
          },
        },
      },
    ],
    properties: {
      schemaVersion: { const: 1 },
      mode: { const: "add_cores" },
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
              name: {
                type: "string",
                minLength: 1,
                maxLength: MAX_SHORT_TEXT_LENGTH,
                pattern: "\\S",
              },
              company: {
                type: "string",
                minLength: 1,
                maxLength: MAX_SHORT_TEXT_LENGTH,
                pattern: "\\S",
              },
              family: {
                type: "string",
                minLength: 1,
                maxLength: MAX_SHORT_TEXT_LENGTH,
                pattern: "\\S",
              },
              type: { type: "string", enum: [...RELEASE_TYPES] },
              base_model: {
                type: "string",
                format: "uri",
                description: `Repository root HTTPS URL on an allowed host (${Object.keys(ALLOWED_HOSTS).join(", ")}; ModelScope uses /models/<owner>/<repo>).`,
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
              name: {
                type: "string",
                minLength: 1,
                maxLength: MAX_SHORT_TEXT_LENGTH,
                pattern: "\\S",
              },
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
          allOf: [
            {
              if: {
                properties: {
                  quant: {
                    type: "object",
                    properties: {
                      method: { enum: [...UNQUANTIZED_PRECISION_METHODS] },
                    },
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
            {
              if: {
                properties: {
                  quant: {
                    type: "object",
                    anyOf: [
                      {
                        properties: { method: { enum: ["mixed", "other"] } },
                        required: ["method"],
                      },
                      {
                        properties: {
                          components: {
                            type: "array",
                            contains: {
                              type: "object",
                              properties: { scope: { const: "other" } },
                              required: ["scope"],
                            },
                          },
                        },
                        required: ["components"],
                      },
                    ],
                  },
                },
                required: ["quant"],
              },
              then: {
                properties: {
                  quant: {
                    required: ["details"],
                  },
                },
              },
            },
          ],
          properties: {
            url: {
              type: "string",
              format: "uri",
              description: `HTTPS repository, /tree/<ref>, or /blob/<ref>/<file> URL on ${Object.keys(ALLOWED_HOSTS).join(", ")} (ModelScope uses /models/<owner>/<repo>[/files|/tree/<ref>|/blob/<ref>/<file>|/file/view/<ref>/<file>]).`,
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
                  maxItems: MAX_QUANT_COMPONENTS,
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
            },
            techniques: {
              type: "array",
              maxItems: MAX_TECHNIQUES,
              uniqueItems: true,
              items: { type: "string", enum: [...TECHNIQUE_IDS] },
            },
            notes: {
              type: "string",
              minLength: 1,
              maxLength: MAX_LONG_TEXT_LENGTH,
              pattern: "\\S",
            },
            metrics: metricsSchema,
          },
        },
      },
    },
  };

  const updateMetricsPayloadSchema = {
    type: "object",
    additionalProperties: false,
    required: ["schemaVersion", "mode", "releaseId", "coreId", "metrics"],
    properties: {
      schemaVersion: { const: 1 },
      mode: { const: "update_metrics" },
      releaseId: {
        type: "string",
        enum: existingReleaseIds,
      },
      coreId: {
        type: "string",
        minLength: 1,
        pattern: "^[a-z0-9-]+:[^\\s:]+:[a-z0-9-]+:[a-z0-9-]*$",
        description: "Canonical core identity (`cores[].id` from /catalogue.json).",
      },
      metrics: metricsSchema,
    },
  };

  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${root}schema/submission.schema.json`,
    title: "Hyperflare Core Catalogue Submission Payload",
    description:
      "Structured JSON payload embedded between <!-- hyperflare-submission-start --> and <!-- hyperflare-submission-end --> markers in a GitHub Issue on kyonjova/hyperflare-core-catalogue.",
    oneOf: [addCoresPayloadSchema, updateMetricsPayloadSchema],
    "x-vocabularies": {
      hardware: HARDWARE_LIST,
      unquantizedPrecisionMethods: [...UNQUANTIZED_PRECISION_METHODS],
    },
  };

  return new Response(`${JSON.stringify(schema, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
