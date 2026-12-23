import { ALLOWED_METRICS_KEYS, MAX_LONG_TEXT_LENGTH, MAX_METRICS_NOTES_LENGTH, MAX_SHORT_TEXT_LENGTH } from "./schema.js";
import { isValidSlug } from "./slug.js";
import type { CoreMetrics, KldOrigin, MetricsSource, QuantComponent, QuantInfo } from "./types.js";
import { parseBaseModelUrl } from "./url.js";
import {
  COMPONENT_SCOPE_IDS,
  KLD_ORIGINS,
  METRICS_SOURCES,
  PRECISION_METHODS,
  TECHNIQUE_IDS,
  UNQUANTIZED_PRECISION_METHODS,
  type ComponentScope,
  type PrecisionMethod,
  type TechniqueId,
} from "./vocab.js";

export const MAX_EXPORT_METADATA_BYTES = 128 * 1024;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_ROOT_KEYS = new Set([
  "schema_version",
  "base_model",
  "variant",
  "quant",
  "techniques",
  "metrics",
  "notes",
]);
const ALLOWED_VARIANT_KEYS = new Set(["id", "name", "base_model"]);
const ALLOWED_QUANT_KEYS = new Set(["method", "bpw", "components", "details"]);
const ALLOWED_COMPONENT_KEYS = new Set(["scope", "method", "bpw"]);

export interface FlareExportMetadata {
  schema_version: 1;
  base_model?: string;
  variant?: {
    id: string;
    name: string;
    base_model?: string;
  };
  quant?: QuantInfo;
  techniques?: TechniqueId[];
  metrics?: CoreMetrics;
  notes?: string;
}

export type ParseExportMetadataResult =
  | { ok: true; data: FlareExportMetadata }
  | { ok: false; error: string };

const utf8Encoder = new TextEncoder();

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasForbiddenKeys(v: unknown, depth = 0): boolean {
  if (depth > 16 || v === null || typeof v !== "object") return false;
  if (Array.isArray(v)) return v.some((x) => hasForbiddenKeys(x, depth + 1));
  for (const k of Object.getOwnPropertyNames(v)) {
    if (FORBIDDEN_KEYS.has(k)) return true;
    if (hasForbiddenKeys((v as Record<string, unknown>)[k], depth + 1)) return true;
  }
  return false;
}

function findUnknownKey(obj: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
  for (const k of Object.keys(obj)) {
    if (!allowed.has(k)) return k;
  }
  return null;
}

/**
 * Strictly parse and validate an optional `flare-catalogue.json` empirical sidecar.
 * Never accepts or extracts shell commands.
 */
export function parseExportMetadataJson(rawText: string): ParseExportMetadataResult {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { ok: false, error: "flare-catalogue.json is empty" };
  }
  if (utf8Encoder.encode(rawText).byteLength > MAX_EXPORT_METADATA_BYTES) {
    return {
      ok: false,
      error: `flare-catalogue.json exceeds ${MAX_EXPORT_METADATA_BYTES} bytes`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: "Invalid JSON in flare-catalogue.json" };
  }

  if (!isRecord(parsed) || hasForbiddenKeys(parsed)) {
    return { ok: false, error: "flare-catalogue.json must be a safe JSON object" };
  }

  const badRoot = findUnknownKey(parsed, ALLOWED_ROOT_KEYS);
  if (badRoot) return { ok: false, error: `Unknown root key "${badRoot}"` };

  if (parsed.schema_version !== 1) {
    return { ok: false, error: "`schema_version` must be 1" };
  }

  const out: FlareExportMetadata = { schema_version: 1 };

  if (parsed.base_model !== undefined) {
    if (typeof parsed.base_model !== "string" || !parseBaseModelUrl(parsed.base_model).ok) {
      return { ok: false, error: "`base_model` must be a valid repository root URL" };
    }
    out.base_model = parsed.base_model.trim();
  }

  if (parsed.variant !== undefined) {
    if (!isRecord(parsed.variant)) {
      return { ok: false, error: "`variant` must be an object" };
    }
    const badVar = findUnknownKey(parsed.variant, ALLOWED_VARIANT_KEYS);
    if (badVar) return { ok: false, error: `Unknown variant key "${badVar}"` };
    if (
      typeof parsed.variant.id !== "string" ||
      parsed.variant.id === "base" ||
      !isValidSlug(parsed.variant.id)
    ) {
      return { ok: false, error: "`variant.id` must be a valid non-'base' slug" };
    }
    if (
      typeof parsed.variant.name !== "string" ||
      parsed.variant.name.trim().length === 0 ||
      parsed.variant.name.trim().length > MAX_SHORT_TEXT_LENGTH
    ) {
      return { ok: false, error: "`variant.name` must be a non-empty string" };
    }
    let varBase: string | undefined;
    if (parsed.variant.base_model !== undefined) {
      if (
        typeof parsed.variant.base_model !== "string" ||
        !parseBaseModelUrl(parsed.variant.base_model).ok
      ) {
        return { ok: false, error: "`variant.base_model` must be a valid repository root URL" };
      }
      varBase = parsed.variant.base_model.trim();
    }
    out.variant = {
      id: parsed.variant.id,
      name: parsed.variant.name.trim(),
      ...(varBase ? { base_model: varBase } : {}),
    };
  }

  if (parsed.quant !== undefined) {
    if (!isRecord(parsed.quant)) return { ok: false, error: "`quant` must be an object" };
    const badQ = findUnknownKey(parsed.quant, ALLOWED_QUANT_KEYS);
    if (badQ) return { ok: false, error: `Unknown quant key "${badQ}"` };
    if (
      typeof parsed.quant.method !== "string" ||
      !(PRECISION_METHODS as readonly string[]).includes(parsed.quant.method)
    ) {
      return { ok: false, error: "`quant.method` is not a valid precision method" };
    }
    const quant: QuantInfo = { method: parsed.quant.method as PrecisionMethod };
    if (parsed.quant.bpw !== undefined) {
      if (typeof parsed.quant.bpw !== "number" || !Number.isFinite(parsed.quant.bpw) || parsed.quant.bpw <= 0) {
        return { ok: false, error: "`quant.bpw` must be a positive number" };
      }
      quant.bpw = parsed.quant.bpw;
    }
    if (parsed.quant.components !== undefined) {
      if (!Array.isArray(parsed.quant.components) || parsed.quant.components.length > 32) {
        return { ok: false, error: "`quant.components` must be an array of at most 32 entries" };
      }
      const comps: QuantComponent[] = [];
      for (const item of parsed.quant.components) {
        if (!isRecord(item)) return { ok: false, error: "Invalid quant component" };
        const badC = findUnknownKey(item, ALLOWED_COMPONENT_KEYS);
        if (badC) return { ok: false, error: `Unknown component key "${badC}"` };
        if (
          typeof item.scope !== "string" ||
          !(COMPONENT_SCOPE_IDS as readonly string[]).includes(item.scope) ||
          typeof item.method !== "string" ||
          !(PRECISION_METHODS as readonly string[]).includes(item.method)
        ) {
          return { ok: false, error: "Invalid component scope or method" };
        }
        const c: QuantComponent = {
          scope: item.scope as ComponentScope,
          method: item.method as PrecisionMethod,
        };
        if (item.bpw !== undefined) {
          if (typeof item.bpw !== "number" || !Number.isFinite(item.bpw) || item.bpw <= 0) {
            return { ok: false, error: "Component bpw must be a positive number" };
          }
          c.bpw = item.bpw;
        }
        comps.push(c);
      }
      if (comps.length > 0) quant.components = comps;
    }
    if (parsed.quant.details !== undefined) {
      if (
        typeof parsed.quant.details !== "string" ||
        parsed.quant.details.trim().length === 0 ||
        parsed.quant.details.length > MAX_LONG_TEXT_LENGTH
      ) {
        return { ok: false, error: "`quant.details` must be a non-empty string" };
      }
      quant.details = parsed.quant.details.trim();
    }
    const needsDetails =
      quant.method === "mixed" ||
      quant.method === "other" ||
      Boolean(quant.components?.some((c) => c.scope === "other"));
    if (needsDetails && !quant.details) {
      return {
        ok: false,
        error: '`quant.details` is required when `quant.method` is "mixed"/"other" or a component uses `scope: "other"`',
      };
    }
    out.quant = quant;
  }

  if (parsed.techniques !== undefined) {
    if (!Array.isArray(parsed.techniques) || parsed.techniques.length > 16) {
      return { ok: false, error: "`techniques` must be an array" };
    }
    const techs: TechniqueId[] = [];
    for (const t of parsed.techniques) {
      if (typeof t !== "string" || !(TECHNIQUE_IDS as readonly string[]).includes(t)) {
        return { ok: false, error: `Unknown technique "${String(t)}"` };
      }
      if (!techs.includes(t as TechniqueId)) techs.push(t as TechniqueId);
    }
    if (techs.length > 0) out.techniques = techs;
  }

  if (parsed.metrics !== undefined) {
    if (!isRecord(parsed.metrics)) return { ok: false, error: "`metrics` must be an object" };
    const badM = findUnknownKey(parsed.metrics, ALLOWED_METRICS_KEYS);
    if (badM) return { ok: false, error: `Unknown metrics key "${badM}"` };
    const m: CoreMetrics = {};
    for (const k of ["decode_c1_tps", "decode_peak_tps", "prefill_tps"] as const) {
      const val = parsed.metrics[k];
      if (val !== undefined) {
        if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) {
          return { ok: false, error: `metrics.${k} must be a positive number` };
        }
        m[k] = val;
      }
    }
    for (const k of ["decode_peak_concurrency", "context_tokens", "kv_cache_tokens"] as const) {
      const val = parsed.metrics[k];
      if (val !== undefined) {
        if (typeof val !== "number" || !Number.isSafeInteger(val) || val <= 0) {
          return { ok: false, error: `metrics.${k} must be a positive integer` };
        }
        m[k] = val;
      }
    }
    if (m.decode_peak_concurrency !== undefined && m.decode_peak_tps === undefined) {
      return { ok: false, error: "metrics.decode_peak_concurrency requires decode_peak_tps" };
    }
    if (parsed.metrics.kld !== undefined) {
      if (
        out.quant &&
        UNQUANTIZED_PRECISION_METHODS.has(out.quant.method)
      ) {
        return { ok: false, error: "metrics.kld is not allowed on unquantized precisions" };
      }
      if (
        typeof parsed.metrics.kld !== "number" ||
        !Number.isFinite(parsed.metrics.kld) ||
        parsed.metrics.kld < 0
      ) {
        return { ok: false, error: "metrics.kld must be a non-negative number" };
      }
      m.kld = parsed.metrics.kld;
    }
    if (parsed.metrics.kld_origin !== undefined) {
      if (m.kld === undefined) {
        return { ok: false, error: "metrics.kld_origin requires metrics.kld" };
      }
      if (
        typeof parsed.metrics.kld_origin !== "string" ||
        !(KLD_ORIGINS as readonly string[]).includes(parsed.metrics.kld_origin)
      ) {
        return { ok: false, error: "Invalid metrics.kld_origin" };
      }
      m.kld_origin = parsed.metrics.kld_origin as KldOrigin;
    }
    if (parsed.metrics.source !== undefined) {
      if (
        typeof parsed.metrics.source !== "string" ||
        !(METRICS_SOURCES as readonly string[]).includes(parsed.metrics.source)
      ) {
        return { ok: false, error: "Invalid metrics.source" };
      }
      m.source = parsed.metrics.source as MetricsSource;
    }
    if (parsed.metrics.notes !== undefined) {
      if (
        typeof parsed.metrics.notes !== "string" ||
        parsed.metrics.notes.trim().length === 0 ||
        parsed.metrics.notes.length > MAX_METRICS_NOTES_LENGTH
      ) {
        return { ok: false, error: "Invalid metrics.notes" };
      }
      m.notes = parsed.metrics.notes.trim();
    }
    const hasNumericMetric =
      m.decode_c1_tps !== undefined ||
      m.decode_peak_tps !== undefined ||
      m.prefill_tps !== undefined ||
      m.kld !== undefined ||
      m.context_tokens !== undefined ||
      m.kv_cache_tokens !== undefined;
    if (!hasNumericMetric) {
      return { ok: false, error: "`metrics` must include at least one numeric measurement" };
    }
    out.metrics = m;
  }

  if (parsed.notes !== undefined) {
    if (
      typeof parsed.notes !== "string" ||
      parsed.notes.trim().length === 0 ||
      parsed.notes.length > MAX_LONG_TEXT_LENGTH
    ) {
      return { ok: false, error: "`notes` must be a non-empty string" };
    }
    out.notes = parsed.notes.trim();
  }

  return { ok: true, data: out };
}
