<script lang="ts">
  import ShareButton from "./ShareButton.svelte";
  import { CAPABILITY_LABELS, getCoreCapabilities } from "../lib/filter.js";
  import {
    buildFlareDownloadCommand,
    buildFlareRunCommand,
    copyToClipboard,
    formatGiB,
    formatHostLabel,
    formatKld,
    formatLicenseLabel,
    formatMetricsSource,
    formatTimestamp,
    formatTokens,
    formatTps,
    lockBodyScroll,
  } from "../lib/format.js";
  import { buildPublisherPageUrl } from "../lib/publishers.js";
  import { formatCoreShareText } from "../lib/share.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import {
    COMPONENT_SCOPE_LABELS,
    KLD_ORIGIN_LABELS,
    METRIC_HINTS,
    PRECISION_HINTS,
    PRECISION_LABELS,
    RELEASE_TYPE_LABELS,
    TECHNIQUE_HINTS,
    TECHNIQUE_LABELS,
  } from "../lib/vocab.js";

  interface Props {
    core: NormalizedCore | null;
    onClose: () => void;
    compared?: boolean;
    compareDisabled?: boolean;
    onToggleCompare?: (core: NormalizedCore) => void;
    basePath?: string;
    showReleasePageLink?: boolean;
  }

  let {
    core,
    onClose,
    compared = false,
    compareDisabled = false,
    onToggleCompare,
    basePath = "/",
    showReleasePageLink = true,
  }: Props = $props();

  const normalizedBase = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);
  const updateMetricsUrl = $derived(
    core
      ? `${normalizedBase}submit/?mode=update_metrics&release=${encodeURIComponent(core.releaseId)}&core=${encodeURIComponent(core.id)}`
      : `${normalizedBase}submit/`,
  );
  const releasePageUrl = $derived(
    core ? `${normalizedBase}models/${encodeURIComponent(core.releaseId)}/` : normalizedBase,
  );

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let copiedCmd = $state(false);
  let cmdCopyTimer: ReturnType<typeof setTimeout> | undefined;
  let cmdTab = $state<"download" | "run">("download");
  let selectedDeployment = $state<string>("");
  let runPort = $state<number | null>(8000);
  let exposeLan = $state(false);
  let runConcurrencyText = $state("");
  let closeButton = $state<HTMLButtonElement | undefined>(undefined);

  function formatExactNumber(value: number | undefined): string {
    if (value === undefined) return "—";
    return value.toLocaleString("en-US");
  }

  function formatModelUrlLabel(url: string): string {
    return url
      .replace(/^https?:\/\/huggingface\.co\//, "")
      .replace(/^https?:\/\/(?:www\.)?modelscope\.cn\/models\//, "")
      .replace(/\/$/, "");
  }

  function getHealthDisplay(hub: HubRepoMetadata): { label: string; className: string } {
    switch (hub.health) {
      case "ok":
        return { label: "Available", className: "badge-health-ok" };
      case "missing":
        return { label: "Missing (404)", className: "badge-health-missing" };
      case "restricted":
        return { label: "Restricted / Gated", className: "badge-health-restricted" };
      case "error":
        return {
          label:
            hub.errorCount >= 2
              ? `Unreachable (${hub.errorCount} failed checks)`
              : "Check error (transient)",
          className: "badge-health-error",
        };
    }
  }

  let healthDisplay = $derived(core?.hub ? getHealthDisplay(core.hub) : null);
  let flareDownloadCmd = $derived(core ? buildFlareDownloadCommand(core) : null);
  let availableDeployments = $derived(core?.hub?.deployments ?? []);
  let activeDeploymentMeta = $derived(
    availableDeployments.find((d) => d.id === selectedDeployment) ?? availableDeployments[0] ?? null,
  );
  let parsedRunPort = $derived.by<number | undefined>(() => {
    if (runPort === null || runPort === 8000) return undefined;
    const n = Number(runPort);
    return Number.isSafeInteger(n) && n >= 1 && n <= 65535 ? n : undefined;
  });
  let parsedRunConcurrency = $derived.by<number | undefined>(() => {
    const trimmed = runConcurrencyText.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isSafeInteger(n) && n >= 1 && n <= 256 ? n : undefined;
  });
  let flareRunCmd = $derived(
    core
      ? buildFlareRunCommand(core, {
          ...(selectedDeployment ? { deployment: selectedDeployment } : {}),
          ...(exposeLan ? { host: "0.0.0.0" } : {}),
          ...(parsedRunPort !== undefined ? { port: parsedRunPort } : {}),
          ...(parsedRunConcurrency !== undefined ? { maxConcurrency: parsedRunConcurrency } : {}),
        })
      : null,
  );
  let activeQuickCmd = $derived(cmdTab === "run" ? flareRunCmd : flareDownloadCmd);
  let publisherPageUrl = $derived(
    core ? buildPublisherPageUrl(normalizedBase, core.publisher) : normalizedBase,
  );
  let hasMetrics = $derived(Boolean(core?.metrics));

  $effect(() => {
    const activeCore = core;
    copied = false;
    copiedCmd = false;
    cmdTab = "download";
    selectedDeployment = activeCore?.hub?.deployments?.[0]?.id ?? "";
    runPort = 8000;
    exposeLan = false;
    runConcurrencyText = "";
    if (copyTimer !== undefined) {
      clearTimeout(copyTimer);
      copyTimer = undefined;
    }
    if (cmdCopyTimer !== undefined) {
      clearTimeout(cmdCopyTimer);
      cmdCopyTimer = undefined;
    }

    if (!activeCore || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const unlockScroll = lockBodyScroll();

    queueMicrotask(() => {
      closeButton?.focus();
    });

    function onKeydown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    }

    window.addEventListener("keydown", onKeydown);

    return () => {
      window.removeEventListener("keydown", onKeydown);
      unlockScroll();
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
      if (cmdCopyTimer !== undefined) {
        clearTimeout(cmdCopyTimer);
        cmdCopyTimer = undefined;
      }
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  });

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  async function handleCopy() {
    if (!core) return;
    const ok = await copyToClipboard(core.repoFullName);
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

  async function handleCopyCmd() {
    if (!activeQuickCmd) return;
    const ok = await copyToClipboard(activeQuickCmd);
    if (!ok) {
      copiedCmd = false;
      return;
    }
    copiedCmd = true;
    if (cmdCopyTimer !== undefined) clearTimeout(cmdCopyTimer);
    cmdCopyTimer = setTimeout(() => {
      copiedCmd = false;
      cmdCopyTimer = undefined;
    }, 1800);
  }
</script>

{#if core}
  <div class="drawer-backdrop" role="presentation" onclick={handleBackdropClick}>
    <div
      class="detail-drawer"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-drawer-title"
    >
      <header class="drawer-header">
        <div class="drawer-title-group">
          <h2 id="detail-drawer-title" class="drawer-title">
            {core.isDerivative && core.variantName ? core.variantName : core.releaseName}
          </h2>
          <div class="core-card-badges">
            <span class="badge badge-type">{RELEASE_TYPE_LABELS[core.type]}</span>
            {#if core.isDerivative && core.variantName}
              <span class="badge badge-derivative">Base: {core.releaseName}</span>
            {/if}
            {#if core.build}
              <span class="badge">{core.build}</span>
            {/if}
            {#each getCoreCapabilities(core) as cap (cap)}
              <span class="badge badge-technique">{CAPABILITY_LABELS[cap]}</span>
            {/each}
          </div>
          <div class="drawer-subtitle">
            {core.repoFullName}{#if core.explicitRefPath} · {core.explicitRefPath}{/if}
          </div>
        </div>
        <div class="drawer-header-actions">
          <ShareButton
            getText={() => formatCoreShareText(core, { basePath })}
            label={`Share ${core.isDerivative && core.variantName ? core.variantName : core.releaseName} (${core.hardwareDisplay}${core.build ? ` · ${core.build}` : ""})`}
            title="Copy Discord-friendly core summary"
          />
          <button
            bind:this={closeButton}
            type="button"
            class="drawer-close"
            onclick={onClose}
            aria-label="Close core details"
          >
            ×
          </button>
        </div>
      </header>

      <div class="drawer-body">
        {#if flareDownloadCmd}
          <section class="drawer-section">
            <div class="drawer-section-header">
              <h3 class="drawer-section-title">Quick Commands</h3>
              <div class="drawer-cmd-tabs" role="group" aria-label="Flare CLI command mode">
                <button
                  type="button"
                  class={["drawer-cmd-tab", cmdTab === "download" && "is-active"]}
                  aria-pressed={cmdTab === "download"}
                  onclick={() => {
                    cmdTab = "download";
                    copiedCmd = false;
                  }}
                >
                  flare download
                </button>
                <button
                  type="button"
                  class={["drawer-cmd-tab", cmdTab === "run" && "is-active"]}
                  aria-pressed={cmdTab === "run"}
                  onclick={() => {
                    cmdTab = "run";
                    copiedCmd = false;
                  }}
                >
                  flare run
                </button>
              </div>
            </div>

            {#if cmdTab === "run"}
              <div class="drawer-run-builder">
                {#if availableDeployments.length > 0}
                  <div class="drawer-run-row">
                    <span class="drawer-kv-label">Deployment</span>
                    <div class="tp-pills" role="group" aria-label="Manifest deployments">
                      {#each availableDeployments as dep (dep.id)}
                        <button
                          type="button"
                          class={["tp-pill", selectedDeployment === dep.id && "is-active"]}
                          aria-pressed={selectedDeployment === dep.id}
                          onclick={() => {
                            selectedDeployment = dep.id;
                            if (dep.maxActive && Number(runConcurrencyText) > dep.maxActive) {
                              runConcurrencyText = "";
                            }
                            copiedCmd = false;
                          }}
                        >
                          <span class="mono">{dep.id}</span>
                          {#if dep.staticVramBytes}
                            <span class="tp-pill-count">{formatGiB(dep.staticVramBytes)}</span>
                          {:else if dep.hasDevicePool}
                            <span class="tp-pill-count">pool</span>
                          {/if}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}

                <div class="drawer-run-options">
                  <label class="drawer-run-field">
                    <span>Port</span>
                    <input
                      type="number"
                      min="1"
                      max="65535"
                      class="toolbar-select mono drawer-port-input"
                      bind:value={runPort}
                      oninput={() => (copiedCmd = false)}
                    />
                  </label>

                  <label class="drawer-run-field">
                    <span>Concurrency</span>
                    <select
                      class="toolbar-select mono"
                      bind:value={runConcurrencyText}
                      onchange={() => (copiedCmd = false)}
                    >
                      <option value="">Default{activeDeploymentMeta?.maxActive ? ` (max ${activeDeploymentMeta.maxActive})` : ""}</option>
                      {#each [1, 2, 4, 8, 16, 32, 64] as c (c)}
                        {#if !activeDeploymentMeta?.maxActive || c <= activeDeploymentMeta.maxActive}
                          <option value={String(c)}>C={c}</option>
                        {/if}
                      {/each}
                    </select>
                  </label>

                  <label class="pareto-mini-check">
                    <input
                      type="checkbox"
                      class="filter-checkbox"
                      bind:checked={exposeLan}
                      onchange={() => (copiedCmd = false)}
                    />
                    <span>Expose LAN (0.0.0.0)</span>
                  </label>
                </div>
              </div>
            {/if}

            {#if activeQuickCmd}
              <div class="drawer-command-box">
                <pre class="drawer-command-code"><span class="drawer-command-prompt" aria-hidden="true">$</span> <code>{activeQuickCmd}</code></pre>
                <button
                  type="button"
                  class={copiedCmd ? "btn btn-sm btn-copied drawer-command-copy" : "btn btn-sm drawer-command-copy"}
                  onclick={handleCopyCmd}
                  aria-label={`Copy command: ${activeQuickCmd}`}
                >
                  {copiedCmd ? "Copied!" : "Copy"}
                </button>
              </div>
            {/if}

            {#if cmdTab === "run"}
              <div class="drawer-footnote">
                Synthesized safely from validated repository &amp; manifest metadata. Check the
                {formatHostLabel(core.host)} model card for optional model-specific runtime flags
                (such as Engram disk cache or Jetson memory limits).
              </div>
            {/if}
          </section>
        {/if}

        <section class="drawer-section">
          <h3 class="drawer-section-title">Hardware &amp; Deployment</h3>
          <div class="drawer-kv-grid">
            <div class="drawer-kv">
              <span class="drawer-kv-label">Hardware</span>
              <div class="drawer-kv-value">
                <span class="badge badge-hardware">
                  {core.hardwareDisplay} · {core.architecture}
                </span>
              </div>
              {#if core.hardwareAliases.length > 0}
                <span class="drawer-footnote">{core.hardwareAliases.join(" / ")}</span>
              {/if}
            </div>

            <div class="drawer-kv">
              <span class="drawer-kv-label">Tensor Parallelism (TP)</span>
              <div class="drawer-kv-value">
                <div class="table-badge-row">
                  {#each core.tp as tpSize (tpSize)}
                    <span class="badge badge-tp">TP{tpSize}</span>
                  {/each}
                </div>
              </div>
            </div>

            <div class="drawer-kv">
              <span class="drawer-kv-label">Company &amp; Family</span>
              <span class="drawer-kv-value">{core.company} · {core.family}</span>
            </div>

            <div class="drawer-kv">
              <span class="drawer-kv-label">Publisher</span>
              <span class="drawer-kv-value mono">
                <a href={publisherPageUrl}>{core.publisher} <span aria-hidden="true">→</span></a>
              </span>
            </div>

            {#if core.build}
              <div class="drawer-kv">
                <span class="drawer-kv-label">Build</span>
                <span class="drawer-kv-value mono">{core.build}</span>
              </div>
            {/if}

            {#if core.hub?.staticVramBytes !== undefined}
              <div class="drawer-kv" title={METRIC_HINTS.static_vram}>
                <span class="drawer-kv-label">Static VRAM / GPU</span>
                <span class="drawer-kv-value mono">
                  {formatGiB(core.hub.staticVramBytes)}{#if core.hub.hasDevicePool} · RAM offload{/if}
                </span>
              </div>
            {:else if core.hub?.hasDevicePool}
              <div class="drawer-kv">
                <span class="drawer-kv-label">Memory Mode</span>
                <span class="drawer-kv-value">Host RAM Offload</span>
              </div>
            {/if}

            {#if core.hub?.packageBytes !== undefined}
              <div class="drawer-kv" title={METRIC_HINTS.package_size}>
                <span class="drawer-kv-label">Package Disk Size</span>
                <span class="drawer-kv-value mono">{formatGiB(core.hub.packageBytes)}</span>
              </div>
            {/if}

            {#if core.hub?.license}
              <div class="drawer-kv">
                <span class="drawer-kv-label">License</span>
                <span class="drawer-kv-value">{formatLicenseLabel(core.hub.license)}</span>
              </div>
            {/if}

            <div class="drawer-kv">
              <span class="drawer-kv-label">Added to Catalogue</span>
              <span class="drawer-kv-value mono">{core.added}</span>
            </div>
          </div>
        </section>

        <section class="drawer-section">
          <h3 class="drawer-section-title">Quantization &amp; Techniques</h3>
          <div class="drawer-kv-grid">
            <div class="drawer-kv">
              <span class="drawer-kv-label">Primary Method</span>
              <div class="drawer-kv-value">
                <span class="badge badge-quant" title={PRECISION_HINTS[core.quant.method]}>
                  {PRECISION_LABELS[core.quant.method]}
                </span>
              </div>
              <span class="drawer-footnote">{PRECISION_HINTS[core.quant.method]}</span>
            </div>

            <div class="drawer-kv" title={METRIC_HINTS.bpw}>
              <span class="drawer-kv-label">Bits per Weight (BPW)</span>
              <span class="drawer-kv-value mono">
                {#if core.quant.bpw !== undefined}
                  {core.quant.bpw} bpw
                {:else}
                  Not listed
                {/if}
              </span>
            </div>
          </div>

          {#if core.techniques.length > 0}
            <div class="drawer-kv">
              <span class="drawer-kv-label">Techniques</span>
              <div class="drawer-kv-value">
                <div class="table-badge-row">
                  {#each core.techniques as tech (tech)}
                    <span class="badge badge-technique" title={TECHNIQUE_HINTS[tech]}>
                      {TECHNIQUE_LABELS[tech]}
                    </span>
                  {/each}
                </div>
              </div>
            </div>
          {/if}

          {#if core.quant.details}
            <p class="drawer-notes">{core.quant.details}</p>
          {/if}

          {#if core.quant.components && core.quant.components.length > 0}
            <table class="drawer-components-table">
              <thead>
                <tr>
                  <th scope="col">Component</th>
                  <th scope="col">Precision</th>
                  <th scope="col">BPW</th>
                </tr>
              </thead>
              <tbody>
                {#each core.quant.components as comp, idx (`${comp.scope}-${comp.method}-${idx}`)}
                  <tr>
                    <td>{COMPONENT_SCOPE_LABELS[comp.scope]}</td>
                    <td>
                      <span class="badge badge-quant">{PRECISION_LABELS[comp.method]}</span>
                    </td>
                    <td class="mono">{comp.bpw !== undefined ? `${comp.bpw} bpw` : "—"}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </section>

        {#if hasMetrics && core.metrics}
          <section class="drawer-section">
            <div class="drawer-section-header">
              <h3 class="drawer-section-title">Performance &amp; Quality Metrics</h3>
              <span class="badge badge-metric">
                {formatMetricsSource(core.metrics.source)}
              </span>
            </div>

            {#if core.metrics.decode_c1_tps !== undefined || core.metrics.decode_peak_tps !== undefined || core.metrics.prefill_tps !== undefined || core.metrics.kld !== undefined || core.metrics.context_tokens !== undefined || core.metrics.kv_cache_tokens !== undefined}
              <div class="drawer-kv-grid">
                {#if core.metrics.decode_c1_tps !== undefined}
                  <div class="drawer-kv">
                    <span class="drawer-kv-label">Decode (C1)</span>
                    <span class="drawer-kv-value mono">
                      {formatTps(core.metrics.decode_c1_tps)}
                    </span>
                  </div>
                {/if}

                {#if core.metrics.decode_peak_tps !== undefined}
                  <div class="drawer-kv">
                    <span class="drawer-kv-label">Peak Decode</span>
                    <span class="drawer-kv-value mono">
                      {formatTps(core.metrics.decode_peak_tps)}{#if core.metrics.decode_peak_concurrency !== undefined}
                        {" "}@ C{core.metrics.decode_peak_concurrency}{/if}
                    </span>
                  </div>
                {/if}

                {#if core.metrics.prefill_tps !== undefined}
                  <div class="drawer-kv">
                    <span class="drawer-kv-label">
                      {core.type === "embedding" || core.type === "reranker"
                        ? "Encode Throughput"
                        : "Cold Prefill"}
                    </span>
                    <span class="drawer-kv-value mono">
                      {formatTps(core.metrics.prefill_tps)}
                    </span>
                  </div>
                {/if}

                {#if core.metrics.kld !== undefined}
                  <div class="drawer-kv" title={METRIC_HINTS.kld}>
                    <span class="drawer-kv-label">KLD</span>
                    <span class="drawer-kv-value mono">
                      {formatKld(core.metrics.kld)}
                      {#if core.metrics.kld_origin}
                        <span class="kld-origin-tag" title={KLD_ORIGIN_LABELS[core.metrics.kld_origin]}>
                          {core.metrics.kld_origin}
                        </span>
                      {/if}
                    </span>
                  </div>
                {/if}

                {#if core.metrics.context_tokens !== undefined}
                  <div class="drawer-kv">
                    <span class="drawer-kv-label">Max Context</span>
                    <span
                      class="drawer-kv-value mono"
                      title={`${core.metrics.context_tokens.toLocaleString("en-US")} tokens`}
                    >
                      {formatTokens(core.metrics.context_tokens)}
                    </span>
                  </div>
                {/if}

                {#if core.metrics.kv_cache_tokens !== undefined}
                  <div class="drawer-kv">
                    <span class="drawer-kv-label">KV Cache</span>
                    <span
                      class="drawer-kv-value mono"
                      title={`${core.metrics.kv_cache_tokens.toLocaleString("en-US")} tokens`}
                    >
                      {formatTokens(core.metrics.kv_cache_tokens)}
                    </span>
                  </div>
                {/if}
              </div>
            {/if}

            {#if core.metrics.notes}
              <p class="drawer-notes">{core.metrics.notes}</p>
            {/if}

            <div class="drawer-footnote">
              Reported metrics depend on TP configuration, interconnect topology, and Hyperflare
              runtime version. <a href={updateMetricsUrl}>Update benchmarks →</a>
            </div>
          </section>
        {:else}
          <section class="drawer-section">
            <div class="drawer-section-header">
              <h3 class="drawer-section-title">Performance &amp; Quality Metrics</h3>
              <a class="btn btn-sm btn-ghost" href={updateMetricsUrl}>
                + Submit benchmarks
              </a>
            </div>
            <div class="drawer-footnote">
              No benchmarks reported yet. Run Astrolabe or submit publisher numbers to attach
              decode, prefill, KLD, or KV cache metrics to this core.
            </div>
          </section>
        {/if}

        {#if core.notes}
          <section class="drawer-section">
            <h3 class="drawer-section-title">Notes</h3>
            <p class="drawer-notes">{core.notes}</p>
          </section>
        {/if}

        <section class="drawer-section">
          <h3 class="drawer-section-title">Upstream Model</h3>
          <div class="drawer-kv">
            <span class="drawer-kv-label">Base Model</span>
            <div class="drawer-kv-value mono">
              <a href={core.baseModel} target="_blank" rel="noopener noreferrer">
                {formatModelUrlLabel(core.baseModel)} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
          {#if core.variantBaseModel}
            <div class="drawer-kv">
              <span class="drawer-kv-label">
                Variant Base Model{#if core.variantName} ({core.variantName}){/if}
              </span>
              <div class="drawer-kv-value mono">
                <a href={core.variantBaseModel} target="_blank" rel="noopener noreferrer">
                  {formatModelUrlLabel(core.variantBaseModel)} <span aria-hidden="true">↗</span>
                </a>
              </div>
            </div>
          {/if}
          {#if showReleasePageLink}
            <div class="drawer-kv">
              <span class="drawer-kv-label">Release Page</span>
              <div class="drawer-kv-value">
                <a href={releasePageUrl}>
                  View all {core.releaseName} cores <span aria-hidden="true">→</span>
                </a>
              </div>
            </div>
          {/if}
        </section>

        <section class="drawer-section">
          <h3 class="drawer-section-title">Hub Metadata &amp; Link Health</h3>
          {#if core.hub && healthDisplay}
            <div class="drawer-kv-grid">
              <div class="drawer-kv">
                <span class="drawer-kv-label">Link Health</span>
                <div class="drawer-kv-value">
                  <span class={`badge ${healthDisplay.className}`}>{healthDisplay.label}</span>
                </div>
              </div>

              <div class="drawer-kv">
                <span class="drawer-kv-label">Checked At</span>
                <span class="drawer-kv-value mono" title={core.hub.checkedAt}>
                  {formatTimestamp(core.hub.checkedAt)}
                </span>
              </div>

              <div class="drawer-kv">
                <span class="drawer-kv-label">Downloads (repo-wide)</span>
                <span class="drawer-kv-value mono">{formatExactNumber(core.hub.downloads)}</span>
              </div>

              <div class="drawer-kv">
                <span class="drawer-kv-label">Likes (repo-wide)</span>
                <span class="drawer-kv-value mono">{formatExactNumber(core.hub.likes)}</span>
              </div>

              <div class="drawer-kv">
                <span class="drawer-kv-label">Last Modified (repo-wide)</span>
                <span class="drawer-kv-value mono" title={core.hub.lastModified ?? undefined}>
                  {formatTimestamp(core.hub.lastModified)}
                </span>
              </div>

              <div class="drawer-kv">
                <span class="drawer-kv-label">Host</span>
                <span class="drawer-kv-value">{formatHostLabel(core.host)}</span>
              </div>
            </div>
            <div class="drawer-footnote">
              Downloads, likes, and last-modified timestamps reflect repository-wide
              {formatHostLabel(core.host)} metrics for <span class="mono">{core.repoFullName}</span>
              across all branches and files.
            </div>
          {:else}
            <div class="drawer-kv-grid">
              <div class="drawer-kv">
                <span class="drawer-kv-label">Link Health</span>
                <div class="drawer-kv-value">
                  <span class="badge">Not checked</span>
                </div>
              </div>
              <div class="drawer-kv">
                <span class="drawer-kv-label">Host</span>
                <span class="drawer-kv-value">{formatHostLabel(core.host)}</span>
              </div>
            </div>
            <div class="drawer-footnote">
              Repository-wide Hub metadata (downloads, likes, last modified, and link health) is
              unavailable in this build.
            </div>
          {/if}
        </section>
      </div>

      <footer class="drawer-footer">
        {#if onToggleCompare}
          <button
            type="button"
            class={["btn", compared && "btn-compare-active"]}
            aria-pressed={compared}
            disabled={!compared && compareDisabled}
            title={compared
              ? "Remove from comparison"
              : compareDisabled
                ? "Comparison limit reached (max 4 cores)"
                : "Add to side-by-side diff"}
            onclick={() => onToggleCompare(core)}
          >
            {compared ? "✓ In Diff" : "+ Add to Diff"}
          </button>
        {/if}
        <button
          type="button"
          class={copied ? "btn btn-copied" : "btn"}
          onclick={handleCopy}
          aria-label={`Copy repo ID ${core.repoFullName}`}
        >
          {copied ? "Copied!" : "Copy repo ID"}
        </button>
        <a
          class="btn btn-primary"
          href={core.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open on {formatHostLabel(core.host)} <span aria-hidden="true">↗</span>
        </a>
      </footer>
    </div>
  </div>
{/if}
