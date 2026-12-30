<script lang="ts">
  import ShareButton from "./ShareButton.svelte";
  import { isCoreAddedWithinDays, RECENT_DAYS } from "../lib/filter.js";
  import {
    buildFlareDownloadCommand,
    copyToClipboard,
    formatBpw,
    formatCompactNumber,
    formatGiB,
    formatHostShortLabel,
    formatKld,
    formatMetricsSource,
    formatTokens,
    formatTps,
    getAlertHealth,
  } from "../lib/format.js";
  import { buildPublisherPageUrl } from "../lib/publishers.js";
  import { formatCoreShareText } from "../lib/share.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import {
    PRECISION_HINTS,
    PRECISION_LABELS,
    TECHNIQUE_LABELS,
  } from "../lib/vocab.js";

  interface Props {
    core: NormalizedCore;
    onSelect: (core: NormalizedCore) => void;
    compared?: boolean;
    compareDisabled?: boolean;
    onToggleCompare?: (core: NormalizedCore) => void;
    basePath?: string;
  }

  let {
    core,
    onSelect,
    compared = false,
    compareDisabled = false,
    onToggleCompare,
    basePath = "/",
  }: Props = $props();

  let copied = $state(false);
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

  let healthBadge = $derived(getHealthBadge(core.hub));
  let quantLabel = $derived(PRECISION_LABELS[core.quant.method]);
  let quantDisplay = $derived(
    core.quant.bpw !== undefined ? `${quantLabel} · ${formatBpw(core.quant.bpw)}` : quantLabel,
  );
  let tpDisplay = $derived(core.tp.map((t) => `TP${t}`).join(", "));
  let techDisplay = $derived(
    core.techniques.length > 0
      ? core.techniques.map((t) => TECHNIQUE_LABELS[t]).join(", ")
      : null,
  );
  let flareDownloadCmd = $derived(buildFlareDownloadCommand(core));
  let isRecentlyAdded = $derived(isCoreAddedWithinDays(core.added, RECENT_DAYS));
  let publisherUrl = $derived(buildPublisherPageUrl(basePath, core.publisher));

  interface MetricColumn {
    key: string;
    label: string;
    value: string;
    title: string;
  }

  let metricCols = $derived.by<MetricColumn[]>(() => {
    const m = core.metrics;
    if (!m) return [];
    const sourceLabel = formatMetricsSource(m.source);
    const out: MetricColumn[] = [];

    if (m.decode_c1_tps !== undefined) {
      out.push({
        key: "decode_c1",
        label: "Decode C1",
        value: formatTps(m.decode_c1_tps),
        title: `Decode (C1): ${formatTps(m.decode_c1_tps)} · ${sourceLabel}`,
      });
    } else if (m.decode_peak_tps !== undefined) {
      const conc =
        m.decode_peak_concurrency !== undefined ? ` C${m.decode_peak_concurrency}` : " Peak";
      out.push({
        key: "decode_peak",
        label: `Decode${conc}`,
        value: formatTps(m.decode_peak_tps),
        title: `Peak decode: ${formatTps(m.decode_peak_tps)} · ${sourceLabel}`,
      });
    }

    if (m.prefill_tps !== undefined) {
      const isEncodeCore = core.type === "embedding" || core.type === "reranker";
      const displayThroughput =
        isEncodeCore || out.length === 0
          ? formatTps(m.prefill_tps)
          : formatTps(m.prefill_tps).replace(/ t\/s$/, "");
      out.push({
        key: "prefill",
        label: isEncodeCore ? "Encode" : "Prefill",
        value: displayThroughput,
        title: `${isEncodeCore ? "Encode throughput" : "Cold prefill"}: ${formatTps(m.prefill_tps)} · ${sourceLabel}`,
      });
    }

    if (m.kld !== undefined) {
      const formatted = formatKld(m.kld);
      const isUpstream = m.kld_origin === "upstream";
      out.push({
        key: "kld",
        label: isUpstream ? "KLD (up)" : "KLD",
        value: formatted,
        title: `KL divergence: ${formatted}${isUpstream ? " (upstream quant KLD — not measured on Flare)" : ""} · ${sourceLabel}`,
      });
    }

    if (m.kv_cache_tokens !== undefined) {
      out.push({
        key: "kv",
        label: "KV Cache",
        value: formatTokens(m.kv_cache_tokens),
        title: `KV cache capacity: ${m.kv_cache_tokens.toLocaleString("en-US")} tokens · ${sourceLabel}`,
      });
    } else if (m.context_tokens !== undefined) {
      out.push({
        key: "ctx",
        label: "Context",
        value: formatTokens(m.context_tokens),
        title: `Max context: ${m.context_tokens.toLocaleString("en-US")} tokens · ${sourceLabel}`,
      });
    }

    return out;
  });

  $effect(() => {
    const _cmd = flareDownloadCmd;
    copied = false;
    return () => {
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
    };
  });

  async function handleCopy(event: MouseEvent) {
    event.stopPropagation();
    if (!flareDownloadCmd) return;
    const ok = await copyToClipboard(flareDownloadCmd);
    if (!ok) {
      copied = false;
      return;
    }
    copied = true;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
      copyTimer = undefined;
    }, 1800);
  }
</script>

<article class={["core-card", compared && "is-compared"]}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="core-card-body" onclick={() => onSelect(core)}>
    <div class="core-card-top">
      <div class="core-card-heading">
        <h3 class="core-card-title">
          <button
            type="button"
            class="core-card-title-btn"
            onclick={(e) => {
              e.stopPropagation();
              onSelect(core);
            }}
          >
            {core.isDerivative && core.variantName ? core.variantName : core.releaseName}
          </button>
        </h3>
        <div class="core-card-repo">
          <a
            class="inline-publisher-link"
            href={publisherUrl}
            onclick={(e) => e.stopPropagation()}
            title={`View all cores by ${core.publisher}`}
          >{core.publisher}</a>/{core.repo}
        </div>
        {#if core.isDerivative && core.variantName}
          <div class="core-card-base-line">Base: {core.releaseName}</div>
        {/if}
      </div>

      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="core-card-top-right" onclick={(e) => e.stopPropagation()}>
        {#if healthBadge}
          <span class={`badge ${healthBadge.className}`} title={healthBadge.title}>
            {healthBadge.label}
          </span>
        {/if}
        {#if onToggleCompare}
          <button
            type="button"
            class={["compare-toggle-btn", compared && "is-active"]}
            aria-pressed={compared}
            disabled={!compared && compareDisabled}
            title={compared
              ? "Remove from comparison"
              : compareDisabled
                ? "Comparison limit reached (max 4 cores)"
                : "Add to side-by-side diff"}
            aria-label={compared
              ? `Remove ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay}) from comparison`
              : `Compare ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay})`}
            onclick={(e) => {
              e.stopPropagation();
              onToggleCompare(core);
            }}
          >
            <span aria-hidden="true">{compared ? "✓" : "+"}</span>
            <span>Diff</span>
          </button>
        {/if}
        <ShareButton
          size="sm"
          getText={() => formatCoreShareText(core, { basePath })}
          label={`Share ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay}${core.build ? ` · ${core.build}` : ""})`}
          title="Copy Discord-friendly core summary"
        />
      </div>
    </div>

    <!-- Single primary quant tag + clean inline dot-separated metadata -->
    <div class="core-card-spec-row">
      <span
        class={["core-spec-quant", core.quant.bpw !== undefined && "is-accent"]}
        title={core.quant.details ?? PRECISION_HINTS[core.quant.method]}
      >
        {quantDisplay}
      </span>
      <span
        class="core-spec-meta"
        title={core.hardwareAliases.length > 0 ? core.hardwareAliases.join(" / ") : undefined}
      >
        {core.hardwareDisplay} · {core.architecture}
      </span>
      <span class="core-spec-sep" aria-hidden="true">·</span>
      <span class="core-spec-meta">{tpDisplay}</span>
      {#if core.hub?.staticVramBytes}
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span
          class="core-spec-meta mono"
          title={`Static resident VRAM per GPU: ${formatGiB(core.hub.staticVramBytes)}${core.hub.hasDevicePool ? " (RAM offload)" : ""}`}
        >
          {formatGiB(core.hub.staticVramBytes)}{#if core.hub.hasDevicePool} + RAM{/if}
        </span>
      {:else if core.hub?.hasDevicePool}
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span class="core-spec-meta" title="Uses host-RAM expert/KV offloading">RAM offload</span>
      {/if}
      {#if techDisplay}
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span class="core-spec-meta">{techDisplay}</span>
      {/if}
      {#if core.build}
        <span class="core-spec-sep" aria-hidden="true">·</span>
        <span class="core-spec-meta mono">{core.build}</span>
      {/if}
    </div>

    <!-- Borderless typographic metrics row -->
    {#if metricCols.length > 0}
      <dl class="core-card-metric-grid">
        {#each metricCols as metric (metric.key)}
          <div class="core-metric-col" title={metric.title}>
            <dt>{metric.label}</dt>
            <dd class="mono">{metric.value}</dd>
          </div>
        {/each}
      </dl>
    {:else}
      <p class="core-card-no-metrics">No benchmark metrics reported</p>
    {/if}
  </div>

  <!-- Clean single-line footer: muted stats left, flat text actions right -->
  <div class="core-card-footer">
    <div class="core-card-stat-group">
      <span
        class="core-card-stat"
        title={core.hub?.downloads !== undefined
          ? `${core.hub.downloads.toLocaleString("en-US")} repo downloads`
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
        {formatCompactNumber(core.hub?.downloads)}
      </span>
      <span
        class="core-card-stat"
        title={core.hub?.likes !== undefined
          ? `${core.hub.likes.toLocaleString("en-US")} repo likes`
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
        {formatCompactNumber(core.hub?.likes)}
      </span>
      <span class="core-card-stat" title={`Added ${core.added}`}>
        {#if isRecentlyAdded}
          <span class="new-dot" aria-hidden="true" title="Added within the last 7 days"></span>
        {/if}
        {core.added}
      </span>
    </div>

    <div class="core-card-actions-flat">
      {#if flareDownloadCmd}
        <button
          type="button"
          class={["card-text-action is-strong", copied && "is-copied"]}
          onclick={handleCopy}
          title={flareDownloadCmd}
          aria-label={`Copy command: ${flareDownloadCmd}`}
        >
          {copied ? "Copied!" : "Copy pull"}
        </button>
      {/if}
      <button
        type="button"
        class="card-text-action"
        onclick={(e) => {
          e.stopPropagation();
          onSelect(core);
        }}
      >
        Details
      </button>
      <a
        class="card-text-action is-link"
        href={core.url}
        target="_blank"
        rel="noopener noreferrer"
        onclick={(e) => e.stopPropagation()}
      >
        {formatHostShortLabel(core.host)} <span aria-hidden="true">↗</span>
      </a>
    </div>
  </div>
</article>
