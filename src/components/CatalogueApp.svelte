<script lang="ts">
  import { onMount } from "svelte";
  import CoreCard from "./CoreCard.svelte";
  import CoreTable from "./CoreTable.svelte";
  import DetailDrawer from "./DetailDrawer.svelte";
  import FilterSidebar from "./FilterSidebar.svelte";
  import {
    computeFacetCounts,
    DEFAULT_FILTER_STATE,
    filterCores,
    sortCores,
    type FilterState,
    type SortMode,
  } from "../lib/filter.js";
  import type { CatalogueData, NormalizedCore } from "../lib/types.js";
  import {
    DEFAULT_VIEW_STATE,
    parseUrlState,
    serializeUrlState,
    type CatalogueViewState,
    type PageSize,
    type ViewMode,
  } from "../lib/url-state.js";
  import {
    HARDWARE_MAP,
    TECHNIQUES,
    type PrecisionMethod,
    type TechniqueId,
  } from "../lib/vocab.js";

  interface Props {
    catalogue: CatalogueData;
    basePath: string;
    submitUrl?: string;
  }

  const REPO_URL = "https://github.com/kyonjova/hyperflare-core-catalogue";
  const DEFAULT_SUBMIT_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;

  let { catalogue, basePath, submitUrl = DEFAULT_SUBMIT_URL }: Props = $props();

  function createEmptyFilters(): FilterState {
    return {
      ...DEFAULT_FILTER_STATE,
      hardware: [],
      architecture: [],
      tp: [],
      company: [],
      family: [],
      release: [],
      publisher: [],
      quant: [],
      techniques: [],
      lineage: [],
      variant: [],
      host: [],
    };
  }

  function createDefaultViewState(): CatalogueViewState {
    return {
      filters: createEmptyFilters(),
      sort: DEFAULT_VIEW_STATE.sort,
      view: DEFAULT_VIEW_STATE.view,
      page: DEFAULT_VIEW_STATE.page,
      pageSize: DEFAULT_VIEW_STATE.pageSize,
    };
  }

  let viewState = $state<CatalogueViewState>(createDefaultViewState());
  let selectedCore = $state<NormalizedCore | null>(null);
  let mobileFiltersOpen = $state(false);
  let mobileCloseBtn = $state<HTMLButtonElement | undefined>(undefined);

  const normalizedBasePath = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);

  const TECHNIQUE_LABELS: Record<TechniqueId, string> = Object.fromEntries(
    TECHNIQUES.map((t) => [t.id, t.display]),
  ) as Record<TechniqueId, string>;

  const QUANT_LABELS: Partial<Record<PrecisionMethod, string>> = {
    trellismx: "TrellisMX",
    mixed: "Mixed",
    other: "Other",
    unknown: "Unknown",
  };

  function formatQuantLabel(method: PrecisionMethod): string {
    return QUANT_LABELS[method] ?? method.toUpperCase();
  }

  function formatHostLabel(host: string): string {
    if (host === "huggingface") return "Hugging Face";
    return host.length > 0 ? host.charAt(0).toUpperCase() + host.slice(1) : host;
  }

  function formatTimestamp(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return iso;
    const yyyy = date.getUTCFullYear();
    const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(date.getUTCDate()).padStart(2, "0");
    const hh = String(date.getUTCHours()).padStart(2, "0");
    const min = String(date.getUTCMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
  }

  function syncUrl(next: CatalogueViewState, mode: "push" | "replace"): void {
    if (typeof window === "undefined") return;
    const nextSearch = serializeUrlState(next);
    const currentSearch = window.location.search;
    if (nextSearch === currentSearch) return;
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    if (mode === "push") {
      window.history.pushState(null, "", nextUrl);
    } else {
      window.history.replaceState(null, "", nextUrl);
    }
  }

  function updateViewState(next: CatalogueViewState, historyMode: "push" | "replace"): void {
    viewState = next;
    syncUrl(next, historyMode);
  }

  onMount(() => {
    viewState = parseUrlState(window.location.search);

    function handlePopState() {
      viewState = parseUrlState(window.location.search);
    }

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  });

  $effect(() => {
    if (!mobileFiltersOpen || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    queueMicrotask(() => {
      mobileCloseBtn?.focus();
    });

    function onKeydown(event: KeyboardEvent) {
      if (event.key === "Escape" && !selectedCore) {
        event.preventDefault();
        mobileFiltersOpen = false;
      }
    }

    window.addEventListener("keydown", onKeydown);
    return () => {
      window.removeEventListener("keydown", onKeydown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  });

  // Lookup maps for human-readable active filter chip labels
  const releaseNameById = $derived.by(() => {
    const map = new Map<string, string>();
    for (const core of catalogue.cores) {
      if (!map.has(core.releaseId)) {
        map.set(core.releaseId, core.releaseName);
      }
    }
    return map;
  });

  const variantNameById = $derived.by(() => {
    const map = new Map<string, string>();
    for (const core of catalogue.cores) {
      if (core.isDerivative && !map.has(core.variantId)) {
        map.set(core.variantId, core.variantName ?? core.variantId);
      }
    }
    return map;
  });

  // Filtered, sorted, faceted, and paginated derivations
  const filtered = $derived(filterCores(catalogue.cores, viewState.filters));
  const sorted = $derived(sortCores(filtered, viewState.sort));
  const facetCounts = $derived(computeFacetCounts(catalogue.cores, viewState.filters));

  const totalPages = $derived(
    viewState.pageSize === "all"
      ? 1
      : Math.max(1, Math.ceil(sorted.length / viewState.pageSize)),
  );

  const currentPage = $derived(Math.min(Math.max(1, viewState.page), totalPages));

  const pagedCores = $derived.by(() => {
    if (viewState.pageSize === "all") return sorted;
    const start = (currentPage - 1) * viewState.pageSize;
    return sorted.slice(start, start + viewState.pageSize);
  });

  const rangeStart = $derived(
    sorted.length === 0
      ? 0
      : viewState.pageSize === "all"
        ? 1
        : (currentPage - 1) * viewState.pageSize + 1,
  );

  const rangeEnd = $derived(
    sorted.length === 0
      ? 0
      : viewState.pageSize === "all"
        ? sorted.length
        : Math.min(currentPage * viewState.pageSize, sorted.length),
  );

  interface PageToken {
    key: string;
    kind: "page" | "ellipsis";
    page?: number;
  }

  const pageTokens = $derived.by<PageToken[]>(() => {
    if (totalPages <= 1) return [];
    if (totalPages <= 7) {
      return Array.from({ length: totalPages }, (_, idx) => ({
        key: `p-${idx + 1}`,
        kind: "page" as const,
        page: idx + 1,
      }));
    }

    const pages = new Set<number>([1, totalPages, currentPage]);
    if (currentPage > 1) pages.add(currentPage - 1);
    if (currentPage < totalPages) pages.add(currentPage + 1);
    if (currentPage <= 3) {
      pages.add(2);
      pages.add(3);
      pages.add(4);
    }
    if (currentPage >= totalPages - 2) {
      pages.add(totalPages - 3);
      pages.add(totalPages - 2);
      pages.add(totalPages - 1);
    }

    const sortedPages = Array.from(pages)
      .filter((p) => p >= 1 && p <= totalPages)
      .sort((a, b) => a - b);

    const tokens: PageToken[] = [];
    for (let i = 0; i < sortedPages.length; i += 1) {
      const p = sortedPages[i]!;
      const prev = i > 0 ? sortedPages[i - 1]! : null;
      if (prev !== null && p - prev > 1) {
        tokens.push({ key: `gap-${prev}-${p}`, kind: "ellipsis" });
      }
      tokens.push({ key: `p-${p}`, kind: "page", page: p });
    }
    return tokens;
  });

  // Handlers
  function handleFilterChange(patch: Partial<FilterState>): void {
    const patchKeys = Object.keys(patch);
    const isContinuous =
      patchKeys.length > 0 &&
      patchKeys.every((k) => k === "query" || k === "bpwMin" || k === "bpwMax");

    const next: CatalogueViewState = {
      ...viewState,
      filters: {
        ...viewState.filters,
        ...patch,
      },
      page: 1,
    };
    updateViewState(next, isContinuous ? "replace" : "push");
  }

  function clearAllFilters(): void {
    updateViewState(
      {
        ...viewState,
        filters: createEmptyFilters(),
        page: 1,
      },
      "push",
    );
  }

  function handleSortChange(event: Event): void {
    const value = (event.currentTarget as HTMLSelectElement).value as SortMode;
    updateViewState(
      {
        ...viewState,
        sort: value,
        page: 1,
      },
      "push",
    );
  }

  function handlePageSizeChange(event: Event): void {
    const raw = (event.currentTarget as HTMLSelectElement).value;
    const pageSize: PageSize = raw === "all" ? "all" : raw === "36" ? 36 : 18;
    updateViewState(
      {
        ...viewState,
        pageSize,
        page: 1,
      },
      "push",
    );
  }

  function handleViewChange(nextView: ViewMode): void {
    if (viewState.view === nextView) return;
    updateViewState(
      {
        ...viewState,
        view: nextView,
      },
      "push",
    );
  }

  function goToPage(page: number, scrollTop = false): void {
    const clamped = Math.min(Math.max(1, page), totalPages);
    if (clamped === currentPage && viewState.page === clamped) return;
    updateViewState(
      {
        ...viewState,
        page: clamped,
      },
      "push",
    );
    if (scrollTop && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function removeReleaseChip(releaseId: string): void {
    const nextReleases = viewState.filters.release.filter((id) => id !== releaseId);
    if (viewState.filters.variant.length > 0) {
      const validVariants = new Set<string>();
      for (const core of catalogue.cores) {
        if (nextReleases.includes(core.releaseId) && core.isDerivative) {
          validVariants.add(core.variantId);
        }
      }
      const nextVariants =
        nextReleases.length === 0
          ? []
          : viewState.filters.variant.filter((v) => validVariants.has(v));
      handleFilterChange({ release: nextReleases, variant: nextVariants });
      return;
    }
    handleFilterChange({ release: nextReleases });
  }

  interface ActiveChip {
    id: string;
    key: string;
    label: string;
    remove: () => void;
  }

  const activeChips = $derived.by<ActiveChip[]>(() => {
    const f = viewState.filters;
    const chips: ActiveChip[] = [];

    if (f.query.trim().length > 0) {
      const q = f.query.trim();
      chips.push({
        id: `query:${q}`,
        key: "Search",
        label: `“${q}”`,
        remove: () => handleFilterChange({ query: "" }),
      });
    }

    if (f.type !== "all") {
      chips.push({
        id: `type:${f.type}`,
        key: "Type",
        label: f.type === "llm" ? "LLM" : "Diffusion",
        remove: () => handleFilterChange({ type: "all" }),
      });
    }

    for (const hwId of f.hardware) {
      const info = HARDWARE_MAP[hwId];
      chips.push({
        id: `hardware:${hwId}`,
        key: "Hardware",
        label: info ? `${info.display} · ${info.architecture}` : hwId,
        remove: () =>
          handleFilterChange({
            hardware: f.hardware.filter((item) => item !== hwId),
          }),
      });
    }

    for (const arch of f.architecture) {
      chips.push({
        id: `arch:${arch}`,
        key: "Arch",
        label: arch,
        remove: () =>
          handleFilterChange({
            architecture: f.architecture.filter((item) => item !== arch),
          }),
      });
    }

    for (const tp of f.tp) {
      chips.push({
        id: `tp:${tp}`,
        key: "TP",
        label: `TP${tp}`,
        remove: () =>
          handleFilterChange({
            tp: f.tp.filter((item) => item !== tp),
          }),
      });
    }

    for (const company of f.company) {
      chips.push({
        id: `company:${company}`,
        key: "Company",
        label: company,
        remove: () =>
          handleFilterChange({
            company: f.company.filter((item) => item !== company),
          }),
      });
    }

    for (const family of f.family) {
      chips.push({
        id: `family:${family}`,
        key: "Family",
        label: family,
        remove: () =>
          handleFilterChange({
            family: f.family.filter((item) => item !== family),
          }),
      });
    }

    for (const relId of f.release) {
      chips.push({
        id: `release:${relId}`,
        key: "Release",
        label: releaseNameById.get(relId) ?? relId,
        remove: () => removeReleaseChip(relId),
      });
    }

    for (const publisher of f.publisher) {
      chips.push({
        id: `publisher:${publisher}`,
        key: "Publisher",
        label: publisher,
        remove: () =>
          handleFilterChange({
            publisher: f.publisher.filter((item) => item !== publisher),
          }),
      });
    }

    for (const q of f.quant) {
      chips.push({
        id: `quant:${q}`,
        key: "Quant",
        label: formatQuantLabel(q),
        remove: () =>
          handleFilterChange({
            quant: f.quant.filter((item) => item !== q),
          }),
      });
    }

    for (const tech of f.techniques) {
      chips.push({
        id: `tech:${tech}`,
        key: "Technique",
        label: TECHNIQUE_LABELS[tech],
        remove: () =>
          handleFilterChange({
            techniques: f.techniques.filter((item) => item !== tech),
          }),
      });
    }

    if (f.bpwMin !== null || f.bpwMax !== null) {
      const bpwLabel =
        f.bpwMin !== null && f.bpwMax !== null
          ? `${f.bpwMin}–${f.bpwMax} bpw`
          : f.bpwMin !== null
            ? `≥ ${f.bpwMin} bpw`
            : `≤ ${f.bpwMax} bpw`;
      chips.push({
        id: "bpw:range",
        key: "BPW",
        label: bpwLabel,
        remove: () =>
          handleFilterChange({
            bpwMin: null,
            bpwMax: null,
            includeUnlistedBpw: true,
          }),
      });
    }

    if (!f.includeUnlistedBpw) {
      chips.push({
        id: "bpw:unlisted",
        key: "Unlisted BPW",
        label: "Excluded",
        remove: () => handleFilterChange({ includeUnlistedBpw: true }),
      });
    }

    for (const lin of f.lineage) {
      chips.push({
        id: `lineage:${lin}`,
        key: "Lineage",
        label: lin === "base" ? "Base models" : "Derivatives & fine-tunes",
        remove: () =>
          handleFilterChange({
            lineage: f.lineage.filter((item) => item !== lin),
          }),
      });
    }

    for (const varId of f.variant) {
      chips.push({
        id: `variant:${varId}`,
        key: "Variant",
        label: variantNameById.get(varId) ?? varId,
        remove: () =>
          handleFilterChange({
            variant: f.variant.filter((item) => item !== varId),
          }),
      });
    }

    for (const host of f.host) {
      chips.push({
        id: `host:${host}`,
        key: "Host",
        label: formatHostLabel(host),
        remove: () =>
          handleFilterChange({
            host: f.host.filter((item) => item !== host),
          }),
      });
    }

    return chips;
  });

  function handleMobileBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      mobileFiltersOpen = false;
    }
  }
</script>

{#snippet paginationBar(position: "top" | "bottom")}
  {#if totalPages > 1}
    <nav class="pagination" aria-label={`Pagination (${position})`}>
      <span class="page-info">Page {currentPage} of {totalPages}</span>
      <div class="pagination-controls">
        <button
          type="button"
          class="page-btn"
          disabled={currentPage <= 1}
          onclick={() => goToPage(currentPage - 1, position === "bottom")}
          aria-label="Previous page"
        >
          Prev
        </button>

        {#each pageTokens as token (token.key)}
          {#if token.kind === "ellipsis"}
            <span class="page-info" aria-hidden="true">…</span>
          {:else if token.page !== undefined}
            <button
              type="button"
              class={["page-btn", token.page === currentPage && "is-active"]}
              aria-current={token.page === currentPage ? "page" : undefined}
              onclick={() => goToPage(token.page!, position === "bottom")}
            >
              {token.page}
            </button>
          {/if}
        {/each}

        <button
          type="button"
          class="page-btn"
          disabled={currentPage >= totalPages}
          onclick={() => goToPage(currentPage + 1, position === "bottom")}
          aria-label="Next page"
        >
          Next
        </button>
      </div>
    </nav>
  {/if}
{/snippet}

<div class="catalogue-layout">
  <!-- Sticky desktop sidebar -->
  <div class="sidebar-column">
    <FilterSidebar
      cores={catalogue.cores}
      filters={viewState.filters}
      {facetCounts}
      onChange={handleFilterChange}
    />
  </div>

  <!-- Results main column -->
  <section class="results-main" aria-label="Catalogue results">
    <!-- Results toolbar -->
    <div class="results-toolbar">
      <div class="toolbar-left">
        <button
          type="button"
          class="mobile-filter-trigger"
          onclick={() => (mobileFiltersOpen = true)}
          aria-expanded={mobileFiltersOpen}
          aria-controls="mobile-filter-drawer"
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
          </svg>
          <span>Filters</span>
          {#if activeChips.length > 0}
            <span class="badge badge-quant">{activeChips.length}</span>
          {/if}
        </button>

        <div class="result-count" aria-live="polite">
          {#if sorted.length === 0}
            Showing <strong>0</strong> of <strong>{catalogue.cores.length}</strong> cores
          {:else if sorted.length === catalogue.cores.length}
            Showing <strong>{rangeStart}–{rangeEnd}</strong> of <strong>{sorted.length}</strong>
            cores
          {:else}
            Showing <strong>{rangeStart}–{rangeEnd}</strong> of <strong>{sorted.length}</strong>
            matching cores ({catalogue.cores.length} total)
          {/if}
        </div>
      </div>

      <div class="toolbar-right">
        <label class="toolbar-control">
          <span>Sort</span>
          <select
            class="toolbar-select"
            aria-label="Sort cores"
            value={viewState.sort}
            onchange={handleSortChange}
          >
            <option value="newest">Newly added</option>
            <option value="updated">Recently updated on HF</option>
            <option value="downloads">Most downloaded</option>
            <option value="likes">Most liked</option>
            <option value="name">Name</option>
          </select>
        </label>

        <label class="toolbar-control">
          <span>Per page</span>
          <select
            class="toolbar-select"
            aria-label="Cores per page"
            value={String(viewState.pageSize)}
            onchange={handlePageSizeChange}
          >
            <option value="18">18</option>
            <option value="36">36</option>
            <option value="all">All</option>
          </select>
        </label>

        <div class="view-toggle" role="group" aria-label="View mode">
          <button
            type="button"
            class={["view-toggle-btn", viewState.view === "cards" && "is-active"]}
            aria-pressed={viewState.view === "cards"}
            onclick={() => handleViewChange("cards")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="3" y="14" width="7" height="7" rx="1" />
              <rect x="14" y="14" width="7" height="7" rx="1" />
            </svg>
            <span>Cards</span>
          </button>
          <button
            type="button"
            class={["view-toggle-btn", viewState.view === "table" && "is-active"]}
            aria-pressed={viewState.view === "table"}
            onclick={() => handleViewChange("table")}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
            <span>Table</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Active filter chips -->
    {#if activeChips.length > 0}
      <div class="active-filters" aria-label="Active filters">
        {#each activeChips as chip (chip.id)}
          <span class="filter-chip">
            <span class="filter-chip-key">{chip.key}:</span>
            <span>{chip.label}</span>
            <button
              type="button"
              class="filter-chip-remove"
              aria-label={`Remove ${chip.key} filter ${chip.label}`}
              onclick={chip.remove}
            >
              ×
            </button>
          </span>
        {/each}
        <button type="button" class="clear-all-btn" onclick={clearAllFilters}>
          Clear all
        </button>
      </div>
    {/if}

    <!-- Top pagination -->
    {@render paginationBar("top")}

    <!-- Results grid, table, or empty state -->
    {#if pagedCores.length === 0}
      <div class="empty-state" role="status">
        <div class="empty-state-icon" aria-hidden="true">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.8"
            stroke-linecap="round"
            stroke-linejoin="round"
            focusable="false"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
        </div>
        <h2 class="empty-state-title">No matching cores found</h2>
        <p class="empty-state-desc">
          No cores match your current filter selection. Try adjusting or clearing your filters to
          browse all {catalogue.cores.length} indexed cores.
        </p>
        <button type="button" class="btn btn-primary" onclick={clearAllFilters}>
          Clear all filters
        </button>
      </div>
    {:else if viewState.view === "cards"}
      <div class="core-grid cards-grid">
        {#each pagedCores as core (core.id)}
          <CoreCard {core} onSelect={(c) => (selectedCore = c)} />
        {/each}
      </div>
    {:else}
      <CoreTable cores={pagedCores} onSelect={(c) => (selectedCore = c)} />
    {/if}

    <!-- Bottom pagination -->
    {@render paginationBar("bottom")}
  </section>
</div>

<!-- Mobile filter slide-over drawer -->
{#if mobileFiltersOpen}
  <div
    class="mobile-drawer-backdrop"
    role="presentation"
    onclick={handleMobileBackdropClick}
  >
    <div
      id="mobile-filter-drawer"
      class="mobile-filter-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="Catalogue filters"
    >
      <div class="mobile-drawer-header">
        <span>Filters ({sorted.length})</span>
        <div class="toolbar-right">
          {#if activeChips.length > 0}
            <button type="button" class="clear-all-btn" onclick={clearAllFilters}>
              Clear all
            </button>
          {/if}
          <button
            bind:this={mobileCloseBtn}
            type="button"
            class="drawer-close"
            aria-label="Close filters"
            onclick={() => (mobileFiltersOpen = false)}
          >
            ×
          </button>
        </div>
      </div>
      <div class="mobile-drawer-body">
        <FilterSidebar
          cores={catalogue.cores}
          filters={viewState.filters}
          {facetCounts}
          onChange={handleFilterChange}
        />
      </div>
    </div>
  </div>
{/if}

<!-- Core detail slide-over drawer -->
<DetailDrawer core={selectedCore} onClose={() => (selectedCore = null)} />

<!-- Catalogue footer -->
<footer class="site-footer catalogue-footer">
  <div class="site-footer-inner">
    <div class="footer-meta">
      <span><strong>{catalogue.cores.length}</strong> indexed cores</span>
      {#if catalogue.hubRefreshedAt}
        <span aria-hidden="true">·</span>
        <span title={catalogue.hubRefreshedAt}>
          Hub metadata refreshed
          <span class="mono">{formatTimestamp(catalogue.hubRefreshedAt)}</span>
        </span>
      {/if}
    </div>
    <div class="footer-links">
      {#if catalogue.hubRefreshedAt}
        <a href={`${normalizedBasePath}hub-metadata.json`}>hub-metadata.json</a>
      {/if}
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href={submitUrl} target="_blank" rel="noopener noreferrer">Contributing</a>
    </div>
  </div>
</footer>

<style>
  .catalogue-footer {
    border: 1px solid var(--border-subtle);
    border-radius: var(--radius-md);
  }

  .footer-meta {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }

  .footer-meta strong {
    color: var(--text-primary);
  }
</style>
