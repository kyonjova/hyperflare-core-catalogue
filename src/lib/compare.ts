import {
  formatBpw,
  formatCompactNumber,
  formatGiB,
  formatHostLabel,
  formatKld,
  formatMetricsSource,
  formatTokens,
  formatTps,
} from "./format.js";
import type { NormalizedCore, QuantComponent } from "./types.js";
import {
  COMPONENT_SCOPE_LABELS,
  COMPONENT_SCOPES,
  PRECISION_LABELS,
  RELEASE_TYPE_LABELS,
  TECHNIQUE_LABELS,
  type ComponentScope,
  type TechniqueId,
} from "./vocab.js";

export const MAX_COMPARE_CORES = 4;

export type CompareCategory =
  | "identity"
  | "hardware"
  | "quant"
  | "components"
  | "metrics"
  | "notes";

export const COMPARE_CATEGORY_LABELS: Record<CompareCategory, string> = {
  identity: "Identity & Source",
  hardware: "Hardware & Deployment",
  quant: "Quantization & Techniques",
  components: "Component Precisions",
  metrics: "Performance & Quality Metrics",
  notes: "Notes & Hub Stats",
};

export const COMPARE_CATEGORY_ORDER: readonly CompareCategory[] = [
  "identity",
  "hardware",
  "quant",
  "components",
  "metrics",
  "notes",
];

export type CompareBadgeTone =
  | "default"
  | "type"
  | "hardware"
  | "tp"
  | "quant"
  | "bpw"
  | "technique"
  | "derivative"
  | "metric"
  | "unique";

export interface CompareBadge {
  readonly label: string;
  readonly tone: CompareBadgeTone;
  readonly title?: string;
}

export interface CompareCell {
  readonly text: string;
  readonly subtext?: string;
  readonly isDeltaSubtext?: boolean;
  readonly badges?: readonly CompareBadge[];
  readonly isBest?: boolean;
  readonly isMissing?: boolean;
  readonly isMono?: boolean;
  readonly barRatio?: number;
  readonly title?: string;
}

export interface CompareRow {
  readonly id: string;
  readonly category: CompareCategory;
  readonly label: string;
  readonly isDifferent: boolean;
  readonly cells: readonly CompareCell[];
}

export interface KeyDeltaSummary {
  readonly id: string;
  readonly label: string;
}

export interface CoreComparison {
  readonly cores: readonly NormalizedCore[];
  readonly keyDeltas: readonly KeyDeltaSummary[];
  readonly rows: readonly CompareRow[];
  readonly diffCount: number;
  readonly totalCount: number;
}

export function getCoreDisplayName(core: NormalizedCore): string {
  return core.isDerivative && core.variantName ? core.variantName : core.releaseName;
}

function allEqual(keys: readonly string[]): boolean {
  if (keys.length <= 1) return true;
  const first = keys[0];
  for (let i = 1; i < keys.length; i++) {
    if (keys[i] !== first) return false;
  }
  return true;
}

function formatPercentDelta(baseline: number, value: number): string | undefined {
  if (!Number.isFinite(baseline) || !Number.isFinite(value) || baseline <= 0) return undefined;
  if (baseline === value) return undefined;
  const pct = ((value - baseline) / baseline) * 100;
  const rounded = Math.abs(pct) >= 100 ? Math.round(pct) : Number(pct.toFixed(1));
  if (rounded === 0) return undefined;
  return `${rounded > 0 ? "+" : ""}${rounded}%`;
}

function formatComponentList(items: readonly QuantComponent[]): string {
  return items
    .map((item) => {
      const label = PRECISION_LABELS[item.method];
      return item.bpw !== undefined ? `${label} (${formatBpw(item.bpw)})` : label;
    })
    .join(", ");
}

function componentKey(items: readonly QuantComponent[]): string {
  if (items.length === 0) return "";
  return items
    .map((item) => `${item.method}:${item.bpw ?? ""}`)
    .sort()
    .join("|");
}

function buildNumericMetricRow(options: {
  id: string;
  category: CompareCategory;
  label: string;
  values: readonly (number | undefined)[];
  formatValue: (v: number, index: number) => string;
  formatTitle?: (v: number, index: number) => string;
  compareKey?: (v: number | undefined, index: number) => string;
  better?: "higher" | "lower" | "none";
}): CompareRow | null {
  const {
    id,
    category,
    label,
    values,
    formatValue,
    formatTitle,
    compareKey,
    better = "none",
  } = options;
  const present = values.filter((v): v is number => v !== undefined);
  if (present.length === 0) return null;

  const keys = values.map((v, idx) =>
    compareKey ? compareKey(v, idx) : v === undefined ? "" : String(v),
  );
  const isDifferent = !allEqual(keys);

  let bestValue: number | undefined;
  let minVal = 0;
  let maxVal = 0;
  if (present.length >= 2) {
    minVal = Math.min(...present);
    maxVal = Math.max(...present);
    if (better !== "none" && minVal !== maxVal) {
      bestValue = better === "higher" ? maxVal : minVal;
    }
  }

  const showTwoCoreDelta =
    better !== "none" && values.length === 2 && values[0] !== undefined && values[1] !== undefined;

  const cells: CompareCell[] = values.map((v, idx) => {
    if (v === undefined) {
      return { text: "—", isMissing: true };
    }
    const subtext =
      showTwoCoreDelta && idx === 1 ? formatPercentDelta(values[0]!, v) : undefined;
    let barRatio: number | undefined;
    if (present.length >= 2 && maxVal > 0) {
      if (better === "lower") {
        // Invert so lowest (best) value gets the fullest bar
        if (maxVal === minVal) {
          barRatio = 1;
        } else {
          barRatio = 0.15 + 0.85 * ((maxVal - v) / (maxVal - minVal));
        }
      } else {
        barRatio = Math.max(0.08, Math.min(1, v / maxVal));
      }
    }
    return {
      text: formatValue(v, idx),
      subtext,
      isDeltaSubtext: subtext !== undefined,
      isBest: bestValue !== undefined && v === bestValue,
      isMono: true,
      ...(barRatio !== undefined ? { barRatio } : {}),
      title: formatTitle ? formatTitle(v, idx) : undefined,
    };
  });

  return { id, category, label, isDifferent, cells };
}

function buildTextRow(options: {
  id: string;
  category: CompareCategory;
  label: string;
  values: readonly (string | null | undefined)[];
  omitWhenAllEmpty?: boolean;
  isMono?: boolean;
}): CompareRow | null {
  const { id, category, label, values, omitWhenAllEmpty = false, isMono = false } = options;
  const normalized = values.map((v) => (v ?? "").trim());
  if (omitWhenAllEmpty && normalized.every((v) => v.length === 0)) {
    return null;
  }

  const isDifferent = !allEqual(normalized);
  const cells: CompareCell[] = normalized.map((v) =>
    v.length === 0
      ? { text: "—", isMissing: true }
      : { text: v, isMono },
  );

  return { id, category, label, isDifferent, cells };
}

function uniqueValuesInOrder(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (v.length > 0 && !seen.has(v)) {
      seen.add(v);
      out.push(v);
    }
  }
  return out;
}

export function compareCores(cores: readonly NormalizedCore[]): CoreComparison {
  if (cores.length === 0) {
    return {
      cores: [],
      keyDeltas: [],
      rows: [],
      diffCount: 0,
      totalCount: 0,
    };
  }

  const rows: CompareRow[] = [];
  const push = (row: CompareRow | null) => {
    if (row) rows.push(row);
  };

  // --- Identity & Source ---
  push({
    id: "release",
    category: "identity",
    label: "Model Release",
    isDifferent: !allEqual(cores.map((c) => c.releaseId)),
    cells: cores.map((c) => ({
      text: c.releaseName,
      subtext: `${c.company} · ${c.family}`,
    })),
  });

  push({
    id: "type",
    category: "identity",
    label: "Model Type",
    isDifferent: !allEqual(cores.map((c) => c.type)),
    cells: cores.map((c) => ({
      text: RELEASE_TYPE_LABELS[c.type],
      badges: [{ label: RELEASE_TYPE_LABELS[c.type], tone: "type" }],
    })),
  });

  push({
    id: "variant",
    category: "identity",
    label: "Lineage / Variant",
    isDifferent: !allEqual(
      cores.map((c) => (c.isDerivative ? `${c.releaseId}:${c.variantId}` : "base")),
    ),
    cells: cores.map((c) =>
      c.isDerivative
        ? {
            text: c.variantName ?? c.variantId,
            badges: [{ label: c.variantName ?? c.variantId, tone: "derivative" }],
          }
        : { text: "Base model" },
    ),
  });

  push(
    buildTextRow({
      id: "publisher",
      category: "identity",
      label: "Publisher",
      values: cores.map((c) => c.publisher),
      isMono: true,
    }),
  );

  push(
    buildTextRow({
      id: "host",
      category: "identity",
      label: "Host",
      values: cores.map((c) => formatHostLabel(c.host)),
    }),
  );

  push({
    id: "repo",
    category: "identity",
    label: "Repository",
    isDifferent: !allEqual(
      cores.map((c) => `${c.host}:${c.repoFullName}@${c.explicitRefPath ?? ""}`),
    ),
    cells: cores.map((c) => ({
      text: c.repoFullName,
      subtext: c.explicitRefPath ? `ref: ${c.explicitRefPath}` : undefined,
      isMono: true,
    })),
  });

  push(
    buildTextRow({
      id: "build",
      category: "identity",
      label: "Build",
      values: cores.map((c) => c.build),
      omitWhenAllEmpty: true,
      isMono: true,
    }),
  );

  // --- Hardware & Deployment ---
  push({
    id: "hardware",
    category: "hardware",
    label: "Hardware Target",
    isDifferent: !allEqual(cores.map((c) => c.hardware)),
    cells: cores.map((c) => ({
      text: `${c.hardwareDisplay} · ${c.architecture}`,
      subtext: c.hardwareAliases.length > 0 ? c.hardwareAliases.join(" / ") : undefined,
      badges: [{ label: `${c.hardwareDisplay} · ${c.architecture}`, tone: "hardware" }],
    })),
  });

  // TP sizes — highlight TP values that are NOT present in all compared cores
  const canonicalTps = cores.map((c) => Array.from(new Set(c.tp)).sort((a, b) => a - b));
  const tpCounts = new Map<number, number>();
  for (const tpList of canonicalTps) {
    for (const tp of tpList) {
      tpCounts.set(tp, (tpCounts.get(tp) ?? 0) + 1);
    }
  }
  const tpKeys = canonicalTps.map((list) => list.join(","));
  const tpDifferent = !allEqual(tpKeys);
  push({
    id: "tp",
    category: "hardware",
    label: "Tensor Parallel (TP)",
    isDifferent: tpDifferent,
    cells: canonicalTps.map((tpList) => ({
      text: tpList.map((t) => `TP${t}`).join(", "),
      badges: tpList.map((t) => ({
        label: `TP${t}`,
        tone: tpDifferent && (tpCounts.get(t) ?? 0) < cores.length ? "unique" : "tp",
        title:
          tpDifferent && (tpCounts.get(t) ?? 0) < cores.length
            ? `TP${t} is not shared by all compared cores`
            : undefined,
      })),
    })),
  });

  // --- Quantization & Techniques ---
  push({
    id: "quant_method",
    category: "quant",
    label: "Primary Precision",
    isDifferent: !allEqual(cores.map((c) => c.quant.method)),
    cells: cores.map((c) => ({
      text: PRECISION_LABELS[c.quant.method],
      badges: [{ label: PRECISION_LABELS[c.quant.method], tone: "quant" }],
    })),
  });

  push(
    buildNumericMetricRow({
      id: "bpw",
      category: "quant",
      label: "Bits per Weight (BPW)",
      values: cores.map((c) => c.quant.bpw),
      formatValue: (v) => formatBpw(v),
      formatTitle: (v) => `${v} bits per weight`,
      better: "none",
    }),
  );

  // Techniques — highlight unique techniques across compared cores
  const canonicalTechs = cores.map((c) => Array.from(new Set(c.techniques)).sort());
  const hasAnyTech = canonicalTechs.some((list) => list.length > 0);
  if (hasAnyTech) {
    const techCounts = new Map<TechniqueId, number>();
    for (const techList of canonicalTechs) {
      for (const tech of techList) {
        techCounts.set(tech, (techCounts.get(tech) ?? 0) + 1);
      }
    }
    const techKeys = canonicalTechs.map((list) => list.join(","));
    const techDifferent = !allEqual(techKeys);
    push({
      id: "techniques",
      category: "quant",
      label: "Techniques",
      isDifferent: techDifferent,
      cells: canonicalTechs.map((techList) =>
        techList.length === 0
          ? { text: "—", isMissing: true }
          : {
              text: techList.map((t) => TECHNIQUE_LABELS[t]).join(", "),
              badges: techList.map((t) => ({
                label: TECHNIQUE_LABELS[t],
                tone:
                  techDifferent && (techCounts.get(t) ?? 0) < cores.length
                    ? "unique"
                    : "technique",
                title:
                  techDifferent && (techCounts.get(t) ?? 0) < cores.length
                    ? `${TECHNIQUE_LABELS[t]} is not shared by all compared cores`
                    : undefined,
              })),
            },
      ),
    });
  }

  push(
    buildTextRow({
      id: "quant_details",
      category: "quant",
      label: "Quant Recipe Details",
      values: cores.map((c) => c.quant.details),
      omitWhenAllEmpty: true,
    }),
  );

  // --- Component Precisions (aligned by canonical COMPONENT_SCOPES order) ---
  const componentsByCore = cores.map((core) => {
    const map = new Map<ComponentScope, QuantComponent[]>();
    for (const comp of core.quant.components ?? []) {
      const list = map.get(comp.scope) ?? [];
      list.push(comp);
      map.set(comp.scope, list);
    }
    return map;
  });

  const differingScopes: ComponentScope[] = [];
  for (const scopeDef of COMPONENT_SCOPES) {
    const scope = scopeDef.id;
    const perCore = componentsByCore.map((map) => map.get(scope) ?? []);
    if (perCore.every((list) => list.length === 0)) continue;

    const isDifferent = !allEqual(perCore.map(componentKey));
    if (isDifferent) differingScopes.push(scope);

    push({
      id: `component:${scope}`,
      category: "components",
      label: COMPONENT_SCOPE_LABELS[scope],
      isDifferent,
      cells: perCore.map((list) => {
        if (list.length === 0) {
          return { text: "—", isMissing: true, title: "Not separately specified (inherits primary)" };
        }
        return {
          text: formatComponentList(list),
          badges: list.map((item) => ({
            label:
              item.bpw !== undefined
                ? `${PRECISION_LABELS[item.method]} · ${formatBpw(item.bpw)}`
                : PRECISION_LABELS[item.method],
            tone: "quant",
          })),
        };
      }),
    });
  }

  push(
    buildNumericMetricRow({
      id: "hub_static_vram",
      category: "hardware",
      label: "Static VRAM / GPU",
      values: cores.map((c) => c.hub?.staticVramBytes),
      formatValue: (v) => formatGiB(v),
      formatTitle: (v) => `${formatGiB(v)} fixed resident VRAM per GPU (from model.safetensors)`,
      better: "lower",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "hub_package_size",
      category: "hardware",
      label: "Package Size",
      values: cores.map((c) => c.hub?.packageBytes),
      formatValue: (v) => formatGiB(v),
      formatTitle: (v) => `${formatGiB(v)} repository footprint`,
      better: "lower",
    }),
  );

  push(
    buildTextRow({
      id: "hub_memory_mode",
      category: "hardware",
      label: "Memory Mode",
      values: cores.map((c) =>
        c.hub?.hasDevicePool === true
          ? "Host RAM Offload"
          : c.hub?.staticVramBytes !== undefined
            ? "Pure VRAM"
            : undefined,
      ),
      omitWhenAllEmpty: true,
    }),
  );

  // --- Performance & Quality Metrics ---
  push(
    buildNumericMetricRow({
      id: "metrics_decode_c1",
      category: "metrics",
      label: "Decode (C=1)",
      values: cores.map((c) => c.metrics?.decode_c1_tps),
      formatValue: (v) => formatTps(v),
      formatTitle: (v) => `${v.toLocaleString("en-US")} tok/s`,
      better: "higher",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "metrics_decode_peak",
      category: "metrics",
      label: "Peak Decode",
      values: cores.map((c) => c.metrics?.decode_peak_tps),
      compareKey: (v, idx) =>
        v === undefined ? "" : `${v}@${cores[idx]?.metrics?.decode_peak_concurrency ?? ""}`,
      formatValue: (v, idx) => {
        const conc = cores[idx]?.metrics?.decode_peak_concurrency;
        return conc !== undefined ? `${formatTps(v)} (C=${conc})` : formatTps(v);
      },
      formatTitle: (v, idx) => {
        const conc = cores[idx]?.metrics?.decode_peak_concurrency;
        return conc !== undefined
          ? `${v.toLocaleString("en-US")} tok/s at C=${conc}`
          : `${v.toLocaleString("en-US")} tok/s`;
      },
      better: "higher",
    }),
  );

  const allEncode =
    cores.length > 0 && cores.every((c) => c.type === "embedding" || c.type === "reranker");
  const someEncode = cores.some((c) => c.type === "embedding" || c.type === "reranker");
  push(
    buildNumericMetricRow({
      id: "metrics_prefill",
      category: "metrics",
      label: allEncode
        ? "Encode Throughput"
        : someEncode
          ? "Cold Prefill / Encode"
          : "Cold Prefill",
      values: cores.map((c) => c.metrics?.prefill_tps),
      formatValue: (v) => formatTps(v),
      formatTitle: (v) => `${v.toLocaleString("en-US")} tok/s`,
      better: "higher",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "metrics_kld",
      category: "metrics",
      label: "KL Divergence (KLD)",
      values: cores.map((c) => c.metrics?.kld),
      compareKey: (v, idx) =>
        v === undefined ? "" : `${v}:${cores[idx]?.metrics?.kld_origin ?? "measured"}`,
      formatValue: (v, idx) => {
        const origin = cores[idx]?.metrics?.kld_origin;
        return origin === "upstream" ? `${formatKld(v)} (upstream)` : formatKld(v);
      },
      formatTitle: (v, idx) => {
        const origin = cores[idx]?.metrics?.kld_origin;
        return origin === "upstream"
          ? `KLD: ${v} (reported by upstream quantized checkpoint; lower is closer to reference)`
          : `KLD: ${v} (lower is closer to reference)`;
      },
      better: "lower",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "metrics_context",
      category: "metrics",
      label: "Max Context",
      values: cores.map((c) => c.metrics?.context_tokens),
      formatValue: (v) => `${formatTokens(v)} tok`,
      formatTitle: (v) => `${v.toLocaleString("en-US")} tokens`,
      better: "higher",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "metrics_kv_cache",
      category: "metrics",
      label: "KV Cache Capacity",
      values: cores.map((c) => c.metrics?.kv_cache_tokens),
      formatValue: (v) => `${formatTokens(v)} tok`,
      formatTitle: (v) => `${v.toLocaleString("en-US")} tokens`,
      better: "higher",
    }),
  );

  const hasAnyMetrics = cores.some((c) => c.metrics !== undefined);
  if (hasAnyMetrics) {
    push(
      buildTextRow({
        id: "metrics_source",
        category: "metrics",
        label: "Metrics Source",
        values: cores.map((c) => (c.metrics ? formatMetricsSource(c.metrics.source) : undefined)),
        omitWhenAllEmpty: true,
      }),
    );

    push(
      buildTextRow({
        id: "metrics_notes",
        category: "metrics",
        label: "Benchmark Notes",
        values: cores.map((c) => c.metrics?.notes),
        omitWhenAllEmpty: true,
      }),
    );
  }

  // --- Notes & Hub Stats ---
  push(
    buildTextRow({
      id: "notes",
      category: "notes",
      label: "Notes",
      values: cores.map((c) => c.notes),
      omitWhenAllEmpty: true,
    }),
  );

  push(
    buildTextRow({
      id: "added",
      category: "notes",
      label: "Added",
      values: cores.map((c) => c.added),
      isMono: true,
    }),
  );

  push(
    buildNumericMetricRow({
      id: "hub_downloads",
      category: "notes",
      label: "Hub Downloads",
      values: cores.map((c) => c.hub?.downloads),
      formatValue: (v) => formatCompactNumber(v),
      formatTitle: (v) => `${v.toLocaleString("en-US")} repo downloads`,
      better: "none",
    }),
  );

  push(
    buildNumericMetricRow({
      id: "hub_likes",
      category: "notes",
      label: "Hub Likes",
      values: cores.map((c) => c.hub?.likes),
      formatValue: (v) => formatCompactNumber(v),
      formatTitle: (v) => `${v.toLocaleString("en-US")} repo likes`,
      better: "none",
    }),
  );

  // --- Build high-signal Key Deltas headline pills ---
  const rowById = new Map<string, CompareRow>(rows.map((r) => [r.id, r]));
  const keyDeltas: KeyDeltaSummary[] = [];

  if (rowById.get("release")?.isDifferent) {
    const names = uniqueValuesInOrder(cores.map((c) => c.releaseName));
    keyDeltas.push({ id: "release", label: `Models: ${names.join(" vs ")}` });
  }
  if (rowById.get("variant")?.isDifferent) {
    const rawVariants = uniqueValuesInOrder(
      cores.map((c) => (c.isDerivative ? (c.variantName ?? c.variantId) : "Base")),
    );
    const variants =
      rawVariants.length >= 2
        ? rawVariants
        : uniqueValuesInOrder(
            cores.map((c) =>
              c.isDerivative
                ? `${c.variantName ?? c.variantId} (${c.releaseName})`
                : "Base",
            ),
          );
    if (variants.length >= 2) {
      keyDeltas.push({ id: "variant", label: `Lineage: ${variants.join(" vs ")}` });
    }
  }
  if (rowById.get("build")?.isDifferent) {
    const builds = uniqueValuesInOrder(cores.map((c) => c.build ?? "default"));
    if (builds.length >= 2) {
      keyDeltas.push({ id: "build", label: `Build: ${builds.join(" vs ")}` });
    }
  }
  if (rowById.get("publisher")?.isDifferent) {
    const pubs = uniqueValuesInOrder(cores.map((c) => c.publisher));
    if (pubs.length >= 2) {
      keyDeltas.push({ id: "publisher", label: `Publishers: ${pubs.join(" vs ")}` });
    }
  }
  if (rowById.get("hardware")?.isDifferent) {
    const hws = uniqueValuesInOrder(cores.map((c) => c.hardwareDisplay));
    keyDeltas.push({ id: "hardware", label: `Hardware: ${hws.join(" vs ")}` });
  }
  if (rowById.get("tp")?.isDifferent) {
    const tps = uniqueValuesInOrder(canonicalTps.map((list) => list.map((t) => `TP${t}`).join("/")));
    keyDeltas.push({ id: "tp", label: `TP: ${tps.join(" vs ")}` });
  }
  if (rowById.get("quant_method")?.isDifferent || rowById.get("bpw")?.isDifferent) {
    const quants = uniqueValuesInOrder(
      cores.map((c) => {
        const label = PRECISION_LABELS[c.quant.method];
        return c.quant.bpw !== undefined ? `${label} (${formatBpw(c.quant.bpw)})` : label;
      }),
    );
    keyDeltas.push({ id: "quant", label: `Precision: ${quants.join(" vs ")}` });
  }
  if (rowById.get("techniques")?.isDifferent) {
    const techSets = uniqueValuesInOrder(
      canonicalTechs.map((list) =>
        list.length > 0 ? list.map((t) => TECHNIQUE_LABELS[t]).join("+") : "None",
      ),
    );
    keyDeltas.push({ id: "techniques", label: `Techniques: ${techSets.join(" vs ")}` });
  }
  if (differingScopes.length > 0) {
    const summary =
      differingScopes.length <= 2
        ? differingScopes.map((s) => COMPONENT_SCOPE_LABELS[s]).join(", ")
        : `${differingScopes.length} scopes differ`;
    keyDeltas.push({ id: "components", label: `Components: ${summary}` });
  }
  if (rowById.get("metrics_decode_c1")?.isDifferent) {
    const speeds = uniqueValuesInOrder(
      cores
        .map((c) => (c.metrics?.decode_c1_tps !== undefined ? formatTps(c.metrics.decode_c1_tps) : ""))
        .filter(Boolean),
    );
    if (speeds.length >= 2) {
      keyDeltas.push({ id: "decode_c1", label: `Decode C1: ${speeds.join(" vs ")}` });
    }
  }
  if (rowById.get("metrics_kld")?.isDifferent) {
    const klds = uniqueValuesInOrder(
      cores
        .map((c) => (c.metrics?.kld !== undefined ? formatKld(c.metrics.kld) : ""))
        .filter(Boolean),
    );
    if (klds.length >= 2) {
      keyDeltas.push({ id: "kld", label: `KLD: ${klds.join(" vs ")}` });
    }
  }
  if (rowById.get("metrics_kv_cache")?.isDifferent) {
    const kvs = uniqueValuesInOrder(
      cores
        .map((c) =>
          c.metrics?.kv_cache_tokens !== undefined ? formatTokens(c.metrics.kv_cache_tokens) : "",
        )
        .filter(Boolean),
    );
    if (kvs.length >= 2) {
      keyDeltas.push({ id: "kv_cache", label: `KV Cache: ${kvs.join(" vs ")}` });
    }
  }

  const diffCount = rows.filter((r) => r.isDifferent).length;

  return {
    cores,
    keyDeltas,
    rows,
    diffCount,
    totalCount: rows.length,
  };
}
