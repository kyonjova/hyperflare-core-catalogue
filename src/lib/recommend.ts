import { coreFitsVramBudget, getCoreCapabilities, isCoreRamOffload } from "./filter.js";
import { formatCompactNumber, formatGiB, formatKld, formatTokens, formatTps } from "./format.js";

export { coreFitsVramBudget, isCoreRamOffload };
import type { NormalizedCore, ValidationIssue } from "./types.js";
import {
  HARDWARE_MAP,
  UNQUANTIZED_PRECISION_METHODS,
  type HardwareId,
  type ReleaseType,
} from "./vocab.js";

export type GuidedTaskId =
  | "all"
  | "llm"
  | "vision"
  | "ocr"
  | "diffusion"
  | "tts"
  | "embedding"
  | "reranker";

export interface GuidedTaskOption {
  readonly id: GuidedTaskId;
  readonly label: string;
  readonly description: string;
}

export const GUIDED_TASKS: readonly GuidedTaskOption[] = [
  { id: "all", label: "All tasks", description: "Any model type" },
  { id: "llm", label: "Chat & Coding", description: "Conversational & coding LLMs" },
  { id: "vision", label: "Vision / Multimodal", description: "Image + text understanding" },
  { id: "ocr", label: "OCR & Documents", description: "Structured PDF, table & scan parsing" },
  { id: "diffusion", label: "Image Generation", description: "Native diffusion image models" },
  { id: "tts", label: "Speech / TTS", description: "Text-to-speech synthesis" },
  { id: "embedding", label: "Embeddings", description: "Dense vector embedding encoders" },
  { id: "reranker", label: "Reranking", description: "Cross-encoder RAG rerankers" },
];

export const GUIDED_TASK_IDS: ReadonlySet<string> = new Set(GUIDED_TASKS.map((t) => t.id));

export interface GuidedRigPreset {
  readonly id: string;
  readonly label: string;
  readonly sublabel: string;
  readonly hardware: HardwareId;
  readonly tp: number;
  /** Optional per-GPU VRAM ceiling in GiB (e.g. 32 for RTX 5090 vs 96 for RTX PRO 6000) */
  readonly vramLimitGiB?: number;
}

export const GUIDED_RIG_PRESETS: readonly GuidedRigPreset[] = [
  {
    id: "1x-rtx5090",
    label: "1× RTX 5090",
    sublabel: "32 GB VRAM · GB202",
    hardware: "gb202",
    tp: 1,
    vramLimitGiB: 32,
  },
  {
    id: "1x-pro6000",
    label: "1× RTX PRO 6000",
    sublabel: "96 GB VRAM · GB202",
    hardware: "gb202",
    tp: 1,
    vramLimitGiB: 96,
  },
  {
    id: "2x-pro6000",
    label: "2× RTX PRO 6000",
    sublabel: "2× 96 GB · GB202",
    hardware: "gb202",
    tp: 2,
    vramLimitGiB: 96,
  },
  {
    id: "4x-pro6000",
    label: "4× RTX PRO 6000",
    sublabel: "4× 96 GB · GB202",
    hardware: "gb202",
    tp: 4,
    vramLimitGiB: 96,
  },
  {
    id: "1x-spark",
    label: "1× DGX Spark",
    sublabel: "128 GB unified · GB10",
    hardware: "gb10",
    tp: 1,
  },
  {
    id: "2x-spark",
    label: "2× DGX Spark",
    sublabel: "2× 128 GB RoCE · GB10",
    hardware: "gb10",
    tp: 2,
  },
  {
    id: "4x-spark",
    label: "4× DGX Spark",
    sublabel: "4× 128 GB RoCE · GB10",
    hardware: "gb10",
    tp: 4,
  },
  {
    id: "1x-gb300",
    label: "1× GB300",
    sublabel: "SM103 · Blackwell Ultra",
    hardware: "gb300",
    tp: 1,
  },
  {
    id: "1x-jetson",
    label: "Jetson Orin",
    sublabel: "SM87 · GA10B",
    hardware: "ga10b",
    tp: 1,
  },
];

export const GUIDED_RIG_PRESET_IDS: ReadonlySet<string> = new Set(
  GUIDED_RIG_PRESETS.map((r) => r.id),
);

export type RecommendationTier = "good" | "better" | "best";
export const RECOMMENDATION_TIERS: readonly RecommendationTier[] = ["good", "better", "best"];

export interface CuratedTierEntry {
  readonly tier: RecommendationTier;
  readonly label: string;
  readonly core_id: string;
  readonly summary: string;
}

export interface CuratedRecommendationPick {
  readonly id: string;
  readonly rig: {
    readonly hardware: HardwareId;
    readonly tp: number;
    readonly vram_limit_gib?: number;
  };
  readonly use_case: GuidedTaskId;
  readonly release_id?: string;
  readonly tiers: readonly CuratedTierEntry[];
}

export interface RecommendationsFile {
  readonly schema_version: 1;
  readonly picks: readonly CuratedRecommendationPick[];
}

export type AutoTradeoffSlot = "fastest" | "fidelity" | "context" | "adopted" | "newest";

export interface AutoTradeoffBadge {
  readonly slot: AutoTradeoffSlot;
  readonly label: string;
  readonly reason: string;
}

export interface AutoTradeoffPick {
  readonly core: NormalizedCore;
  readonly badges: readonly AutoTradeoffBadge[];
}

export interface AutoTradeoffResult {
  readonly picks: readonly AutoTradeoffPick[];
  readonly isSparsityFallback: boolean;
  readonly fallbackNotice: string | null;
}

export function filterCoresForGuided(
  cores: readonly NormalizedCore[],
  selection: {
    hardware: HardwareId | null;
    tp: number | null;
    vramLimitGiB?: number;
    pureVramOnly?: boolean;
    task: GuidedTaskId;
    releaseId: string | null;
  },
): NormalizedCore[] {
  const activeTps = selection.tp !== null ? [selection.tp] : undefined;
  return cores.filter((core) => {
    if (selection.hardware !== null && core.hardware !== selection.hardware) return false;
    if (selection.tp !== null && !core.tp.includes(selection.tp)) return false;
    if (!coreFitsVramBudget(core, selection.vramLimitGiB, activeTps)) return false;
    if (selection.pureVramOnly && isCoreRamOffload(core, activeTps)) return false;

    if (selection.task === "vision") {
      if (!getCoreCapabilities(core).includes("vision")) return false;
    } else if (selection.task !== "all") {
      if (core.type !== (selection.task as ReleaseType)) return false;
    }

    if (selection.releaseId !== null && core.releaseId !== selection.releaseId) return false;
    return true;
  });
}

export function getAvailableGuidedRigs(
  cores: readonly NormalizedCore[],
): Array<GuidedRigPreset & { count: number }> {
  const out: Array<GuidedRigPreset & { count: number }> = [];
  for (const rig of GUIDED_RIG_PRESETS) {
    const count = filterCoresForGuided(cores, {
      hardware: rig.hardware,
      tp: rig.tp,
      vramLimitGiB: rig.vramLimitGiB,
      task: "all",
      releaseId: null,
    }).length;
    if (count > 0) {
      out.push({ ...rig, count });
    }
  }
  return out;
}

export function computeAutoTradeoffPicks(cores: readonly NormalizedCore[]): AutoTradeoffResult {
  if (cores.length === 0) {
    return { picks: [], isSparsityFallback: false, fallbackNotice: null };
  }

  const byCoreId = new Map<string, { core: NormalizedCore; badges: AutoTradeoffBadge[] }>();
  const addBadge = (core: NormalizedCore, badge: AutoTradeoffBadge) => {
    let entry = byCoreId.get(core.id);
    if (!entry) {
      entry = { core, badges: [] };
      byCoreId.set(core.id, entry);
    }
    if (!entry.badges.some((b) => b.slot === badge.slot)) {
      entry.badges.push(badge);
    }
  };

  // 1. Speed — highest decode_c1_tps, fallback decode_peak_tps, then prefill_tps (e.g. ENCODE cores)
  const withC1 = cores.filter((c) => c.metrics?.decode_c1_tps !== undefined);
  if (withC1.length > 0) {
    const best = [...withC1].sort(
      (a, b) =>
        (b.metrics!.decode_c1_tps! - a.metrics!.decode_c1_tps!) ||
        (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
        a.id.localeCompare(b.id),
    )[0]!;
    addBadge(best, {
      slot: "fastest",
      label: "Fastest",
      reason: `${formatTps(best.metrics!.decode_c1_tps!)} single-user decode`,
    });
  } else {
    const withPeak = cores.filter((c) => c.metrics?.decode_peak_tps !== undefined);
    if (withPeak.length > 0) {
      const best = [...withPeak].sort(
        (a, b) =>
          (b.metrics!.decode_peak_tps! - a.metrics!.decode_peak_tps!) ||
          (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
          a.id.localeCompare(b.id),
      )[0]!;
      const conc =
        best.metrics!.decode_peak_concurrency !== undefined
          ? ` @ C${best.metrics!.decode_peak_concurrency}`
          : "";
      addBadge(best, {
        slot: "fastest",
        label: "Fastest",
        reason: `${formatTps(best.metrics!.decode_peak_tps!)}${conc} peak decode`,
      });
    } else {
      const withPrefill = cores.filter((c) => c.metrics?.prefill_tps !== undefined);
      if (withPrefill.length > 0) {
        const best = [...withPrefill].sort(
          (a, b) =>
            (b.metrics!.prefill_tps! - a.metrics!.prefill_tps!) ||
            (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
            a.id.localeCompare(b.id),
        )[0]!;
        const speedKind =
          best.type === "embedding" || best.type === "reranker"
            ? "encode throughput"
            : "cold prefill";
        addBadge(best, {
          slot: "fastest",
          label: "Fastest",
          reason: `${formatTps(best.metrics!.prefill_tps!)} ${speedKind}`,
        });
      }
    }
  }

  // 2. Quality — unquantized (BF16/FP16/FP32) first, else lowest KLD (never equate BPW across methods)
  const unquantized = cores.filter((c) => UNQUANTIZED_PRECISION_METHODS.has(c.quant.method));
  if (unquantized.length > 0) {
    const best = [...unquantized].sort(
      (a, b) =>
        (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
        b.added.localeCompare(a.added) ||
        a.id.localeCompare(b.id),
    )[0]!;
    addBadge(best, {
      slot: "fidelity",
      label: "Highest Fidelity",
      reason: `Lossless ${best.quant.method.toUpperCase()} weights`,
    });
  } else {
    const withKld = cores.filter((c) => c.metrics?.kld !== undefined);
    if (withKld.length > 0) {
      const best = [...withKld].sort((a, b) => {
        const diff = a.metrics!.kld! - b.metrics!.kld!;
        if (diff !== 0) return diff;
        const aMeasured = a.metrics!.kld_origin === "upstream" ? 1 : 0;
        const bMeasured = b.metrics!.kld_origin === "upstream" ? 1 : 0;
        return aMeasured - bMeasured || a.id.localeCompare(b.id);
      })[0]!;
      const originNote = best.metrics!.kld_origin === "upstream" ? " (upstream)" : "";
      addBadge(best, {
        slot: "fidelity",
        label: "Highest Fidelity",
        reason: `Lowest KLD (${formatKld(best.metrics!.kld!)}${originNote})`,
      });
    }
  }

  // 3. Long Context — highest kv_cache_tokens, fallback context_tokens
  const withKv = cores.filter((c) => c.metrics?.kv_cache_tokens !== undefined);
  if (withKv.length > 0) {
    const best = [...withKv].sort(
      (a, b) =>
        (b.metrics!.kv_cache_tokens! - a.metrics!.kv_cache_tokens!) ||
        (b.metrics?.decode_c1_tps ?? -1) - (a.metrics?.decode_c1_tps ?? -1) ||
        a.id.localeCompare(b.id),
    )[0]!;
    addBadge(best, {
      slot: "context",
      label: "Largest Context / KV",
      reason: `${formatTokens(best.metrics!.kv_cache_tokens!)} KV cache tokens`,
    });
  } else {
    const withCtx = cores.filter((c) => c.metrics?.context_tokens !== undefined);
    if (withCtx.length > 0) {
      const best = [...withCtx].sort(
        (a, b) =>
          (b.metrics!.context_tokens! - a.metrics!.context_tokens!) ||
          (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
          a.id.localeCompare(b.id),
      )[0]!;
      addBadge(best, {
        slot: "context",
        label: "Largest Context",
        reason: `${formatTokens(best.metrics!.context_tokens!)} max context`,
      });
    }
  }

  const hasAnyMetricPick = byCoreId.size > 0;

  // 4. Community Proven — highest downloads (tie-break likes)
  const withDownloads = cores.filter(
    (c) => c.hub?.downloads !== undefined && c.hub.downloads > 0,
  );
  if (withDownloads.length > 0) {
    const best = [...withDownloads].sort(
      (a, b) =>
        (b.hub!.downloads! - a.hub!.downloads!) ||
        (b.hub?.likes ?? 0) - (a.hub?.likes ?? 0) ||
        a.id.localeCompare(b.id),
    )[0]!;
    addBadge(best, {
      slot: "adopted",
      label: "Most Adopted",
      reason: `${formatCompactNumber(best.hub!.downloads)} repo downloads (community usage)`,
    });
  }

  // Sparsity fallback when zero metric-based picks exist
  if (!hasAnyMetricPick) {
    const newest = [...cores].sort(
      (a, b) =>
        b.added.localeCompare(a.added) ||
        (b.hub?.downloads ?? -1) - (a.hub?.downloads ?? -1) ||
        a.id.localeCompare(b.id),
    )[0];
    if (newest) {
      addBadge(newest, {
        slot: "newest",
        label: "Newest",
        reason: `Added ${newest.added}`,
      });
    }

    return {
      picks: Array.from(byCoreId.values()),
      isSparsityFallback: true,
      fallbackNotice:
        "No benchmark metrics reported for this selection yet — showing most-downloaded and newest builds.",
    };
  }

  return {
    picks: Array.from(byCoreId.values()),
    isSparsityFallback: false,
    fallbackNotice: null,
  };
}

export function formatCoreCostSummary(core: NormalizedCore): string {
  const parts: string[] = [
    `${core.hardwareDisplay} · TP${core.tp.join("/")}`,
  ];
  if (core.hub?.staticVramBytes !== undefined && core.hub.staticVramBytes > 0) {
    parts.push(`${formatGiB(core.hub.staticVramBytes)} VRAM/GPU`);
  }
  if (core.hub?.packageBytes !== undefined && core.hub.packageBytes > 0) {
    parts.push(`${formatGiB(core.hub.packageBytes)} disk`);
  }
  if (core.hub?.hasDevicePool === true) {
    parts.push("RAM offload");
  } else if (core.hub?.staticVramBytes !== undefined) {
    parts.push("Pure VRAM");
  }
  return parts.join(" · ");
}

export function formatCoreOutcomeSummary(core: NormalizedCore): string | null {
  const m = core.metrics;
  if (!m) return null;
  const parts: string[] = [];
  if (m.decode_c1_tps !== undefined) {
    parts.push(`${formatTps(m.decode_c1_tps)} decode`);
  } else if (m.decode_peak_tps !== undefined) {
    const conc = m.decode_peak_concurrency !== undefined ? ` @ C${m.decode_peak_concurrency}` : "";
    parts.push(`${formatTps(m.decode_peak_tps)}${conc} peak`);
  }
  if (m.prefill_tps !== undefined) {
    const throughputLabel =
      core.type === "embedding" || core.type === "reranker" ? "encode" : "prefill";
    parts.push(`${formatTps(m.prefill_tps)} ${throughputLabel}`);
  }
  if (m.kv_cache_tokens !== undefined) {
    parts.push(`${formatTokens(m.kv_cache_tokens)} KV`);
  } else if (m.context_tokens !== undefined) {
    parts.push(`${formatTokens(m.context_tokens)} ctx`);
  }
  if (m.kld !== undefined) {
    const origin = m.kld_origin === "upstream" ? " upstream" : "";
    parts.push(`${formatKld(m.kld)} KLD${origin}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export interface ResolvedCuratedPick {
  readonly pick: CuratedRecommendationPick;
  readonly tiers: ReadonlyArray<{
    readonly tier: RecommendationTier;
    readonly label: string;
    readonly summary: string;
    readonly core: NormalizedCore;
  }>;
}

export function matchCuratedRecommendations(
  picks: readonly CuratedRecommendationPick[],
  coreById: ReadonlyMap<string, NormalizedCore>,
  selection: {
    hardware: HardwareId | null;
    tp: number | null;
    vramLimitGiB?: number;
    pureVramOnly?: boolean;
    task: GuidedTaskId;
    releaseId: string | null;
  },
): ResolvedCuratedPick[] {
  if (!selection.hardware || !selection.tp) return [];

  const matched = picks.filter((pick) => {
    if (pick.rig.hardware !== selection.hardware) return false;
    if (pick.rig.tp !== selection.tp) return false;
    // Treat pick.rig.vram_limit_gib as the minimum per-GPU VRAM budget required by the pick:
    // a 32 GB OCR pick fits on both a 32 GB RTX 5090 and a 96 GB RTX PRO 6000, while a 96 GB
    // pick does not fit on a 32 GB RTX 5090.
    if (
      pick.rig.vram_limit_gib !== undefined &&
      selection.vramLimitGiB !== undefined &&
      pick.rig.vram_limit_gib > selection.vramLimitGiB
    ) {
      return false;
    }
    if (selection.task !== "all" && pick.use_case !== "all" && pick.use_case !== selection.task) {
      return false;
    }
    if (selection.releaseId !== null) {
      return pick.release_id === selection.releaseId;
    }
    return true;
  });

  // Prefer exact/higher vram_limit_gib match first, then cross-model picks (no release_id), then per-release picks
  matched.sort((a, b) => {
    if (selection.vramLimitGiB !== undefined) {
      const aExact = a.rig.vram_limit_gib === selection.vramLimitGiB ? 0 : 1;
      const bExact = b.rig.vram_limit_gib === selection.vramLimitGiB ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aVram = a.rig.vram_limit_gib ?? -1;
      const bVram = b.rig.vram_limit_gib ?? -1;
      if (aVram !== bVram) return bVram - aVram;
    }
    const aCross = a.release_id ? 1 : 0;
    const bCross = b.release_id ? 1 : 0;
    return aCross - bCross || a.id.localeCompare(b.id);
  });

  // Deduplicate by (use_case, release_id) so a 96 GB rig pick shadows a 32 GB pick for the same slot,
  // while 32 GB-only slots (e.g. OCR) still inherit cleanly onto 96 GB rigs.
  const activeTps = [selection.tp];
  const seenSlots = new Set<string>();
  const resolved: ResolvedCuratedPick[] = [];
  for (const pick of matched) {
    const slotKey = `${pick.use_case}::${pick.release_id ?? ""}`;
    if (seenSlots.has(slotKey)) continue;

    const tiers = pick.tiers
      .map((t) => {
        const core = coreById.get(t.core_id);
        if (!core) return null;
        // Guard against 96 GB cores leaking into a 32 GB VRAM preset on non-step-up tiers
        if (selection.vramLimitGiB !== undefined) {
          const isStepUpTp =
            core.tp.length > 0 && Math.min(...core.tp) > selection.tp!;
          if (!isStepUpTp && !coreFitsVramBudget(core, selection.vramLimitGiB, activeTps)) {
            return null;
          }
        }
        if (selection.pureVramOnly && isCoreRamOffload(core, activeTps)) {
          return null;
        }
        return { tier: t.tier, label: t.label, summary: t.summary, core };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
    if (tiers.length > 0) {
      seenSlots.add(slotKey);
      resolved.push({ pick, tiers });
    }
  }
  return resolved;
}

// ---------------------------------------------------------------------------
// Strict validation for data/recommendations.json (run in scripts/validate.ts)
// ---------------------------------------------------------------------------

const ALLOWED_ROOT_KEYS = new Set(["schema_version", "picks"]);
const ALLOWED_PICK_KEYS = new Set(["id", "rig", "use_case", "release_id", "tiers"]);
const ALLOWED_RIG_KEYS = new Set(["hardware", "tp", "vram_limit_gib"]);
const ALLOWED_TIER_KEYS = new Set(["tier", "label", "core_id", "summary"]);
const ALLOWED_TIERS = new Set<string>(RECOMMENDATION_TIERS);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validateRecommendationsData(
  raw: unknown,
  liveCoreIds: ReadonlySet<string>,
  liveReleaseIds: ReadonlySet<string>,
  fileLabel = "data/recommendations.json",
  coresById?: ReadonlyMap<string, NormalizedCore>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (field: string, message: string) => issues.push({ file: fileLabel, field, message });

  if (!isPlainObject(raw)) {
    push("root", "Recommendations file must be a JSON object");
    return issues;
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_ROOT_KEYS.has(key)) {
      push(key, `Unknown root key "${key}"`);
    }
  }

  if (raw.schema_version !== 1) {
    push("schema_version", "`schema_version` must be 1");
  }

  if (!Array.isArray(raw.picks)) {
    push("picks", "`picks` must be an array");
    return issues;
  }

  const seenIds = new Set<string>();
  raw.picks.forEach((entry, idx) => {
    const prefix = `picks[${idx}]`;
    if (!isPlainObject(entry)) {
      push(prefix, "Recommendation pick must be an object");
      return;
    }

    for (const key of Object.keys(entry)) {
      if (!ALLOWED_PICK_KEYS.has(key)) {
        push(`${prefix}.${key}`, `Unknown key "${key}"`);
      }
    }

    if (typeof entry.id !== "string" || entry.id.trim().length === 0) {
      push(`${prefix}.id`, "`id` must be a non-empty string");
    } else if (seenIds.has(entry.id)) {
      push(`${prefix}.id`, `Duplicate recommendation id "${entry.id}"`);
    } else {
      seenIds.add(entry.id);
    }

    if (!isPlainObject(entry.rig)) {
      push(`${prefix}.rig`, "`rig` must be an object");
    } else {
      for (const key of Object.keys(entry.rig)) {
        if (!ALLOWED_RIG_KEYS.has(key)) {
          push(`${prefix}.rig.${key}`, `Unknown key "${key}"`);
        }
      }
      if (typeof entry.rig.hardware !== "string" || !Object.hasOwn(HARDWARE_MAP, entry.rig.hardware)) {
        push(`${prefix}.rig.hardware`, `Invalid hardware "${String(entry.rig.hardware)}"`);
      }
      if (
        typeof entry.rig.tp !== "number" ||
        !Number.isSafeInteger(entry.rig.tp) ||
        entry.rig.tp <= 0
      ) {
        push(`${prefix}.rig.tp`, "`rig.tp` must be a positive integer");
      }
      if (
        entry.rig.vram_limit_gib !== undefined &&
        (typeof entry.rig.vram_limit_gib !== "number" ||
          !Number.isFinite(entry.rig.vram_limit_gib) ||
          entry.rig.vram_limit_gib <= 0)
      ) {
        push(`${prefix}.rig.vram_limit_gib`, "`rig.vram_limit_gib` must be a positive number");
      }
    }

    if (typeof entry.use_case !== "string" || !GUIDED_TASK_IDS.has(entry.use_case)) {
      push(
        `${prefix}.use_case`,
        `\`use_case\` must be one of: ${Array.from(GUIDED_TASK_IDS).join(", ")}`,
      );
    }

    if (entry.release_id !== undefined) {
      if (typeof entry.release_id !== "string" || !liveReleaseIds.has(entry.release_id)) {
        push(`${prefix}.release_id`, `Unknown release_id "${String(entry.release_id)}"`);
      }
    }

    if (!Array.isArray(entry.tiers) || entry.tiers.length === 0) {
      push(`${prefix}.tiers`, "`tiers` must be a non-empty array");
    } else {
      const seenTiers = new Set<string>();
      entry.tiers.forEach((tierEntry, tIdx) => {
        const tPrefix = `${prefix}.tiers[${tIdx}]`;
        if (!isPlainObject(tierEntry)) {
          push(tPrefix, "Tier entry must be an object");
          return;
        }
        for (const key of Object.keys(tierEntry)) {
          if (!ALLOWED_TIER_KEYS.has(key)) {
            push(`${tPrefix}.${key}`, `Unknown key "${key}"`);
          }
        }
        if (typeof tierEntry.tier !== "string" || !ALLOWED_TIERS.has(tierEntry.tier)) {
          push(`${tPrefix}.tier`, `\`tier\` must be one of: ${RECOMMENDATION_TIERS.join(", ")}`);
        } else if (seenTiers.has(tierEntry.tier)) {
          push(`${tPrefix}.tier`, `Duplicate tier "${tierEntry.tier}" in pick`);
        } else {
          seenTiers.add(tierEntry.tier);
        }
        if (typeof tierEntry.label !== "string" || tierEntry.label.trim().length === 0) {
          push(`${tPrefix}.label`, "`label` must be a non-empty string");
        }
        if (typeof tierEntry.summary !== "string" || tierEntry.summary.trim().length === 0) {
          push(`${tPrefix}.summary`, "`summary` must be a non-empty string");
        }
        if (typeof tierEntry.core_id !== "string" || !liveCoreIds.has(tierEntry.core_id)) {
          push(
            `${tPrefix}.core_id`,
            `Core "${String(tierEntry.core_id)}" does not match any live NormalizedCore.id in cores/`,
          );
        } else if (coresById && isPlainObject(entry.rig)) {
          const core = coresById.get(tierEntry.core_id);
          if (core) {
            if (typeof entry.rig.hardware === "string" && core.hardware !== entry.rig.hardware) {
              push(
                `${tPrefix}.core_id`,
                `Core "${core.id}" targets hardware "${core.hardware}", not rig "${entry.rig.hardware}"`,
              );
            }
            if (typeof entry.release_id === "string" && core.releaseId !== entry.release_id) {
              push(
                `${tPrefix}.core_id`,
                `Core "${core.id}" belongs to release "${core.releaseId}", not "${entry.release_id}"`,
              );
            }
            if (typeof entry.use_case === "string" && entry.use_case !== "all") {
              if (entry.use_case === "vision") {
                if (!getCoreCapabilities(core).includes("vision")) {
                  push(`${tPrefix}.core_id`, `Core "${core.id}" does not have vision capability`);
                }
              } else if (core.type !== entry.use_case) {
                push(
                  `${tPrefix}.core_id`,
                  `Core "${core.id}" has type "${core.type}", not use_case "${entry.use_case}"`,
                );
              }
            }
            if (
              typeof entry.rig.vram_limit_gib === "number" &&
              typeof entry.rig.tp === "number"
            ) {
              const isStepUpTp = core.tp.length > 0 && Math.min(...core.tp) > entry.rig.tp;
              if (!isStepUpTp && !coreFitsVramBudget(core, entry.rig.vram_limit_gib, [entry.rig.tp])) {
                push(
                  `${tPrefix}.core_id`,
                  `Core "${core.id}" exceeds rig.vram_limit_gib (${entry.rig.vram_limit_gib} GiB)`,
                );
              }
            }
          }
        }
      });
    }
  });

  return issues;
}
