<script lang="ts">
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";
  import { TECHNIQUES, type PrecisionMethod, type TechniqueId } from "../lib/vocab.js";

  interface Props {
    cores: readonly NormalizedCore[];
    onSelect: (core: NormalizedCore) => void;
  }

  let { cores, onSelect }: Props = $props();

  let copiedId = $state<string | null>(null);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  const TECHNIQUE_LABELS: Record<TechniqueId, string> = Object.fromEntries(
    TECHNIQUES.map((t) => [t.id, t.display]),
  ) as Record<TechniqueId, string>;

  const QUANT_LABELS: Record<PrecisionMethod, string> = {
    fp32: "FP32",
    bf16: "BF16",
    fp16: "FP16",
    bf12: "BF12",
    fp8: "FP8",
    mxfp8: "MXFP8",
    int8: "INT8",
    fp4: "FP4",
    mxfp4: "MXFP4",
    nvfp4: "NVFP4",
    int4: "INT4",
    exl3: "EXL3",
    trellismx: "TrellisMX",
    prq: "PRQ",
    mixed: "Mixed",
    other: "Other",
    unknown: "Quant: unknown",
  };

  function formatCompactNumber(value: number | undefined): string {
    if (value === undefined) return "—";
    if (value >= 1_000_000) {
      return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    }
    if (value >= 1_000) {
      return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
    }
    return String(value);
  }

  function formatBpw(bpw: number): string {
    return `${Number(bpw.toFixed(2))} bpw`;
  }

  function getAlertHealth(
    hub: HubRepoMetadata | undefined,
  ): { label: string; className: string; title: string } | null {
    if (!hub) return null;
    if (hub.health === "missing") {
      return {
        label: "Missing",
        className: "badge-health-missing",
        title: `Repository or branch returned 404 (checked ${hub.checkedAt})`,
      };
    }
    if (hub.health === "restricted") {
      return {
        label: "Restricted",
        className: "badge-health-restricted",
        title: `Repository is gated or restricted (checked ${hub.checkedAt})`,
      };
    }
    if (hub.health === "error" && hub.errorCount >= 2) {
      return {
        label: "Unreachable",
        className: "badge-health-error",
        title: `Link check failed ${hub.errorCount} consecutive times (checked ${hub.checkedAt})`,
      };
    }
    return null;
  }

  let rows = $derived(
    cores.map((core) => ({
      core,
      healthBadge: getAlertHealth(core.hub),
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

  async function handleCopy(event: MouseEvent, core: NormalizedCore) {
    event.stopPropagation();
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(core.repoFullName);
      } else if (typeof document !== "undefined") {
        const textarea = document.createElement("textarea");
        textarea.value = core.repoFullName;
        textarea.setAttribute("readonly", "");
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      copiedId = core.id;
      if (copyTimer !== undefined) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copiedId = null;
        copyTimer = undefined;
      }, 1800);
    } catch {
      copiedId = null;
    }
  }
</script>

<div class="table-wrap">
  <table class="core-table">
    <thead>
      <tr>
        <th scope="col">Model / Variant</th>
        <th scope="col">Repository</th>
        <th scope="col">Hardware</th>
        <th scope="col">TP</th>
        <th scope="col">Quant / BPW</th>
        <th scope="col">Techniques</th>
        <th scope="col" class="table-num">Downloads</th>
        <th scope="col" class="table-num">Likes</th>
        <th scope="col" class="table-num">Added</th>
        <th scope="col">Actions</th>
      </tr>
    </thead>
    <tbody>
      {#each rows as { core, healthBadge } (core.id)}
        <tr onclick={() => onSelect(core)}>
          <td>
            <div class="table-model-cell">
              <span class="table-model-name">{core.releaseName}</span>
              {#if (core.isDerivative && core.variantName) || core.build || healthBadge}
                <div class="table-badge-row">
                  {#if core.isDerivative && core.variantName}
                    <span class="badge badge-derivative">{core.variantName}</span>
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
            <div class="table-repo-cell" title={core.repoFullName}>{core.repoFullName}</div>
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
              <span class="badge badge-quant">{QUANT_LABELS[core.quant.method]}</span>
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
          <td
            class="table-num"
            title={core.hub?.downloads !== undefined
              ? `${core.hub.downloads.toLocaleString("en-US")} repo downloads`
              : "Downloads unavailable"}
          >
            {formatCompactNumber(core.hub?.downloads)}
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
              <button
                type="button"
                class={copiedId === core.id ? "btn btn-sm btn-copied" : "btn btn-sm"}
                onclick={(e) => handleCopy(e, core)}
                aria-label={`Copy repo ID ${core.repoFullName}`}
              >
                {copiedId === core.id ? "Copied!" : "Copy ID"}
              </button>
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
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
