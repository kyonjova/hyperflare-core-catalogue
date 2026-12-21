<script lang="ts">
  import {
    copyToClipboard,
    formatBpw,
    formatCompactNumber,
    getAlertHealth,
  } from "../lib/format.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import { PRECISION_LABELS, TECHNIQUE_LABELS } from "../lib/vocab.js";

  interface Props {
    core: NormalizedCore;
    onSelect: (core: NormalizedCore) => void;
  }

  let { core, onSelect }: Props = $props();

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

  $effect(() => {
    const _repo = core.repoFullName;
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

  function handleBodyKeydown(event: KeyboardEvent) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(core);
    }
  }
</script>

<article class="core-card">
  <div
    class="core-card-body"
    role="button"
    tabindex="0"
    aria-label={`View details for ${core.isDerivative && core.variantName ? `${core.variantName} (base: ${core.releaseName})` : core.releaseName}`}
    onclick={() => onSelect(core)}
    onkeydown={handleBodyKeydown}
  >
    <div class="core-card-top">
      <div class="core-card-heading">
        <h3 class="core-card-title">
          {core.isDerivative && core.variantName ? core.variantName : core.releaseName}
        </h3>
        <div class="core-card-repo">{core.repoFullName}</div>
      </div>
      {#if healthBadge}
        <span class={`badge ${healthBadge.className}`} title={healthBadge.title}>
          {healthBadge.label}
        </span>
      {/if}
    </div>

    <div class="core-card-badges">
      {#if core.isDerivative && core.variantName}
        <span class="badge badge-derivative">Base: {core.releaseName}</span>
      {/if}
      <span
        class="badge badge-hardware"
        title={core.hardwareAliases.length > 0 ? core.hardwareAliases.join(" / ") : undefined}
      >
        {core.hardwareDisplay} · {core.architecture}
      </span>
      {#each core.tp as tpSize (tpSize)}
        <span class="badge badge-tp">TP{tpSize}</span>
      {/each}
      <span class="badge badge-quant">{quantLabel}</span>
      {#if core.quant.bpw !== undefined}
        <span class="badge badge-bpw" title={`${core.quant.bpw} bpw`}>
          {formatBpw(core.quant.bpw)}
        </span>
      {/if}
      {#each core.techniques as tech (tech)}
        <span class="badge badge-technique">{TECHNIQUE_LABELS[tech]}</span>
      {/each}
      {#if core.build}
        <span class="badge">{core.build}</span>
      {/if}
    </div>

    <div class="core-card-stats">
      <div class="core-card-stat-group">
        <span
          class="core-card-stat"
          title={core.hub?.downloads !== undefined
            ? `${core.hub.downloads.toLocaleString("en-US")} repo downloads`
            : "Downloads unavailable"}
        >
          <svg
            width="13"
            height="13"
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
            width="13"
            height="13"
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
      </div>
      <span class="core-card-stat" title={`Added ${core.added}`}>{core.added}</span>
    </div>
  </div>

  <div class="core-card-footer">
    <div class="core-card-footer-left">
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
      <button
        type="button"
        class={copied ? "btn btn-sm btn-copied" : "btn btn-sm"}
        onclick={handleCopy}
        aria-label={`Copy repo ID ${core.repoFullName}`}
      >
        {copied ? "Copied!" : "Copy repo ID"}
      </button>
    </div>
    <a
      class="btn btn-sm btn-primary"
      href={core.url}
      target="_blank"
      rel="noopener noreferrer"
      onclick={(e) => e.stopPropagation()}
    >
      Open on HF <span aria-hidden="true">↗</span>
    </a>
  </div>
</article>
