import { MAX_METRICS_NOTES_LENGTH } from "./schema.js";
import type { CoreMetrics } from "./types.js";

export const MAX_ASTROLABE_INPUT_BYTES = 256 * 1024;

export type AstrolabeParseResult =
  | { ok: true; metrics: CoreMetrics; extractedFields: string[] }
  | { ok: false; error: string };

const utf8Encoder = new TextEncoder();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPositiveFinite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function roundPositiveTps(value: number): number | undefined {
  if (!Number.isFinite(value) || value <= 0) return undefined;
  const rounded = value < 1 ? Math.round(value * 1000) / 1000 : Math.round(value * 10) / 10;
  return Number.isFinite(rounded) && rounded > 0 ? rounded : undefined;
}

function cleanNote(text: string): string | undefined {
  const collapsed = text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!collapsed) return undefined;
  return collapsed.length > MAX_METRICS_NOTES_LENGTH
    ? collapsed.slice(0, MAX_METRICS_NOTES_LENGTH).trimEnd()
    : collapsed;
}

function formatTopologySummary(topology: unknown): string | undefined {
  if (typeof topology === "string") {
    return cleanNote(topology);
  }
  if (!isRecord(topology)) return undefined;

  if (typeof topology.hw_tag === "string" && topology.hw_tag.trim().length > 0) {
    return cleanNote(topology.hw_tag);
  }

  const parts: string[] = [];
  const gpuCount = isPositiveInt(topology.gpu_count) ? topology.gpu_count : undefined;
  const gpuName =
    typeof topology.gpu_name === "string" && topology.gpu_name.trim()
      ? topology.gpu_name.trim()
      : typeof topology.gpu === "string" && topology.gpu.trim()
        ? topology.gpu.trim()
        : typeof topology.device === "string" && topology.device.trim()
          ? topology.device.trim()
          : undefined;

  if (gpuCount !== undefined && gpuName !== undefined) {
    parts.push(`${gpuCount}x ${gpuName}`);
  } else if (gpuName !== undefined) {
    parts.push(gpuName);
  } else if (gpuCount !== undefined) {
    parts.push(`${gpuCount} GPUs`);
  }

  if (typeof topology.interconnect === "string" && topology.interconnect.trim()) {
    parts.push(topology.interconnect.trim());
  }

  if (isPositiveInt(topology.tp)) {
    parts.push(`TP${topology.tp}`);
  } else if (isPositiveInt(topology.nodes) && topology.nodes > 1) {
    parts.push(`${topology.nodes} nodes`);
  }

  return parts.length > 0 ? cleanNote(parts.join(" ")) : undefined;
}

function parseAstrolabeJson(trimmed: string): AstrolabeParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    return {
      ok: false,
      error: `Invalid Astrolabe JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!isRecord(parsed)) {
    return { ok: false, error: "Astrolabe JSON root must be an object" };
  }

  const metrics: CoreMetrics = {};
  const extractedFields: string[] = [];

  // 1. context_tokens from provenance.model.max_model_len
  const provenance = isRecord(parsed.provenance) ? parsed.provenance : undefined;
  const model = provenance && isRecord(provenance.model) ? provenance.model : undefined;
  if (model && isPositiveInt(model.max_model_len)) {
    metrics.context_tokens = model.max_model_len;
    extractedFields.push("context_tokens");
  }

  // 2. prefill_tps from prefill.points (preferring ok && verified_cold)
  const prefill = isRecord(parsed.prefill) ? parsed.prefill : undefined;
  if (prefill && Array.isArray(prefill.points)) {
    let bestCold: number | undefined;
    let bestAnyOk: number | undefined;

    for (const point of prefill.points) {
      if (!isRecord(point)) continue;
      if (!isPositiveFinite(point.prefill_tok_s)) continue;
      if (point.ok === false) continue;

      const tps = roundPositiveTps(point.prefill_tok_s);
      if (tps === undefined) continue;

      if (point.ok === true && point.verified_cold === true) {
        if (bestCold === undefined || tps > bestCold) {
          bestCold = tps;
        }
      }
      if (bestAnyOk === undefined || tps > bestAnyOk) {
        bestAnyOk = tps;
      }
    }

    const chosenPrefill = bestCold ?? bestAnyOk;
    if (chosenPrefill !== undefined) {
      metrics.prefill_tps = chosenPrefill;
      extractedFields.push("prefill_tps");
    }
  }

  // 3. decode_c1_tps, decode_peak_tps, decode_peak_concurrency from decode.cells
  const decode = isRecord(parsed.decode) ? parsed.decode : undefined;
  if (decode && Array.isArray(decode.cells)) {
    let bestC1: number | undefined;
    let bestPeakTps: number | undefined;
    let bestPeakConcurrency: number | undefined;

    for (const cell of decode.cells) {
      if (!isRecord(cell)) continue;
      if (cell.ok === false) continue;
      const concurrency = cell.concurrency;
      if (!isPositiveInt(concurrency)) continue;

      const tps =
        (isPositiveFinite(cell.overlap_agg_tok_s)
          ? roundPositiveTps(cell.overlap_agg_tok_s)
          : undefined) ??
        (isPositiveFinite(cell.sustained_agg_tok_s)
          ? roundPositiveTps(cell.sustained_agg_tok_s)
          : undefined) ??
        (isPositiveFinite(cell.aggregate_tok_s)
          ? roundPositiveTps(cell.aggregate_tok_s)
          : undefined);
      if (tps === undefined) continue;

      if (concurrency === 1) {
        if (bestC1 === undefined || tps > bestC1) {
          bestC1 = tps;
        }
      } else if (bestPeakTps === undefined || tps > bestPeakTps) {
        bestPeakTps = tps;
        bestPeakConcurrency = concurrency;
      }
    }

    if (bestC1 !== undefined) {
      metrics.decode_c1_tps = bestC1;
      extractedFields.push("decode_c1_tps");
    }
    if (bestPeakTps !== undefined && bestPeakConcurrency !== undefined) {
      metrics.decode_peak_tps = bestPeakTps;
      metrics.decode_peak_concurrency = bestPeakConcurrency;
      extractedFields.push("decode_peak_tps", "decode_peak_concurrency");
    }
  }

  if (extractedFields.length === 0) {
    return {
      ok: false,
      error: "No recognizable Astrolabe performance metrics found in JSON report",
    };
  }

  // 4. Concise notes from provenance.topology & provenance.config.profile
  const noteParts: string[] = [];
  const topologySummary = provenance ? formatTopologySummary(provenance.topology) : undefined;
  if (topologySummary) {
    noteParts.push(topologySummary);
  }
  const config = provenance && isRecord(provenance.config) ? provenance.config : undefined;
  if (config && typeof config.profile === "string" && config.profile.trim().length > 0) {
    noteParts.push(`Astrolabe ${config.profile.trim()} profile`);
  }

  const notes = cleanNote(noteParts.join(", "));
  if (notes !== undefined) {
    metrics.notes = notes;
    extractedFields.push("notes");
  }

  metrics.source = "astrolabe";

  return { ok: true, metrics, extractedFields };
}

function parseSpeedToken(rawValue: string): number | undefined {
  if (rawValue.length > 64) return undefined;
  const match = rawValue
    .trim()
    .replace(/,/g, "")
    .match(/^(\d+(?:\.\d+)?)\s*(?:([kKmM])\s*)?(?:t\/s|tok\/s|toks?\/s)?$/i);
  if (!match || !match[1]) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return undefined;
  const suffix = match[2]?.toLowerCase();
  const scaled = suffix === "k" ? base * 1_000 : suffix === "m" ? base * 1_000_000 : base;
  return roundPositiveTps(scaled);
}

function parseContextTokens(rawValue: string): number | undefined {
  if (rawValue.length > 64) return undefined;
  const match = rawValue
    .trim()
    .replace(/,/g, "")
    .match(/^(\d+(?:\.\d+)?)\s*([kKmM])?$/);
  if (!match || !match[1]) return undefined;
  const base = Number(match[1]);
  if (!Number.isFinite(base) || base <= 0) return undefined;
  const suffix = match[2]?.toLowerCase();
  let tokens: number;
  if (suffix === "m") {
    tokens = Math.round(base * 1_048_576);
  } else if (suffix === "k") {
    tokens = Math.round(base * 1024);
  } else {
    if (!Number.isInteger(base)) return undefined;
    tokens = base;
  }
  return Number.isSafeInteger(tokens) && tokens > 0 ? tokens : undefined;
}

function parseAstrolabeMarkdown(trimmed: string): AstrolabeParseResult {
  const metrics: CoreMetrics = {};
  const extractedFields: string[] = [];

  // 1. Prefill: **Prefill** `4,520 t/s` / `4520.5 t/s` / `4.5k t/s`
  const prefillMatch = trimmed.match(/\*\*Prefill\*\*\s*`([^`\r\n]{1,64})`/i);
  if (prefillMatch?.[1]) {
    const prefillTps = parseSpeedToken(prefillMatch[1]);
    if (prefillTps !== undefined) {
      metrics.prefill_tps = prefillTps;
      extractedFields.push("prefill_tps");
    }
  }

  // 2. Decode cells: **C1** `42.1` and **C(\d+)** `210.4`
  const cellRegex = /\*\*C(\d+)\*\*\s*`([^`\r\n]{1,64})`/gi;
  let bestC1: number | undefined;
  let bestPeakTps: number | undefined;
  let bestPeakConcurrency: number | undefined;

  for (const match of trimmed.matchAll(cellRegex)) {
    const concurrency = Number(match[1]);
    const rawSpeed = match[2];
    if (!isPositiveInt(concurrency) || !rawSpeed) continue;
    const tps = parseSpeedToken(rawSpeed);
    if (tps === undefined) continue;

    if (concurrency === 1) {
      if (bestC1 === undefined || tps > bestC1) {
        bestC1 = tps;
      }
    } else if (bestPeakTps === undefined || tps > bestPeakTps) {
      bestPeakTps = tps;
      bestPeakConcurrency = concurrency;
    }
  }

  if (bestC1 !== undefined) {
    metrics.decode_c1_tps = bestC1;
    extractedFields.push("decode_c1_tps");
  }
  if (bestPeakTps !== undefined && bestPeakConcurrency !== undefined) {
    metrics.decode_peak_tps = bestPeakTps;
    metrics.decode_peak_concurrency = bestPeakConcurrency;
    extractedFields.push("decode_peak_tps", "decode_peak_concurrency");
  }

  // 3. Context length: ctx `1M` / ctx `256K` / ctx `131072`
  const ctxMatch = trimmed.match(/\bctx[ \t]*(?::[ \t]*)?`([^`\r\n]{1,64})`/i);
  if (ctxMatch?.[1]) {
    const contextTokens = parseContextTokens(ctxMatch[1]);
    if (contextTokens !== undefined) {
      metrics.context_tokens = contextTokens;
      extractedFields.push("context_tokens");
    }
  }

  if (extractedFields.length === 0) {
    return {
      ok: false,
      error:
        "Could not extract any Astrolabe metrics. Paste an Astrolabe Discord summary (`y`) or AstrolabeReport JSON.",
    };
  }

  // 4. Concise hardware/profile note from `> ...` line and profile token
  const noteParts: string[] = [];
  const lines = trimmed.split(/\r?\n/);
  for (const line of lines) {
    const stripped = line.trimStart();
    if (!stripped.startsWith(">")) continue;
    const hw = cleanNote(stripped.slice(1).replace(/\*\*/g, ""));
    if (hw) {
      noteParts.push(hw);
      break;
    }
  }

  let profile: string | undefined;
  const explicitProfileMatch = trimmed.match(/\bprofile[ \t]*(?::[ \t]*)?`([^`\r\n]{1,64})`/i);
  if (explicitProfileMatch?.[1]) {
    profile = explicitProfileMatch[1].trim();
  } else {
    // Config line typically starts with `` `Standard` · ... `` and contains ctx/seed/agg/chunk
    for (const line of lines) {
      const stripped = line.trim();
      if (!stripped.startsWith("`")) continue;
      if (!/\b(?:ctx|seed|think|agg|chunk)\b/i.test(stripped)) continue;
      const tokenMatch = stripped.match(/^`([^`\r\n]{1,64})`/);
      if (tokenMatch?.[1]) {
        profile = tokenMatch[1].trim();
        break;
      }
    }
  }

  if (profile) {
    noteParts.push(`Astrolabe ${profile} profile`);
  }

  const notes = cleanNote(noteParts.join(", "));
  if (notes !== undefined) {
    metrics.notes = notes;
    extractedFields.push("notes");
  }

  metrics.source = "astrolabe";

  return { ok: true, metrics, extractedFields };
}

export function parseAstrolabeInput(raw: string): AstrolabeParseResult {
  if (typeof raw !== "string") {
    return { ok: false, error: "Astrolabe input must be a string" };
  }
  if (
    raw.length > MAX_ASTROLABE_INPUT_BYTES ||
    utf8Encoder.encode(raw).byteLength > MAX_ASTROLABE_INPUT_BYTES
  ) {
    return {
      ok: false,
      error: `Astrolabe input exceeds maximum allowed size (${MAX_ASTROLABE_INPUT_BYTES} bytes)`,
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Paste an Astrolabe Discord summary (`y`) or JSON report first" };
  }

  if (trimmed.startsWith("{")) {
    return parseAstrolabeJson(trimmed);
  }

  return parseAstrolabeMarkdown(trimmed);
}
