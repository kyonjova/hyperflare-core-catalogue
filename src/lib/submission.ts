import { Document, YAMLMap, YAMLSeq, isMap, isScalar, isSeq, parseDocument } from "yaml";
import {
  ALLOWED_METRICS_KEYS,
  MAX_SHORT_TEXT_LENGTH,
  validateReleaseFile,
} from "./schema.js";
import { isValidSlug, slugify } from "./slug.js";
import type {
  CoreEntry,
  CoreMetrics,
  KldOrigin,
  MetricsSource,
  NormalizedCore,
  NormalizedRelease,
  QuantComponent,
  QuantInfo,
  ReleaseFile,
  ValidationIssue,
  VariantEntry,
} from "./types.js";
import { coreIdentityKey, coreRepoHardwareKey, parseBaseModelUrl, parseCoreUrl } from "./url.js";
import {
  HARDWARE_MAP,
  type ComponentScope,
  type HardwareId,
  type PrecisionMethod,
  type ReleaseType,
  type TechniqueId,
} from "./vocab.js";

export const SUBMISSION_START_MARKER = "<!-- hyperflare-submission-start -->";
export const SUBMISSION_END_MARKER = "<!-- hyperflare-submission-end -->";
export const MAX_SUBMISSION_PAYLOAD_BYTES = 32 * 1024;
export const MAX_SUBMISSION_BODY_BYTES = 64 * 1024;
export const MAX_CORES_PER_SUBMISSION = 20;
export const ISSUE_URL_SOFT_LIMIT = 7500;

export const MAX_TP_ENTRIES = 32;
export const MAX_QUANT_COMPONENTS = 32;
export const MAX_TECHNIQUES = 16;
const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface SubmissionCoreInput {
  url: string;
  hardware: HardwareId;
  build?: string;
  tp: number[];
  quant: QuantInfo;
  techniques?: TechniqueId[];
  metrics?: CoreMetrics;
  notes?: string;
}

export interface SubmissionNewVariantInput {
  id: string;
  name: string;
  base_model?: string;
}

export type SubmissionReleaseInput =
  | { mode: "existing"; releaseId: string }
  | {
      mode: "new";
      name: string;
      company: string;
      family: string;
      type: ReleaseType;
      base_model: string;
    };

export type SubmissionVariantInput =
  | { mode: "base" }
  | { mode: "existing"; variantId: string }
  | ({ mode: "new" } & SubmissionNewVariantInput);

export interface SubmissionPayload {
  schemaVersion: 1;
  mode?: "add_cores";
  release: SubmissionReleaseInput;
  variant: SubmissionVariantInput;
  cores: SubmissionCoreInput[];
}

export interface MetricsUpdateSubmissionPayload {
  schemaVersion: 1;
  mode: "update_metrics";
  releaseId: string;
  coreId: string;
  metrics: CoreMetrics;
}

export type AnySubmissionPayload = SubmissionPayload | MetricsUpdateSubmissionPayload;

export function isMetricsUpdatePayload(
  payload: AnySubmissionPayload,
): payload is MetricsUpdateSubmissionPayload {
  return payload.mode === "update_metrics";
}

export interface TargetReleasePath {
  companySlug: string;
  releaseId: string;
  filePath: string;
}

export interface PrefilledIssueResult {
  url: string;
  body: string;
  title: string;
  exceedsUrlLimit: boolean;
}

export type ExtractSubmissionResult =
  | { ok: true; payload: SubmissionPayload }
  | { ok: false; error: string };

export type ExtractAnySubmissionResult =
  | { ok: true; payload: AnySubmissionPayload }
  | { ok: false; error: string };

const utf8Encoder = new TextEncoder();

function exceedsUtf8ByteLimit(value: string, limit: number): boolean {
  return value.length > limit || utf8Encoder.encode(value).byteLength > limit;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasForbiddenKeys(value: unknown, depth = 0): boolean {
  if (depth > 16 || value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasForbiddenKeys(item, depth + 1));
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) return true;
    const child = (value as Record<string, unknown>)[key];
    if (hasForbiddenKeys(child, depth + 1)) return true;
  }
  return false;
}

function trimOptional(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanQuantInfo(quant: QuantInfo): QuantInfo {
  const cleaned: QuantInfo = {
    method: quant.method,
  };
  if (quant.bpw !== undefined) {
    cleaned.bpw = quant.bpw;
  }
  if (Array.isArray(quant.components) && quant.components.length > 0) {
    cleaned.components = quant.components.map((comp) => {
      const cleanComp: QuantComponent = {
        scope: comp.scope,
        method: comp.method,
      };
      if (comp.bpw !== undefined) {
        cleanComp.bpw = comp.bpw;
      }
      return cleanComp;
    });
  }
  const details = trimOptional(quant.details);
  if (details !== undefined) {
    cleaned.details = details;
  }
  return cleaned;
}

function cleanMetrics(metrics: CoreMetrics): CoreMetrics | undefined {
  const cleaned: CoreMetrics = {};
  if (metrics.decode_c1_tps !== undefined) {
    cleaned.decode_c1_tps = metrics.decode_c1_tps;
  }
  if (metrics.decode_peak_tps !== undefined) {
    cleaned.decode_peak_tps = metrics.decode_peak_tps;
  }
  if (metrics.decode_peak_concurrency !== undefined) {
    cleaned.decode_peak_concurrency = metrics.decode_peak_concurrency;
  }
  if (metrics.prefill_tps !== undefined) {
    cleaned.prefill_tps = metrics.prefill_tps;
  }
  if (metrics.kld !== undefined) {
    cleaned.kld = metrics.kld;
  }
  if (metrics.kld_origin !== undefined) {
    if (typeof metrics.kld_origin === "string") {
      const origin = metrics.kld_origin.trim();
      if (origin.length > 0) {
        cleaned.kld_origin = origin as KldOrigin;
      }
    } else {
      cleaned.kld_origin = metrics.kld_origin;
    }
  }
  if (metrics.context_tokens !== undefined) {
    cleaned.context_tokens = metrics.context_tokens;
  }
  if (metrics.kv_cache_tokens !== undefined) {
    cleaned.kv_cache_tokens = metrics.kv_cache_tokens;
  }
  if (metrics.source !== undefined) {
    if (typeof metrics.source === "string") {
      const source = metrics.source.trim();
      if (source.length > 0) {
        cleaned.source = source as MetricsSource;
      }
    } else {
      cleaned.source = metrics.source;
    }
  }
  if (metrics.notes !== undefined) {
    if (typeof metrics.notes === "string") {
      const notes = metrics.notes.trim();
      if (notes.length > 0) {
        cleaned.notes = notes;
      }
    } else {
      cleaned.notes = metrics.notes;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function cleanSubmissionCore(core: SubmissionCoreInput, sortTp: boolean): SubmissionCoreInput {
  const tp = Array.isArray(core.tp)
    ? sortTp
      ? [...core.tp].sort((a, b) => a - b)
      : [...core.tp]
    : core.tp;

  const cleaned: SubmissionCoreInput = {
    url: typeof core.url === "string" ? core.url.trim() : core.url,
    hardware: core.hardware,
    tp,
    quant: isPlainRecord(core.quant) ? cleanQuantInfo(core.quant) : core.quant,
  };

  const build = trimOptional(core.build);
  if (build !== undefined) {
    cleaned.build = build;
  }

  if (Array.isArray(core.techniques) && core.techniques.length > 0) {
    cleaned.techniques = [...core.techniques];
  }

  if (core.metrics !== undefined) {
    if (isPlainRecord(core.metrics)) {
      const cleanedMetrics = cleanMetrics(core.metrics as CoreMetrics);
      if (cleanedMetrics !== undefined) {
        cleaned.metrics = cleanedMetrics;
      }
    } else {
      cleaned.metrics = core.metrics;
    }
  }

  const notes = trimOptional(core.notes);
  if (notes !== undefined) {
    cleaned.notes = notes;
  }

  return cleaned;
}

function buildCoreEntry(
  core: SubmissionCoreInput,
  variantId: string | undefined,
  addedDate: string,
  sortTp: boolean,
): CoreEntry {
  const cleaned = cleanSubmissionCore(core, sortTp);
  const entry: CoreEntry = {
    url: cleaned.url,
    hardware: cleaned.hardware,
    tp: cleaned.tp,
    added: addedDate,
    quant: cleaned.quant,
  };
  if (cleaned.build !== undefined) {
    entry.build = cleaned.build;
  }
  if (variantId !== undefined && variantId !== "base") {
    entry.variant = variantId;
  }
  if (cleaned.techniques !== undefined && cleaned.techniques.length > 0) {
    entry.techniques = cleaned.techniques;
  }
  if (cleaned.metrics !== undefined) {
    entry.metrics = cleaned.metrics;
  }
  if (cleaned.notes !== undefined) {
    entry.notes = cleaned.notes;
  }
  return entry;
}

function canonicalizePayload(payload: SubmissionPayload): SubmissionPayload {
  const release: SubmissionReleaseInput =
    payload.release.mode === "existing"
      ? { mode: "existing", releaseId: payload.release.releaseId.trim() }
      : {
          mode: "new",
          name: payload.release.name.trim(),
          company: payload.release.company.trim(),
          family: payload.release.family.trim(),
          type: payload.release.type,
          base_model: payload.release.base_model.trim(),
        };

  let variant: SubmissionVariantInput;
  if (payload.variant.mode === "base") {
    variant = { mode: "base" };
  } else if (payload.variant.mode === "existing") {
    variant = { mode: "existing", variantId: payload.variant.variantId.trim() };
  } else {
    const baseModel = trimOptional(payload.variant.base_model);
    variant = {
      mode: "new",
      id: payload.variant.id.trim(),
      name: payload.variant.name.trim(),
      ...(baseModel !== undefined ? { base_model: baseModel } : {}),
    };
  }

  return {
    schemaVersion: 1,
    release,
    variant,
    cores: payload.cores.map((core) => cleanSubmissionCore(core, true)),
  };
}

function canonicalizeMetricsUpdatePayload(
  payload: MetricsUpdateSubmissionPayload,
): MetricsUpdateSubmissionPayload {
  const cleanedMetrics = isPlainRecord(payload.metrics)
    ? cleanMetrics(payload.metrics as CoreMetrics)
    : undefined;
  return {
    schemaVersion: 1,
    mode: "update_metrics",
    releaseId: payload.releaseId.trim(),
    coreId: payload.coreId.trim().toLowerCase(),
    metrics: cleanedMetrics ?? ({} as CoreMetrics),
  };
}

export function resolveTargetReleasePath(
  payload: AnySubmissionPayload,
  existingReleases: readonly NormalizedRelease[],
): TargetReleasePath | null {
  if (isMetricsUpdatePayload(payload)) {
    const releaseId = payload.releaseId.trim();
    const match = existingReleases.find((r) => r.releaseId === releaseId);
    if (!match) return null;
    return {
      companySlug: match.companySlug,
      releaseId: match.releaseId,
      filePath: match.filePath,
    };
  }

  if (payload.release.mode === "existing") {
    const releaseId = payload.release.releaseId.trim();
    const match = existingReleases.find((r) => r.releaseId === releaseId);
    if (!match) return null;
    return {
      companySlug: match.companySlug,
      releaseId: match.releaseId,
      filePath: match.filePath,
    };
  }

  const companyName = payload.release.company.trim();
  const companyLower = companyName.toLowerCase();
  const existingCompany = existingReleases.find(
    (r) => r.company.trim().toLowerCase() === companyLower,
  );
  const companySlug = existingCompany ? existingCompany.companySlug : slugify(companyName);
  const releaseId = slugify(payload.release.name.trim());

  if (!companySlug || !releaseId) return null;

  return {
    companySlug,
    releaseId,
    filePath: `cores/${companySlug}/${releaseId}.yml`,
  };
}

export function validateMetricsUpdatePayload(
  payload: MetricsUpdateSubmissionPayload,
  existingReleases: readonly NormalizedRelease[],
  existingCores: readonly NormalizedCore[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const target = resolveTargetReleasePath(payload, existingReleases);
  const file = target?.filePath ?? "submission";
  const push = (field: string, message: string) => issues.push({ file, field, message });

  if (payload.schemaVersion !== 1) {
    push("schemaVersion", "`schemaVersion` must be 1");
  }
  if (payload.mode !== "update_metrics") {
    push("mode", '`mode` must be "update_metrics"');
  }

  try {
    const canonical = canonicalizeMetricsUpdatePayload(payload);
    if (exceedsUtf8ByteLimit(serializeSafeJson(canonical), MAX_SUBMISSION_PAYLOAD_BYTES)) {
      push(
        "payload",
        `Submission payload exceeds maximum allowed size (${MAX_SUBMISSION_PAYLOAD_BYTES} bytes)`,
      );
    }
    if (exceedsUtf8ByteLimit(buildIssuePayloadBlock(canonical), MAX_SUBMISSION_BODY_BYTES)) {
      push(
        "body",
        `Submission issue body exceeds maximum allowed size (${MAX_SUBMISSION_BODY_BYTES} bytes)`,
      );
    }
  } catch {
    // Malformed runtime fields will be reported below.
  }

  const releaseId = typeof payload.releaseId === "string" ? payload.releaseId.trim() : "";
  const coreId = typeof payload.coreId === "string" ? payload.coreId.trim().toLowerCase() : "";

  const existingRelease = existingReleases.find((r) => r.releaseId === releaseId);
  if (!existingRelease) {
    push("releaseId", `Unknown release "${releaseId}"`);
  }

  let matchedCore: NormalizedCore | undefined;
  if (!coreId) {
    push("coreId", "`coreId` must be a non-empty core identity string");
  } else {
    matchedCore = existingCores.find((c) => c.id.toLowerCase() === coreId);
    if (!matchedCore) {
      push("coreId", `Unknown core "${payload.coreId}"`);
    } else if (existingRelease && matchedCore.releaseId !== existingRelease.releaseId) {
      push(
        "coreId",
        `Core "${payload.coreId}" belongs to release "${matchedCore.releaseId}", not "${existingRelease.releaseId}"`,
      );
    }
  }

  if (!isPlainRecord(payload.metrics)) {
    push("metrics", "`metrics` must be an object with at least one numeric measurement");
    return issues;
  }

  // Validate metrics via validateReleaseFile on a synthetic copy of the target core so every
  // schema rule (positive numbers, concurrency dependency, notes length, and unquantized KLD
  // rejection) stays in one single source of truth.
  const targetRelease = existingRelease;
  const syntheticCore: CoreEntry = matchedCore
    ? {
        url: matchedCore.url,
        hardware: matchedCore.hardware,
        ...(matchedCore.build ? { build: matchedCore.build } : {}),
        ...(matchedCore.variantId !== "base" ? { variant: matchedCore.variantId } : {}),
        tp: [...matchedCore.tp],
        added: matchedCore.added,
        quant: matchedCore.quant,
        ...(matchedCore.techniques.length > 0 ? { techniques: [...matchedCore.techniques] } : {}),
        metrics: payload.metrics,
        ...(matchedCore.notes ? { notes: matchedCore.notes } : {}),
      }
    : {
        url: "https://huggingface.co/placeholder/core",
        hardware: "gb10",
        tp: [1],
        added: "2026-01-01",
        quant: { method: "unknown" },
        metrics: payload.metrics,
      };

  const syntheticRelease: ReleaseFile = targetRelease
    ? {
        name: targetRelease.name,
        company: targetRelease.company,
        family: targetRelease.family,
        type: targetRelease.type,
        base_model: targetRelease.baseModel,
        ...(Object.keys(targetRelease.variants).length > 0
          ? { variants: targetRelease.variants }
          : {}),
        cores: [syntheticCore],
      }
    : {
        name: "Placeholder",
        company: "Placeholder",
        family: "Placeholder",
        type: "llm",
        base_model: "https://huggingface.co/placeholder/model",
        cores: [syntheticCore],
      };

  const schemaIssues = validateReleaseFile(
    file,
    targetRelease?.companySlug ?? "placeholder",
    targetRelease?.releaseId ?? "placeholder",
    syntheticRelease,
  );
  for (const issue of schemaIssues) {
    if (issue.field === "cores[0].metrics" || issue.field.startsWith("cores[0].metrics.")) {
      issues.push({
        ...issue,
        field: issue.field.replace(/^cores\[0\]\./, ""),
      });
    }
  }

  if (matchedCore && matchedCore.metrics && issues.length === 0) {
    const nextCleaned = cleanMetrics(payload.metrics);
    const prevCleaned = cleanMetrics(matchedCore.metrics);
    const isUnchanged = Array.from(ALLOWED_METRICS_KEYS).every((key) => {
      const k = key as keyof CoreMetrics;
      return nextCleaned?.[k] === prevCleaned?.[k];
    });
    if (isUnchanged) {
      push("metrics", "Updated metrics are identical to the existing metrics on this core");
    }
  }

  return issues;
}

export function validateSubmissionPayload(
  payload: SubmissionPayload,
  existingReleases: readonly NormalizedRelease[],
  existingCores: readonly NormalizedCore[],
  addedDate: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const target = resolveTargetReleasePath(payload, existingReleases);
  const file = target?.filePath ?? "submission";
  const push = (field: string, message: string) => issues.push({ file, field, message });

  if (payload.schemaVersion !== 1) {
    push("schemaVersion", "`schemaVersion` must be 1");
  }

  if (!Array.isArray(payload.cores) || payload.cores.length === 0) {
    push("cores", "Submission must include at least one core entry");
  } else if (payload.cores.length > MAX_CORES_PER_SUBMISSION) {
    push("cores", `Submission cannot exceed ${MAX_CORES_PER_SUBMISSION} core entries`);
  }

  if (Array.isArray(payload.cores)) {
    payload.cores.forEach((core, idx) => {
      if (Array.isArray(core.tp) && core.tp.length > MAX_TP_ENTRIES) {
        push(
          `cores[${idx}].tp`,
          `\`tp\` cannot exceed ${MAX_TP_ENTRIES} entries (got ${core.tp.length})`,
        );
      }
      if (
        isPlainRecord(core.quant) &&
        Array.isArray(core.quant.components) &&
        core.quant.components.length > MAX_QUANT_COMPONENTS
      ) {
        push(
          `cores[${idx}].quant.components`,
          `\`quant.components\` cannot exceed ${MAX_QUANT_COMPONENTS} entries (got ${core.quant.components.length})`,
        );
      }
      if (Array.isArray(core.techniques) && core.techniques.length > MAX_TECHNIQUES) {
        push(
          `cores[${idx}].techniques`,
          `\`techniques\` cannot exceed ${MAX_TECHNIQUES} entries (got ${core.techniques.length})`,
        );
      }
    });
  }

  try {
    const canonical = canonicalizePayload(payload);
    if (exceedsUtf8ByteLimit(serializeSafeJson(canonical), MAX_SUBMISSION_PAYLOAD_BYTES)) {
      push(
        "payload",
        `Submission payload exceeds maximum allowed size (${MAX_SUBMISSION_PAYLOAD_BYTES} bytes)`,
      );
    }
    if (exceedsUtf8ByteLimit(buildIssuePayloadBlock(canonical), MAX_SUBMISSION_BODY_BYTES)) {
      push(
        "body",
        `Submission issue body exceeds maximum allowed size (${MAX_SUBMISSION_BODY_BYTES} bytes)`,
      );
    }
  } catch {
    // Malformed runtime fields will be reported by field validation below.
  }

  let existingRelease: NormalizedRelease | undefined;
  if (payload.release.mode === "existing") {
    const releaseId = payload.release.releaseId.trim();
    existingRelease = existingReleases.find((r) => r.releaseId === releaseId);
    if (!existingRelease) {
      push("release.releaseId", `Unknown release "${releaseId}"`);
    }
  } else {
    const candidateReleaseId = slugify(payload.release.name.trim());
    if (candidateReleaseId) {
      const colliding = existingReleases.find((r) => r.releaseId === candidateReleaseId);
      if (colliding) {
        push(
          "release.name",
          `Release "${candidateReleaseId}" already exists (${colliding.filePath}); select it as an existing release instead`,
        );
      }
    }
  }

  const candidateVariants = Object.create(null) as Record<string, VariantEntry>;
  if (existingRelease) {
    for (const [vid, meta] of Object.entries(existingRelease.variants)) {
      candidateVariants[vid] = { ...meta };
    }
  }

  let candidateCoreVariant: string | undefined;
  let newVariantIdForRemap: string | undefined;
  if (payload.variant.mode === "existing") {
    const variantId = payload.variant.variantId.trim();
    if (payload.release.mode === "new") {
      push("variant.variantId", "Cannot reference an existing variant when creating a new release");
    } else if (existingRelease) {
      if (!Object.hasOwn(existingRelease.variants, variantId)) {
        push(
          "variant.variantId",
          `Unknown variant "${variantId}" on release "${existingRelease.releaseId}"`,
        );
      } else {
        candidateCoreVariant = variantId;
      }
    }
  } else if (payload.variant.mode === "new") {
    const newVarId = payload.variant.id.trim();
    const newVarName = payload.variant.name.trim();
    const newVarBaseModel = trimOptional(payload.variant.base_model);

    let variantIdValid = true;
    if (!newVarId) {
      push("variant.id", "Variant `id` must be a non-empty lowercase hyphenated slug");
      variantIdValid = false;
    } else if (newVarId === "base") {
      push("variant.id", "`base` is reserved and cannot be used as a variant id");
      variantIdValid = false;
    } else if (!isValidSlug(newVarId)) {
      push("variant.id", `Variant id "${newVarId}" must be a lowercase hyphenated slug`);
      variantIdValid = false;
    } else if (FORBIDDEN_OBJECT_KEYS.has(newVarId)) {
      push("variant.id", `Variant id "${newVarId}" is reserved`);
      variantIdValid = false;
    } else if (existingRelease && Object.hasOwn(existingRelease.variants, newVarId)) {
      push(
        "variant.id",
        `Variant "${newVarId}" already exists on release "${existingRelease.releaseId}"; select it as an existing variant instead`,
      );
      variantIdValid = false;
    }

    if (variantIdValid) {
      candidateVariants[newVarId] = {
        name: newVarName,
        ...(newVarBaseModel !== undefined ? { base_model: newVarBaseModel } : {}),
      };
      candidateCoreVariant = newVarId;
      newVariantIdForRemap = newVarId;
    } else {
      if (!newVarName) {
        push("variant.name", "Variant `name` must be a non-empty string");
      } else if (newVarName.length > MAX_SHORT_TEXT_LENGTH) {
        push("variant.name", `Variant \`name\` must be at most ${MAX_SHORT_TEXT_LENGTH} characters`);
      }
      if (newVarBaseModel !== undefined) {
        const parsedBase = parseBaseModelUrl(newVarBaseModel);
        if (!parsedBase.ok) {
          push("variant.base_model", parsedBase.error);
        }
      }
    }
  }

  const normalizedCores: CoreEntry[] = Array.isArray(payload.cores)
    ? payload.cores.map((core) => buildCoreEntry(core, candidateCoreVariant, addedDate, false))
    : [];

  const hasCandidateVariants = Object.keys(candidateVariants).length > 0;

  let candidateRelease: ReleaseFile;
  let candidateCompanySlug: string;
  let candidateReleaseId: string;

  if (payload.release.mode === "new") {
    candidateRelease = {
      name: payload.release.name.trim(),
      company: payload.release.company.trim(),
      family: payload.release.family.trim(),
      type: payload.release.type,
      base_model: payload.release.base_model.trim(),
      ...(hasCandidateVariants ? { variants: candidateVariants } : {}),
      cores: normalizedCores,
    };
    candidateCompanySlug = target?.companySlug ?? slugify(payload.release.company.trim());
    candidateReleaseId = target?.releaseId ?? slugify(payload.release.name.trim());
  } else if (existingRelease) {
    candidateRelease = {
      name: existingRelease.name,
      company: existingRelease.company,
      family: existingRelease.family,
      type: existingRelease.type,
      base_model: existingRelease.baseModel,
      ...(hasCandidateVariants ? { variants: candidateVariants } : {}),
      cores: normalizedCores,
    };
    candidateCompanySlug = existingRelease.companySlug;
    candidateReleaseId = existingRelease.releaseId;
  } else {
    candidateRelease = {
      name: "Placeholder",
      company: "Placeholder",
      family: "Placeholder",
      type: "llm",
      base_model: "https://huggingface.co/placeholder/model",
      ...(hasCandidateVariants ? { variants: candidateVariants } : {}),
      cores: normalizedCores,
    };
    candidateCompanySlug = "placeholder";
    candidateReleaseId = "placeholder";
  }

  const schemaIssues = validateReleaseFile(
    file,
    candidateCompanySlug,
    candidateReleaseId,
    candidateRelease,
  );
  for (const issue of schemaIssues) {
    if (newVariantIdForRemap !== undefined) {
      if (issue.field === `variants.${newVariantIdForRemap}.name`) {
        issues.push({ ...issue, field: "variant.name" });
        continue;
      }
      if (issue.field === `variants.${newVariantIdForRemap}.base_model`) {
        issues.push({ ...issue, field: "variant.base_model" });
        continue;
      }
    }
    issues.push(issue);
  }

  // Cross-catalogue & intra-submission duplicate + shared (host, publisher, repo, hardware) build slug checks.
  const existingById = new Map<string, NormalizedCore>();
  const existingByRepoHw = new Map<string, NormalizedCore[]>();
  for (const existing of existingCores) {
    existingById.set(existing.id, existing);
    const rhKey = coreRepoHardwareKey(
      existing.host,
      existing.publisher,
      existing.repo,
      existing.hardware,
    );
    const group = existingByRepoHw.get(rhKey) ?? [];
    group.push(existing);
    existingByRepoHw.set(rhKey, group);
  }

  const submittedById = new Map<string, number>();
  const submittedByRepoHw = new Map<string, { idx: number; build?: string }[]>();

  normalizedCores.forEach((core, idx) => {
    if (typeof core.url !== "string" || typeof core.hardware !== "string") return;
    const parsed = parseCoreUrl(core.url);
    if (!parsed.ok) return;

    const build = trimOptional(core.build);
    const idKey = coreIdentityKey(parsed.host, parsed.publisher, parsed.repo, core.hardware, build);
    const existingDup = existingById.get(idKey);
    if (existingDup) {
      push(
        `cores[${idx}]`,
        `Duplicate core identity "${idKey}" (already exists in cores/${existingDup.companySlug}/${existingDup.releaseId}.yml; use distinct \`build\` slugs if this repo publishes multiple builds for ${core.hardware})`,
      );
    } else {
      const prevIdx = submittedById.get(idKey);
      if (prevIdx !== undefined) {
        push(
          `cores[${idx}]`,
          `Duplicate core identity "${idKey}" within submission (duplicates cores[${prevIdx}]; use distinct \`build\` slugs if this repo publishes multiple builds for ${core.hardware})`,
        );
      } else {
        submittedById.set(idKey, idx);
      }
    }

    const rhKey = coreRepoHardwareKey(parsed.host, parsed.publisher, parsed.repo, core.hardware);
    const group = submittedByRepoHw.get(rhKey) ?? [];
    group.push({ idx, build });
    submittedByRepoHw.set(rhKey, group);
  });

  for (const [rhKey, submittedGroup] of submittedByRepoHw.entries()) {
    const existingGroup = existingByRepoHw.get(rhKey) ?? [];
    if (existingGroup.length + submittedGroup.length < 2) continue;

    for (const occ of submittedGroup) {
      if (!occ.build) {
        push(
          `cores[${occ.idx}].build`,
          `Multiple entries share "${rhKey}", so every entry in this group must specify a non-empty \`build\` slug`,
        );
      }
    }

    const existingWithoutBuild = existingGroup.find((c) => !c.build);
    if (existingWithoutBuild) {
      for (const occ of submittedGroup) {
        if (occ.build) {
          push(
            `cores[${occ.idx}].build`,
            `Existing entry for "${rhKey}" in cores/${existingWithoutBuild.companySlug}/${existingWithoutBuild.releaseId}.yml has no \`build\` slug; all entries sharing (repo, hardware) must specify distinct \`build\` slugs (open a manual PR to add a \`build\` slug to the existing entry)`,
          );
        }
      }
    }
  }

  return issues;
}

function buildVariantNode(doc: Document, variant: SubmissionNewVariantInput): YAMLMap {
  const map = new YAMLMap();
  map.set("name", variant.name.trim());
  const baseModel = trimOptional(variant.base_model);
  if (baseModel !== undefined) {
    map.set("base_model", baseModel);
  }
  return doc.createNode(map) as YAMLMap;
}

function buildQuantNode(doc: Document, quant: QuantInfo): YAMLMap {
  const cleaned = cleanQuantInfo(quant);
  const map = new YAMLMap();
  map.set("method", cleaned.method);
  if (cleaned.bpw !== undefined) {
    map.set("bpw", cleaned.bpw);
  }
  if (cleaned.components !== undefined && cleaned.components.length > 0) {
    const compSeq = new YAMLSeq();
    compSeq.flow = false;
    for (const comp of cleaned.components) {
      const compMap = new YAMLMap();
      compMap.set("scope", comp.scope);
      compMap.set("method", comp.method);
      if (comp.bpw !== undefined) {
        compMap.set("bpw", comp.bpw);
      }
      compSeq.add(compMap);
    }
    map.set("components", compSeq);
  }
  if (cleaned.details !== undefined) {
    map.set("details", cleaned.details);
  }
  return doc.createNode(map) as YAMLMap;
}

function buildMetricsNode(doc: Document, metrics: CoreMetrics): YAMLMap | null {
  const cleaned = cleanMetrics(metrics);
  if (!cleaned) return null;
  const map = new YAMLMap();
  if (cleaned.decode_c1_tps !== undefined) map.set("decode_c1_tps", cleaned.decode_c1_tps);
  if (cleaned.decode_peak_tps !== undefined) map.set("decode_peak_tps", cleaned.decode_peak_tps);
  if (cleaned.decode_peak_concurrency !== undefined) {
    map.set("decode_peak_concurrency", cleaned.decode_peak_concurrency);
  }
  if (cleaned.prefill_tps !== undefined) map.set("prefill_tps", cleaned.prefill_tps);
  if (cleaned.kld !== undefined) map.set("kld", cleaned.kld);
  if (cleaned.kld_origin !== undefined) map.set("kld_origin", cleaned.kld_origin);
  if (cleaned.context_tokens !== undefined) map.set("context_tokens", cleaned.context_tokens);
  if (cleaned.kv_cache_tokens !== undefined) map.set("kv_cache_tokens", cleaned.kv_cache_tokens);
  if (cleaned.source !== undefined) map.set("source", cleaned.source);
  if (cleaned.notes !== undefined) map.set("notes", cleaned.notes);
  return doc.createNode(map) as YAMLMap;
}

function buildCoreNode(
  doc: Document,
  core: SubmissionCoreInput,
  variantId: string | undefined,
  addedDate: string,
): YAMLMap {
  const entry = buildCoreEntry(core, variantId, addedDate, true);
  const map = new YAMLMap();
  map.set("url", entry.url);
  map.set("hardware", entry.hardware);
  if (entry.build !== undefined) {
    map.set("build", entry.build);
  }
  if (entry.variant !== undefined && entry.variant !== "base") {
    map.set("variant", entry.variant);
  }

  const tpSeq = doc.createNode(entry.tp) as YAMLSeq;
  tpSeq.flow = true;
  map.set("tp", tpSeq);

  map.set("added", entry.added);
  map.set("quant", buildQuantNode(doc, entry.quant));

  if (entry.techniques !== undefined && entry.techniques.length > 0) {
    const techSeq = doc.createNode(entry.techniques) as YAMLSeq;
    techSeq.flow = true;
    map.set("techniques", techSeq);
  }

  if (entry.metrics !== undefined) {
    const metricsNode = buildMetricsNode(doc, entry.metrics);
    if (metricsNode !== null) {
      map.set("metrics", metricsNode);
    }
  }

  if (entry.notes !== undefined) {
    map.set("notes", entry.notes);
  }

  return map;
}

function setPairSpaceBefore(doc: Document, key: string, value: unknown) {
  const pair = doc.createPair(key, value);
  if (isScalar(pair.key)) {
    pair.key.spaceBefore = true;
  }
  return pair;
}

export function applySubmissionToYaml(
  existingYaml: string | null,
  payload: SubmissionPayload,
  addedDate: string,
): string {
  const variantId =
    payload.variant.mode === "base"
      ? undefined
      : payload.variant.mode === "existing"
        ? payload.variant.variantId.trim()
        : payload.variant.id.trim();

  if (existingYaml === null) {
    if (payload.release.mode !== "new") {
      throw new Error("Cannot create a new release YAML file when release.mode is 'existing'");
    }

    const doc = new Document(undefined, { schema: "core" });
    const root = new YAMLMap();
    root.set("name", payload.release.name.trim());
    root.set("company", payload.release.company.trim());
    root.set("family", payload.release.family.trim());
    root.set("type", payload.release.type);
    root.set("base_model", payload.release.base_model.trim());

    if (payload.variant.mode === "new") {
      const variantsMap = new YAMLMap();
      variantsMap.set(payload.variant.id.trim(), buildVariantNode(doc, payload.variant));
      root.items.push(setPairSpaceBefore(doc, "variants", variantsMap));
    }

    const coresSeq = new YAMLSeq();
    coresSeq.flow = false;
    for (const core of payload.cores) {
      const coreNode = buildCoreNode(doc, core, variantId, addedDate);
      if (coresSeq.items.length > 0) {
        coreNode.spaceBefore = true;
      }
      coresSeq.add(coreNode);
    }
    root.items.push(setPairSpaceBefore(doc, "cores", coresSeq));

    doc.contents = root;
    return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
  }

  const doc = parseDocument(existingYaml, { schema: "core", uniqueKeys: true });
  if (doc.errors.length > 0) {
    throw new Error(`Failed to parse existing YAML: ${doc.errors[0]?.message ?? "unknown error"}`);
  }
  if (!isMap(doc.contents)) {
    throw new Error("Existing YAML root must be a mapping");
  }
  const rootMap = doc.contents as YAMLMap<unknown, unknown>;

  if (payload.variant.mode === "new") {
    const newVarId = payload.variant.id.trim();
    const variantEntryNode = buildVariantNode(doc, payload.variant);
    const existingVariants = doc.get("variants", true);

    if (existingVariants === undefined || existingVariants === null) {
      const variantsMap = new YAMLMap();
      variantsMap.set(newVarId, variantEntryNode);
      const variantsPair = setPairSpaceBefore(doc, "variants", variantsMap);
      const coresIdx = rootMap.items.findIndex(
        (pair) => isScalar(pair.key) && pair.key.value === "cores",
      );
      if (coresIdx !== -1) {
        rootMap.items.splice(coresIdx, 0, variantsPair);
      } else {
        rootMap.items.push(variantsPair);
      }
    } else if (isMap(existingVariants)) {
      existingVariants.set(newVarId, variantEntryNode);
    } else {
      throw new Error("Existing 'variants' field is not a YAML mapping");
    }
  }

  const existingCoresNode = doc.get("cores", true);
  let coresSeq: YAMLSeq;
  if (existingCoresNode === undefined || existingCoresNode === null) {
    coresSeq = new YAMLSeq();
    coresSeq.flow = false;
    rootMap.items.push(setPairSpaceBefore(doc, "cores", coresSeq));
  } else if (isSeq(existingCoresNode)) {
    coresSeq = existingCoresNode;
    if (coresSeq.flow) {
      coresSeq.flow = false;
    }
  } else {
    throw new Error("Existing 'cores' field is not a YAML sequence");
  }

  for (const core of payload.cores) {
    const coreNode = buildCoreNode(doc, core, variantId, addedDate);
    if (coresSeq.items.length > 0) {
      coreNode.spaceBefore = true;
    }
    coresSeq.add(coreNode);
  }

  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

export function applyMetricsUpdateToYaml(
  existingYaml: string,
  payload: MetricsUpdateSubmissionPayload,
): string {
  const doc = parseDocument(existingYaml, { schema: "core", uniqueKeys: true });
  if (doc.errors.length > 0) {
    throw new Error(`Failed to parse existing YAML: ${doc.errors[0]?.message ?? "unknown error"}`);
  }
  if (!isMap(doc.contents)) {
    throw new Error("Existing YAML root must be a mapping");
  }

  const coresNode = doc.get("cores", true);
  if (!isSeq(coresNode)) {
    throw new Error("Existing 'cores' field is not a YAML sequence");
  }

  const targetCoreId = payload.coreId.trim().toLowerCase();
  let matchedCoreMap: YAMLMap<unknown, unknown> | null = null;

  for (const item of coresNode.items) {
    if (!isMap(item)) continue;
    const rawUrl = item.get("url");
    const rawHw = item.get("hardware");
    const rawBuild = item.get("build");
    if (typeof rawUrl !== "string" || typeof rawHw !== "string") continue;
    const parsedUrl = parseCoreUrl(rawUrl);
    if (!parsedUrl.ok) continue;
    const buildSlug = typeof rawBuild === "string" ? trimOptional(rawBuild) : undefined;
    const idKey = coreIdentityKey(
      parsedUrl.host,
      parsedUrl.publisher,
      parsedUrl.repo,
      rawHw,
      buildSlug,
    );
    if (idKey.toLowerCase() === targetCoreId) {
      matchedCoreMap = item as YAMLMap<unknown, unknown>;
      break;
    }
  }

  if (!matchedCoreMap) {
    throw new Error(`Could not find core "${payload.coreId}" in release YAML`);
  }

  const metricsNode = buildMetricsNode(doc, payload.metrics);
  if (!metricsNode) {
    throw new Error("Metrics update payload contains no valid metric fields");
  }

  const existingIdx = matchedCoreMap.items.findIndex(
    (pair) => isScalar(pair.key) && pair.key.value === "metrics",
  );
  if (existingIdx !== -1) {
    matchedCoreMap.items[existingIdx]!.value = metricsNode;
  } else {
    const metricsPair = doc.createPair("metrics", metricsNode);
    const notesIdx = matchedCoreMap.items.findIndex(
      (pair) => isScalar(pair.key) && pair.key.value === "notes",
    );
    if (notesIdx !== -1) {
      matchedCoreMap.items.splice(notesIdx, 0, metricsPair);
    } else {
      matchedCoreMap.items.push(metricsPair);
    }
  }

  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

export function escapeMarkdownInline(value: string): string {
  return value
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/\\/g, "\\\\")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([`*_~[\]()|])/g, "\\$1")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B");
}

function sanitizeCodeSpan(text: string): string {
  return text
    .replace(/[\r\n]+/g, " ")
    .replace(/`/g, "'")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B")
    .trim();
}

function sanitizeUrlInline(text: string): string {
  return text
    .replace(/[\r\n\s]+/g, "")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([`[\]()])/g, "\\$1")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B");
}

function sanitizeTitleInline(text: string): string {
  return text
    .replace(/[\r\n]+/g, " ")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B")
    .trim();
}

function serializeSafeJson(payload: AnySubmissionPayload): string {
  return JSON.stringify(payload, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/`/g, "\\u0060");
}

function summarizeMetricsInline(metrics: CoreMetrics): string[] {
  const parts: string[] = [];
  if (metrics.decode_c1_tps !== undefined) parts.push(`Decode C1: ${metrics.decode_c1_tps} t/s`);
  if (metrics.decode_peak_tps !== undefined) {
    const conc =
      metrics.decode_peak_concurrency !== undefined ? ` @ C${metrics.decode_peak_concurrency}` : "";
    parts.push(`Peak decode: ${metrics.decode_peak_tps} t/s${conc}`);
  }
  if (metrics.prefill_tps !== undefined) parts.push(`Prefill: ${metrics.prefill_tps} t/s`);
  if (metrics.kld !== undefined) {
    parts.push(`KLD: ${metrics.kld}${metrics.kld_origin ? ` (${metrics.kld_origin})` : ""}`);
  }
  if (metrics.context_tokens !== undefined) parts.push(`Context: ${metrics.context_tokens} tokens`);
  if (metrics.kv_cache_tokens !== undefined) {
    parts.push(`KV cache: ${metrics.kv_cache_tokens} tokens`);
  }
  if (metrics.source !== undefined) parts.push(`Source: ${metrics.source}`);
  return parts;
}

export function buildIssuePayloadBlock(payload: AnySubmissionPayload): string {
  if (isMetricsUpdatePayload(payload)) {
    const canonical = canonicalizeMetricsUpdatePayload(payload);
    const metricLines = summarizeMetricsInline(canonical.metrics);
    const lines: string[] = [
      "### Hyperflare Core Metrics Update",
      "",
      `- **Release:** \`${sanitizeCodeSpan(canonical.releaseId)}\``,
      `- **Core ID:** \`${sanitizeCodeSpan(canonical.coreId)}\``,
      ...(metricLines.length > 0
        ? [`- **Metrics:** ${metricLines.map((p) => escapeMarkdownInline(p)).join(" · ")}`]
        : []),
      "",
      SUBMISSION_START_MARKER,
      "```json",
      serializeSafeJson(canonical),
      "```",
      SUBMISSION_END_MARKER,
    ];
    return lines.join("\n");
  }

  const canonical = canonicalizePayload(payload);
  const lines: string[] = ["### Hyperflare Core Submission", ""];

  if (canonical.release.mode === "existing") {
    lines.push(`- **Release:** \`${sanitizeCodeSpan(canonical.release.releaseId)}\` (existing)`);
  } else {
    lines.push(
      `- **Release:** ${escapeMarkdownInline(canonical.release.name)} by ${escapeMarkdownInline(canonical.release.company)} (\`${sanitizeCodeSpan(canonical.release.type)}\`, new)`,
    );
    lines.push(`- **Base model:** ${sanitizeUrlInline(canonical.release.base_model)}`);
  }

  if (canonical.variant.mode === "base") {
    lines.push("- **Variant:** Base model");
  } else if (canonical.variant.mode === "existing") {
    lines.push(`- **Variant:** \`${sanitizeCodeSpan(canonical.variant.variantId)}\` (existing)`);
  } else {
    lines.push(
      `- **Variant:** ${escapeMarkdownInline(canonical.variant.name)} (\`${sanitizeCodeSpan(canonical.variant.id)}\`, new)`,
    );
  }

  lines.push(`- **Cores (${canonical.cores.length}):**`);
  for (const core of canonical.cores) {
    const hwLabel = Object.hasOwn(HARDWARE_MAP, core.hardware)
      ? HARDWARE_MAP[core.hardware].display
      : escapeMarkdownInline(core.hardware);
    const tpLabel = `TP ${core.tp.join("/")}`;
    const bpwLabel = core.quant.bpw !== undefined ? ` ${core.quant.bpw} bpw` : "";
    const buildLabel = core.build ? ` [${escapeMarkdownInline(core.build)}]` : "";
    lines.push(
      `  - **${hwLabel}** (${tpLabel}, \`${sanitizeCodeSpan(core.quant.method)}\`${bpwLabel})${buildLabel} — ${sanitizeUrlInline(core.url)}`,
    );
  }

  lines.push(
    "",
    SUBMISSION_START_MARKER,
    "```json",
    serializeSafeJson(canonical),
    "```",
    SUBMISSION_END_MARKER,
  );

  return lines.join("\n");
}

export function buildPrefilledIssueUrl(
  repoSlug: string,
  payload: AnySubmissionPayload,
): PrefilledIssueResult {
  if (isMetricsUpdatePayload(payload)) {
    const canonical = canonicalizeMetricsUpdatePayload(payload);
    const hwToken = canonical.coreId.split(":")[2] ?? "";
    const hwDisplay =
      Object.hasOwn(HARDWARE_MAP, hwToken)
        ? HARDWARE_MAP[hwToken as HardwareId].display
        : hwToken.toUpperCase();
    const hwSuffix = hwDisplay ? ` (${hwDisplay})` : "";
    const title = sanitizeTitleInline(`Metrics update: ${canonical.releaseId}${hwSuffix}`);
    const body = buildIssuePayloadBlock(canonical);

    const params = new URLSearchParams({
      template: "core-submission.md",
      labels: "core-submission",
      title,
      body,
    });

    const cleanRepoSlug = repoSlug.replace(/^\/+|\/+$/g, "");
    const url = `https://github.com/${cleanRepoSlug}/issues/new?${params.toString()}`;

    return {
      url,
      body,
      title,
      exceedsUrlLimit: url.length > ISSUE_URL_SOFT_LIMIT,
    };
  }

  const canonical = canonicalizePayload(payload);
  const releaseLabel =
    canonical.release.mode === "existing" ? canonical.release.releaseId : canonical.release.name;

  const uniqueHw = Array.from(
    new Set(
      canonical.cores.map((c) =>
        Object.hasOwn(HARDWARE_MAP, c.hardware) ? HARDWARE_MAP[c.hardware].display : c.hardware,
      ),
    ),
  );
  const hwSuffix = uniqueHw.length > 0 ? ` (${uniqueHw.join(", ")})` : "";
  const title = sanitizeTitleInline(`Core submission: ${releaseLabel}${hwSuffix}`);
  const body = buildIssuePayloadBlock(canonical);

  const params = new URLSearchParams({
    template: "core-submission.md",
    labels: "core-submission",
    title,
    body,
  });

  const cleanRepoSlug = repoSlug.replace(/^\/+|\/+$/g, "");
  const url = `https://github.com/${cleanRepoSlug}/issues/new?${params.toString()}`;

  return {
    url,
    body,
    title,
    exceedsUrlLimit: url.length > ISSUE_URL_SOFT_LIMIT,
  };
}

function parseMetricsObjectShape(
  rawMetrics: unknown,
  fieldPrefix: string,
): { ok: true; value: CoreMetrics } | { ok: false; error: string } {
  if (!isPlainRecord(rawMetrics)) {
    return { ok: false, error: `${fieldPrefix} must be an object` };
  }
  for (const key of Object.keys(rawMetrics)) {
    if (!ALLOWED_METRICS_KEYS.has(key)) {
      return {
        ok: false,
        error: `${fieldPrefix} contains unknown property "${key}"`,
      };
    }
  }

  const numericMetricFields = [
    "decode_c1_tps",
    "decode_peak_tps",
    "decode_peak_concurrency",
    "prefill_tps",
    "kld",
    "context_tokens",
    "kv_cache_tokens",
  ] as const;

  const parsedMetrics: CoreMetrics = {};
  for (const field of numericMetricFields) {
    const val = rawMetrics[field];
    if (val !== undefined) {
      if (typeof val !== "number" || !Number.isFinite(val)) {
        return {
          ok: false,
          error: `${fieldPrefix}.${field} must be a finite number`,
        };
      }
      parsedMetrics[field] = val;
    }
  }

  if (rawMetrics.kld_origin !== undefined) {
    if (typeof rawMetrics.kld_origin !== "string") {
      return { ok: false, error: `${fieldPrefix}.kld_origin must be a string` };
    }
    const trimmedOrigin = rawMetrics.kld_origin.trim();
    if (trimmedOrigin.length === 0) {
      return { ok: false, error: `${fieldPrefix}.kld_origin must be a non-empty string` };
    }
    parsedMetrics.kld_origin = trimmedOrigin as KldOrigin;
  }

  if (rawMetrics.source !== undefined) {
    if (typeof rawMetrics.source !== "string") {
      return { ok: false, error: `${fieldPrefix}.source must be a string` };
    }
    const trimmedSource = rawMetrics.source.trim();
    if (trimmedSource.length === 0) {
      return { ok: false, error: `${fieldPrefix}.source must be a non-empty string` };
    }
    parsedMetrics.source = trimmedSource as MetricsSource;
  }

  if (rawMetrics.notes !== undefined) {
    if (typeof rawMetrics.notes !== "string") {
      return { ok: false, error: `${fieldPrefix}.notes must be a string` };
    }
    const trimmedNotes = rawMetrics.notes.trim();
    if (trimmedNotes.length === 0) {
      return { ok: false, error: `${fieldPrefix}.notes must be a non-empty string` };
    }
    parsedMetrics.notes = trimmedNotes;
  }

  return { ok: true, value: parsedMetrics };
}

const ALLOWED_ADD_CORES_ROOT_KEYS = new Set([
  "schemaVersion",
  "mode",
  "release",
  "variant",
  "cores",
]);
const ALLOWED_UPDATE_METRICS_ROOT_KEYS = new Set([
  "schemaVersion",
  "mode",
  "releaseId",
  "coreId",
  "metrics",
]);
const ALLOWED_EXISTING_RELEASE_KEYS = new Set(["mode", "releaseId"]);
const ALLOWED_NEW_RELEASE_KEYS = new Set([
  "mode",
  "name",
  "company",
  "family",
  "type",
  "base_model",
]);
const ALLOWED_BASE_VARIANT_KEYS = new Set(["mode"]);
const ALLOWED_EXISTING_VARIANT_KEYS = new Set(["mode", "variantId"]);
const ALLOWED_NEW_VARIANT_KEYS = new Set(["mode", "id", "name", "base_model"]);
const ALLOWED_SUBMISSION_CORE_KEYS = new Set([
  "url",
  "hardware",
  "build",
  "tp",
  "quant",
  "techniques",
  "metrics",
  "notes",
]);
const ALLOWED_QUANT_KEYS = new Set(["method", "bpw", "components", "details"]);
const ALLOWED_QUANT_COMPONENT_KEYS = new Set(["scope", "method", "bpw"]);

function findUnknownKey(obj: Record<string, unknown>, allowed: ReadonlySet<string>): string | null {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function parseCoreShape(raw: unknown, idx: number): { ok: true; value: SubmissionCoreInput } | { ok: false; error: string } {
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `cores[${idx}] must be an object` };
  }
  const unknownCoreKey = findUnknownKey(raw, ALLOWED_SUBMISSION_CORE_KEYS);
  if (unknownCoreKey !== null) {
    return { ok: false, error: `cores[${idx}] contains unknown property "${unknownCoreKey}"` };
  }
  if (typeof raw.url !== "string") {
    return { ok: false, error: `cores[${idx}].url must be a string` };
  }
  if (typeof raw.hardware !== "string") {
    return { ok: false, error: `cores[${idx}].hardware must be a string` };
  }
  if (raw.build !== undefined && typeof raw.build !== "string") {
    return { ok: false, error: `cores[${idx}].build must be a string` };
  }
  if (!Array.isArray(raw.tp) || raw.tp.length > MAX_TP_ENTRIES) {
    return { ok: false, error: `cores[${idx}].tp must be an array of at most ${MAX_TP_ENTRIES} numbers` };
  }
  const tp: number[] = [];
  for (const item of raw.tp) {
    if (typeof item !== "number" || !Number.isFinite(item)) {
      return { ok: false, error: `cores[${idx}].tp must contain finite numbers` };
    }
    tp.push(item);
  }

  if (!isPlainRecord(raw.quant)) {
    return { ok: false, error: `cores[${idx}].quant must be an object` };
  }
  const unknownQuantKey = findUnknownKey(raw.quant, ALLOWED_QUANT_KEYS);
  if (unknownQuantKey !== null) {
    return {
      ok: false,
      error: `cores[${idx}].quant contains unknown property "${unknownQuantKey}"`,
    };
  }
  if (typeof raw.quant.method !== "string") {
    return { ok: false, error: `cores[${idx}].quant.method must be a string` };
  }
  if (raw.quant.bpw !== undefined && (typeof raw.quant.bpw !== "number" || !Number.isFinite(raw.quant.bpw))) {
    return { ok: false, error: `cores[${idx}].quant.bpw must be a finite number` };
  }
  if (raw.quant.details !== undefined && typeof raw.quant.details !== "string") {
    return { ok: false, error: `cores[${idx}].quant.details must be a string` };
  }

  let components: QuantComponent[] | undefined;
  if (raw.quant.components !== undefined) {
    if (!Array.isArray(raw.quant.components) || raw.quant.components.length > MAX_QUANT_COMPONENTS) {
      return {
        ok: false,
        error: `cores[${idx}].quant.components must be an array of at most ${MAX_QUANT_COMPONENTS} entries`,
      };
    }
    components = [];
    for (let cIdx = 0; cIdx < raw.quant.components.length; cIdx++) {
      const comp = raw.quant.components[cIdx];
      if (!isPlainRecord(comp)) {
        return { ok: false, error: `cores[${idx}].quant.components[${cIdx}] must be an object` };
      }
      const unknownCompKey = findUnknownKey(comp, ALLOWED_QUANT_COMPONENT_KEYS);
      if (unknownCompKey !== null) {
        return {
          ok: false,
          error: `cores[${idx}].quant.components[${cIdx}] contains unknown property "${unknownCompKey}"`,
        };
      }
      if (typeof comp.scope !== "string" || typeof comp.method !== "string") {
        return {
          ok: false,
          error: `cores[${idx}].quant.components[${cIdx}] must have string scope and method`,
        };
      }
      if (comp.bpw !== undefined && (typeof comp.bpw !== "number" || !Number.isFinite(comp.bpw))) {
        return {
          ok: false,
          error: `cores[${idx}].quant.components[${cIdx}].bpw must be a finite number`,
        };
      }
      const cleanComp: QuantComponent = {
        scope: comp.scope as ComponentScope,
        method: comp.method as PrecisionMethod,
      };
      if (comp.bpw !== undefined) {
        cleanComp.bpw = comp.bpw;
      }
      components.push(cleanComp);
    }
  }

  let techniques: TechniqueId[] | undefined;
  if (raw.techniques !== undefined) {
    if (!Array.isArray(raw.techniques) || raw.techniques.length > MAX_TECHNIQUES) {
      return {
        ok: false,
        error: `cores[${idx}].techniques must be an array of at most ${MAX_TECHNIQUES} strings`,
      };
    }
    techniques = [];
    for (const tech of raw.techniques) {
      if (typeof tech !== "string") {
        return { ok: false, error: `cores[${idx}].techniques must contain strings` };
      }
      techniques.push(tech as TechniqueId);
    }
  }

  let metrics: CoreMetrics | undefined;
  if (raw.metrics !== undefined) {
    const metricsRes = parseMetricsObjectShape(raw.metrics, `cores[${idx}].metrics`);
    if (!metricsRes.ok) return metricsRes;
    if (Object.keys(metricsRes.value).length > 0) {
      metrics = metricsRes.value;
    }
  }

  if (raw.notes !== undefined && typeof raw.notes !== "string") {
    return { ok: false, error: `cores[${idx}].notes must be a string` };
  }

  const quant: QuantInfo = {
    method: raw.quant.method as PrecisionMethod,
    ...(raw.quant.bpw !== undefined ? { bpw: raw.quant.bpw } : {}),
    ...(components !== undefined && components.length > 0 ? { components } : {}),
    ...(trimOptional(raw.quant.details) !== undefined ? { details: trimOptional(raw.quant.details) } : {}),
  };

  const build = trimOptional(raw.build);
  const notes = trimOptional(raw.notes);

  const core: SubmissionCoreInput = {
    url: raw.url.trim(),
    hardware: raw.hardware as HardwareId,
    tp,
    quant,
    ...(build !== undefined ? { build } : {}),
    ...(techniques !== undefined && techniques.length > 0 ? { techniques } : {}),
    ...(metrics !== undefined ? { metrics } : {}),
    ...(notes !== undefined ? { notes } : {}),
  };

  return { ok: true, value: core };
}

export function parseAnySubmissionPayloadObject(
  parsed: unknown,
): ExtractAnySubmissionResult {
  if (hasForbiddenKeys(parsed)) {
    return { ok: false, error: "Submission payload contains forbidden property names" };
  }

  if (!isPlainRecord(parsed)) {
    return { ok: false, error: "Submission payload must be a JSON object" };
  }

  if (parsed.schemaVersion !== 1) {
    return { ok: false, error: `Unsupported schemaVersion: ${String(parsed.schemaVersion)} (expected 1)` };
  }

  if (parsed.mode === "update_metrics") {
    const unknownKey = findUnknownKey(parsed, ALLOWED_UPDATE_METRICS_ROOT_KEYS);
    if (unknownKey !== null) {
      return { ok: false, error: `Metrics update payload contains unknown property "${unknownKey}"` };
    }
    if (typeof parsed.releaseId !== "string" || !parsed.releaseId.trim()) {
      return { ok: false, error: "`releaseId` must be a non-empty string" };
    }
    if (typeof parsed.coreId !== "string" || !parsed.coreId.trim()) {
      return { ok: false, error: "`coreId` must be a non-empty string" };
    }
    const metricsRes = parseMetricsObjectShape(parsed.metrics, "metrics");
    if (!metricsRes.ok) return metricsRes;
    return {
      ok: true,
      payload: {
        schemaVersion: 1,
        mode: "update_metrics",
        releaseId: parsed.releaseId.trim(),
        coreId: parsed.coreId.trim().toLowerCase(),
        metrics: metricsRes.value,
      },
    };
  }

  if (parsed.mode !== undefined && parsed.mode !== "add_cores") {
    return { ok: false, error: `Unsupported submission mode: ${String(parsed.mode)}` };
  }

  const unknownRootKey = findUnknownKey(parsed, ALLOWED_ADD_CORES_ROOT_KEYS);
  if (unknownRootKey !== null) {
    return { ok: false, error: `Submission payload contains unknown property "${unknownRootKey}"` };
  }

  if (!isPlainRecord(parsed.release)) {
    return { ok: false, error: "Submission `release` must be an object" };
  }

  let release: SubmissionReleaseInput;
  if (parsed.release.mode === "existing") {
    const unknownRelKey = findUnknownKey(parsed.release, ALLOWED_EXISTING_RELEASE_KEYS);
    if (unknownRelKey !== null) {
      return { ok: false, error: `\`release\` contains unknown property "${unknownRelKey}"` };
    }
    if (typeof parsed.release.releaseId !== "string") {
      return { ok: false, error: "`release.releaseId` must be a string" };
    }
    release = { mode: "existing", releaseId: parsed.release.releaseId.trim() };
  } else if (parsed.release.mode === "new") {
    const unknownRelKey = findUnknownKey(parsed.release, ALLOWED_NEW_RELEASE_KEYS);
    if (unknownRelKey !== null) {
      return { ok: false, error: `\`release\` contains unknown property "${unknownRelKey}"` };
    }
    if (
      typeof parsed.release.name !== "string" ||
      typeof parsed.release.company !== "string" ||
      typeof parsed.release.family !== "string" ||
      typeof parsed.release.type !== "string" ||
      typeof parsed.release.base_model !== "string"
    ) {
      return {
        ok: false,
        error: "New release requires string fields: name, company, family, type, base_model",
      };
    }
    release = {
      mode: "new",
      name: parsed.release.name.trim(),
      company: parsed.release.company.trim(),
      family: parsed.release.family.trim(),
      type: parsed.release.type as ReleaseType,
      base_model: parsed.release.base_model.trim(),
    };
  } else {
    return { ok: false, error: "`release.mode` must be 'existing' or 'new'" };
  }

  if (!isPlainRecord(parsed.variant)) {
    return { ok: false, error: "Submission `variant` must be an object" };
  }

  let variant: SubmissionVariantInput;
  if (parsed.variant.mode === "base") {
    const unknownVarKey = findUnknownKey(parsed.variant, ALLOWED_BASE_VARIANT_KEYS);
    if (unknownVarKey !== null) {
      return { ok: false, error: `\`variant\` contains unknown property "${unknownVarKey}"` };
    }
    variant = { mode: "base" };
  } else if (parsed.variant.mode === "existing") {
    const unknownVarKey = findUnknownKey(parsed.variant, ALLOWED_EXISTING_VARIANT_KEYS);
    if (unknownVarKey !== null) {
      return { ok: false, error: `\`variant\` contains unknown property "${unknownVarKey}"` };
    }
    if (typeof parsed.variant.variantId !== "string") {
      return { ok: false, error: "`variant.variantId` must be a string" };
    }
    variant = { mode: "existing", variantId: parsed.variant.variantId.trim() };
  } else if (parsed.variant.mode === "new") {
    const unknownVarKey = findUnknownKey(parsed.variant, ALLOWED_NEW_VARIANT_KEYS);
    if (unknownVarKey !== null) {
      return { ok: false, error: `\`variant\` contains unknown property "${unknownVarKey}"` };
    }
    if (typeof parsed.variant.id !== "string" || typeof parsed.variant.name !== "string") {
      return { ok: false, error: "New variant requires string fields: id, name" };
    }
    if (parsed.variant.base_model !== undefined && typeof parsed.variant.base_model !== "string") {
      return { ok: false, error: "`variant.base_model` must be a string when present" };
    }
    const baseModel = trimOptional(parsed.variant.base_model);
    variant = {
      mode: "new",
      id: parsed.variant.id.trim(),
      name: parsed.variant.name.trim(),
      ...(baseModel !== undefined ? { base_model: baseModel } : {}),
    };
  } else {
    return { ok: false, error: "`variant.mode` must be 'base', 'existing', or 'new'" };
  }

  if (!Array.isArray(parsed.cores) || parsed.cores.length === 0) {
    return { ok: false, error: "Submission `cores` must be a non-empty array" };
  }
  if (parsed.cores.length > MAX_CORES_PER_SUBMISSION) {
    return {
      ok: false,
      error: `Submission cannot exceed ${MAX_CORES_PER_SUBMISSION} core entries (got ${parsed.cores.length})`,
    };
  }

  const cores: SubmissionCoreInput[] = [];
  for (let i = 0; i < parsed.cores.length; i++) {
    const coreRes = parseCoreShape(parsed.cores[i], i);
    if (!coreRes.ok) return coreRes;
    cores.push(coreRes.value);
  }

  return {
    ok: true,
    payload: {
      schemaVersion: 1,
      release,
      variant,
      cores,
    },
  };
}

export function extractAnySubmissionPayloadFromIssueBody(
  body: string,
): ExtractAnySubmissionResult {
  if (typeof body !== "string") {
    return { ok: false, error: "Issue body must be a string" };
  }
  if (exceedsUtf8ByteLimit(body, MAX_SUBMISSION_BODY_BYTES)) {
    return {
      ok: false,
      error: `Issue body exceeds maximum allowed size (${MAX_SUBMISSION_BODY_BYTES} bytes)`,
    };
  }

  const startIdx = body.indexOf(SUBMISSION_START_MARKER);
  if (startIdx === -1) {
    return { ok: false, error: `Missing submission start marker (${SUBMISSION_START_MARKER})` };
  }

  const afterStart = startIdx + SUBMISSION_START_MARKER.length;
  if (body.indexOf(SUBMISSION_START_MARKER, afterStart) !== -1) {
    return { ok: false, error: "Multiple submission payload blocks found in issue body" };
  }

  const endIdx = body.indexOf(SUBMISSION_END_MARKER, afterStart);
  if (endIdx === -1) {
    return { ok: false, error: `Missing submission end marker (${SUBMISSION_END_MARKER})` };
  }
  if (body.indexOf(SUBMISSION_END_MARKER, endIdx + SUBMISSION_END_MARKER.length) !== -1) {
    return { ok: false, error: "Multiple submission end markers found in issue body" };
  }

  const rawBlock = body.slice(afterStart, endIdx).trim();
  let jsonText: string;

  if (rawBlock.startsWith("```")) {
    const firstNewline = rawBlock.indexOf("\n");
    if (firstNewline === -1) {
      return { ok: false, error: "Malformed fenced JSON block in submission payload" };
    }
    const openingFence = rawBlock.slice(0, firstNewline).trim();
    if (openingFence !== "```json" && openingFence !== "```") {
      return { ok: false, error: `Unsupported code fence "${openingFence}" (expected \`\`\`json)` };
    }
    const rest = rawBlock.slice(firstNewline + 1);
    const closingIdx = rest.lastIndexOf("```");
    if (closingIdx === -1) {
      return { ok: false, error: "Unclosed fenced JSON block in submission payload" };
    }
    const trailing = rest.slice(closingIdx + 3).trim();
    if (trailing.length > 0) {
      return { ok: false, error: "Unexpected trailing content after fenced JSON block" };
    }
    jsonText = rest.slice(0, closingIdx).trim();
  } else {
    jsonText = rawBlock;
  }

  if (!jsonText) {
    return { ok: false, error: "Submission payload block is empty" };
  }

  if (exceedsUtf8ByteLimit(jsonText, MAX_SUBMISSION_PAYLOAD_BYTES)) {
    return {
      ok: false,
      error: `Submission payload exceeds maximum allowed size (${MAX_SUBMISSION_PAYLOAD_BYTES} bytes)`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid JSON in submission payload: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  return parseAnySubmissionPayloadObject(parsed);
}

export function extractSubmissionPayloadFromIssueBody(body: string): ExtractSubmissionResult {
  const res = extractAnySubmissionPayloadFromIssueBody(body);
  if (!res.ok) return res;
  if (isMetricsUpdatePayload(res.payload)) {
    return { ok: false, error: "Expected a core submission payload, got mode 'update_metrics'" };
  }
  return { ok: true, payload: res.payload };
}
