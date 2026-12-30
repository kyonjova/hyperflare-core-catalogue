<script lang="ts">
  import CompareModal from "./CompareModal.svelte";
  import CoreCard from "./CoreCard.svelte";
  import DetailDrawer from "./DetailDrawer.svelte";
  import ParetoChart from "./ParetoChart.svelte";
  import ShareButton from "./ShareButton.svelte";
  import { getCoreDisplayName, MAX_COMPARE_CORES } from "../lib/compare.js";
  import { getCoreCapabilities } from "../lib/filter.js";
  import { formatGiB, formatKld, formatTokens, formatTps } from "../lib/format.js";
  import { pickBestDefaultPreset } from "../lib/pareto.js";
  import { formatReleaseShareText } from "../lib/share.js";
  import type { NormalizedCore } from "../lib/types.js";
  import {
    CAPABILITY_LABELS,
    HARDWARE_LIST,
    HARDWARE_MAP,
    PRECISION_LABELS,
    type HardwareId,
    type PrecisionMethod,
  } from "../lib/vocab.js";

  interface Props {
    releaseName: string;
    cores: readonly NormalizedCore[];
    basePath: string;
  }

  let { releaseName, cores, basePath }: Props = $props();

  let selectedHw = $state<HardwareId | "all">("all");
  let selectedVariant = $state<string>("all");
  let selectedCore = $state<NormalizedCore | null>(null);
  let compareIds = $state<string[]>([]);
  let compareModalOpen = $state(false);
  let showPareto = $state(true);

  const hardwareOptions = $derived.by(() => {
    const present = new Set(cores.map((c) => c.hardware));
    return HARDWARE_LIST.filter((hw) => present.has(hw.id));
  });

  const variantOptions = $derived.by(() => {
    const map = new Map<string, string>();
    for (const core of cores) {
      if (!map.has(core.variantId)) {
        map.set(core.variantId, core.variantId === "base" ? "Base model" : (core.variantName ?? core.variantId));
      }
    }
    return Array.from(map.entries()).map(([id, label]) => ({ id, label }));
  });

  const filteredCores = $derived.by(() =>
    cores.filter((core) => {
      if (selectedHw !== "all" && core.hardware !== selectedHw) return false;
      if (selectedVariant !== "all" && core.variantId !== selectedVariant) return false;
      return true;
    }),
  );

  const comparedIdSet = $derived(new Set(compareIds));
  const compareLimitReached = $derived(compareIds.length >= MAX_COMPARE_CORES);
  const comparedCores = $derived.by(() => {
    const byId = new Map(cores.map((c) => [c.id, c]));
    return compareIds
      .map((id) => byId.get(id))
      .filter((c): c is NormalizedCore => c !== undefined);
  });

  function handleToggleCompare(core: NormalizedCore): void {
    if (comparedIdSet.has(core.id)) {
      compareIds = compareIds.filter((id) => id !== core.id);
    } else if (compareIds.length < MAX_COMPARE_CORES) {
      compareIds = [...compareIds, core.id];
    }
  }

  function handleCompareAllVisible(): void {
    const next = filteredCores.slice(0, MAX_COMPARE_CORES).map((c) => c.id);
    if (next.length < 2) return;
    compareIds = next;
    compareModalOpen = true;
  }

  function handleRemoveCompare(coreId: string): void {
    compareIds = compareIds.filter((id) => id !== coreId);
    if (compareIds.length < 2) compareModalOpen = false;
  }

  function handleClearCompare(): void {
    compareIds = [];
    compareModalOpen = false;
  }
  const showCompareTray = $derived(
    comparedCores.length > 0 && !compareModalOpen && !selectedCore,
  );
  const canShowPareto = $derived(pickBestDefaultPreset(filteredCores).plottedCount >= 2);
  const normalizedBase = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);
  const activeReleaseId = $derived(cores[0]?.releaseId ?? "");
  const activeVariantLabel = $derived(
    selectedVariant === "all"
      ? null
      : (variantOptions.find((v) => v.id === selectedVariant)?.label ?? selectedVariant),
  );

  // Reactive compiled-cores summary scoped to currently selected hardware & variant pills
  const filteredSummary = $derived.by(() => {
    const list = filteredCores;
    const tpSet = new Set<number>();
    const quantSet = new Set<PrecisionMethod>();
    for (const c of list) {
      for (const t of c.tp) tpSet.add(t);
      quantSet.add(c.quant.method);
    }
    const sortedTps = Array.from(tpSet).sort((a, b) => a - b);
    const tpRange =
      sortedTps.length === 0
        ? null
        : sortedTps.length === 1
          ? `TP${sortedTps[0]}`
          : `TP${sortedTps[0]}–${sortedTps[sortedTps.length - 1]}`;
    const quantLabels = Array.from(quantSet).map((m) => PRECISION_LABELS[m]);

    const fastestDecode =
      list
        .filter((c) => c.metrics?.decode_c1_tps !== undefined)
        .sort((a, b) => b.metrics!.decode_c1_tps! - a.metrics!.decode_c1_tps!)[0] ?? null;

    const fastestEncode =
      !fastestDecode &&
      list.some((c) => c.type === "embedding" || c.type === "reranker")
        ? (list
            .filter((c) => c.metrics?.prefill_tps !== undefined)
            .sort((a, b) => b.metrics!.prefill_tps! - a.metrics!.prefill_tps!)[0] ?? null)
        : null;

    const lowestKld =
      list
        .filter((c) => c.metrics?.kld !== undefined)
        .sort((a, b) => a.metrics!.kld! - b.metrics!.kld!)[0] ?? null;

    const largestKv =
      list
        .filter((c) => c.metrics?.kv_cache_tokens !== undefined)
        .sort((a, b) => b.metrics!.kv_cache_tokens! - a.metrics!.kv_cache_tokens!)[0] ?? null;

    const vramValues = list
      .map((c) => c.hub?.staticVramBytes)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const minVram = vramValues.length > 0 ? Math.min(...vramValues) : null;
    const maxVram = vramValues.length > 0 ? Math.max(...vramValues) : null;

    const contextValues = list
      .map((c) => c.hub?.maxSequenceTokens ?? c.metrics?.context_tokens)
      .filter((v): v is number => typeof v === "number" && v > 0);
    const maxContext = contextValues.length > 0 ? Math.max(...contextValues) : null;

    const capabilities = Array.from(
      new Set([
        ...list.flatMap((c) => getCoreCapabilities(c).map((cap) => CAPABILITY_LABELS[cap])),
        ...(list.some((c) => c.hub?.tools) ? ["Tools"] : []),
        ...(list.some((c) => c.hub?.reasoning) ? ["Reasoning"] : []),
      ]),
    );

    const hasAnyMetric = Boolean(
      fastestDecode ||
        fastestEncode ||
        lowestKld ||
        largestKv ||
        minVram !== null ||
        maxContext !== null ||
        capabilities.length > 0,
    );

    return {
      tpRange,
      quantLabels,
      fastestDecode,
      fastestEncode,
      lowestKld,
      largestKv,
      minVram,
      maxVram,
      maxContext,
      capabilities,
      hasAnyMetric,
    };
  });
  const hasControlsBar = $derived(
    hardwareOptions.length > 1 || variantOptions.length > 1 || filteredCores.length >= 2,
  );

  const shareFilterLabel = $derived.by<string | null>(() => {
    const parts: string[] = [];
    if (selectedHw !== "all") parts.push(HARDWARE_MAP[selectedHw].display);
    if (activeVariantLabel) parts.push(activeVariantLabel);
    return parts.length > 0 ? parts.join(" · ") : null;
  });

  const effectiveFilterLabel = $derived(
    filteredCores.length > 0 ? shareFilterLabel : null,
  );

  const shareButtonTitle = $derived(
    effectiveFilterLabel
      ? `Copy Discord summary for ${releaseName} (${effectiveFilterLabel})`
      : `Copy Discord summary for ${releaseName}`,
  );

  function buildReleaseShare(): string {
    const targetCores = filteredCores.length > 0 ? filteredCores : cores;
    const rid = activeReleaseId ?? targetCores[0]?.releaseId ?? "";
    return formatReleaseShareText({
      releaseId: rid,
      releaseName,
      cores: targetCores,
      filterLabel: effectiveFilterLabel,
      basePath: normalizedBase,
    });
  }
</script>

<section
  class="release-cores-section"
  aria-label={`Cores for ${releaseName}`}
>
  {#if hasControlsBar}
    <div class="release-controls-bar">
      {#if hardwareOptions.length > 1 || variantOptions.length > 1}
        <div class="release-quick-filters">
        {#if hardwareOptions.length > 1}
          <div class="release-pill-group" role="group" aria-label="Filter by hardware">
            <button
              type="button"
              class={["tp-pill", selectedHw === "all" && "is-active"]}
              aria-pressed={selectedHw === "all"}
              onclick={() => (selectedHw = "all")}
            >
              All hardware
            </button>
            {#each hardwareOptions as hw (hw.id)}
              <button
                type="button"
                class={["tp-pill", selectedHw === hw.id && "is-active"]}
                aria-pressed={selectedHw === hw.id}
                onclick={() => (selectedHw = hw.id)}
              >
                {hw.display}
              </button>
            {/each}
          </div>
        {/if}

        {#if variantOptions.length > 1}
          <div class="release-pill-group" role="group" aria-label="Filter by variant">
            <button
              type="button"
              class={["tp-pill", selectedVariant === "all" && "is-active"]}
              aria-pressed={selectedVariant === "all"}
              onclick={() => (selectedVariant = "all")}
            >
              All variants
            </button>
            {#each variantOptions as variant (variant.id)}
              <button
                type="button"
                class={["tp-pill", selectedVariant === variant.id && "is-active"]}
                aria-pressed={selectedVariant === variant.id}
                onclick={() => (selectedVariant = variant.id)}
              >
                {variant.label}
              </button>
            {/each}
          </div>
        {/if}
        </div>
      {/if}

      <div class="release-right-controls">
        {#if canShowPareto}
          <button
            type="button"
            class={["card-text-action", showPareto && "is-strong"]}
            aria-pressed={showPareto}
            onclick={() => (showPareto = !showPareto)}
          >
            {showPareto ? "Hide Pareto chart" : "Show Pareto chart"}
          </button>
        {:else if filteredCores.length >= 2}
          <span class="release-chart-unavailable">
            No benchmarked pairs to chart yet ·
            <a
              class="card-text-action is-link"
              href={`${normalizedBase}submit/?mode=update_metrics${activeReleaseId ? `&release=${encodeURIComponent(activeReleaseId)}` : ""}`}
            >
              Add metrics →
            </a>
          </span>
        {/if}
        {#if filteredCores.length >= 2 && filteredCores.length <= MAX_COMPARE_CORES}
          <button
            type="button"
            class="btn btn-sm btn-compare-quick"
            onclick={handleCompareAllVisible}
          >
            Diff all {filteredCores.length}
          </button>
        {/if}
        <ShareButton
          getText={buildReleaseShare}
          label={`Share ${releaseName} summary`}
          title={shareButtonTitle}
        />
      </div>
    </div>
  {/if}

  {#if filteredCores.length > 0}
    <section class="release-cores-summary" aria-label="Compiled Flare cores summary">
      <div class="release-cores-summary-head">
        <div class="release-cores-summary-left">
          <h2 class="release-cores-summary-title">
            Compiled Cores
            {#if selectedHw !== "all"}
              · {HARDWARE_MAP[selectedHw].display}
            {/if}
            {#if activeVariantLabel}
              · {activeVariantLabel}
            {/if}
          </h2>
          <span class="release-cores-summary-sub">
            {filteredCores.length} {filteredCores.length === 1 ? "core" : "cores"}
            {#if filteredSummary.tpRange}
              · {filteredSummary.tpRange}
            {/if}
            {#if filteredSummary.quantLabels.length > 0}
              · {filteredSummary.quantLabels.join(", ")}
            {/if}
          </span>
        </div>
        {#if !hasControlsBar}
          <ShareButton
            size="sm"
            getText={buildReleaseShare}
            label={`Share ${releaseName} summary`}
            title={shareButtonTitle}
          />
        {/if}
      </div>

      {#if filteredSummary.hasAnyMetric}
        <dl class="flat-stat-strip release-snapshot-strip">
          {#if filteredSummary.maxContext !== null}
            <div class="flat-stat">
              <dt>Max Context</dt>
              <dd class="mono">{formatTokens(filteredSummary.maxContext)}</dd>
            </div>
          {/if}
          {#if filteredSummary.minVram !== null && filteredSummary.maxVram !== null}
            <div class="flat-stat">
              <dt>VRAM / GPU Range</dt>
              <dd class="mono">
                {formatGiB(filteredSummary.minVram) === formatGiB(filteredSummary.maxVram)
                  ? formatGiB(filteredSummary.minVram)
                  : `${formatGiB(filteredSummary.minVram)} – ${formatGiB(filteredSummary.maxVram)}`}
              </dd>
            </div>
          {/if}
          {#if filteredSummary.fastestDecode}
            <div class="flat-stat">
              <dt>Fastest Decode C1</dt>
              <dd class="mono">
                {formatTps(filteredSummary.fastestDecode.metrics!.decode_c1_tps!)}
                {#if selectedHw === "all"}
                  <span class="flat-stat-sub"> · {filteredSummary.fastestDecode.hardwareDisplay}</span>
                {/if}
              </dd>
            </div>
          {:else if filteredSummary.fastestEncode}
            <div class="flat-stat">
              <dt>Fastest Encode</dt>
              <dd class="mono">
                {formatTps(filteredSummary.fastestEncode.metrics!.prefill_tps!)}
                {#if selectedHw === "all"}
                  <span class="flat-stat-sub"> · {filteredSummary.fastestEncode.hardwareDisplay}</span>
                {/if}
              </dd>
            </div>
          {/if}
          {#if filteredSummary.lowestKld}
            <div class="flat-stat">
              <dt>Lowest KLD</dt>
              <dd class="mono">
                {formatKld(filteredSummary.lowestKld.metrics!.kld!)}
                {#if filteredSummary.lowestKld.metrics!.kld_origin === "upstream"}
                  <span class="flat-stat-sub"> upstream</span>
                {/if}
              </dd>
            </div>
          {/if}
          {#if filteredSummary.largestKv}
            <div class="flat-stat">
              <dt>Max KV Cache</dt>
              <dd class="mono">{formatTokens(filteredSummary.largestKv.metrics!.kv_cache_tokens!)}</dd>
            </div>
          {/if}
          {#if filteredSummary.capabilities.length > 0}
            <div class="flat-stat">
              <dt>Capabilities</dt>
              <dd>{filteredSummary.capabilities.join(" · ")}</dd>
            </div>
          {/if}
        </dl>
      {/if}
    </section>
  {/if}

  {#if canShowPareto && showPareto}
    <ParetoChart
      cores={filteredCores}
      onSelectCore={(c) => (selectedCore = c)}
      comparedIds={comparedIdSet}
      {compareLimitReached}
      onToggleCompare={handleToggleCompare}
      {basePath}
      singleReleaseContext={true}
    />
  {/if}

  {#if filteredCores.length === 0}
    <div class="empty-state" role="status">
      <h2 class="empty-state-title">No matching cores</h2>
      <p class="empty-state-desc">
        No cores for {releaseName} match this hardware/variant combination.
      </p>
      <button
        type="button"
        class="btn btn-primary"
        onclick={() => {
          selectedHw = "all";
          selectedVariant = "all";
        }}
      >
        Show all {cores.length} cores
      </button>
    </div>
  {:else}
    <h2 class="sr-only">Available Cores</h2>
    <div class="core-grid">
      {#each filteredCores as core (core.id)}
        <CoreCard
          {core}
          {basePath}
          onSelect={(c) => (selectedCore = c)}
          compared={comparedIdSet.has(core.id)}
          compareDisabled={compareLimitReached}
          onToggleCompare={handleToggleCompare}
        />
      {/each}
    </div>
  {/if}
</section>

<DetailDrawer
  core={selectedCore}
  onClose={() => (selectedCore = null)}
  compared={selectedCore ? comparedIdSet.has(selectedCore.id) : false}
  compareDisabled={compareLimitReached}
  onToggleCompare={handleToggleCompare}
  {basePath}
  showReleasePageLink={false}
/>

{#if showCompareTray}
  <div class="compare-tray" role="region" aria-label="Selected cores for comparison">
    <div class="compare-tray-inner">
      <div class="compare-tray-left">
        <span class="compare-tray-count">
          Diff ({comparedCores.length}/{MAX_COMPARE_CORES})
        </span>
        <div class="compare-tray-chips">
          {#each comparedCores as core (core.id)}
            <span class="compare-tray-chip">
              <span class="compare-tray-chip-name">{getCoreDisplayName(core)}</span>
              <span class="compare-tray-chip-hw mono">{core.hardwareDisplay}</span>
              {#if core.build}
                <span class="compare-tray-chip-hw mono">· {core.build}</span>
              {/if}
              <button
                type="button"
                class="filter-chip-remove"
                aria-label={`Remove ${getCoreDisplayName(core)} (${core.hardwareDisplay}) from comparison`}
                onclick={() => handleRemoveCompare(core.id)}
              >
                ×
              </button>
            </span>
          {/each}
        </div>
      </div>

      <div class="compare-tray-actions">
        <button type="button" class="btn btn-sm btn-ghost" onclick={handleClearCompare}>
          Clear
        </button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          disabled={comparedCores.length < 2}
          onclick={() => (compareModalOpen = true)}
        >
          {#if comparedCores.length < 2}
            Pick 1 more core
          {:else}
            Compare deltas ({comparedCores.length}) →
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<CompareModal
  open={compareModalOpen}
  cores={comparedCores}
  onClose={() => (compareModalOpen = false)}
  onRemoveCore={handleRemoveCompare}
  onClearAll={handleClearCompare}
  onOpenDetails={(core) => {
    compareModalOpen = false;
    selectedCore = core;
  }}
/>

<style>
  .release-cores-section {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .release-controls-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
  }

  .release-quick-filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem;
  }

  .release-pill-group {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem;
  }

  .release-right-controls {
    display: inline-flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
    margin-left: auto;
  }

  .release-chart-unavailable {
    font-size: 0.78rem;
    color: var(--text-muted);
  }

  .release-cores-summary {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-bottom: 0.75rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .release-cores-summary-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.45rem 0.85rem;
  }

  .release-cores-summary-left {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.45rem 0.85rem;
  }

  .release-cores-summary-title {
    margin: 0;
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .release-cores-summary-sub {
    font-size: 0.82rem;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .release-snapshot-strip {
    margin-top: 0;
  }

  .release-snapshot-strip dd {
    font-size: 0.94rem;
    font-variant-numeric: tabular-nums;
  }

  .flat-stat-sub {
    font-size: 0.78rem;
    font-weight: 500;
    color: var(--text-muted);
  }
</style>
