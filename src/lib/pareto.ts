import { bytesToGiB, formatBpw, formatKld, formatTokens, formatTps } from "./format.js";
import type { NormalizedCore } from "./types.js";

export type ParetoGoal = "min" | "max";

export type ParetoMetricId =
  | "decode_c1_tps"
  | "decode_peak_tps"
  | "prefill_tps"
  | "kld"
  | "static_vram_gib"
  | "package_gib"
  | "bpw"
  | "min_tp"
  | "kv_cache_tokens";

export interface ParetoMetricSpec {
  readonly id: ParetoMetricId;
  readonly label: string;
  readonly shortLabel: string;
  readonly unit: string;
  readonly goal: ParetoGoal;
  readonly extract: (core: NormalizedCore) => number | undefined;
  readonly format: (value: number) => string;
}

export const PARETO_METRICS: Record<ParetoMetricId, ParetoMetricSpec> = {
  decode_c1_tps: {
    id: "decode_c1_tps",
    label: "Decode C1 (tok/s)",
    shortLabel: "Decode C1",
    unit: "t/s",
    goal: "max",
    extract: (c) => c.metrics?.decode_c1_tps,
    format: (v) => formatTps(v),
  },
  decode_peak_tps: {
    id: "decode_peak_tps",
    label: "Peak Decode (tok/s)",
    shortLabel: "Peak Decode",
    unit: "t/s",
    goal: "max",
    extract: (c) => c.metrics?.decode_peak_tps,
    format: (v) => formatTps(v),
  },
  prefill_tps: {
    id: "prefill_tps",
    label: "Cold Prefill (tok/s)",
    shortLabel: "Prefill",
    unit: "t/s",
    goal: "max",
    extract: (c) => c.metrics?.prefill_tps,
    format: (v) => formatTps(v),
  },
  kld: {
    id: "kld",
    label: "KL Divergence (KLD)",
    shortLabel: "KLD",
    unit: "",
    goal: "min",
    extract: (c) => c.metrics?.kld,
    format: (v) => formatKld(v),
  },
  static_vram_gib: {
    id: "static_vram_gib",
    label: "Static VRAM / GPU (GiB)",
    shortLabel: "VRAM / GPU",
    unit: "GiB",
    goal: "min",
    extract: (c) =>
      c.hub?.staticVramBytes !== undefined && c.hub.staticVramBytes > 0
        ? Number(bytesToGiB(c.hub.staticVramBytes).toFixed(2))
        : undefined,
    format: (v) => `${v >= 100 ? Math.round(v) : Number(v.toFixed(1))} GiB`,
  },
  package_gib: {
    id: "package_gib",
    label: "Package Size (GiB)",
    shortLabel: "Disk Size",
    unit: "GiB",
    goal: "min",
    extract: (c) =>
      c.hub?.packageBytes !== undefined && c.hub.packageBytes > 0
        ? Number(bytesToGiB(c.hub.packageBytes).toFixed(2))
        : undefined,
    format: (v) => `${v >= 100 ? Math.round(v) : Number(v.toFixed(1))} GiB`,
  },
  bpw: {
    id: "bpw",
    label: "Bits per Weight (BPW)",
    shortLabel: "BPW",
    unit: "bpw",
    goal: "min",
    extract: (c) => c.quant.bpw,
    format: (v) => formatBpw(v),
  },
  min_tp: {
    id: "min_tp",
    label: "Min GPUs (TP)",
    shortLabel: "Min TP",
    unit: "GPU",
    goal: "min",
    extract: (c) => (c.tp.length > 0 ? Math.min(...c.tp) : undefined),
    format: (v) => `TP${Math.round(v)}`,
  },
  kv_cache_tokens: {
    id: "kv_cache_tokens",
    label: "KV Cache Capacity (tokens)",
    shortLabel: "KV Cache",
    unit: "tok",
    goal: "max",
    extract: (c) => c.metrics?.kv_cache_tokens,
    format: (v) => formatTokens(v),
  },
};

export const PARETO_X_OPTIONS: readonly ParetoMetricId[] = [
  "static_vram_gib",
  "package_gib",
  "bpw",
  "min_tp",
  "kv_cache_tokens",
  "kld",
];

export const PARETO_Y_OPTIONS: readonly ParetoMetricId[] = [
  "decode_c1_tps",
  "decode_peak_tps",
  "prefill_tps",
  "kv_cache_tokens",
];

export type ParetoPresetId = "speed-footprint" | "speed-gpus" | "speed-kv" | "speed-kld";

export interface ParetoPreset {
  readonly id: ParetoPresetId;
  readonly label: string;
  readonly xMetric: ParetoMetricId;
  readonly yMetric: ParetoMetricId;
  readonly xFallbacks?: readonly ParetoMetricId[];
  readonly yFallbacks?: readonly ParetoMetricId[];
}

export const PARETO_PRESETS: readonly ParetoPreset[] = [
  {
    id: "speed-footprint",
    label: "Speed vs. Footprint",
    xMetric: "static_vram_gib",
    xFallbacks: ["package_gib", "bpw"],
    yMetric: "decode_c1_tps",
    yFallbacks: ["decode_peak_tps", "prefill_tps"],
  },
  {
    id: "speed-gpus",
    label: "Speed vs. GPUs",
    xMetric: "min_tp",
    yMetric: "decode_c1_tps",
    yFallbacks: ["decode_peak_tps", "prefill_tps"],
  },
  {
    id: "speed-kv",
    label: "Speed vs. KV Cache",
    xMetric: "kv_cache_tokens",
    yMetric: "decode_c1_tps",
    yFallbacks: ["prefill_tps", "decode_peak_tps"],
  },
  {
    id: "speed-kld",
    label: "Speed vs. Quality (KLD)",
    xMetric: "kld",
    yMetric: "decode_c1_tps",
    yFallbacks: ["decode_peak_tps"],
  },
];

export interface ParetoPoint {
  core: NormalizedCore;
  x: number;
  y: number;
  onFrontier: boolean;
  isKnee: boolean;
  isUpstreamKld: boolean;
}

export interface ParetoResult {
  xMetric: ParetoMetricSpec;
  yMetric: ParetoMetricSpec;
  points: ParetoPoint[];
  frontier: ParetoPoint[];
  knee: ParetoPoint | null;
  unplotted: NormalizedCore[];
  excludedUpstreamCount: number;
  suggestLogX: boolean;
  suggestLogY: boolean;
}

export function shouldUseLogScale(values: readonly number[]): boolean {
  if (values.length < 2) return false;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (v <= 0) return false;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return min > 0 && max / min > 20;
}

function isBetter(a: number, b: number, goal: ParetoGoal): boolean {
  return goal === "max" ? a > b : a < b;
}

function isAtLeastAsGood(a: number, b: number, goal: ParetoGoal): boolean {
  return goal === "max" ? a >= b : a <= b;
}

export function computePareto(
  cores: readonly NormalizedCore[],
  xMetricId: ParetoMetricId,
  yMetricId: ParetoMetricId,
  options: { includeUpstreamKld?: boolean } = {},
): ParetoResult {
  const xMetric = PARETO_METRICS[xMetricId];
  const yMetric = PARETO_METRICS[yMetricId];
  const includeUpstreamKld = options.includeUpstreamKld ?? true;

  const rawPoints: Array<{ core: NormalizedCore; x: number; y: number; isUpstreamKld: boolean }> = [];
  const unplotted: NormalizedCore[] = [];
  let excludedUpstreamCount = 0;

  for (const core of cores) {
    const x = xMetric.extract(core);
    const y = yMetric.extract(core);
    if (x === undefined || y === undefined || !Number.isFinite(x) || !Number.isFinite(y)) {
      unplotted.push(core);
      continue;
    }
    const isUpstreamKld =
      (xMetricId === "kld" || yMetricId === "kld") && core.metrics?.kld_origin === "upstream";
    if (isUpstreamKld && !includeUpstreamKld) {
      excludedUpstreamCount += 1;
      unplotted.push(core);
      continue;
    }
    rawPoints.push({ core, x, y, isUpstreamKld });
  }

  const points: ParetoPoint[] = rawPoints.map((p) => {
    let dominated = false;
    for (const other of rawPoints) {
      if (other === p) continue;
      const geX = isAtLeastAsGood(other.x, p.x, xMetric.goal);
      const geY = isAtLeastAsGood(other.y, p.y, yMetric.goal);
      const gtX = isBetter(other.x, p.x, xMetric.goal);
      const gtY = isBetter(other.y, p.y, yMetric.goal);
      if (geX && geY && (gtX || gtY)) {
        dominated = true;
        break;
      }
    }
    return {
      ...p,
      onFrontier: !dominated,
      isKnee: false,
    };
  });

  const frontier = points
    .filter((p) => p.onFrontier)
    .sort((a, b) => a.x - b.x || (yMetric.goal === "max" ? b.y - a.y : a.y - b.y));

  // Knee detection when there are at least 3 distinct frontier coordinates
  let knee: ParetoPoint | null = null;
  const distinctCoords = new Set(frontier.map((p) => `${p.x}:${p.y}`));
  if (distinctCoords.size >= 3) {
    const xs = frontier.map((p) => p.x);
    const ys = frontier.map((p) => p.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const spanX = maxX - minX;
    const spanY = maxY - minY;

    if (spanX > 0 && spanY > 0) {
      let bestDist = Infinity;
      for (const p of frontier) {
        const nx = xMetric.goal === "max" ? (p.x - minX) / spanX : (maxX - p.x) / spanX;
        const ny = yMetric.goal === "max" ? (p.y - minY) / spanY : (maxY - p.y) / spanY;
        const dist = Math.hypot(1 - nx, 1 - ny);
        if (dist < bestDist) {
          bestDist = dist;
          knee = p;
        }
      }
      if (knee) {
        knee.isKnee = true;
      }
    }
  }

  return {
    xMetric,
    yMetric,
    points,
    frontier,
    knee,
    unplotted,
    excludedUpstreamCount,
    suggestLogX: shouldUseLogScale(points.map((p) => p.x)),
    suggestLogY: shouldUseLogScale(points.map((p) => p.y)),
  };
}

export function resolvePresetAxes(
  cores: readonly NormalizedCore[],
  preset: ParetoPreset,
): { xMetric: ParetoMetricId; yMetric: ParetoMetricId; plottedCount: number } {
  const xCandidates = [preset.xMetric, ...(preset.xFallbacks ?? [])];
  const yCandidates = [preset.yMetric, ...(preset.yFallbacks ?? [])];

  let bestX = preset.xMetric;
  let bestY = preset.yMetric;
  let bestCount = -1;

  for (const x of xCandidates) {
    for (const y of yCandidates) {
      if (x === y) continue;
      const count = computePareto(cores, x, y).points.length;
      if (count > bestCount) {
        bestCount = count;
        bestX = x;
        bestY = y;
      }
      if (x === preset.xMetric && y === preset.yMetric && count >= 2) {
        return { xMetric: x, yMetric: y, plottedCount: count };
      }
    }
  }

  return { xMetric: bestX, yMetric: bestY, plottedCount: Math.max(0, bestCount) };
}

export function pickBestDefaultPreset(cores: readonly NormalizedCore[]): {
  presetId: ParetoPresetId;
  xMetric: ParetoMetricId;
  yMetric: ParetoMetricId;
  plottedCount: number;
} {
  let best: {
    presetId: ParetoPresetId;
    xMetric: ParetoMetricId;
    yMetric: ParetoMetricId;
    plottedCount: number;
  } = {
    presetId: "speed-footprint",
    xMetric: "static_vram_gib",
    yMetric: "decode_c1_tps",
    plottedCount: 0,
  };

  for (const preset of PARETO_PRESETS) {
    const resolved = resolvePresetAxes(cores, preset);
    if (resolved.plottedCount > best.plottedCount) {
      best = { presetId: preset.id, ...resolved };
    }
  }

  return best;
}
