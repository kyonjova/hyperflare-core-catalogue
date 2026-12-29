<script lang="ts">
  import {
    buildFlareDownloadCommand,
    copyToClipboard,
    formatBpw,
    formatCompactNumber,
    formatHostShortLabel,
    formatKld,
    formatMetricsSource,
    formatTps,
    getAlertHealth,
  } from "../lib/format.js";
  import { buildPublisherPageUrl } from "../lib/publishers.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import { PRECISION_LABELS, TECHNIQUE_LABELS } from "../lib/vocab.js";

  interface Props {
    cores: readonly NormalizedCore[];
    onSelect: (core: NormalizedCore) => void;
    comparedIds?: ReadonlySet<string>;
    compareLimitReached?: boolean;
    onToggleCompare?: (core: NormalizedCore) => void;
    basePath?: string;
  }

  let {
    cores,
    onSelect,
    comparedIds,
    compareLimitReached = false,
    onToggleCompare,
    basePath = "/",
  }: Props = $props();

  let copiedId = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  function getHealthBadge(
    hub: HubRepoMetadata | undefined,
  ): { label: string; className: string; title: string } | null {
    const status = getAlertHealth(hub);
    if (!status || !hub) return null;
    switch (status) {
      case "missing":
        return {
          label: "Missing",
          className: "badge-health-missing",
          title: `Repository or branch returned 404 (checked ${hub.checkedAt})`,
        };
      case "restricted":
        return {
          label: "Restricted",
          className: "badge-health-restricted",
          title: `Repository is gated or restricted (checked ${hub.checkedAt})`,
        };
      case "error":
        return {
          label: "Unreachable",
          className: "badge-health-error",
          title: `Link check failed ${hub.errorCount} consecutive times (checked ${hub.checkedAt})`,
        };
    }
  }

  let hasDecodeC1 = $derived(cores.some((c) => c.metrics?.decode_c1_tps !== undefined));
  let hasPrefillCol = $derived(
    !hasDecodeC1 && cores.some((c) => c.metrics?.prefill_tps !== undefined),
  );
  let prefillColLabel = $derived(
    cores.length > 0 && cores.every((c) => c.type === "embedding" || c.type === "reranker")
      ? "Encode"
      : "Prefill",
  );
  let hasKld = $derived(cores.some((c) => c.metrics?.kld !== undefined));

  const tableScale = $derived.by(() => {
    let maxDecode = 0;
    let maxPrefill = 0;
    let minKld = Infinity;
    let maxKld = 0;
    let maxDownloads = 0;
    for (const c of cores) {
      const dec = c.metrics?.decode_c1_tps;
      if (dec !== undefined && dec > maxDecode) maxDecode = dec;
      const pf = c.metrics?.prefill_tps;
      if (pf !== undefined && pf > maxPrefill) maxPrefill = pf;
      const kld = c.metrics?.kld;
      if (kld !== undefined) {
        if (kld < minKld) minKld = kld;
        if (kld > maxKld) maxKld = kld;
      }
      const dl = c.hub?.downloads;
      if (dl !== undefined && dl > maxDownloads) maxDownloads = dl;
    }
    return { maxDecode, maxPrefill, minKld, maxKld, maxDownloads };
  });

  function kldBarWidth(kld: number): number {
    const { minKld, maxKld } = tableScale;
    if (!Number.isFinite(minKld) || maxKld <= minKld) return 100;
    return Math.round((0.15 + 0.85 * ((maxKld - kld) / (maxKld - minKld))) * 100);
  }

  let rows = $derived(
    cores.map((core) => ({
      core,
      healthBadge: getHealthBadge(core.hub),
      flareDownloadCmd: buildFlareDownloadCommand(core),
      metricsSourceLabel: formatMetricsSource(core.metrics?.source),
    })),
  );

  $effect(() => {
    return () => {
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
    };
  });

  async function handleCopy(event: MouseEvent, coreId: string, command: string) {
    event.stopPropagation();
    const ok = await copyToClipboard(command);
    if (!ok) {
      copiedId = null;
      return;
    }
    copiedId = coreId;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copiedId = null;
      copyTimer = undefined;
    }, 1800);
  }
</script>

<div class="table-wrap">
  <table class="core-table">
    <thead>
      <tr>
        {#if onToggleCompare}
          <th scope="col" class="table-compare-col">Diff</th>
        {/if}
        <th scope="col">Model / Variant</th>
        <th scope="col">Repository</th>
        <th scope="col">Hardware</th>
        <th scope="col">TP</th>
        <th scope="col">Quant / BPW</th>
        <th scope="col">Techniques</th>
        {#if hasDecodeC1}
          <th scope="col" class="table-num">Decode (C1)</th>
        {:else if hasPrefillCol}
          <th scope="col" class="table-num">{prefillColLabel}</th>
        {/if}
        {#if hasKld}
          <th scope="col" class="table-num" title="KL Divergence vs reference (lower is better)">
            KLD ↓
          </th>
        {/if}
        <th scope="col" class="table-num">Downloads</th>
        <th scope="col" class="table-num">Likes</th>
        <th scope="col" class="table-num">Added</th>
        <th scope="col">Actions</th>
      </tr>
    </thead>
    <tbody>
      {#each rows as { core, healthBadge, flareDownloadCmd, metricsSourceLabel } (core.id)}
        {@const isCompared = comparedIds?.has(core.id) ?? false}
        <tr class={isCompared ? "is-compared" : undefined} onclick={() => onSelect(core)}>
          {#if onToggleCompare}
            <td class="table-compare-col" onclick={(e) => e.stopPropagation()}>
              <button
                type="button"
                class={["compare-toggle-btn compare-toggle-icon", isCompared && "is-active"]}
                aria-pressed={isCompared}
                disabled={!isCompared && compareLimitReached}
                title={isCompared
                  ? "Remove from comparison"
                  : compareLimitReached
                    ? "Comparison limit reached (max 4 cores)"
                    : "Add to side-by-side diff"}
                aria-label={isCompared
                  ? `Remove ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay}) from comparison`
                  : `Compare ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay})`}
                onclick={(e) => {
                  e.stopPropagation();
                  onToggleCompare(core);
                }}
              >
                {isCompared ? "✓" : "+"}
              </button>
            </td>
          {/if}
          <td>
            <div class="table-model-cell">
              <span class="table-model-name">
                {core.isDerivative && core.variantName ? core.variantName : core.releaseName}
              </span>
              {#if (core.isDerivative && core.variantName) || core.build || healthBadge}
                <div class="table-badge-row">
                  {#if core.isDerivative && core.variantName}
                    <span class="badge badge-derivative">Base: {core.releaseName}</span>
                  {/if}
                  {#if core.build}
                    <span class="badge">{core.build}</span>
                  {/if}
                  {#if healthBadge}
                    <span class={`badge ${healthBadge.className}`} title={healthBadge.title}>
                      {healthBadge.label}
                    </span>
                  {/if}
                </div>
              {/if}
            </div>
          </td>
          <td>
            <div class="table-repo-cell" title={core.repoFullName}>
              <a
                class="inline-publisher-link"
                href={buildPublisherPageUrl(basePath, core.publisher)}
                onclick={(e) => e.stopPropagation()}
                title={`View all cores by ${core.publisher}`}
              >{core.publisher}</a>/{core.repo}
            </div>
          </td>
          <td>
            <span
              class="badge badge-hardware"
              title={core.hardwareAliases.length > 0 ? core.hardwareAliases.join(" / ") : undefined}
            >
              {core.hardwareDisplay} · {core.architecture}
            </span>
          </td>
          <td>
            <div class="table-badge-row">
              {#each core.tp as tpSize (tpSize)}
                <span class="badge badge-tp">TP{tpSize}</span>
              {/each}
            </div>
          </td>
          <td>
            <div class="table-badge-row">
              <span class="badge badge-quant">{PRECISION_LABELS[core.quant.method]}</span>
              {#if core.quant.bpw !== undefined}
                <span class="badge badge-bpw" title={`${core.quant.bpw} bpw`}>
                  {formatBpw(core.quant.bpw)}
                </span>
              {/if}
            </div>
          </td>
          <td>
            {#if core.techniques.length > 0}
              <div class="table-badge-row">
                {#each core.techniques as tech (tech)}
                  <span class="badge badge-technique">{TECHNIQUE_LABELS[tech]}</span>
                {/each}
              </div>
            {:else}
              <span class="mono">—</span>
            {/if}
          </td>
          {#if hasDecodeC1}
            <td
              class="table-num"
              title={core.metrics?.decode_c1_tps !== undefined
                ? `Decode (C1): ${formatTps(core.metrics.decode_c1_tps)} · ${metricsSourceLabel}`
                : "Not reported"}
            >
              {#if core.metrics?.decode_c1_tps !== undefined}
                <div class="metric-bar-cell">
                  <span>{formatTps(core.metrics.decode_c1_tps)}</span>
                  {#if tableScale.maxDecode > 0}
                    <span class="metric-bar-track" aria-hidden="true">
                      <span
                        class={[
                          "metric-bar-fill",
                          core.metrics.decode_c1_tps === tableScale.maxDecode && "is-best",
                        ]}
                        style={`width: ${Math.max(8, Math.round((core.metrics.decode_c1_tps / tableScale.maxDecode) * 100))}%`}
                      ></span>
                    </span>
                  {/if}
                </div>
              {:else}
                —
              {/if}
            </td>
          {:else if hasPrefillCol}
            <td
              class="table-num"
              title={core.metrics?.prefill_tps !== undefined
                ? `${core.type === "embedding" || core.type === "reranker" ? "Encode throughput" : "Cold prefill"}: ${formatTps(core.metrics.prefill_tps)} · ${metricsSourceLabel}`
                : "Not reported"}
            >
              {#if core.metrics?.prefill_tps !== undefined}
                <div class="metric-bar-cell">
                  <span>{formatTps(core.metrics.prefill_tps)}</span>
                  {#if tableScale.maxPrefill > 0}
                    <span class="metric-bar-track" aria-hidden="true">
                      <span
                        class={[
                          "metric-bar-fill",
                          core.metrics.prefill_tps === tableScale.maxPrefill && "is-best",
                        ]}
                        style={`width: ${Math.max(8, Math.round((core.metrics.prefill_tps / tableScale.maxPrefill) * 100))}%`}
                      ></span>
                    </span>
                  {/if}
                </div>
              {:else}
                —
              {/if}
            </td>
          {/if}
          {#if hasKld}
            <td
              class="table-num"
              title={core.metrics?.kld !== undefined
                ? `KLD: ${formatKld(core.metrics.kld)}${core.metrics.kld_origin === "upstream" ? " (upstream quant KLD)" : ""} · ${metricsSourceLabel}`
                : "Not reported"}
            >
              {#if core.metrics?.kld !== undefined}
                <div class="metric-bar-cell">
                  <span>
                    {formatKld(core.metrics.kld)}{#if core.metrics.kld_origin === "upstream"}
                      <span class="kld-origin-tag" title="Upstream checkpoint KLD">up</span>
                    {/if}
                  </span>
                  <span class="metric-bar-track" aria-hidden="true">
                    <span
                      class={[
                        "metric-bar-fill",
                        core.metrics.kld === tableScale.minKld && "is-best",
                      ]}
                      style={`width: ${kldBarWidth(core.metrics.kld)}%`}
                    ></span>
                  </span>
                </div>
              {:else}
                —
              {/if}
            </td>
          {:else if hasPrefillCol}
            <td
              class="table-num"
              title={core.metrics?.prefill_tps !== undefined
                ? `${core.type === "embedding" || core.type === "reranker" ? "Encode throughput" : "Cold prefill"}: ${formatTps(core.metrics.prefill_tps)} · ${metricsSourceLabel}`
                : "Not reported"}
            >
              {#if core.metrics?.prefill_tps !== undefined}
                <div class="metric-bar-cell">
                  <span>{formatTps(core.metrics.prefill_tps)}</span>
                  {#if tableScale.maxPrefill > 0}
                    <span class="metric-bar-track" aria-hidden="true">
                      <span
                        class={[
                          "metric-bar-fill",
                          core.metrics.prefill_tps === tableScale.maxPrefill && "is-best",
                        ]}
                        style={`width: ${Math.max(8, Math.round((core.metrics.prefill_tps / tableScale.maxPrefill) * 100))}%`}
                      ></span>
                    </span>
                  {/if}
                </div>
              {:else}
                —
              {/if}
            </td>
          {/if}
          <td
            class="table-num"
            title={core.hub?.downloads !== undefined
              ? `${core.hub.downloads.toLocaleString("en-US")} repo downloads`
              : "Downloads unavailable"}
          >
            {#if core.hub?.downloads !== undefined}
              <div class="metric-bar-cell">
                <span>{formatCompactNumber(core.hub.downloads)}</span>
                {#if tableScale.maxDownloads > 0 && core.hub.downloads > 0}
                  <span class="metric-bar-track" aria-hidden="true">
                    <span
                      class="metric-bar-fill is-subtle"
                      style={`width: ${Math.max(8, Math.round((core.hub.downloads / tableScale.maxDownloads) * 100))}%`}
                    ></span>
                  </span>
                {/if}
              </div>
            {:else}
              —
            {/if}
          </td>
          <td
            class="table-num"
            title={core.hub?.likes !== undefined
              ? `${core.hub.likes.toLocaleString("en-US")} repo likes`
              : "Likes unavailable"}
          >
            {formatCompactNumber(core.hub?.likes)}
          </td>
          <td class="table-num">{core.added}</td>
          <td>
            <div class="table-actions">
              <button
                type="button"
                class="btn btn-sm btn-ghost"
                onclick={(e) => {
                  e.stopPropagation();
                  onSelect(core);
                }}
              >
                Details
              </button>
              {#if flareDownloadCmd}
                <button
                  type="button"
                  class={copiedId === core.id ? "btn btn-sm btn-copied" : "btn btn-sm"}
                  onclick={(e) => handleCopy(e, core.id, flareDownloadCmd)}
                  title={flareDownloadCmd}
                  aria-label={`Copy command: ${flareDownloadCmd}`}
                >
                  {copiedId === core.id ? "Copied!" : "Copy cmd"}
                </button>
              {/if}
              <a
                class="btn btn-sm btn-primary"
                href={core.url}
                target="_blank"
                rel="noopener noreferrer"
                onclick={(e) => e.stopPropagation()}
              >
                Open on {formatHostShortLabel(core.host)} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
