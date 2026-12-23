<script lang="ts">
  import { formatCompactNumber } from "../lib/format.js";
  import type { NormalizedCore } from "../lib/types.js";
  import {
    HARDWARE_LIST,
    PRECISION_LABELS,
    RELEASE_TYPE_LABELS,
    type PrecisionMethod,
    type ReleaseType,
  } from "../lib/vocab.js";

  interface Props {
    releaseId: string;
    releaseName: string;
    company: string;
    family: string;
    type: ReleaseType;
    cores: readonly NormalizedCore[];
    totalDownloads?: number;
    totalLikes?: number;
    onSelectRelease: (releaseId: string) => void;
  }

  let {
    releaseId,
    releaseName,
    company,
    family,
    type,
    cores,
    totalDownloads,
    totalLikes,
    onSelectRelease,
  }: Props = $props();

  const derivativeNames = $derived.by(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const core of cores) {
      if (core.isDerivative && core.variantName && !seen.has(core.variantName)) {
        seen.add(core.variantName);
        out.push(core.variantName);
      }
    }
    return out;
  });

  const derivativeSummary = $derived.by(() => {
    if (derivativeNames.length === 0) return null;
    if (derivativeNames.length <= 2) {
      return `incl. ${derivativeNames.join(", ")}`;
    }
    return `incl. ${derivativeNames.slice(0, 2).join(", ")} +${derivativeNames.length - 2} more`;
  });

  const hardwareItems = $derived.by(() => {
    const present = new Set(cores.map((c) => c.hardware));
    return HARDWARE_LIST.filter((hw) => present.has(hw.id));
  });

  const tpSummary = $derived.by(() => {
    const unique = new Set<number>();
    for (const core of cores) {
      for (const tp of core.tp) unique.add(tp);
    }
    if (unique.size === 0) return null;
    const sorted = Array.from(unique).sort((a, b) => a - b);
    const min = sorted[0]!;
    const max = sorted[sorted.length - 1]!;
    return {
      label: min === max ? `TP${min}` : `TP${min}–${max}`,
      title: sorted.map((t) => `TP${t}`).join(", "),
    };
  });

  const quantMethods = $derived.by(() => {
    const seen = new Set<PrecisionMethod>();
    const out: PrecisionMethod[] = [];
    for (const core of cores) {
      if (!seen.has(core.quant.method)) {
        seen.add(core.quant.method);
        out.push(core.quant.method);
      }
    }
    return out;
  });

  const quantSummary = $derived(
    quantMethods.map((m) => PRECISION_LABELS[m]).join(", "),
  );

  const hardwareSummary = $derived(
    hardwareItems.map((hw) => hw.display).join(", "),
  );

  const hubStats = $derived.by(() => {
    const seenRepos = new Set<string>();
    let sumDownloads = 0;
    let hasDownloads = false;
    let sumLikes = 0;
    let hasLikes = false;

    for (const core of cores) {
      if (seenRepos.has(core.repoKey)) continue;
      seenRepos.add(core.repoKey);
      if (core.hub?.downloads !== undefined) {
        sumDownloads += core.hub.downloads;
        hasDownloads = true;
      }
      if (core.hub?.likes !== undefined) {
        sumLikes += core.hub.likes;
        hasLikes = true;
      }
    }

    return {
      downloads: totalDownloads ?? (hasDownloads ? sumDownloads : undefined),
      likes: totalLikes ?? (hasLikes ? sumLikes : undefined),
      repoCount: seenRepos.size,
    };
  });

  const latestAdded = $derived.by(() => {
    let latest = "";
    for (const core of cores) {
      if (core.added > latest) latest = core.added;
    }
    return latest || "—";
  });

  const coreCountLabel = $derived(`${cores.length} ${cores.length === 1 ? "core" : "cores"}`);
</script>

<article class="model-card">
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="model-card-body" onclick={() => onSelectRelease(releaseId)}>
    <div class="model-card-top">
      <div class="model-card-heading">
        <h3 class="model-card-title">
          <button
            type="button"
            class="core-card-title-btn"
            onclick={(e) => {
              e.stopPropagation();
              onSelectRelease(releaseId);
            }}
          >
            {releaseName}
          </button>
        </h3>
        <div class="model-card-subtitle">
          <span>{company} · {family}</span>
          {#if derivativeSummary}
            <span class="model-card-derivatives" title={derivativeNames.join(", ")}>
              {derivativeSummary}
            </span>
          {/if}
        </div>
      </div>
      <div class="model-card-top-meta">
        <span class="model-card-type-text">{RELEASE_TYPE_LABELS[type]}</span>
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span class="model-card-count-text">{coreCountLabel}</span>
      </div>
    </div>

    <div class="core-card-spec-row">
      {#if quantSummary}
        <span class="core-spec-quant">{quantSummary}</span>
      {/if}
      {#if hardwareSummary}
        <span class="core-spec-meta">{hardwareSummary}</span>
      {/if}
      {#if tpSummary}
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span class="core-spec-meta" title={`Supported TP: ${tpSummary.title}`}>
          {tpSummary.label}
        </span>
      {/if}
    </div>
  </div>

  <div class="core-card-footer">
    <div class="core-card-stat-group">
      <span
        class="core-card-stat"
        title={hubStats.downloads !== undefined
          ? `${hubStats.downloads.toLocaleString("en-US")} total Hub downloads across ${hubStats.repoCount} ${hubStats.repoCount === 1 ? "repo" : "repos"}`
          : "Downloads unavailable"}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M8 2.5v7.5m0 0-3-3m3 3 3-3M2.5 13h11" />
        </svg>
        {formatCompactNumber(hubStats.downloads)}
      </span>
      <span
        class="core-card-stat"
        title={hubStats.likes !== undefined
          ? `${hubStats.likes.toLocaleString("en-US")} total Hub likes across ${hubStats.repoCount} ${hubStats.repoCount === 1 ? "repo" : "repos"}`
          : "Likes unavailable"}
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path
            d="M8 13.4s-4.8-3.1-5.6-6A3.2 3.2 0 0 1 8 4.4a3.2 3.2 0 0 1 5.6 3c-.8 2.9-5.6 6-5.6 6Z"
          />
        </svg>
        {formatCompactNumber(hubStats.likes)}
      </span>
      <span class="core-card-stat" title={`Most recently added core: ${latestAdded}`}>
        {latestAdded}
      </span>
    </div>

    <button
      type="button"
      class="card-text-action is-link"
      aria-label={`View ${coreCountLabel} for ${releaseName}`}
      onclick={() => onSelectRelease(releaseId)}
    >
      View {coreCountLabel} <span aria-hidden="true">→</span>
    </button>
  </div>
</article>
