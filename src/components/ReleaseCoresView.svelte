<script lang="ts">
  import CompareModal from "./CompareModal.svelte";
  import CoreCard from "./CoreCard.svelte";
  import DetailDrawer from "./DetailDrawer.svelte";
  import ParetoChart from "./ParetoChart.svelte";
  import { getCoreDisplayName, MAX_COMPARE_CORES } from "../lib/compare.js";
  import { pickBestDefaultPreset } from "../lib/pareto.js";
  import type { NormalizedCore } from "../lib/types.js";
  import { HARDWARE_LIST, type HardwareId } from "../lib/vocab.js";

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
</script>

<section
  class={["release-cores-section", showCompareTray && "has-compare-tray"]}
  aria-label={`Cores for ${releaseName}`}
>
  {#if hardwareOptions.length > 1 || variantOptions.length > 1 || filteredCores.length >= 2}
    <div class="release-controls-bar">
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
      </div>
    </div>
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

  .release-cores-section.has-compare-tray {
    padding-bottom: 5.5rem;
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
  }
</style>
