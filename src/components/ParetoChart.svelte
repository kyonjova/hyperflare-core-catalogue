<script lang="ts">
  import { getCoreDisplayName } from "../lib/compare.js";
  import { formatBpw, formatGiB } from "../lib/format.js";
  import {
    computePareto,
    PARETO_METRICS,
    PARETO_PRESETS,
    PARETO_X_OPTIONS,
    PARETO_Y_OPTIONS,
    pickBestDefaultPreset,
    resolvePresetAxes,
    type ParetoMetricId,
    type ParetoPoint,
    type ParetoPresetId,
  } from "../lib/pareto.js";
  import type { NormalizedCore } from "../lib/types.js";
  import { PRECISION_LABELS } from "../lib/vocab.js";

  interface Props {
    cores: readonly NormalizedCore[];
    onSelectCore: (core: NormalizedCore) => void;
    comparedIds?: ReadonlySet<string>;
    compareLimitReached?: boolean;
    onToggleCompare?: (core: NormalizedCore) => void;
    basePath?: string;
    singleReleaseContext?: boolean;
  }

  let {
    cores,
    onSelectCore,
    comparedIds,
    compareLimitReached = false,
    onToggleCompare,
    basePath = "/",
    singleReleaseContext = false,
  }: Props = $props();

  const normalizedBase = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);

  let activePreset = $state<ParetoPresetId | "custom">("speed-footprint");
  let xMetricId = $state<ParetoMetricId>("static_vram_gib");
  let yMetricId = $state<ParetoMetricId>("decode_c1_tps");
  let initialized = $state(false);
  let useLogX = $state<boolean | null>(null);
  let useLogY = $state<boolean | null>(null);
  let includeUpstreamKld = $state(true);
  let hiddenGroups = $state<string[]>([]);
  let hoveredCoreId = $state<string | null>(null);

  // Pick the most informative default preset once on mount/initial cores
  $effect(() => {
    if (initialized || cores.length === 0) return;
    const best = pickBestDefaultPreset(cores);
    activePreset = best.presetId;
    xMetricId = best.xMetric;
    yMetricId = best.yMetric;
    initialized = true;
  });

  function selectPreset(presetId: ParetoPresetId): void {
    const preset = PARETO_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const resolved = resolvePresetAxes(cores, preset);
    activePreset = presetId;
    xMetricId = resolved.xMetric;
    yMetricId = resolved.yMetric;
    useLogX = null;
    useLogY = null;
  }

  function handleCustomX(event: Event): void {
    xMetricId = (event.currentTarget as HTMLSelectElement).value as ParetoMetricId;
    activePreset = "custom";
    useLogX = null;
  }

  function handleCustomY(event: Event): void {
    yMetricId = (event.currentTarget as HTMLSelectElement).value as ParetoMetricId;
    activePreset = "custom";
    useLogY = null;
  }

  const distinctReleaseCount = $derived(new Set(cores.map((c) => c.releaseId)).size);
  const distinctHardwareCount = $derived(new Set(cores.map((c) => c.hardware)).size);
  const colorBy = $derived<"hardware" | "quant">(distinctHardwareCount > 1 ? "hardware" : "quant");

  // Reset legend filters when grouping dimension changes so stale keys never hide points
  $effect(() => {
    void colorBy;
    hiddenGroups = [];
  });

  const PALETTE = [
    "var(--chart-1)",
    "var(--chart-2)",
    "var(--chart-3)",
    "var(--chart-4)",
    "var(--chart-5)",
    "var(--chart-6)",
    "var(--chart-7)",
    "var(--chart-8)",
  ] as const;

  const groupKeys = $derived.by(() => {
    const seen = new Set<string>();
    const list: Array<{ key: string; label: string }> = [];
    for (const core of cores) {
      const key = colorBy === "hardware" ? core.hardware : core.quant.method;
      if (seen.has(key)) continue;
      seen.add(key);
      list.push({
        key,
        label: colorBy === "hardware" ? core.hardwareDisplay : PRECISION_LABELS[core.quant.method],
      });
    }
    return list;
  });

  const colorByGroup = $derived.by(() => {
    const map = new Map<string, string>();
    groupKeys.forEach((g, idx) => {
      map.set(g.key, PALETTE[idx % PALETTE.length]!);
    });
    return map;
  });

  const basePareto = $derived(computePareto(cores, xMetricId, yMetricId, { includeUpstreamKld }));

  const visibleCores = $derived.by(() => {
    if (hiddenGroups.length === 0) return cores;
    const hidden = new Set(hiddenGroups);
    return cores.filter((c) => !hidden.has(colorBy === "hardware" ? c.hardware : c.quant.method));
  });

  const pareto = $derived(computePareto(visibleCores, xMetricId, yMetricId, { includeUpstreamKld }));

  const hasAnyUpstreamKld = $derived(
    (xMetricId === "kld" || yMetricId === "kld") &&
      cores.some((c) => c.metrics?.kld !== undefined && c.metrics?.kld_origin === "upstream"),
  );

  const effectiveLogX = $derived(
    useLogX !== null
      ? useLogX && pareto.points.every((p) => p.x > 0)
      : pareto.suggestLogX,
  );
  const effectiveLogY = $derived(
    useLogY !== null
      ? useLogY && pareto.points.every((p) => p.y > 0)
      : pareto.suggestLogY,
  );

  // SVG coordinate system (PAD_L=104 prevents Y-axis title from ever overlapping tick labels)
  const SVG_W = 780;
  const SVG_H = 380;
  const PAD_L = 104;
  const PAD_R = 28;
  const PAD_T = 26;
  const PAD_B = 54;
  const PLOT_W = SVG_W - PAD_L - PAD_R;
  const PLOT_H = SVG_H - PAD_T - PAD_B;

  function transformVal(v: number, isLog: boolean): number {
    return isLog && v > 0 ? Math.log10(v) : v;
  }

  function buildDomain(values: readonly number[], isLog: boolean): { min: number; max: number } {
    if (values.length === 0) return { min: 0, max: 1 };
    const tVals = values.map((v) => transformVal(v, isLog));
    let min = Math.min(...tVals);
    let max = Math.max(...tVals);
    if (min === max) {
      const pad = Math.abs(min) * 0.15 || 0.5;
      min -= pad;
      max += pad;
    } else {
      const pad = (max - min) * 0.08;
      min -= pad;
      max += pad;
      if (!isLog && Math.min(...values) >= 0 && min < 0) {
        min = 0;
      }
    }
    return { min, max };
  }

  const xDomain = $derived(buildDomain(pareto.points.map((p) => p.x), effectiveLogX));
  const yDomain = $derived(buildDomain(pareto.points.map((p) => p.y), effectiveLogY));

  function scaleX(val: number): number {
    const t = transformVal(val, effectiveLogX);
    const span = xDomain.max - xDomain.min || 1;
    return PAD_L + ((t - xDomain.min) / span) * PLOT_W;
  }

  function scaleY(val: number): number {
    const t = transformVal(val, effectiveLogY);
    const span = yDomain.max - yDomain.min || 1;
    return PAD_T + PLOT_H - ((t - yDomain.min) / span) * PLOT_H;
  }

  function makeTicks(domain: { min: number; max: number }, isLog: boolean, count = 5): number[] {
    const out: number[] = [];
    for (let i = 0; i < count; i += 1) {
      const t = domain.min + ((domain.max - domain.min) * i) / (count - 1);
      const val = isLog ? 10 ** t : t;
      out.push(val);
    }
    return out;
  }

  const xTicks = $derived(makeTicks(xDomain, effectiveLogX, 5));
  const yTicks = $derived(makeTicks(yDomain, effectiveLogY, 5));

  const frontierPolyline = $derived.by(() => {
    if (pareto.frontier.length < 2) return "";
    return pareto.frontier.map((p) => `${scaleX(p.x).toFixed(1)},${scaleY(p.y).toFixed(1)}`).join(" ");
  });

  // Deterministically fan out co-located (cx, cy) points so overlapping builds stay clickable,
  // and paint the hovered/focused point last in SVG order.
  const plottedPoints = $derived.by(() => {
    const buckets = new Map<string, ParetoPoint[]>();
    for (const p of pareto.points) {
      const key = `${Math.round(scaleX(p.x))}:${Math.round(scaleY(p.y))}`;
      const list = buckets.get(key) ?? [];
      list.push(p);
      buckets.set(key, list);
    }
    const placed: Array<{ point: ParetoPoint; cx: number; cy: number }> = [];
    for (const p of pareto.points) {
      const baseCx = scaleX(p.x);
      const baseCy = scaleY(p.y);
      const key = `${Math.round(baseCx)}:${Math.round(baseCy)}`;
      const cluster = buckets.get(key)!;
      if (cluster.length <= 1) {
        placed.push({ point: p, cx: baseCx, cy: baseCy });
      } else {
        const idx = cluster.indexOf(p);
        const angle = (2 * Math.PI * idx) / cluster.length - Math.PI / 2;
        const radius = Math.min(8, 3.8 + cluster.length * 0.6);
        placed.push({
          point: p,
          cx: baseCx + Math.cos(angle) * radius,
          cy: baseCy + Math.sin(angle) * radius,
        });
      }
    }
    if (!hoveredCoreId) return placed;
    return [
      ...placed.filter((item) => item.point.core.id !== hoveredCoreId),
      ...placed.filter((item) => item.point.core.id === hoveredCoreId),
    ];
  });

  const hoveredPlaced = $derived(
    hoveredCoreId ? (plottedPoints.find((p) => p.point.core.id === hoveredCoreId) ?? null) : null,
  );

  const hoveredPoint = $derived<ParetoPoint | null>(hoveredPlaced?.point ?? null);

  const tooltipStyle = $derived.by(() => {
    if (!hoveredPlaced) return "";
    const leftPct = (hoveredPlaced.cx / SVG_W) * 100;
    const topPct = (hoveredPlaced.cy / SVG_H) * 100;
    const flipLeft = hoveredPlaced.cx > SVG_W * 0.58;
    const flipBelow = hoveredPlaced.cy < 85;
    const flipAbove = hoveredPlaced.cy > SVG_H - 95;
    const tx = flipLeft ? "calc(-100% - 14px)" : "14px";
    const ty = flipBelow ? "8px" : flipAbove ? "calc(-100% - 8px)" : "-50%";
    return `left: ${leftPct.toFixed(2)}%; top: ${topPct.toFixed(2)}%; transform: translate(${tx}, ${ty});`;
  });

  function toggleLegendGroup(key: string): void {
    if (hiddenGroups.includes(key)) {
      hiddenGroups = hiddenGroups.filter((k) => k !== key);
    } else {
      hiddenGroups = [...hiddenGroups, key];
    }
  }

  function getPointColor(core: NormalizedCore): string {
    const key = colorBy === "hardware" ? core.hardware : core.quant.method;
    return colorByGroup.get(key) ?? "var(--accent-primary)";
  }

  function handlePointClick(event: MouseEvent, point: ParetoPoint): void {
    if (event.shiftKey && onToggleCompare) {
      onToggleCompare(point.core);
      return;
    }
    onSelectCore(point.core);
  }

  function handlePointKeydown(event: KeyboardEvent, point: ParetoPoint): void {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectCore(point.core);
    }
  }
</script>

<section class="pareto-panel" aria-label="Pareto performance trade-off chart">
  <div class="pareto-header">
    <div class="pareto-presets" role="group" aria-label="Chart axis presets">
      {#each PARETO_PRESETS as preset (preset.id)}
        <button
          type="button"
          class={["pareto-preset-btn", activePreset === preset.id && "is-active"]}
          aria-pressed={activePreset === preset.id}
          onclick={() => selectPreset(preset.id)}
        >
          {preset.label}
        </button>
      {/each}
    </div>

    <div class="pareto-axis-controls">
      <label class="pareto-axis-select">
        <span>X</span>
        <select aria-label="X-axis metric" value={xMetricId} onchange={handleCustomX}>
          {#each PARETO_X_OPTIONS as id (id)}
            <option value={id}>{PARETO_METRICS[id].shortLabel}</option>
          {/each}
        </select>
      </label>

      <label class="pareto-axis-select">
        <span>Y</span>
        <select aria-label="Y-axis metric" value={yMetricId} onchange={handleCustomY}>
          {#each PARETO_Y_OPTIONS as id (id)}
            <option value={id}>{PARETO_METRICS[id].shortLabel}</option>
          {/each}
        </select>
      </label>

      {#if pareto.points.length >= 2 && pareto.points.every((p) => p.x > 0)}
        <label class="pareto-mini-check" title="Toggle logarithmic X-axis">
          <input
            type="checkbox"
            class="filter-checkbox"
            checked={effectiveLogX}
            onchange={(e) => (useLogX = e.currentTarget.checked)}
          />
          <span>Log X</span>
        </label>
      {/if}

      {#if hasAnyUpstreamKld}
        <label
          class="pareto-mini-check"
          title="Include KLD values inherited from upstream quantized checkpoints (rendered as hollow rings)"
        >
          <input
            type="checkbox"
            class="filter-checkbox"
            bind:checked={includeUpstreamKld}
          />
          <span>Upstream KLD</span>
        </label>
      {/if}
    </div>
  </div>

  {#if !singleReleaseContext && distinctReleaseCount > 1}
    <p class="pareto-context-note">
      Comparing across <strong>{distinctReleaseCount}</strong> models — filter to a single release for
      apples-to-apples KLD and footprint comparisons.
    </p>
  {/if}

  {#if basePareto.points.length === 0}
    <div class="pareto-empty" role="status">
      <p>
        No matching cores have both <strong>{pareto.xMetric.label}</strong> and
        <strong>{pareto.yMetric.label}</strong> reported yet. Try switching presets above or
        <a href={`${normalizedBase}submit/?mode=update_metrics${singleReleaseContext && cores[0] ? `&release=${encodeURIComponent(cores[0].releaseId)}` : ""}`}>submit benchmark metrics →</a>
      </p>
    </div>
  {:else}
    {#if pareto.points.length === 0}
      <div class="pareto-empty" role="status">
        <p>
          All plotted groups are currently hidden in the legend.
          <button type="button" class="card-text-action is-strong" onclick={() => (hiddenGroups = [])}>
            Show all groups
          </button>
        </p>
      </div>
    {:else}
    <div class="pareto-stage">
      <div class="pareto-svg-wrap">
        <svg
          class="pareto-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="group"
          aria-label={`Scatter plot of ${pareto.yMetric.label} versus ${pareto.xMetric.label} for ${pareto.points.length} cores`}
        >
          <!-- Decorative grid, ticks, axes & frontier polyline -->
          <g aria-hidden="true">
            <!-- Horizontal grid lines + Y labels -->
            {#each yTicks as tick, i (`y-${i}`)}
              {@const py = scaleY(tick)}
              <line x1={PAD_L} y1={py} x2={SVG_W - PAD_R} y2={py} class="pareto-grid-line" />
              <text x={PAD_L - 10} y={py + 4} text-anchor="end" class="pareto-tick-label mono">
                {pareto.yMetric.format(tick)}
              </text>
            {/each}

            <!-- Vertical grid lines + X labels -->
            {#each xTicks as tick, i (`x-${i}`)}
              {@const px = scaleX(tick)}
              <line x1={px} y1={PAD_T} x2={px} y2={SVG_H - PAD_B} class="pareto-grid-line" />
              <text x={px} y={SVG_H - PAD_B + 18} text-anchor="middle" class="pareto-tick-label mono">
                {pareto.xMetric.format(tick)}
              </text>
            {/each}

            <!-- Axes -->
            <line x1={PAD_L} y1={PAD_T} x2={PAD_L} y2={SVG_H - PAD_B} class="pareto-axis-line" />
            <line
              x1={PAD_L}
              y1={SVG_H - PAD_B}
              x2={SVG_W - PAD_R}
              y2={SVG_H - PAD_B}
              class="pareto-axis-line"
            />

            <!-- Axis direction captions -->
            <text x={PAD_L + PLOT_W / 2} y={SVG_H - 10} text-anchor="middle" class="pareto-axis-title">
              {pareto.xMetric.goal === "min" ? "← " : ""}{pareto.xMetric.label}{pareto.xMetric.goal === "max"
                ? " (Higher is better) →"
                : " (Lower is better)"}
            </text>
            <text
              x={16}
              y={PAD_T + PLOT_H / 2}
              text-anchor="middle"
              transform={`rotate(-90 16 ${PAD_T + PLOT_H / 2})`}
              class="pareto-axis-title"
            >
              {pareto.yMetric.label} ({pareto.yMetric.goal === "max" ? "Higher ↑" : "Lower ↓"})
            </text>

            <!-- Pareto frontier polyline -->
            {#if frontierPolyline}
              <polyline points={frontierPolyline} class="pareto-frontier-line" fill="none" />
            {/if}
          </g>

          <!-- Points -->
          {#each plottedPoints as placed (placed.point.core.id)}
            {@const point = placed.point}
            {@const cx = placed.cx}
            {@const cy = placed.cy}
            {@const color = getPointColor(point.core)}
            {@const isHovered = hoveredCoreId === point.core.id}
            {@const isCompared = comparedIds?.has(point.core.id) ?? false}
            <g
              class={[
                "pareto-point",
                point.onFrontier && "is-frontier",
                point.isKnee && "is-knee",
                isHovered && "is-hovered",
              ]}
              role="button"
              tabindex="0"
              aria-label={`${getCoreDisplayName(point.core)} (${point.core.hardwareDisplay}, ${PRECISION_LABELS[point.core.quant.method]}): ${pareto.xMetric.shortLabel} ${pareto.xMetric.format(point.x)}, ${pareto.yMetric.shortLabel} ${pareto.yMetric.format(point.y)}${point.isKnee ? ", Pareto knee" : point.onFrontier ? ", on Pareto frontier" : ""}`}
              onmouseenter={() => (hoveredCoreId = point.core.id)}
              onmouseleave={() => {
                if (hoveredCoreId === point.core.id) hoveredCoreId = null;
              }}
              onfocus={() => (hoveredCoreId = point.core.id)}
              onblur={() => {
                if (hoveredCoreId === point.core.id) hoveredCoreId = null;
              }}
              onclick={(e) => handlePointClick(e, point)}
              onkeydown={(e) => handlePointKeydown(e, point)}
            >
              <circle {cx} {cy} r="13" class="pareto-focus-ring" />
              {#if point.isKnee}
                <circle {cx} {cy} r="11" class="pareto-knee-ring" />
              {/if}
              {#if isCompared}
                <circle {cx} {cy} r="9" class="pareto-compare-ring" />
              {/if}
              <circle
                {cx}
                {cy}
                r={isHovered ? 7.5 : point.onFrontier ? 6 : 4.8}
                fill={point.isUpstreamKld ? "var(--bg-surface)" : color}
                stroke={color}
                stroke-width={point.isUpstreamKld ? 2.4 : point.onFrontier ? 2 : 1.2}
                opacity={point.onFrontier || isHovered ? 1 : 0.78}
              />
            </g>
          {/each}
        </svg>

        {#if hoveredPoint}
          {@const tc = hoveredPoint.core}
          <div class="pareto-tooltip" style={tooltipStyle} role="tooltip" aria-hidden="true">
            <div class="pareto-tooltip-head">
              <span class="pareto-tooltip-title">{getCoreDisplayName(tc)}</span>
              {#if hoveredPoint.isKnee}
                <span class="pareto-tag is-knee">Knee</span>
              {:else if hoveredPoint.onFrontier}
                <span class="pareto-tag">Frontier</span>
              {/if}
            </div>
            <div class="pareto-tooltip-metrics mono">
              <span>{pareto.xMetric.shortLabel}: <strong>{pareto.xMetric.format(hoveredPoint.x)}</strong></span>
              <span>{pareto.yMetric.shortLabel}: <strong>{pareto.yMetric.format(hoveredPoint.y)}</strong></span>
            </div>
            <div class="pareto-tooltip-meta mono">
              {tc.hardwareDisplay} · TP{tc.tp.join("/")} · {PRECISION_LABELS[tc.quant.method]}{tc.quant.bpw !== undefined ? ` ${formatBpw(tc.quant.bpw)}` : ""}{tc.hub?.staticVramBytes ? ` · ${formatGiB(tc.hub.staticVramBytes)} VRAM` : ""}{tc.hub?.hasDevicePool ? " · Offload" : ""}
            </div>
          </div>
        {/if}
      </div>

      <!-- Live inspector readout (clean inline panel below/beside SVG — never clips offscreen) -->
      <div class="pareto-readout" aria-live="polite">
        {#if hoveredPoint}
          {@const c = hoveredPoint.core}
          <div class="pareto-readout-main">
            <div class="pareto-readout-title">
              <strong>{getCoreDisplayName(c)}</strong>
              <span class="mono pareto-readout-repo">{c.repoFullName}</span>
              {#if hoveredPoint.isKnee}
                <span class="pareto-tag is-knee">Pareto Knee</span>
              {:else if hoveredPoint.onFrontier}
                <span class="pareto-tag">Frontier</span>
              {/if}
              {#if hoveredPoint.isUpstreamKld}
                <span class="pareto-tag is-muted" title="KLD inherited from upstream quantized checkpoint">
                  Upstream KLD
                </span>
              {/if}
            </div>
            <div class="pareto-readout-specs mono">
              <span>{pareto.xMetric.shortLabel}: <strong>{pareto.xMetric.format(hoveredPoint.x)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>{pareto.yMetric.shortLabel}: <strong>{pareto.yMetric.format(hoveredPoint.y)}</strong></span>
              <span aria-hidden="true">·</span>
              <span>{c.hardwareDisplay} · TP{c.tp.join("/")} · {PRECISION_LABELS[c.quant.method]}</span>
              {#if c.hub?.staticVramBytes}
                <span aria-hidden="true">·</span>
                <span>{formatGiB(c.hub.staticVramBytes)} VRAM/GPU</span>
              {/if}
              {#if c.hub?.hasDevicePool}
                <span aria-hidden="true">·</span>
                <span>RAM offload</span>
              {/if}
            </div>
          </div>
          <div class="pareto-readout-actions">
            <button
              type="button"
              class="card-text-action is-strong"
              onclick={() => onSelectCore(c)}
            >
              Details
            </button>
            {#if onToggleCompare}
              {@const isCompared = comparedIds?.has(c.id) ?? false}
              <button
                type="button"
                class="card-text-action"
                disabled={!isCompared && compareLimitReached}
                onclick={() => onToggleCompare(c)}
              >
                {isCompared ? "✓ In Diff" : "+ Diff"}
              </button>
            {/if}
          </div>
        {:else}
          <div class="pareto-readout-hint">
            Hover or focus any point to inspect · Click for details{onToggleCompare
              ? " · Shift+Click to add to Diff"
              : ""}
            {#if pareto.knee}
              <span aria-hidden="true">·</span>
              <span>
                Knee: <strong>{getCoreDisplayName(pareto.knee.core)}</strong>
                ({pareto.knee.core.hardwareDisplay}, {PRECISION_LABELS[pareto.knee.core.quant.method]})
              </span>
            {/if}
          </div>
        {/if}
      </div>
    </div>
    {/if}

    <!-- Legend + Honest Sparsity Footer -->
    <div class="pareto-footer">
      <div class="pareto-legend" role="group" aria-label={`Color legend by ${colorBy}`}>
        {#each groupKeys as group (group.key)}
          {@const isHidden = hiddenGroups.includes(group.key)}
          <button
            type="button"
            class={["pareto-legend-item", isHidden && "is-muted"]}
            aria-pressed={!isHidden}
            onclick={() => toggleLegendGroup(group.key)}
          >
            <span
              class="pareto-legend-dot"
              style={`background: ${colorByGroup.get(group.key) ?? "var(--accent-primary)"}`}
              aria-hidden="true"
            ></span>
            <span>{group.label}</span>
          </button>
        {/each}
        {#if hasAnyUpstreamKld}
          <span class="pareto-legend-key" title="Hollow ring = upstream quantized checkpoint KLD">
            <span class="pareto-legend-dot is-hollow" aria-hidden="true"></span>
            <span>Upstream KLD</span>
          </span>
        {/if}
      </div>

      <div class="pareto-sparsity">
        <span>
          Plotting <strong>{pareto.points.length}</strong> of <strong>{cores.length}</strong>
          matching cores
          {#if pareto.unplotted.length > 0}
            · {pareto.unplotted.length} missing axis data
          {/if}
        </span>
        <a
          class="card-text-action is-link"
          href={`${normalizedBase}submit/?mode=update_metrics${singleReleaseContext && cores[0] ? `&release=${encodeURIComponent(cores[0].releaseId)}` : ""}`}
        >
          Add metrics →
        </a>
      </div>
    </div>
  {/if}
</section>
