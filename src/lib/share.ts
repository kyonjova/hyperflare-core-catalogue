import {
  formatBpw,
  formatGiB,
  formatHostShortLabel,
  formatKld,
  formatTokens,
  formatTps,
} from "./format.js";
import type { NormalizedCore } from "./types.js";
import {
  HARDWARE_LIST,
  HARDWARE_MAP,
  PRECISION_LABELS,
  RELEASE_TYPE_LABELS,
  TECHNIQUE_LABELS,
  type HardwareId,
  type PrecisionMethod,
  type ReleaseType,
} from "./vocab.js";

export const DEFAULT_PUBLIC_SITE_URL = "https://kyonjova.github.io/hyperflare-core-catalogue/";

const HARDWARE_ORDER = new Map<HardwareId, number>(
  HARDWARE_LIST.map((hw, idx) => [hw.id, idx]),
);

function normalizeBasePath(basePath?: string): string {
  if (!basePath || basePath === "/") return "/";
  const withLeading = basePath.startsWith("/") ? basePath : `/${basePath}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

/**
 * Resolve an absolute catalogue URL for copy-paste sharing.
 * Prefers an explicit `siteRoot`, then the browser's current HTTP(S) origin + `basePath`,
 * and falls back to the canonical GitHub Pages URL.
 */
export function resolveShareUrl(
  relativePath: string,
  options?: { basePath?: string; siteRoot?: string },
): string {
  const cleanRel = relativePath.replace(/^\/+/, "");
  if (options?.siteRoot) {
    try {
      const parsed = new URL(options.siteRoot);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        const root = parsed.href.endsWith("/") ? parsed.href : `${parsed.href}/`;
        return `${root}${cleanRel}`;
      }
    } catch {
      // Fall through to browser or canonical public URL
    }
    return `${DEFAULT_PUBLIC_SITE_URL}${cleanRel}`;
  }
  if (
    typeof window !== "undefined" &&
    window.location &&
    (window.location.protocol === "http:" || window.location.protocol === "https:")
  ) {
    const inferredBase =
      options?.basePath !== undefined
        ? normalizeBasePath(options.basePath)
        : window.location.pathname.startsWith("/hyperflare-core-catalogue/")
          ? "/hyperflare-core-catalogue/"
          : "/";
    return `${window.location.origin}${inferredBase}${cleanRel}`;
  }
  return `${DEFAULT_PUBLIC_SITE_URL}${cleanRel}`;
}

export function buildReleaseShareUrl(
  releaseId: string,
  options?: { basePath?: string; siteRoot?: string },
): string {
  return resolveShareUrl(`models/${encodeURIComponent(releaseId)}/`, options);
}

/**
 * Format a single core as a clean, Discord-friendly plain-markdown summary (no bolding, unbracketed URLs).
 */
export function formatCoreShareText(
  core: NormalizedCore,
  options?: { basePath?: string; siteRoot?: string },
): string {
  const lines: string[] = [];

  // Line 1: Title + optional build + publisher
  const primaryTitle =
    core.isDerivative && core.variantName
      ? `${core.variantName} · ${core.releaseName}`
      : core.releaseName;
  const buildSuffix = core.build ? ` [${core.build}]` : "";
  lines.push(`${primaryTitle}${buildSuffix} (${core.publisher})`);

  // Line 2: Hardware, TP, quant, techniques, and optional manifest VRAM footprint
  const specChips: string[] = [
    `\`${core.hardwareDisplay} · ${core.architecture}\``,
    `\`TP${core.tp.join("/")}\``,
    `\`${PRECISION_LABELS[core.quant.method]}${core.quant.bpw !== undefined ? ` ${formatBpw(core.quant.bpw)}` : ""}\``,
  ];
  for (const tech of core.techniques) {
    specChips.push(`\`${TECHNIQUE_LABELS[tech]}\``);
  }
  if (core.hub?.staticVramBytes !== undefined && core.hub.staticVramBytes > 0) {
    specChips.push(
      `\`${formatGiB(core.hub.staticVramBytes)}/GPU${core.hub.hasDevicePool ? " + RAM" : ""}\``,
    );
  } else if (core.hub?.hasDevicePool) {
    specChips.push("`RAM offload`");
  }
  lines.push(specChips.join(" · "));

  // Line 3: Reported performance & quality metrics (omitted cleanly when absent)
  const m = core.metrics;
  if (m) {
    const isEncodeCore = core.type === "embedding" || core.type === "reranker";
    const metricBits: string[] = [];
    if (m.decode_c1_tps !== undefined) {
      metricBits.push(`Decode C1: ${formatTps(m.decode_c1_tps)}`);
    }
    if (m.decode_peak_tps !== undefined) {
      const conc =
        m.decode_peak_concurrency !== undefined ? ` (C${m.decode_peak_concurrency})` : "";
      metricBits.push(`Peak: ${formatTps(m.decode_peak_tps)}${conc}`);
    }
    if (m.prefill_tps !== undefined) {
      metricBits.push(`${isEncodeCore ? "Encode" : "Prefill"}: ${formatTps(m.prefill_tps)}`);
    }
    if (m.kv_cache_tokens !== undefined) {
      metricBits.push(`KV: ${formatTokens(m.kv_cache_tokens)}`);
    } else if (m.context_tokens !== undefined) {
      metricBits.push(`Context: ${formatTokens(m.context_tokens)}`);
    }
    if (m.kld !== undefined) {
      const origin = m.kld_origin === "upstream" ? " (upstream)" : "";
      metricBits.push(`KLD: ${formatKld(m.kld)}${origin}`);
    }
    if (metricBits.length > 0) {
      lines.push(metricBits.join(" · "));
    }
  }

  // Lines 4-5: Repository URL + Catalogue page URL (unbracketed)
  lines.push(`${formatHostShortLabel(core.host)}: ${core.url}`);
  lines.push(`Catalogue: ${buildReleaseShareUrl(core.releaseId, options)}`);

  return lines.join("\n");
}

export interface ReleaseShareInput {
  releaseId: string;
  releaseName: string;
  company?: string;
  type?: ReleaseType;
  cores: readonly NormalizedCore[];
  /** Optional active filter descriptor (e.g. "GB10" or "GB202 · Warmind Duo") */
  filterLabel?: string | null;
  basePath?: string;
  siteRoot?: string;
}

function formatTpRange(tps: readonly number[]): string | null {
  const unique = Array.from(new Set(tps)).sort((a, b) => a - b);
  if (unique.length === 0) return null;
  if (unique.length === 1) return `TP${unique[0]}`;
  return `TP${unique[0]}–${unique[unique.length - 1]}`;
}

/**
 * Format a model release (and its per-platform core summary) as a compact Discord-friendly snippet.
 */
export function formatReleaseShareText(input: ReleaseShareInput): string {
  const { releaseId, releaseName, cores, filterLabel, basePath, siteRoot } = input;
  const company = input.company ?? cores[0]?.company;
  const releaseType = input.type ?? cores[0]?.type;
  const isEncodeRelease = releaseType === "embedding" || releaseType === "reranker";

  const countLabel = `${cores.length} ${cores.length === 1 ? "core" : "cores"}`;
  const headerMeta = [
    company,
    releaseType ? RELEASE_TYPE_LABELS[releaseType] : null,
    countLabel,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  const titlePart = filterLabel ? `${releaseName} · ${filterLabel}` : releaseName;
  const lines: string[] = [`${titlePart} (${headerMeta})`];

  // Group cores by hardware die
  const byHw = new Map<HardwareId, NormalizedCore[]>();
  for (const core of cores) {
    let bucket = byHw.get(core.hardware);
    if (!bucket) {
      bucket = [];
      byHw.set(core.hardware, bucket);
    }
    bucket.push(core);
  }

  const sortedHwEntries = Array.from(byHw.entries()).sort((a, b) => {
    const countDiff = b[1].length - a[1].length;
    if (countDiff !== 0) return countDiff;
    return (HARDWARE_ORDER.get(a[0]) ?? 999) - (HARDWARE_ORDER.get(b[0]) ?? 999);
  });

  for (const [hwId, hwCores] of sortedHwEntries) {
    const hwInfo = HARDWARE_MAP[hwId];
    const parts: string[] = [
      `\`${hwInfo.display}\` (${hwInfo.architecture})`,
      `${hwCores.length} ${hwCores.length === 1 ? "core" : "cores"}`,
    ];

    const tpRange = formatTpRange(hwCores.flatMap((c) => c.tp));
    if (tpRange) parts.push(tpRange);

    // Quant methods sorted by frequency descending (cap at 4 + overflow)
    const quantCounts = new Map<PrecisionMethod, number>();
    for (const c of hwCores) {
      quantCounts.set(c.quant.method, (quantCounts.get(c.quant.method) ?? 0) + 1);
    }
    const sortedQuants = Array.from(quantCounts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([method]) => PRECISION_LABELS[method]);
    if (sortedQuants.length > 0) {
      const shown = sortedQuants.slice(0, 4);
      const overflow = sortedQuants.length - shown.length;
      parts.push(overflow > 0 ? `${shown.join(", ")} +${overflow}` : shown.join(", "));
    }

    // Best speed metric on this hardware die
    const c1Values = hwCores
      .map((c) => c.metrics?.decode_c1_tps)
      .filter((v): v is number => v !== undefined);
    const peakValues = hwCores
      .map((c) => c.metrics?.decode_peak_tps)
      .filter((v): v is number => v !== undefined);
    const prefillValues = hwCores
      .map((c) => c.metrics?.prefill_tps)
      .filter((v): v is number => v !== undefined);

    if (c1Values.length > 0) {
      parts.push(`up to ${formatTps(Math.max(...c1Values))} C1`);
    } else if (peakValues.length > 0) {
      parts.push(`up to ${formatTps(Math.max(...peakValues))} peak`);
    } else if (prefillValues.length > 0) {
      parts.push(
        `up to ${formatTps(Math.max(...prefillValues))} ${isEncodeRelease ? "encode" : "prefill"}`,
      );
    }

    // Best KLD (prefer measured on ties)
    const kldCores = hwCores
      .filter((c) => c.metrics?.kld !== undefined)
      .sort((a, b) => {
        const diff = a.metrics!.kld! - b.metrics!.kld!;
        if (diff !== 0) return diff;
        const aUp = a.metrics!.kld_origin === "upstream" ? 1 : 0;
        const bUp = b.metrics!.kld_origin === "upstream" ? 1 : 0;
        return aUp - bUp;
      });
    if (kldCores.length > 0) {
      const best = kldCores[0]!;
      const upSuffix = best.metrics!.kld_origin === "upstream" ? " (upstream)" : "";
      parts.push(`best ${formatKld(best.metrics!.kld!)} KLD${upSuffix}`);
    }

    // Max KV cache
    const kvValues = hwCores
      .map((c) => c.metrics?.kv_cache_tokens)
      .filter((v): v is number => v !== undefined);
    if (kvValues.length > 0) {
      parts.push(`up to ${formatTokens(Math.max(...kvValues))} KV`);
    }

    lines.push(`- ${parts.join(" · ")}`);
  }

  lines.push(buildReleaseShareUrl(releaseId, { basePath, siteRoot }));
  return lines.join("\n");
}
