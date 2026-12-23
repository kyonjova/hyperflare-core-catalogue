<script lang="ts">
  import { onMount } from "svelte";
  import CompareModal from "./CompareModal.svelte";
  import CoreCard from "./CoreCard.svelte";
  import CoreTable from "./CoreTable.svelte";
  import DetailDrawer from "./DetailDrawer.svelte";
  import FilterSidebar from "./FilterSidebar.svelte";
  import ModelCard from "./ModelCard.svelte";
  import { getCoreDisplayName, MAX_COMPARE_CORES } from "../lib/compare.js";
  import {
    CAPABILITY_LABELS,
    computeFacetCounts,
    filterCores,
    sortCores,
    type FilterState,
    type SortMode,
  } from "../lib/filter.js";
  import {
    formatHostLabel,
    formatLicenseLabel,
    formatTimestamp,
    lockBodyScroll,
  } from "../lib/format.js";
  import {
    addSavedView,
    getAvailableHardwarePresets,
    isHardwarePresetActive,
    loadSavedViews,
    makeDefaultSavedViewName,
    MAX_SAVED_VIEW_NAME_LENGTH,
    normalizeSavedViewQuery,
    persistSavedViews,
    removeSavedView,
    toggleHardwarePreset,
    type HardwarePreset,
    type SavedFilterView,
  } from "../lib/presets.js";
  import type { CatalogueData, NormalizedCore } from "../lib/types.js";
  import {
    createDefaultFilterState,
    createDefaultViewState,
    parseUrlState,
    serializeUrlState,
    type CatalogueViewState,
    type PageSize,
    type ViewMode,
  } from "../lib/url-state.js";
  import {
    HARDWARE_MAP,
    PRECISION_LABELS,
    RELEASE_TYPE_LABELS,
    TECHNIQUE_LABELS,
    type ReleaseType,
  } from "../lib/vocab.js";

  interface Props {
    catalogue: CatalogueData;
    basePath: string;
    contributingUrl?: string;
  }

  const REPO_URL = "https://github.com/kyonjova/hyperflare-core-catalogue";
  const DEFAULT_CONTRIBUTING_URL = `${REPO_URL}/blob/main/CONTRIBUTING.md`;

  let {
    catalogue,
    basePath,
    contributingUrl = DEFAULT_CONTRIBUTING_URL,
  }: Props = $props();

  let viewState = $state<CatalogueViewState>(createDefaultViewState());
  let selectedCore = $state<NormalizedCore | null>(null);
  let compareModalOpen = $state(false);
  let mobileFiltersOpen = $state(false);
  let mobileCloseBtn = $state<HTMLButtonElement | undefined>(undefined);
  let savedViews = $state<SavedFilterView[]>([]);
  let saveViewOpen = $state(false);
  let saveViewName = $state("");
  let saveViewInput = $state<HTMLInputElement | undefined>(undefined);

  const normalizedBasePath = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);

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
    const applyParsedUrl = (openModalIfCompare: boolean) => {
      const parsed = parseUrlState(window.location.search);
      const validCompare = parsed.compare.filter((id) => coreById.has(id));
      const sanitized: CatalogueViewState =
        validCompare.length === parsed.compare.length
          ? parsed
          : { ...parsed, compare: validCompare };
      viewState = sanitized;
      if (sanitized !== parsed) {
        syncUrl(sanitized, "replace");
      }
      if (validCompare.length < 2) {
        compareModalOpen = false;
      } else if (openModalIfCompare) {
        compareModalOpen = true;
      }
    };

    applyParsedUrl(true);
    savedViews = loadSavedViews();

    function handlePopState() {
      applyParsedUrl(false);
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
    const unlockScroll = lockBodyScroll();

    queueMicrotask(() => {
      mobileCloseBtn?.focus();
    });

    function onKeydown(event: KeyboardEvent) {
      if (event.key === "Escape" && !selectedCore && !compareModalOpen) {
        event.preventDefault();
        mobileFiltersOpen = false;
      }
    }

    window.addEventListener("keydown", onKeydown);
    return () => {
      window.removeEventListener("keydown", onKeydown);
      unlockScroll();
      if (previousFocus?.isConnected) {
        previousFocus.focus();
      }
    };
  });

  const coreById = $derived.by(() => {
    const map = new Map<string, NormalizedCore>();
    for (const core of catalogue.cores) {
      map.set(core.id, core);
    }
    return map;
  });

  const comparedCores = $derived.by<NormalizedCore[]>(() => {
    const out: NormalizedCore[] = [];
    for (const id of viewState.compare) {
      const found = coreById.get(id);
      if (found) out.push(found);
    }
    return out;
  });

  const comparedIds = $derived(new Set<string>(comparedCores.map((c) => c.id)));
  const compareLimitReached = $derived(comparedCores.length >= MAX_COMPARE_CORES);

  function handleToggleCompare(core: NormalizedCore): void {
    const currentValid = comparedCores.map((c) => c.id);
    let nextCompare: string[];
    if (comparedIds.has(core.id)) {
      nextCompare = currentValid.filter((id) => id !== core.id);
    } else {
      if (currentValid.length >= MAX_COMPARE_CORES) return;
      nextCompare = [...currentValid, core.id];
    }
    if (nextCompare.length < 2) {
      compareModalOpen = false;
    }
    updateViewState({ ...viewState, compare: nextCompare }, "replace");
  }

  function handleRemoveCompare(coreId: string): void {
    const nextCompare = comparedCores.map((c) => c.id).filter((id) => id !== coreId);
    if (nextCompare.length < 2) {
      compareModalOpen = false;
    }
    updateViewState({ ...viewState, compare: nextCompare }, "replace");
  }

  function handleClearCompare(): void {
    compareModalOpen = false;
    updateViewState({ ...viewState, compare: [] }, "replace");
  }

  function handleOpenCompareModal(): void {
    if (comparedCores.length < 2) return;
    selectedCore = null;
    compareModalOpen = true;
  }

  function handleCompareAllVisible(): void {
    if (sorted.length < 2 || sorted.length > MAX_COMPARE_CORES) return;
    selectedCore = null;
    updateViewState({ ...viewState, compare: sorted.map((c) => c.id) }, "replace");
    compareModalOpen = true;
  }

  const availablePresets = $derived(getAvailableHardwarePresets(catalogue.cores));
  const currentNormalizedQuery = $derived(normalizeSavedViewQuery(viewState));

  function handleTogglePreset(preset: HardwarePreset): void {
    handleFilterChange(toggleHardwarePreset(viewState.filters, preset));
  }

  function openSaveViewForm(): void {
    saveViewName = makeDefaultSavedViewName(viewState);
    saveViewOpen = true;
    queueMicrotask(() => {
      saveViewInput?.focus();
      saveViewInput?.select();
    });
  }

  function handleSaveViewSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const trimmed = saveViewName.trim();
    if (!trimmed) return;
    const next = addSavedView(savedViews, trimmed, viewState);
    savedViews = next;
    persistSavedViews(next);
    saveViewOpen = false;
    saveViewName = "";
  }

  function handleApplySavedView(view: SavedFilterView): void {
    const parsed = parseUrlState(view.queryString);
    updateViewState(
      {
        ...parsed,
        compare: viewState.compare,
        page: 1,
      },
      "push",
    );
  }

  function handleDeleteSavedView(id: string): void {
    const next = removeSavedView(savedViews, id);
    savedViews = next;
    persistSavedViews(next);
  }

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
    const selectedReleases = viewState.filters.release;
    if (selectedReleases.length > 0) {
      for (const core of catalogue.cores) {
        if (
          core.isDerivative &&
          selectedReleases.includes(core.releaseId) &&
          !map.has(core.variantId)
        ) {
          map.set(core.variantId, core.variantName ?? core.variantId);
        }
      }
    }
    for (const core of catalogue.cores) {
      if (core.isDerivative && !map.has(core.variantId)) {
        map.set(core.variantId, core.variantName ?? core.variantId);
      }
    }
    return map;
  });

  interface ModelGroup {
    releaseId: string;
    releaseName: string;
    company: string;
    family: string;
    type: ReleaseType;
    cores: NormalizedCore[];
    totalDownloads: number | undefined;
    totalLikes: number | undefined;
  }

  interface PagedModelGroup extends ModelGroup {
    totalCoreCount: number;
  }

  function compareNullableDesc(a: number | undefined, b: number | undefined): number {
    if (a === undefined && b === undefined) return 0;
    if (a === undefined) return 1;
    if (b === undefined) return -1;
    return b - a;
  }

  function groupCoresByRelease(cores: readonly NormalizedCore[]): ModelGroup[] {
    interface Accumulator {
      group: ModelGroup;
      seenRepos: Set<string>;
      downloadsSum: number;
      hasDownloads: boolean;
      likesSum: number;
      hasLikes: boolean;
    }

    const byId = new Map<string, Accumulator>();
    const entries: Accumulator[] = [];

    for (const core of cores) {
      let entry = byId.get(core.releaseId);
      if (!entry) {
        entry = {
          group: {
            releaseId: core.releaseId,
            releaseName: core.releaseName,
            company: core.company,
            family: core.family,
            type: core.type,
            cores: [],
            totalDownloads: undefined,
            totalLikes: undefined,
          },
          seenRepos: new Set<string>(),
          downloadsSum: 0,
          hasDownloads: false,
          likesSum: 0,
          hasLikes: false,
        };
        byId.set(core.releaseId, entry);
        entries.push(entry);
      }
      entry.group.cores.push(core);
      if (!entry.seenRepos.has(core.repoKey)) {
        entry.seenRepos.add(core.repoKey);
        if (core.hub?.downloads !== undefined) {
          entry.downloadsSum += core.hub.downloads;
          entry.hasDownloads = true;
        }
        if (core.hub?.likes !== undefined) {
          entry.likesSum += core.hub.likes;
          entry.hasLikes = true;
        }
      }
    }

    return entries.map((entry) => {
      entry.group.totalDownloads = entry.hasDownloads ? entry.downloadsSum : undefined;
      entry.group.totalLikes = entry.hasLikes ? entry.likesSum : undefined;
      return entry.group;
    });
  }

  // Filtered, sorted, grouped, faceted, and paginated derivations
  const filtered = $derived(filterCores(catalogue.cores, viewState.filters));
  const sorted = $derived(sortCores(filtered, viewState.sort));
  const modelGroups = $derived.by(() => {
    const groups = groupCoresByRelease(sorted);
    if (viewState.sort === "downloads") {
      return [...groups].sort(
        (a, b) =>
          compareNullableDesc(a.totalDownloads, b.totalDownloads) ||
          a.releaseName.localeCompare(b.releaseName) ||
          a.releaseId.localeCompare(b.releaseId),
      );
    }
    if (viewState.sort === "likes") {
      return [...groups].sort(
        (a, b) =>
          compareNullableDesc(a.totalLikes, b.totalLikes) ||
          a.releaseName.localeCompare(b.releaseName) ||
          a.releaseId.localeCompare(b.releaseId),
      );
    }
    return groups;
  });
  const facetCounts = $derived(computeFacetCounts(catalogue.cores, viewState.filters));

  const orderedCores = $derived(
    viewState.view === "cards" && viewState.groupByModel
      ? modelGroups.flatMap((g) => g.cores)
      : sorted,
  );

  const totalItems = $derived(
    viewState.view === "models" ? modelGroups.length : sorted.length,
  );

  const totalPages = $derived(
    viewState.pageSize === "all"
      ? 1
      : Math.max(1, Math.ceil(totalItems / viewState.pageSize)),
  );

  const currentPage = $derived(Math.min(Math.max(1, viewState.page), totalPages));

  const pagedModelGroups = $derived.by(() => {
    if (viewState.pageSize === "all") return modelGroups;
    const start = (currentPage - 1) * viewState.pageSize;
    return modelGroups.slice(start, start + viewState.pageSize);
  });

  const pagedCores = $derived.by(() => {
    if (viewState.pageSize === "all") return orderedCores;
    const start = (currentPage - 1) * viewState.pageSize;
    return orderedCores.slice(start, start + viewState.pageSize);
  });

  const modelGroupCoreCountById = $derived.by(() => {
    const map = new Map<string, number>();
    for (const group of modelGroups) {
      map.set(group.releaseId, group.cores.length);
    }
    return map;
  });

  const groupedPagedCores = $derived.by<PagedModelGroup[]>(() => {
    if (viewState.view !== "cards" || !viewState.groupByModel) return [];
    return groupCoresByRelease(pagedCores).map((group) => ({
      ...group,
      totalCoreCount: modelGroupCoreCountById.get(group.releaseId) ?? group.cores.length,
    }));
  });

  const selectedReleaseHeading = $derived.by(() => {
    const ids = viewState.filters.release;
    if (ids.length === 0) return "";
    return ids.map((id) => releaseNameById.get(id) ?? id).join(", ");
  });

  const rangeStart = $derived(
    totalItems === 0
      ? 0
      : viewState.pageSize === "all"
        ? 1
        : (currentPage - 1) * viewState.pageSize + 1,
  );

  const rangeEnd = $derived(
    totalItems === 0
      ? 0
      : viewState.pageSize === "all"
        ? totalItems
        : Math.min(currentPage * viewState.pageSize, totalItems),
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
        filters: createDefaultFilterState(),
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
    const resetPage = viewState.view === "models" || nextView === "models";
    updateViewState(
      {
        ...viewState,
        view: nextView,
        groupByModel: nextView === "cards" ? viewState.groupByModel : false,
        page: resetPage ? 1 : viewState.page,
      },
      "push",
    );
  }

  function handleToggleGroupByModel(): void {
    if (viewState.view !== "cards") return;
    updateViewState(
      {
        ...viewState,
        groupByModel: !viewState.groupByModel,
        page: 1,
      },
      "push",
    );
  }

  function handleSelectRelease(releaseId: string): void {
    updateViewState(
      {
        ...viewState,
        filters: {
          ...viewState.filters,
          release: [releaseId],
          variant: [],
        },
        view: "cards",
        page: 1,
      },
      "push",
    );
  }

  function handleBackToModels(): void {
    updateViewState(
      {
        ...viewState,
        filters: {
          ...viewState.filters,
          release: [],
          variant: [],
        },
        view: "models",
        groupByModel: false,
        page: 1,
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
        label: RELEASE_TYPE_LABELS[f.type],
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
        label: PRECISION_LABELS[q],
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

    for (const cap of f.capabilities) {
      chips.push({
        id: `cap:${cap}`,
        key: "Capability",
        label: CAPABILITY_LABELS[cap],
        remove: () =>
          handleFilterChange({
            capabilities: f.capabilities.filter((item) => item !== cap),
          }),
      });
    }

    for (const lic of f.license) {
      chips.push({
        id: `license:${lic}`,
        key: "License",
        label: formatLicenseLabel(lic),
        remove: () =>
          handleFilterChange({
            license: f.license.filter((item) => item !== lic),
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
    <!-- Quick hardware presets & saved views bar -->
    {#if availablePresets.length > 0 || savedViews.length > 0 || saveViewOpen}
      <div class="presets-bar" aria-label="Quick hardware presets and saved views">
        <div class="presets-bar-scroll">
          <span class="presets-bar-label">Rigs</span>
          {#each availablePresets as preset (preset.id)}
            {@const active = isHardwarePresetActive(viewState.filters, preset)}
            <button
              type="button"
              class={["preset-pill", active && "is-active"]}
              aria-pressed={active}
              onclick={() => handleTogglePreset(preset)}
            >
              <span>{preset.label}</span>
              <span class="preset-pill-count">{preset.count}</span>
            </button>
          {/each}

          {#if savedViews.length > 0}
            <span class="presets-bar-divider" aria-hidden="true"></span>
            <span class="presets-bar-label">Saved</span>
            {#each savedViews as saved (saved.id)}
              {@const isCurrent = saved.queryString === currentNormalizedQuery}
              <span class={["saved-view-chip", isCurrent && "is-active"]}>
                <button
                  type="button"
                  class="saved-view-apply"
                  aria-current={isCurrent ? "true" : undefined}
                  onclick={() => handleApplySavedView(saved)}
                >
                  <span aria-hidden="true">★</span>
                  <span>{saved.name}</span>
                </button>
                <button
                  type="button"
                  class="saved-view-delete"
                  aria-label={`Delete saved view ${saved.name}`}
                  onclick={() => handleDeleteSavedView(saved.id)}
                >
                  ×
                </button>
              </span>
            {/each}
          {/if}
        </div>

        <div class="presets-bar-actions">
          {#if saveViewOpen}
            <form class="save-view-form" onsubmit={handleSaveViewSubmit}>
              <input
                bind:this={saveViewInput}
                type="text"
                class="save-view-input"
                maxlength={MAX_SAVED_VIEW_NAME_LENGTH}
                placeholder="Name this view…"
                aria-label="Saved view name"
                bind:value={saveViewName}
                onkeydown={(e) => {
                  if (e.key === "Escape") {
                    saveViewOpen = false;
                  }
                }}
              />
              <button
                type="submit"
                class="btn btn-primary btn-sm"
                disabled={saveViewName.trim().length === 0}
              >
                Save
              </button>
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => (saveViewOpen = false)}
              >
                Cancel
              </button>
            </form>
          {:else}
            <button
              type="button"
              class="btn btn-sm btn-ghost save-view-trigger"
              onclick={openSaveViewForm}
              title="Bookmark current filters, sort, and view mode in this browser"
            >
              <span aria-hidden="true">★</span>
              <span>Save view</span>
            </button>
          {/if}
        </div>
      </div>
    {/if}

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
          {:else if viewState.view === "models"}
            {#if pagedModelGroups.length === modelGroups.length}
              {#if sorted.length === catalogue.cores.length}
                Showing <strong>{modelGroups.length}</strong>
                {modelGroups.length === 1 ? "model" : "models"} (<strong>{sorted.length}</strong>
                {sorted.length === 1 ? "core" : "cores"})
              {:else}
                Showing <strong>{modelGroups.length}</strong>
                {modelGroups.length === 1 ? "model" : "models"} (<strong>{sorted.length}</strong>
                matching {sorted.length === 1 ? "core" : "cores"})
              {/if}
            {:else}
              Showing <strong>{rangeStart}–{rangeEnd}</strong> of
              <strong>{modelGroups.length}</strong> models (<strong>{sorted.length}</strong>
              {sorted.length === 1 ? "core" : "cores"})
            {/if}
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
            aria-label={viewState.view === "models" ? "Models per page" : "Cores per page"}
            value={String(viewState.pageSize)}
            onchange={handlePageSizeChange}
          >
            <option value="18">18</option>
            <option value="36">36</option>
            <option value="all">All</option>
          </select>
        </label>

        {#if viewState.view === "cards"}
          <button
            type="button"
            class={["toolbar-group-toggle", viewState.groupByModel && "is-active"]}
            aria-pressed={viewState.groupByModel}
            onclick={handleToggleGroupByModel}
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
              <path d="M3 7h18" />
              <rect x="3" y="11" width="7" height="9" rx="1" />
              <rect x="14" y="11" width="7" height="9" rx="1" />
            </svg>
            <span>Group by model</span>
          </button>
        {/if}

        <div class="view-toggle" role="group" aria-label="View mode">
          <button
            type="button"
            class={["view-toggle-btn", viewState.view === "models" && "is-active"]}
            aria-pressed={viewState.view === "models"}
            onclick={() => handleViewChange("models")}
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
              <path d="M12 2 2 7l10 5 10-5-10-5Z" />
              <path d="m2 17 10 5 10-5" />
              <path d="m2 12 10 5 10-5" />
            </svg>
            <span>Models</span>
          </button>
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
            <span>All Cores</span>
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

    <!-- Back to all models bar (Option A drill-down) -->
    {#if viewState.view === "cards" && viewState.filters.release.length >= 1}
      <div class="back-to-models-bar">
        <button type="button" class="btn btn-sm back-to-models-btn" onclick={handleBackToModels}>
          <span aria-hidden="true">←</span>
          <span>Back to all models</span>
        </button>
        <div class="back-to-models-context">
          <span class="back-to-models-name">{selectedReleaseHeading}</span>
          <span class="badge model-card-count">
            {sorted.length} {sorted.length === 1 ? "core" : "cores"}
          </span>
          {#if viewState.filters.release.length === 1 && catalogue.releases.some((r) => r.releaseId === viewState.filters.release[0])}
            <a
              class="btn btn-sm btn-ghost"
              href={`${normalizedBasePath}models/${encodeURIComponent(viewState.filters.release[0]!)}/`}
            >
              Model page <span aria-hidden="true">→</span>
            </a>
          {/if}
          {#if sorted.length >= 2 && sorted.length <= MAX_COMPARE_CORES}
            <button
              type="button"
              class="btn btn-sm btn-compare-quick"
              onclick={handleCompareAllVisible}
            >
              Diff all {sorted.length}
            </button>
          {/if}
        </div>
      </div>
    {/if}

    <!-- Top pagination -->
    {@render paginationBar("top")}

    <!-- Results grid, table, or empty state -->
    {#if sorted.length === 0}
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
    {:else if viewState.view === "models"}
      <div class="model-grid">
        {#each pagedModelGroups as group (group.releaseId)}
          <ModelCard
            releaseId={group.releaseId}
            releaseName={group.releaseName}
            company={group.company}
            family={group.family}
            type={group.type}
            cores={group.cores}
            totalDownloads={group.totalDownloads}
            totalLikes={group.totalLikes}
            onSelectRelease={handleSelectRelease}
          />
        {/each}
      </div>
    {:else if viewState.view === "cards"}
      {#if viewState.groupByModel}
        <div class="model-group-list">
          {#each groupedPagedCores as group (group.releaseId)}
            <section class="model-group-section" aria-label={group.releaseName}>
              <header class="model-group-heading">
                <div class="model-group-heading-left">
                  <h2 class="model-group-title">{group.releaseName}</h2>
                  <span class="model-group-meta">{group.company} · {group.family}</span>
                </div>
                <span class="badge model-card-count">
                  {#if group.cores.length < group.totalCoreCount}
                    {group.cores.length} of {group.totalCoreCount} cores
                  {:else}
                    {group.cores.length} {group.cores.length === 1 ? "core" : "cores"}
                  {/if}
                </span>
              </header>
              <div class="core-grid cards-grid">
                {#each group.cores as core (core.id)}
                  <CoreCard
                    {core}
                    onSelect={(c) => (selectedCore = c)}
                    compared={comparedIds.has(core.id)}
                    compareDisabled={compareLimitReached}
                    onToggleCompare={handleToggleCompare}
                  />
                {/each}
              </div>
            </section>
          {/each}
        </div>
      {:else}
        <div class="core-grid cards-grid">
          {#each pagedCores as core (core.id)}
            <CoreCard
              {core}
              onSelect={(c) => (selectedCore = c)}
              compared={comparedIds.has(core.id)}
              compareDisabled={compareLimitReached}
              onToggleCompare={handleToggleCompare}
            />
          {/each}
        </div>
      {/if}
    {:else}
      <CoreTable
        cores={pagedCores}
        onSelect={(c) => (selectedCore = c)}
        {comparedIds}
        {compareLimitReached}
        onToggleCompare={handleToggleCompare}
      />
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
<DetailDrawer
  core={selectedCore}
  onClose={() => (selectedCore = null)}
  compared={selectedCore ? comparedIds.has(selectedCore.id) : false}
  compareDisabled={compareLimitReached}
  onToggleCompare={handleToggleCompare}
  basePath={normalizedBasePath}
/>

<!-- Floating Compare Tray -->
{#if comparedCores.length > 0 && !compareModalOpen && !selectedCore && !mobileFiltersOpen}
  <div class="compare-tray" role="region" aria-label="Selected cores for comparison">
    <div class="compare-tray-inner">
      <div class="compare-tray-left">
        <span class="compare-tray-count">
          Diff ({comparedCores.length}/{MAX_COMPARE_CORES})
        </span>
        <div class="compare-tray-chips">
          {#each comparedCores as core (core.id)}
            <span class="compare-tray-chip">
              <span class="compare-tray-chip-name">{getCoreDisplayName(core)}</span>
              <span class="compare-tray-chip-hw mono">{core.hardwareDisplay}</span>
              {#if core.build}
                <span class="compare-tray-chip-hw mono">· {core.build}</span>
              {/if}
              <button
                type="button"
                class="filter-chip-remove"
                aria-label={`Remove ${getCoreDisplayName(core)} (${core.hardwareDisplay}) from comparison`}
                onclick={() => handleRemoveCompare(core.id)}
              >
                ×
              </button>
            </span>
          {/each}
        </div>
      </div>

      <div class="compare-tray-actions">
        <button type="button" class="btn btn-sm btn-ghost" onclick={handleClearCompare}>
          Clear
        </button>
        <button
          type="button"
          class="btn btn-sm btn-primary"
          disabled={comparedCores.length < 2}
          onclick={handleOpenCompareModal}
        >
          {#if comparedCores.length < 2}
            Pick 1 more core
          {:else}
            Compare deltas ({comparedCores.length}) →
          {/if}
        </button>
      </div>
    </div>
  </div>
{/if}

<!-- Side-by-side Core Diff Modal -->
<CompareModal
  open={compareModalOpen}
  cores={comparedCores}
  onClose={() => (compareModalOpen = false)}
  onRemoveCore={handleRemoveCompare}
  onClearAll={handleClearCompare}
  onOpenDetails={(core) => {
    compareModalOpen = false;
    selectedCore = core;
  }}
/>

<!-- Catalogue footer -->
<footer
  class={[
    "site-footer catalogue-footer",
    comparedCores.length > 0 &&
      !compareModalOpen &&
      !selectedCore &&
      !mobileFiltersOpen &&
      "has-compare-tray",
  ]}
>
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
      <a href={`${normalizedBasePath}rss/`}>RSS Feed</a>
      {#if catalogue.hubRefreshedAt}
        <a href={`${normalizedBasePath}hub-metadata.json`}>hub-metadata.json</a>
      {/if}
      <a href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href={contributingUrl} target="_blank" rel="noopener noreferrer">Contributing</a>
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
