<script lang="ts">
  import ShareButton from "./ShareButton.svelte";
  import { getCoreDisplayName } from "../lib/compare.js";
  import {
    buildFlareDownloadCommand,
    copyToClipboard,
    formatBpw,
    formatHostShortLabel,
  } from "../lib/format.js";
  import { buildPublisherPageUrl } from "../lib/publishers.js";
  import { formatCoreShareText } from "../lib/share.js";
  import {
    computeAutoTradeoffPicks,
    filterCoresForGuided,
    formatCoreCostSummary,
    formatCoreOutcomeSummary,
    getAvailableGuidedRigs,
    GUIDED_TASKS,
    matchCuratedRecommendations,
    type CuratedRecommendationPick,
    type GuidedRigPreset,
    type GuidedTaskId,
    type RecommendationTier,
  } from "../lib/recommend.js";
  import type { NormalizedCore } from "../lib/types.js";
  import {
    HARDWARE_LIST,
    PRECISION_HINTS,
    PRECISION_LABELS,
    TECHNIQUE_HINTS,
    TECHNIQUE_LABELS,
    type HardwareId,
  } from "../lib/vocab.js";

  interface Props {
    cores: readonly NormalizedCore[];
    curatedPicks: readonly CuratedRecommendationPick[];
    selectedRigId?: string | null;
    selectedHardware: HardwareId | null;
    selectedTp: number | null;
    vramMaxGiB?: number | null;
    pureVramOnly?: boolean;
    selectedTask: GuidedTaskId;
    selectedReleaseId: string | null;
    comparedIds: ReadonlySet<string>;
    compareLimitReached: boolean;
    basePath?: string;
    onUpdateSelection: (patch: {
      rig?: string | null;
      hardware?: HardwareId | null;
      tp?: number | null;
      pureVramOnly?: boolean;
      task?: GuidedTaskId;
      releaseId?: string | null;
      resetAll?: boolean;
    }) => void;
    onSelectCore: (core: NormalizedCore) => void;
    onToggleCompare: (core: NormalizedCore) => void;
    onExploreAll: () => void;
  }

  let {
    cores,
    curatedPicks,
    selectedRigId = null,
    selectedHardware,
    selectedTp,
    vramMaxGiB = null,
    pureVramOnly = false,
    selectedTask,
    selectedReleaseId,
    comparedIds,
    compareLimitReached,
    basePath = "/",
    onUpdateSelection,
    onSelectCore,
    onToggleCompare,
    onExploreAll,
  }: Props = $props();

  let showOtherGpu = $state(false);
  let copiedId = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const availableRigs = $derived(getAvailableGuidedRigs(cores));

  const activeRig = $derived.by<GuidedRigPreset | null>(() => {
    if (selectedRigId === "custom") return null;
    if (selectedRigId) {
      const byId = availableRigs.find((r) => r.id === selectedRigId);
      if (byId && byId.hardware === selectedHardware && byId.tp === selectedTp) {
        return byId;
      }
    }
    if (selectedHardware && selectedTp) {
      const matches = availableRigs.filter(
        (r) => r.hardware === selectedHardware && r.tp === selectedTp,
      );
      if (matches.length === 1) return matches[0]!;
      // When multiple presets share (hardware, tp) (e.g., 1x RTX 5090 32GB vs 1x PRO 6000 96GB)
      // and no explicit rig ID was specified, prefer the highest-VRAM preset so 96 GB builds aren't hidden.
      if (matches.length > 1) {
        if (vramMaxGiB !== null) {
          const exactVram = matches.find((r) => r.vramLimitGiB === vramMaxGiB);
          if (exactVram) return exactVram;
        }
        return [...matches].sort(
          (a, b) => (b.vramLimitGiB ?? Infinity) - (a.vramLimitGiB ?? Infinity),
        )[0]!;
      }
    }
    return null;
  });

  const vramLimitGiB = $derived(activeRig?.vramLimitGiB);

  const presentHardwareList = $derived.by(() => {
    const present = new Set(cores.map((c) => c.hardware));
    return HARDWARE_LIST.filter((h) => present.has(h.id));
  });

  const matchingCores = $derived(
    filterCoresForGuided(cores, {
      hardware: selectedHardware,
      tp: selectedTp,
      vramLimitGiB,
      pureVramOnly,
      task: selectedTask,
      releaseId: selectedReleaseId,
    }),
  );

  // Release options scoped to current rig + task so the dropdown stays relevant
  const releaseOptions = $derived.by(() => {
    const scoped = filterCoresForGuided(cores, {
      hardware: selectedHardware,
      tp: selectedTp,
      vramLimitGiB,
      pureVramOnly,
      task: selectedTask,
      releaseId: null,
    });
    const counts = new Map<string, { id: string; name: string; count: number }>();
    for (const c of scoped) {
      const existing = counts.get(c.releaseId);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(c.releaseId, { id: c.releaseId, name: c.releaseName, count: 1 });
      }
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  });

  const coreById = $derived(new Map(cores.map((c) => [c.id, c])));

  const curatedMatches = $derived(
    matchCuratedRecommendations(curatedPicks, coreById, {
      hardware: selectedHardware,
      tp: selectedTp,
      vramLimitGiB,
      pureVramOnly,
      task: selectedTask,
      releaseId: selectedReleaseId,
    }),
  );

  const autoResult = $derived(computeAutoTradeoffPicks(matchingCores));

  $effect(() => {
    return () => {
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
    };
  });

  function selectRig(rig: GuidedRigPreset): void {
    if (activeRig?.id === rig.id) {
      onUpdateSelection({ rig: null, hardware: null, tp: null });
      return;
    }
    showOtherGpu = false;
    onUpdateSelection({ rig: rig.id, hardware: rig.hardware, tp: rig.tp });
  }

  function handleCustomHardware(event: Event): void {
    const val = (event.currentTarget as HTMLSelectElement).value;
    onUpdateSelection({
      rig: val ? "custom" : null,
      hardware: val ? (val as HardwareId) : null,
      tp: val ? (selectedTp ?? 1) : null,
    });
  }

  function handleCustomTp(event: Event): void {
    const val = Number((event.currentTarget as HTMLSelectElement).value);
    onUpdateSelection({
      rig: selectedHardware ? "custom" : null,
      tp: Number.isInteger(val) && val > 0 ? val : null,
    });
  }

  async function handleCopyPull(event: MouseEvent, core: NormalizedCore): Promise<void> {
    event.stopPropagation();
    const cmd = buildFlareDownloadCommand(core);
    if (!cmd) return;
    const ok = await copyToClipboard(cmd);
    if (!ok) return;
    copiedId = core.id;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedId = null;
      copyTimer = undefined;
    }, 1800);
  }

  function tierAccentClass(tier: RecommendationTier): string {
    if (tier === "best") return "is-best";
    if (tier === "better") return "is-better";
    return "is-good";
  }
</script>

<div class="guided-view">
  <!-- Step 1: Hardware Rig -->
  <section class="guided-step" aria-labelledby="guided-step-hw">
    <div class="guided-step-head">
      <span class="guided-step-num mono" aria-hidden="true">1</span>
      <h2 id="guided-step-hw" class="guided-step-title">What hardware do you have?</h2>
      <button
        type="button"
        class="card-text-action"
        onclick={() => (showOtherGpu = !showOtherGpu)}
      >
        {showOtherGpu ? "Hide custom GPU" : "Other GPU…"}
      </button>
    </div>

    <div class="guided-rig-grid" role="group" aria-label="Hardware rig presets">
      {#each availableRigs as rig (rig.id)}
        {@const isActive = activeRig?.id === rig.id}
        <button
          type="button"
          class={["guided-rig-btn", isActive && "is-active"]}
          aria-pressed={isActive}
          onclick={() => selectRig(rig)}
        >
          <span class="guided-rig-top">
            <span class="guided-rig-name">{rig.label}</span>
            <span class="guided-rig-count mono">{rig.count}</span>
          </span>
          <span class="guided-rig-sub">{rig.sublabel}</span>
        </button>
      {/each}
    </div>

    {#if showOtherGpu}
      <div class="guided-custom-gpu">
        <label class="toolbar-control">
          <span>GPU Die</span>
          <select
            class="toolbar-select"
            value={selectedHardware ?? ""}
            onchange={handleCustomHardware}
          >
            <option value="">Any GPU</option>
            {#each presentHardwareList as hw (hw.id)}
              <option value={hw.id}>{hw.display} · {hw.architecture} ({hw.aliases[0] ?? hw.generation})</option>
            {/each}
          </select>
        </label>

        <label class="toolbar-control">
          <span>GPUs (TP)</span>
          <select
            class="toolbar-select"
            value={selectedTp !== null ? String(selectedTp) : ""}
            onchange={handleCustomTp}
          >
            <option value="">Any TP</option>
            {#each [1, 2, 3, 4, 8] as tp (tp)}
              <option value={String(tp)}>TP{tp}</option>
            {/each}
          </select>
        </label>
      </div>
    {/if}
  </section>

  <!-- Step 2: Task & Optional Model -->
  <section class="guided-step" aria-labelledby="guided-step-task">
    <div class="guided-step-head">
      <span class="guided-step-num mono" aria-hidden="true">2</span>
      <h2 id="guided-step-task" class="guided-step-title">What are you using it for?</h2>
    </div>

    <div class="guided-task-row">
      <div class="guided-task-pills" role="group" aria-label="Task selector">
        {#each GUIDED_TASKS as task (task.id)}
          <button
            type="button"
            class={["tp-pill", selectedTask === task.id && "is-active"]}
            aria-pressed={selectedTask === task.id}
            title={task.description}
            onclick={() => onUpdateSelection({ task: task.id, releaseId: null })}
          >
            {task.label}
          </button>
        {/each}
      </div>

      {#if releaseOptions.length > 1}
        <label class="toolbar-control guided-release-select">
          <span>Model</span>
          <select
            class="toolbar-select"
            aria-label="Filter by specific model release"
            value={selectedReleaseId ?? ""}
            onchange={(e) =>
              onUpdateSelection({ releaseId: e.currentTarget.value || null })}
          >
            <option value="">Any model ({releaseOptions.length})</option>
            {#each releaseOptions as rel (rel.id)}
              <option value={rel.id}>{rel.name} ({rel.count})</option>
            {/each}
          </select>
        </label>
      {/if}

      <label
        class="pareto-mini-check"
        title="Hide cores that offload routed experts or KV cache to host RAM (-pool)"
      >
        <input
          type="checkbox"
          class="filter-checkbox"
          checked={pureVramOnly}
          onchange={(e) => onUpdateSelection({ pureVramOnly: e.currentTarget.checked })}
        />
        <span>Pure VRAM only</span>
      </label>
    </div>
  </section>

  <!-- Results Summary Bar -->
  <div class="guided-results-bar">
    <div class="guided-results-count">
      <strong>{matchingCores.length}</strong> matching {matchingCores.length === 1 ? "core" : "cores"}
      {#if activeRig}
        for <strong>{activeRig.label}</strong>
      {:else if selectedHardware}
        for <strong>{selectedHardware.toUpperCase()}{selectedTp ? ` TP${selectedTp}` : ""}</strong>
      {/if}
    </div>
    <button type="button" class="card-text-action is-strong" onclick={onExploreAll}>
      Explore all {matchingCores.length} matching cores in Explorer →
    </button>
  </div>

  {#if matchingCores.length === 0}
    <div class="empty-state" role="status">
      <h2 class="empty-state-title">No matching cores for this rig &amp; task</h2>
      <p class="empty-state-desc">
        Try switching to another task, clearing the specific model filter, or browsing all hardware targets.
      </p>
      <button
        type="button"
        class="btn btn-primary"
        onclick={() =>
          onUpdateSelection({
            rig: null,
            hardware: null,
            tp: null,
            task: "all",
            releaseId: null,
            resetAll: true,
          })}
      >
        Reset Guided selection
      </button>
    </div>
  {:else}
    <!-- Layer B: Curated Good / Better / Best Picks -->
    {#if curatedMatches.length > 0}
      {#each curatedMatches as group (group.pick.id)}
        <section class="guided-section" aria-label="Curated Good Better Best recommendations">
          <header class="guided-section-head">
            <h3 class="guided-section-title">
              Curated Good / Better / Best
              {#if group.pick.release_id}
                <span class="guided-section-sub">
                  · {group.tiers[0]?.core.releaseName ?? group.pick.release_id}
                </span>
              {:else if selectedTask === "all"}
                {@const taskLabel = GUIDED_TASKS.find((t) => t.id === group.pick.use_case)?.label}
                {#if taskLabel}
                  <span class="guided-section-sub">· {taskLabel}</span>
                {/if}
              {/if}
            </h3>
            <span class="guided-section-note">Maintainer-reviewed picks</span>
          </header>

          <div class="guided-card-grid">
            {#each group.tiers as item (item.core.id)}
              {@const cmd = buildFlareDownloadCommand(item.core)}
              {@const outcome = formatCoreOutcomeSummary(item.core)}
              {@const isCompared = comparedIds.has(item.core.id)}
              <article class="guided-card">
                <div class="guided-card-body">
                  <div class={["guided-tier-kicker", tierAccentClass(item.tier)]}>
                    {item.label}
                  </div>
                  <h4 class="guided-card-title">
                    <button type="button" class="core-card-title-btn" onclick={() => onSelectCore(item.core)}>
                      {getCoreDisplayName(item.core)}
                    </button>
                  </h4>
                  <p class="guided-card-summary">{item.summary}</p>

                  <dl class="guided-tradeoff-strip">
                    <div>
                      <dt>Rig / Footprint</dt>
                      <dd class="mono">{formatCoreCostSummary(item.core)}</dd>
                    </div>
                    {#if outcome}
                      <div>
                        <dt>Reported Outcome</dt>
                        <dd class="mono">{outcome}</dd>
                      </div>
                    {/if}
                  </dl>

                  <div class="guided-tech-line">
                    <span title={PRECISION_HINTS[item.core.quant.method]}>
                      {PRECISION_LABELS[item.core.quant.method]}{#if item.core.quant.bpw !== undefined} · {formatBpw(item.core.quant.bpw)}{/if}
                    </span>
                    {#each item.core.techniques as tech (tech)}
                      <span aria-hidden="true">·</span>
                      <span title={TECHNIQUE_HINTS[tech]}>{TECHNIQUE_LABELS[tech]}</span>
                    {/each}
                    <span aria-hidden="true">·</span>
                    <a
                      class="mono inline-publisher-link"
                      href={buildPublisherPageUrl(basePath, item.core.publisher)}
                    >
                      {item.core.publisher}
                    </a>
                  </div>
                </div>

                <footer class="guided-card-footer">
                  {#if cmd}
                    <button
                      type="button"
                      class={["btn btn-sm btn-primary", copiedId === item.core.id && "btn-copied"]}
                      title={cmd}
                      onclick={(e) => handleCopyPull(e, item.core)}
                    >
                      {copiedId === item.core.id ? "Copied command!" : "Copy flare download"}
                    </button>
                  {:else}
                    <a
                      class="btn btn-sm btn-primary"
                      href={item.core.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Open on {formatHostShortLabel(item.core.host)} ↗
                    </a>
                  {/if}
                  <div class="core-card-actions-flat">
                    <button type="button" class="card-text-action" onclick={() => onSelectCore(item.core)}>
                      Details
                    </button>
                    <button
                      type="button"
                      class="card-text-action"
                      disabled={!isCompared && compareLimitReached}
                      onclick={() => onToggleCompare(item.core)}
                    >
                      {isCompared ? "✓ Diff" : "+ Diff"}
                    </button>
                    <ShareButton
                      size="sm"
                      getText={() => formatCoreShareText(item.core, { basePath })}
                      label={`Share ${getCoreDisplayName(item.core)} (${item.core.hardwareDisplay}${item.core.build ? ` · ${item.core.build}` : ""})`}
                      title="Copy Discord-friendly core summary"
                    />
                  </div>
                </footer>
              </article>
            {/each}
          </div>
        </section>
      {/each}
    {/if}

    <!-- Layer A: Auto-Computed Objective Trade-Off Standouts -->
    {#if autoResult.picks.length > 0}
      <section class="guided-section" aria-label="Objective trade-off standouts">
        <header class="guided-section-head">
          <h3 class="guided-section-title">
            {autoResult.isSparsityFallback ? "Top Matching Builds" : "Standout Trade-Offs"}
          </h3>
          <span class="guided-section-note">
            {autoResult.fallbackNotice ?? "Computed deterministically from verified metrics & downloads"}
          </span>
        </header>

        <div class="guided-card-grid">
          {#each autoResult.picks as pick (pick.core.id)}
            {@const c = pick.core}
            {@const cmd = buildFlareDownloadCommand(c)}
            {@const outcome = formatCoreOutcomeSummary(c)}
            {@const isCompared = comparedIds.has(c.id)}
            <article class="guided-card">
              <div class="guided-card-body">
                <div class="guided-slot-row">
                  {#each pick.badges as badge (badge.slot)}
                    <span class="guided-slot-tag" title={badge.reason}>{badge.label}</span>
                  {/each}
                </div>
                <h4 class="guided-card-title">
                  <button type="button" class="core-card-title-btn" onclick={() => onSelectCore(c)}>
                    {getCoreDisplayName(c)}
                  </button>
                </h4>
                <p class="guided-card-summary">
                  {pick.badges.map((b) => b.reason).join(" · ")}
                </p>

                <dl class="guided-tradeoff-strip">
                  <div>
                    <dt>Rig / Footprint</dt>
                    <dd class="mono">{formatCoreCostSummary(c)}</dd>
                  </div>
                  {#if outcome}
                    <div>
                      <dt>Reported Outcome</dt>
                      <dd class="mono">{outcome}</dd>
                    </div>
                  {/if}
                </dl>

                <div class="guided-tech-line">
                  <span title={PRECISION_HINTS[c.quant.method]}>
                    {PRECISION_LABELS[c.quant.method]}{#if c.quant.bpw !== undefined} · {formatBpw(c.quant.bpw)}{/if}
                  </span>
                  {#each c.techniques as tech (tech)}
                    <span aria-hidden="true">·</span>
                    <span title={TECHNIQUE_HINTS[tech]}>{TECHNIQUE_LABELS[tech]}</span>
                  {/each}
                  <span aria-hidden="true">·</span>
                  <a
                    class="mono inline-publisher-link"
                    href={buildPublisherPageUrl(basePath, c.publisher)}
                  >
                    {c.publisher}
                  </a>
                </div>
              </div>

              <footer class="guided-card-footer">
                {#if cmd}
                  <button
                    type="button"
                    class={["btn btn-sm btn-primary", copiedId === c.id && "btn-copied"]}
                    title={cmd}
                    onclick={(e) => handleCopyPull(e, c)}
                  >
                    {copiedId === c.id ? "Copied command!" : "Copy flare download"}
                  </button>
                {:else}
                  <a
                    class="btn btn-sm btn-primary"
                    href={c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open on {formatHostShortLabel(c.host)} ↗
                  </a>
                {/if}
                <div class="core-card-actions-flat">
                  <button type="button" class="card-text-action" onclick={() => onSelectCore(c)}>
                    Details
                  </button>
                  <button
                    type="button"
                    class="card-text-action"
                    disabled={!isCompared && compareLimitReached}
                    onclick={() => onToggleCompare(c)}
                  >
                    {isCompared ? "✓ Diff" : "+ Diff"}
                  </button>
                  <ShareButton
                    size="sm"
                    getText={() => formatCoreShareText(c, { basePath })}
                    label={`Share ${getCoreDisplayName(c)} (${c.hardwareDisplay}${c.build ? ` · ${c.build}` : ""})`}
                    title="Copy Discord-friendly core summary"
                  />
                </div>
              </footer>
            </article>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</div>
