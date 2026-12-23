<script lang="ts">
  import {
    COMPARE_CATEGORY_LABELS,
    COMPARE_CATEGORY_ORDER,
    compareCores,
    getCoreDisplayName,
    type CompareBadgeTone,
    type CompareCategory,
    type CompareRow,
  } from "../lib/compare.js";
  import {
    buildFlareDownloadCommand,
    copyToClipboard,
    formatHostShortLabel,
    getAlertHealth,
    lockBodyScroll,
  } from "../lib/format.js";
  import type { HubRepoMetadata, NormalizedCore } from "../lib/types.js";

  interface Props {
    open: boolean;
    cores: readonly NormalizedCore[];
    onClose: () => void;
    onRemoveCore: (coreId: string) => void;
    onClearAll: () => void;
    onOpenDetails?: (core: NormalizedCore) => void;
  }

  let { open, cores, onClose, onRemoveCore, onClearAll, onOpenDetails }: Props = $props();

  let diffsOnly = $state(true);
  let copiedShare = $state(false);
  let copiedCmdId = $state<string | null>(null);
  let shareTimer: ReturnType<typeof setTimeout> | undefined;
  let cmdTimer: ReturnType<typeof setTimeout> | undefined;
  let closeButton = $state<HTMLButtonElement | undefined>(undefined);
  let modalEl = $state<HTMLDivElement | undefined>(undefined);

  const isActive = $derived(open && cores.length >= 2);
  const comparison = $derived(compareCores(cores));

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

  const visibleSections = $derived.by<
    Array<{ category: CompareCategory; label: string; rows: CompareRow[] }>
  >(() => {
    const out: Array<{ category: CompareCategory; label: string; rows: CompareRow[] }> = [];
    for (const category of COMPARE_CATEGORY_ORDER) {
      const matching = comparison.rows.filter(
        (r) => r.category === category && (!diffsOnly || r.isDifferent),
      );
      if (matching.length > 0) {
        out.push({
          category,
          label: COMPARE_CATEGORY_LABELS[category],
          rows: matching,
        });
      }
    }
    return out;
  });

  const commandById = $derived.by(() => {
    const map = new Map<string, string | null>();
    for (const core of cores) {
      map.set(core.id, buildFlareDownloadCommand(core));
    }
    return map;
  });

  function badgeClass(tone: CompareBadgeTone): string {
    switch (tone) {
      case "type":
        return "badge badge-type";
      case "hardware":
        return "badge badge-hardware";
      case "tp":
        return "badge badge-tp";
      case "quant":
        return "badge badge-quant";
      case "bpw":
        return "badge badge-bpw";
      case "technique":
        return "badge badge-technique";
      case "derivative":
        return "badge badge-derivative";
      case "metric":
        return "badge badge-metric";
      case "unique":
        return "badge badge-compare-unique";
      default:
        return "badge";
    }
  }

  $effect(() => {
    copiedShare = false;
    copiedCmdId = null;
    if (!isActive || typeof window === "undefined" || typeof document === "undefined") {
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
        return;
      }
      if (event.key === "Tab" && modalEl) {
        const focusables = Array.from(
          modalEl.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || !modalEl.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !modalEl.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", onKeydown);

    return () => {
      window.removeEventListener("keydown", onKeydown);
      unlockScroll();
      if (shareTimer !== undefined) {
        clearTimeout(shareTimer);
        shareTimer = undefined;
      }
      if (cmdTimer !== undefined) {
        clearTimeout(cmdTimer);
        cmdTimer = undefined;
      }
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  });

  function handleRemoveColumn(coreId: string) {
    const staysOpen = cores.length > 2;
    onRemoveCore(coreId);
    if (staysOpen) {
      queueMicrotask(() => {
        closeButton?.focus();
      });
    }
  }

  function handleBackdropClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      onClose();
    }
  }

  async function handleCopyShare() {
    if (typeof window === "undefined") return;
    const ok = await copyToClipboard(window.location.href);
    if (!ok) {
      copiedShare = false;
      return;
    }
    copiedShare = true;
    if (shareTimer !== undefined) clearTimeout(shareTimer);
    shareTimer = setTimeout(() => {
      copiedShare = false;
      shareTimer = undefined;
    }, 1800);
  }

  async function handleCopyCmd(coreId: string) {
    const cmd = commandById.get(coreId);
    if (!cmd) return;
    const ok = await copyToClipboard(cmd);
    if (!ok) {
      copiedCmdId = null;
      return;
    }
    copiedCmdId = coreId;
    if (cmdTimer !== undefined) clearTimeout(cmdTimer);
    cmdTimer = setTimeout(() => {
      copiedCmdId = null;
      cmdTimer = undefined;
    }, 1800);
  }
</script>

{#if isActive}
  <div class="compare-modal-backdrop" role="presentation" onclick={handleBackdropClick}>
    <div
      bind:this={modalEl}
      class="compare-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
    >
      <header class="compare-modal-header">
        <div class="compare-modal-title-group">
          <div class="compare-modal-title-row">
            <h2 id="compare-modal-title" class="compare-modal-title">Core Diff</h2>
            <span class="badge model-card-count">
              {comparison.diffCount} {comparison.diffCount === 1 ? "delta" : "deltas"} of {comparison.totalCount} fields
            </span>
          </div>
          <p class="compare-modal-subtitle">
            Comparing {cores.length} cores side-by-side · Differences highlighted automatically
          </p>
        </div>

        <div class="compare-modal-controls">
          <label class="compare-diff-toggle">
            <input type="checkbox" bind:checked={diffsOnly} />
            <span>Differences only</span>
          </label>
          <button
            type="button"
            class={copiedShare ? "btn btn-sm btn-copied" : "btn btn-sm"}
            onclick={handleCopyShare}
          >
            {copiedShare ? "Link copied!" : "Copy share link"}
          </button>
          <button
            type="button"
            class="btn btn-sm btn-ghost"
            onclick={() => {
              onClearAll();
              onClose();
            }}
          >
            Clear
          </button>
          <button
            bind:this={closeButton}
            type="button"
            class="drawer-close"
            onclick={onClose}
            aria-label="Close core comparison"
          >
            ×
          </button>
        </div>
      </header>

      <!-- Key Deltas summary strip -->
      {#if comparison.keyDeltas.length > 0}
        <div class="compare-deltas-strip" aria-label="Key differences summary">
          <span class="compare-deltas-label">Key deltas:</span>
          {#each comparison.keyDeltas as delta (delta.id)}
            <span class="compare-delta-pill">{delta.label}</span>
          {/each}
        </div>
      {:else if comparison.diffCount === 0}
        <div class="compare-deltas-strip compare-deltas-identical">
          All compared fields are identical across these {cores.length} cores.
        </div>
      {/if}

      <div class="compare-modal-body">
        {#if visibleSections.length === 0}
          <div class="compare-empty-diffs">
            <p>No differences found between the selected cores.</p>
            <button type="button" class="btn btn-sm" onclick={() => (diffsOnly = false)}>
              Show all {comparison.totalCount} fields
            </button>
          </div>
        {:else}
          <div class="compare-table-scroll">
            <table class="compare-table">
              <thead>
                <tr>
                  <th scope="col" class="compare-col-label">Field</th>
                  {#each cores as core (core.id)}
                    {@const cmd = commandById.get(core.id) ?? ""}
                    {@const healthBadge = getHealthBadge(core.hub)}
                    <th scope="col" class="compare-col-core">
                      <div class="compare-core-head">
                        <div class="compare-core-head-top">
                          <div class="compare-core-head-title-wrap">
                            <span class="compare-core-head-title">{getCoreDisplayName(core)}</span>
                            <span class="compare-core-head-repo mono" title={core.repoFullName}>
                              {core.repoFullName}
                            </span>
                          </div>
                          <button
                            type="button"
                            class="compare-core-remove"
                            aria-label={`Remove ${getCoreDisplayName(core)} (${core.hardwareDisplay}) from comparison`}
                            title="Remove from comparison"
                            onclick={() => handleRemoveColumn(core.id)}
                          >
                            ×
                          </button>
                        </div>

                        <div class="compare-core-head-badges">
                          <span class="badge badge-hardware">{core.hardwareDisplay}</span>
                          {#each core.tp as tpSize (tpSize)}
                            <span class="badge badge-tp">TP{tpSize}</span>
                          {/each}
                          {#if core.build}
                            <span class="badge">{core.build}</span>
                          {/if}
                          {#if healthBadge}
                            <span class={`badge ${healthBadge.className}`} title={healthBadge.title}>
                              {healthBadge.label}
                            </span>
                          {/if}
                        </div>

                        <div class="compare-core-head-actions">
                          {#if onOpenDetails}
                            <button
                              type="button"
                              class="btn btn-xs btn-ghost"
                              onclick={() => onOpenDetails(core)}
                            >
                              Details
                            </button>
                          {/if}
                          {#if cmd}
                            <button
                              type="button"
                              class={copiedCmdId === core.id ? "btn btn-xs btn-copied" : "btn btn-xs"}
                              title={cmd}
                              onclick={() => handleCopyCmd(core.id)}
                            >
                              {copiedCmdId === core.id ? "Copied!" : "Copy cmd"}
                            </button>
                          {/if}
                          <a
                            class="btn btn-xs btn-primary"
                            href={core.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {formatHostShortLabel(core.host)} <span aria-hidden="true">↗</span>
                          </a>
                        </div>
                      </div>
                    </th>
                  {/each}
                </tr>
              </thead>

              {#each visibleSections as section (section.category)}
                <tbody>
                  <tr class="compare-section-row">
                    <th scope="rowgroup" colspan={cores.length + 1}>
                      <span class="compare-section-label">{section.label}</span>
                    </th>
                  </tr>
                  {#each section.rows as row (row.id)}
                    <tr class={["compare-data-row", row.isDifferent && "is-different"]}>
                      <th scope="row" class="compare-row-label">
                        <span>{row.label}</span>
                        {#if row.isDifferent && !diffsOnly}
                          <span class="compare-diff-dot" title="Differs across compared cores" aria-hidden="true"></span>
                        {/if}
                      </th>
                      {#each row.cells as cell, cellIdx (`${row.id}:${cellIdx}`)}
                        <td
                          class={[
                            "compare-cell",
                            cell.isBest && "is-best",
                            cell.isMissing && "is-missing",
                          ]}
                          title={cell.title}
                        >
                          {#if cell.badges && cell.badges.length > 0}
                            <div class="compare-cell-badges">
                              {#each cell.badges as badge, bIdx (`${row.id}:${cellIdx}:${bIdx}`)}
                                <span class={badgeClass(badge.tone)} title={badge.title}>
                                  {badge.label}
                                </span>
                              {/each}
                            </div>
                          {:else}
                            <span class={["compare-cell-text", cell.isMono && "mono"]}>
                              {cell.text}
                            </span>
                          {/if}
                          {#if cell.subtext}
                            <span
                              class={[
                                "compare-cell-subtext",
                                cell.isDeltaSubtext && "mono compare-pct-delta",
                              ]}
                            >
                              {cell.subtext}
                            </span>
                          {/if}
                          {#if cell.barRatio !== undefined}
                            <span class="metric-bar-track" aria-hidden="true">
                              <span
                                class={["metric-bar-fill", cell.isBest && "is-best"]}
                                style={`width: ${Math.round(cell.barRatio * 100)}%`}
                              ></span>
                            </span>
                          {/if}
                        </td>
                      {/each}
                    </tr>
                  {/each}
                </tbody>
              {/each}
            </table>
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}
