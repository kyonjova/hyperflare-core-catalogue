<script lang="ts">
  import { copyToClipboard, formatTimestamp } from "../lib/format.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import {
    COMPONENT_SCOPE_LABELS,
    PRECISION_LABELS,
    TECHNIQUE_LABELS,
  } from "../lib/vocab.js";

  interface Props {
    core: NormalizedCore | null;
    onClose: () => void;
  }

  let { core, onClose }: Props = $props();

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  let closeButton = $state<HTMLButtonElement | undefined>(undefined);

  function formatExactNumber(value: number | undefined): string {
    if (value === undefined) return "—";
    return value.toLocaleString("en-US");
  }

  function formatModelUrlLabel(url: string): string {
    return url.replace(/^https?:\/\/huggingface\.co\//, "").replace(/\/$/, "");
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

  $effect(() => {
    const activeCore = core;
    copied = false;
    if (copyTimer !== undefined) {
      clearTimeout(copyTimer);
      copyTimer = undefined;
    }

    if (!activeCore || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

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
      document.body.style.overflow = previousOverflow;
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
      previousFocus?.focus();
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
            <span class="badge badge-type">{core.type}</span>
            {#if core.isDerivative && core.variantName}
              <span class="badge badge-derivative">Base: {core.releaseName}</span>
            {/if}
            {#if core.build}
              <span class="badge">{core.build}</span>
            {/if}
          </div>
          <div class="drawer-subtitle">
            {core.repoFullName}{#if core.explicitRefPath} · {core.explicitRefPath}{/if}
          </div>
        </div>
        <button
          bind:this={closeButton}
          type="button"
          class="drawer-close"
          onclick={onClose}
          aria-label="Close core details"
        >
          ×
        </button>
      </header>

      <div class="drawer-body">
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
              <span class="drawer-kv-value mono">{core.publisher}</span>
            </div>

            {#if core.build}
              <div class="drawer-kv">
                <span class="drawer-kv-label">Build</span>
                <span class="drawer-kv-value mono">{core.build}</span>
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
                <span class="badge badge-quant">{PRECISION_LABELS[core.quant.method]}</span>
              </div>
            </div>

            <div class="drawer-kv">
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
                    <span class="badge badge-technique">{TECHNIQUE_LABELS[tech]}</span>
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
                <span class="drawer-kv-value">{core.host}</span>
              </div>
            </div>
            <div class="drawer-footnote">
              Downloads, likes, and last-modified timestamps reflect repository-wide Hugging Face
              Hub metrics for <span class="mono">{core.repoFullName}</span> across all branches and
              files.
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
                <span class="drawer-kv-value">{core.host}</span>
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
          Open on Hugging Face <span aria-hidden="true">↗</span>
        </a>
      </footer>
    </div>
  </div>
{/if}
