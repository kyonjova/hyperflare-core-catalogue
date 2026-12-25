import { isValidSlug, slugify } from "./slug.js";
import type { ValidationIssue } from "./types.js";
import {
  coreIdentityKey,
  coreRepoHardwareKey,
  parseBaseModelUrl,
  parseCoreUrl,
} from "./url.js";
import {
  COMPONENT_SCOPE_IDS,
  HARDWARE_MAP,
  KLD_ORIGINS,
  METRICS_SOURCES,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
  UNQUANTIZED_PRECISION_METHODS,
  type PrecisionMethod,
} from "./vocab.js";

export const MAX_SHORT_TEXT_LENGTH = 120;
export const MAX_LONG_TEXT_LENGTH = 2000;
export const MAX_METRICS_NOTES_LENGTH = 500;

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const FORBIDDEN_VARIANT_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

const ALLOWED_RELEASE_KEYS: ReadonlySet<string> = new Set([
  "name",
  "company",
  "family",
  "type",
  "base_model",
  "variants",
  "cores",
]);

const ALLOWED_VARIANT_KEYS: ReadonlySet<string> = new Set(["name", "base_model"]);

const ALLOWED_CORE_KEYS: ReadonlySet<string> = new Set([
  "url",
  "hardware",
  "build",
  "variant",
  "tp",
  "added",
  "quant",
  "techniques",
  "metrics",
  "notes",
]);

export const ALLOWED_METRICS_KEYS: ReadonlySet<string> = new Set([
  "decode_c1_tps",
  "decode_peak_tps",
  "decode_peak_concurrency",
  "prefill_tps",
  "kld",
  "kld_origin",
  "context_tokens",
  "kv_cache_tokens",
  "source",
  "notes",
]);

const NUMERIC_METRIC_KEYS = [
  "decode_c1_tps",
  "decode_peak_tps",
  "prefill_tps",
  "kld",
  "context_tokens",
  "kv_cache_tokens",
] as const;

const ALLOWED_QUANT_KEYS: ReadonlySet<string> = new Set([
  "method",
  "bpw",
  "components",
  "details",
]);

const ALLOWED_QUANT_COMPONENT_KEYS: ReadonlySet<string> = new Set(["scope", "method", "bpw"]);

function checkAllowedKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
  push: (field: string, message: string) => void,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      const field = prefix ? `${prefix}.${key}` : key;
      push(field, `Unknown property "${key}" (allowed: ${Array.from(allowed).join(", ")})`);
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const parts = value.split("-").map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (y === undefined || m === undefined || d === undefined) {
    return false;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m - 1 &&
    date.getUTCDate() === d
  );
}

export function validateReleaseFile(
  file: string,
  companySlug: string,
  releaseId: string,
  raw: unknown,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (field: string, message: string) => issues.push({ file, field, message });

  if (!isValidSlug(companySlug)) {
    push("path", `Company folder "${companySlug}" must be a lowercase hyphenated slug`);
  }
  if (!isValidSlug(releaseId)) {
    push("path", `Release filename "${releaseId}" must be a lowercase hyphenated slug`);
  }

  if (!isRecord(raw)) {
    push("root", "Release file must be a YAML mapping");
    return issues;
  }

  checkAllowedKeys(raw, ALLOWED_RELEASE_KEYS, "", push);

  if (!isNonEmptyString(raw.name)) {
    push("name", "`name` must be a non-empty string");
  } else if (raw.name.length > MAX_SHORT_TEXT_LENGTH) {
    push("name", `\`name\` must be at most ${MAX_SHORT_TEXT_LENGTH} characters`);
  }

  if (!isNonEmptyString(raw.company)) {
    push("company", "`company` must be a non-empty string");
  } else if (raw.company.length > MAX_SHORT_TEXT_LENGTH) {
    push("company", `\`company\` must be at most ${MAX_SHORT_TEXT_LENGTH} characters`);
  }

  if (!isNonEmptyString(raw.family)) {
    push("family", "`family` must be a non-empty string");
  } else if (raw.family.length > MAX_SHORT_TEXT_LENGTH) {
    push("family", `\`family\` must be at most ${MAX_SHORT_TEXT_LENGTH} characters`);
  }

  if (typeof raw.type !== "string" || !(RELEASE_TYPES as readonly string[]).includes(raw.type)) {
    push("type", `\`type\` must be one of: ${RELEASE_TYPES.join(", ")}`);
  }

  if (!isNonEmptyString(raw.base_model)) {
    push("base_model", "`base_model` must be a non-empty URL");
  } else {
    const parsedBase = parseBaseModelUrl(raw.base_model);
    if (!parsedBase.ok) push("base_model", parsedBase.error);
  }

  const declaredVariants = new Set<string>();
  if (raw.variants !== undefined) {
    if (!isRecord(raw.variants)) {
      push("variants", "`variants` must be a mapping of variant slug to metadata");
    } else {
      for (const [variantId, variantVal] of Object.entries(raw.variants)) {
        if (FORBIDDEN_VARIANT_KEYS.has(variantId)) {
          push(`variants.${variantId}`, `Variant id "${variantId}" is forbidden`);
          continue;
        }
        if (variantId === "base") {
          push("variants.base", "`base` is reserved and cannot be redeclared");
          continue;
        }
        if (!isValidSlug(variantId)) {
          push(`variants.${variantId}`, `Variant id "${variantId}" must be a lowercase slug`);
        }
        if (!isRecord(variantVal)) {
          push(`variants.${variantId}`, "Variant entry must be a mapping");
          continue;
        }
        checkAllowedKeys(variantVal, ALLOWED_VARIANT_KEYS, `variants.${variantId}`, push);
        if (!isNonEmptyString(variantVal.name)) {
          push(`variants.${variantId}.name`, "Variant `name` must be a non-empty string");
        } else if (variantVal.name.length > MAX_SHORT_TEXT_LENGTH) {
          push(
            `variants.${variantId}.name`,
            `Variant \`name\` must be at most ${MAX_SHORT_TEXT_LENGTH} characters`,
          );
        }
        if (variantVal.base_model !== undefined) {
          if (!isNonEmptyString(variantVal.base_model)) {
            push(`variants.${variantId}.base_model`, "Variant `base_model` must be a non-empty URL");
          } else {
            const parsedVariantBase = parseBaseModelUrl(variantVal.base_model);
            if (!parsedVariantBase.ok) {
              push(`variants.${variantId}.base_model`, parsedVariantBase.error);
            }
          }
        }
        declaredVariants.add(variantId);
      }
    }
  }

  if (!Array.isArray(raw.cores)) {
    push("cores", "`cores` must be a list");
    return issues;
  }

  raw.cores.forEach((core, idx) => {
    const prefix = `cores[${idx}]`;
    if (!isRecord(core)) {
      push(prefix, "Core entry must be a YAML mapping");
      return;
    }

    checkAllowedKeys(core, ALLOWED_CORE_KEYS, prefix, push);

    if (!isNonEmptyString(core.url)) {
      push(`${prefix}.url`, "`url` must be a non-empty URL");
    } else {
      const parsedUrl = parseCoreUrl(core.url);
      if (!parsedUrl.ok) push(`${prefix}.url`, parsedUrl.error);
    }

    if (typeof core.hardware !== "string" || !Object.hasOwn(HARDWARE_MAP, core.hardware)) {
      push(
        `${prefix}.hardware`,
        `\`hardware\` must be one of: ${Object.keys(HARDWARE_MAP).join(", ")}`,
      );
    }

    if (core.build !== undefined) {
      if (typeof core.build !== "string" || !isValidSlug(core.build)) {
        push(`${prefix}.build`, "`build` must be a lowercase hyphenated slug");
      }
    }

    if (core.variant !== undefined) {
      if (typeof core.variant !== "string") {
        push(`${prefix}.variant`, "`variant` must be a string");
      } else if (core.variant !== "base" && !declaredVariants.has(core.variant)) {
        push(`${prefix}.variant`, `Unknown variant "${core.variant}" (not declared in \`variants\`)`);
      }
    }

    if (!Array.isArray(core.tp) || core.tp.length === 0) {
      push(`${prefix}.tp`, "`tp` must be a non-empty list of distinct positive integers");
    } else {
      const seenTp = new Set<number>();
      for (const value of core.tp) {
        if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
          push(`${prefix}.tp`, `Invalid TP value "${String(value)}" (must be a positive integer)`);
        } else if (seenTp.has(value)) {
          push(`${prefix}.tp`, `Duplicate TP value ${value}`);
        } else {
          seenTp.add(value);
        }
      }
    }

    if (!isValidIsoDate(core.added)) {
      push(`${prefix}.added`, "`added` must be a valid ISO date string (YYYY-MM-DD)");
    }

    if (!isRecord(core.quant)) {
      push(`${prefix}.quant`, "`quant` must be a mapping");
    } else {
      checkAllowedKeys(core.quant, ALLOWED_QUANT_KEYS, `${prefix}.quant`, push);
      const method = core.quant.method;
      if (typeof method !== "string" || !(PRECISION_METHODS as readonly string[]).includes(method)) {
        push(
          `${prefix}.quant.method`,
          `\`quant.method\` must be one of: ${PRECISION_METHODS.join(", ")}`,
        );
      }

      if (core.quant.bpw !== undefined) {
        if (typeof core.quant.bpw !== "number" || !Number.isFinite(core.quant.bpw) || core.quant.bpw <= 0) {
          push(`${prefix}.quant.bpw`, "`quant.bpw` must be a positive number");
        }
      }

      let hasOtherScope = false;
      if (core.quant.components !== undefined) {
        if (!Array.isArray(core.quant.components)) {
          push(`${prefix}.quant.components`, "`quant.components` must be a list");
        } else {
          core.quant.components.forEach((comp, cIdx) => {
            const cPrefix = `${prefix}.quant.components[${cIdx}]`;
            if (!isRecord(comp)) {
              push(cPrefix, "Component entry must be a mapping");
              return;
            }
            checkAllowedKeys(comp, ALLOWED_QUANT_COMPONENT_KEYS, cPrefix, push);
            if (typeof comp.scope !== "string" || !(COMPONENT_SCOPE_IDS as readonly string[]).includes(comp.scope)) {
              push(
                `${cPrefix}.scope`,
                `Component \`scope\` must be one of: ${COMPONENT_SCOPE_IDS.join(", ")}`,
              );
            } else if (comp.scope === "other") {
              hasOtherScope = true;
            }
            if (
              typeof comp.method !== "string" ||
              !(PRECISION_METHODS as readonly string[]).includes(comp.method)
            ) {
              push(
                `${cPrefix}.method`,
                `Component \`method\` must be one of: ${PRECISION_METHODS.join(", ")}`,
              );
            }
            if (comp.bpw !== undefined) {
              if (typeof comp.bpw !== "number" || !Number.isFinite(comp.bpw) || comp.bpw <= 0) {
                push(`${cPrefix}.bpw`, "Component `bpw` must be a positive number");
              }
            }
          });
        }
      }

      if ((method === "mixed" || method === "other" || hasOtherScope) && !isNonEmptyString(core.quant.details)) {
        push(
          `${prefix}.quant.details`,
          "`quant.details` is required when `quant.method` is `mixed`/`other` or a component uses `scope: other`",
        );
      } else if (core.quant.details !== undefined) {
        if (!isNonEmptyString(core.quant.details)) {
          push(`${prefix}.quant.details`, "`quant.details` must be a non-empty string when present");
        } else if (core.quant.details.length > MAX_LONG_TEXT_LENGTH) {
          push(
            `${prefix}.quant.details`,
            `\`quant.details\` must be at most ${MAX_LONG_TEXT_LENGTH} characters`,
          );
        }
      }
    }

    if (core.techniques !== undefined) {
      if (!Array.isArray(core.techniques)) {
        push(`${prefix}.techniques`, "`techniques` must be a list");
      } else {
        const seenTech = new Set<string>();
        for (const tech of core.techniques) {
          if (typeof tech !== "string" || !(TECHNIQUE_IDS as readonly string[]).includes(tech)) {
            push(
              `${prefix}.techniques`,
              `Unknown technique "${String(tech)}" (allowed: ${TECHNIQUE_IDS.join(", ")})`,
            );
          } else if (seenTech.has(tech)) {
            push(`${prefix}.techniques`, `Duplicate technique "${tech}"`);
          } else {
            seenTech.add(tech);
          }
        }
      }
    }

    if (core.metrics !== undefined) {
      const mPrefix = `${prefix}.metrics`;
      if (!isRecord(core.metrics)) {
        push(mPrefix, "`metrics` must be a mapping");
      } else {
        const metrics = core.metrics;
        checkAllowedKeys(metrics, ALLOWED_METRICS_KEYS, mPrefix, push);

        const hasAnyNumericMetric = NUMERIC_METRIC_KEYS.some(
          (field) => metrics[field] !== undefined,
        );
        if (!hasAnyNumericMetric) {
          push(
            mPrefix,
            "`metrics` must include at least one numeric metric (`decode_c1_tps`, `decode_peak_tps`, `prefill_tps`, `kld`, `context_tokens`, or `kv_cache_tokens`)",
          );
        }

        for (const field of ["decode_c1_tps", "decode_peak_tps", "prefill_tps"] as const) {
          const val = core.metrics[field];
          if (val !== undefined && (typeof val !== "number" || !Number.isFinite(val) || val <= 0)) {
            push(`${mPrefix}.${field}`, `\`metrics.${field}\` must be a finite positive number`);
          }
        }

        for (const field of [
          "decode_peak_concurrency",
          "context_tokens",
          "kv_cache_tokens",
        ] as const) {
          const val = core.metrics[field];
          if (val !== undefined && (typeof val !== "number" || !Number.isSafeInteger(val) || val <= 0)) {
            push(`${mPrefix}.${field}`, `\`metrics.${field}\` must be a positive integer`);
          }
        }

        if (
          core.metrics.decode_peak_concurrency !== undefined &&
          core.metrics.decode_peak_tps === undefined
        ) {
          push(
            `${mPrefix}.decode_peak_concurrency`,
            "`metrics.decode_peak_concurrency` requires `metrics.decode_peak_tps` to also be present",
          );
        }

        if (core.metrics.kld !== undefined) {
          const quantMethod =
            isRecord(core.quant) && typeof core.quant.method === "string"
              ? core.quant.method
              : undefined;
          if (
            quantMethod !== undefined &&
            UNQUANTIZED_PRECISION_METHODS.has(quantMethod as PrecisionMethod)
          ) {
            push(
              `${mPrefix}.kld`,
              `\`metrics.kld\` is not allowed for unquantized precision method "${quantMethod}" (KLD only applies to quantized cores)`,
            );
          }
          if (
            typeof core.metrics.kld !== "number" ||
            !Number.isFinite(core.metrics.kld) ||
            core.metrics.kld < 0
          ) {
            push(`${mPrefix}.kld`, "`metrics.kld` must be a finite non-negative number");
          }
        }

        if (core.metrics.kld_origin !== undefined) {
          if (core.metrics.kld === undefined) {
            push(
              `${mPrefix}.kld_origin`,
              "`metrics.kld_origin` requires `metrics.kld` to also be present",
            );
          }
          if (
            typeof core.metrics.kld_origin !== "string" ||
            !(KLD_ORIGINS as readonly string[]).includes(core.metrics.kld_origin)
          ) {
            push(
              `${mPrefix}.kld_origin`,
              `\`metrics.kld_origin\` must be one of: ${KLD_ORIGINS.join(", ")}`,
            );
          }
        }

        if (core.metrics.source !== undefined) {
          if (
            typeof core.metrics.source !== "string" ||
            !(METRICS_SOURCES as readonly string[]).includes(core.metrics.source)
          ) {
            push(
              `${mPrefix}.source`,
              `\`metrics.source\` must be one of: ${METRICS_SOURCES.join(", ")}`,
            );
          }
        }

        if (core.metrics.notes !== undefined) {
          if (!isNonEmptyString(core.metrics.notes)) {
            push(`${mPrefix}.notes`, "`metrics.notes` must be a non-empty string when present");
          } else if (core.metrics.notes.length > MAX_METRICS_NOTES_LENGTH) {
            push(
              `${mPrefix}.notes`,
              `\`metrics.notes\` must be at most ${MAX_METRICS_NOTES_LENGTH} characters`,
            );
          }
        }
      }
    }

    if (core.notes !== undefined) {
      if (!isNonEmptyString(core.notes)) {
        push(`${prefix}.notes`, "`notes` must be a non-empty string when present");
      } else if (core.notes.length > MAX_LONG_TEXT_LENGTH) {
        push(`${prefix}.notes`, `\`notes\` must be at most ${MAX_LONG_TEXT_LENGTH} characters`);
      }
    }
  });

  return issues;
}

export interface RawCatalogueFileInput {
  file: string;
  companySlug: string;
  releaseId: string;
  data: unknown;
}

export function validateCatalogueFiles(files: RawCatalogueFileInput[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seenReleaseIds = new Map<string, string>();

  type IdentityOccurrence = { file: string; idx: number; build?: string };
  const identityMap = new Map<string, IdentityOccurrence>();
  const repoHardwareGroups = new Map<string, IdentityOccurrence[]>();
  const publisherSlugOwner = new Map<
    string,
    { canonicalKey: string; publisher: string; file: string }
  >();

  for (const entry of files) {
    const fileIssues = validateReleaseFile(entry.file, entry.companySlug, entry.releaseId, entry.data);
    issues.push(...fileIssues);

    const prevFile = seenReleaseIds.get(entry.releaseId);
    if (prevFile) {
      issues.push({
        file: entry.file,
        field: "path",
        message: `Duplicate release id "${entry.releaseId}" (already defined in ${prevFile})`,
      });
    } else {
      seenReleaseIds.set(entry.releaseId, entry.file);
    }

    if (!isRecord(entry.data) || !Array.isArray(entry.data.cores)) continue;

    entry.data.cores.forEach((core, idx) => {
      if (!isRecord(core) || typeof core.url !== "string" || typeof core.hardware !== "string") return;
      const parsed = parseCoreUrl(core.url);
      if (!parsed.ok) return;

      const build = typeof core.build === "string" ? core.build : undefined;
      const idKey = coreIdentityKey(parsed.host, parsed.publisher, parsed.repo, core.hardware, build);
      const existing = identityMap.get(idKey);
      if (existing) {
        issues.push({
          file: entry.file,
          field: `cores[${idx}]`,
          message: `Duplicate core identity "${idKey}" (already defined in ${existing.file} cores[${existing.idx}]; use distinct \`build\` slugs if this repo publishes multiple builds for ${core.hardware})`,
        });
      } else {
        identityMap.set(idKey, { file: entry.file, idx, build });
      }

      const rhKey = coreRepoHardwareKey(parsed.host, parsed.publisher, parsed.repo, core.hardware);
      const group = repoHardwareGroups.get(rhKey) ?? [];
      group.push({ file: entry.file, idx, build });
      repoHardwareGroups.set(rhKey, group);

      const pubSlug = slugify(parsed.publisher);
      const pubCanonical = `${parsed.host}:${parsed.publisher.toLowerCase()}`;
      if (pubSlug) {
        const prevPub = publisherSlugOwner.get(pubSlug);
        if (prevPub && prevPub.canonicalKey !== pubCanonical) {
          issues.push({
            file: entry.file,
            field: `cores[${idx}].url`,
            message: `Publisher "${parsed.publisher}" (${parsed.host}) collides on slug "${pubSlug}" with "${prevPub.publisher}" (${prevPub.file})`,
          });
        } else if (!prevPub) {
          publisherSlugOwner.set(pubSlug, {
            canonicalKey: pubCanonical,
            publisher: parsed.publisher,
            file: entry.file,
          });
        }
      }
    });
  }

  for (const [rhKey, group] of repoHardwareGroups.entries()) {
    if (group.length < 2) continue;
    for (const occ of group) {
      if (!occ.build) {
        issues.push({
          file: occ.file,
          field: `cores[${occ.idx}].build`,
          message: `Multiple entries share "${rhKey}", so every entry in this group must specify a non-empty \`build\` slug`,
        });
      }
    }
  }

  return issues;
}
