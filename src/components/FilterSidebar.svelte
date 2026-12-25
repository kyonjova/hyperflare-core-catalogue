<script module lang="ts">
  import type { FacetCounts, FilterState } from "../lib/filter.js";
  import type { NormalizedCore } from "../lib/types.js";

  export interface FilterSidebarProps {
    cores: readonly NormalizedCore[];
    filters: FilterState;
    facetCounts: FacetCounts;
    onChange: (patch: Partial<FilterState>) => void;
  }
</script>

<script lang="ts">
  import BpwSlider, { type BpwChangePayload } from "./BpwSlider.svelte";
  import {
    CAPABILITIES,
    formatComponentPrecisionLabel,
    getCoreCapabilities,
    getCoreComponentPrecisions,
    VRAM_BUDGET_TIERS,
    type CapabilityId,
    type LineageFilter,
  } from "../lib/filter.js";
  import { formatHostLabel, formatLicenseLabel } from "../lib/format.js";
  import {
    HARDWARE_LIST,
    PRECISION_LABELS,
    PRECISION_METHODS,
    RELEASE_TYPE_LABELS,
    RELEASE_TYPES,
    TECHNIQUES,
    type HardwareId,
    type PrecisionMethod,
    type ReleaseType,
    type TechniqueId,
  } from "../lib/vocab.js";

  let { cores, filters, facetCounts, onChange }: FilterSidebarProps = $props();

  let releaseSearch = $state("");
  let hideZero = $state(false);

  function toggleString<T extends string>(list: readonly T[], value: T): T[] {
    return list.includes(value)
      ? list.filter((item) => item !== value)
      : [...list, value];
  }

  function toggleNumber(list: readonly number[], value: number): number[] {
    return list.includes(value)
      ? list.filter((item) => item !== value)
      : [...list, value].sort((a, b) => a - b);
  }

  // 2. Type segmented options (hide empty modalities unless currently selected)
  const presentTypes = $derived(new Set<ReleaseType>(cores.map((c) => c.type)));

  const typeOptions = $derived.by<
    Array<{ value: ReleaseType | "all"; label: string; count: number; active: boolean }>
  >(() => {
    const totalCount = RELEASE_TYPES.reduce(
      (sum, t) => sum + (facetCounts.type[t] ?? 0),
      0,
    );
    const items: Array<{
      value: ReleaseType | "all";
      label: string;
      count: number;
      active: boolean;
    }> = [
      {
        value: "all",
        label: "All",
        count: totalCount,
        active: filters.type === "all",
      },
    ];
    for (const t of RELEASE_TYPES) {
      if (!presentTypes.has(t) && filters.type !== t) continue;
      items.push({
        value: t,
        label: RELEASE_TYPE_LABELS[t],
        count: facetCounts.type[t] ?? 0,
        active: filters.type === t,
      });
    }
    return items;
  });

  // 3. Hardware (hide dies with 0 catalogued cores unless currently selected) + auto-split Architecture when any SM maps to >1 die
  const hardwareItems = $derived.by(() => {
    const present = new Set<HardwareId>();
    for (const core of cores) present.add(core.hardware);
    for (const hwId of filters.hardware) present.add(hwId);
    return HARDWARE_LIST.filter((hw) => present.has(hw.id))
      .map((hw) => ({
        ...hw,
        checked: filters.hardware.includes(hw.id),
        count: facetCounts.hardware[hw.id] ?? 0,
      }))
      .filter((hw) => !hideZero || hw.checked || hw.count > 0);
  });

  const archToDies = $derived.by(() => {
    const map = new Map<string, Set<string>>();
    for (const core of cores) {
      let dies = map.get(core.architecture);
      if (!dies) {
        dies = new Set<string>();
        map.set(core.architecture, dies);
      }
      dies.add(core.hardware);
    }
    return map;
  });

  const showArchitectureGroup = $derived(
    Array.from(archToDies.values()).some((dies) => dies.size > 1) ||
      filters.architecture.length > 0,
  );

  const architectureItems = $derived.by(() => {
    const set = new Set<string>(archToDies.keys());
    for (const arch of filters.architecture) set.add(arch);
    return Array.from(set)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      .map((arch) => ({
        arch,
        checked: filters.architecture.includes(arch),
        count: facetCounts.architecture[arch] ?? 0,
      }))
      .filter((item) => !hideZero || item.checked || item.count > 0);
  });

  // 4. TP size options sorted ascending
  const tpItems = $derived.by(() => {
    const set = new Set<number>();
    for (const core of cores) {
      for (const t of core.tp) set.add(t);
    }
    for (const t of filters.tp) set.add(t);
    return Array.from(set)
      .sort((a, b) => a - b)
      .map((tp) => ({
        tp,
        active: filters.tp.includes(tp),
        count: facetCounts.tp[tp] ?? 0,
      }))
      .filter((item) => !hideZero || item.active || item.count > 0);
  });

  // 4b. VRAM Fit & Pure VRAM options
  const vramItems = $derived(
    VRAM_BUDGET_TIERS.map((tier) => ({
      tier,
      label: `≤ ${tier} GB`,
      active: filters.vramMaxGiB === tier,
      count: facetCounts.vram[tier] ?? 0,
    })).filter((item) => !hideZero || item.active || item.count > 0),
  );

  const isMemoryFitActive = $derived(filters.vramMaxGiB !== null || filters.pureVramOnly);

  // 5. Company -> Family -> Release hierarchy
  interface FamilyItem {
    name: string;
    checked: boolean;
    count: number;
  }

  interface CompanyGroup {
    name: string;
    checked: boolean;
    count: number;
    families: FamilyItem[];
  }

  interface ReleaseOption {
    id: string;
    name: string;
    company: string;
    family: string;
  }

  const companyTree = $derived.by<CompanyGroup[]>(() => {
    const map = new Map<string, Set<string>>();
    for (const core of cores) {
      let fams = map.get(core.company);
      if (!fams) {
        fams = new Set<string>();
        map.set(core.company, fams);
      }
      fams.add(core.family);
    }
    for (const company of filters.company) {
      if (!map.has(company)) map.set(company, new Set<string>());
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, fams]) => ({
        name,
        checked: filters.company.includes(name),
        count: facetCounts.company[name] ?? 0,
        families: Array.from(fams)
          .sort((a, b) => a.localeCompare(b))
          .map((fam) => ({
            name: fam,
            checked: filters.family.includes(fam),
            count: facetCounts.family[fam] ?? 0,
          }))
          .filter((fam) => !hideZero || fam.checked || fam.count > 0),
      }))
      .filter((group) => !hideZero || group.checked || group.count > 0 || group.families.length > 0);
  });

  const orphanedSelectedFamilies = $derived.by<FamilyItem[]>(() => {
    const known = new Set<string>();
    for (const group of companyTree) {
      for (const fam of group.families) known.add(fam.name);
    }
    return filters.family
      .filter((fam) => !known.has(fam))
      .map((fam) => ({
        name: fam,
        checked: true,
        count: facetCounts.family[fam] ?? 0,
      }));
  });

  const allReleases = $derived.by<ReleaseOption[]>(() => {
    const map = new Map<string, ReleaseOption>();
    for (const core of cores) {
      if (!map.has(core.releaseId)) {
        map.set(core.releaseId, {
          id: core.releaseId,
          name: core.releaseName,
          company: core.company,
          family: core.family,
        });
      }
    }
    for (const relId of filters.release) {
      if (!map.has(relId)) {
        map.set(relId, {
          id: relId,
          name: relId,
          company: "",
          family: "",
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  });

  const scopedReleases = $derived.by(() => {
    const hasCompany = filters.company.length > 0;
    const hasFamily = filters.family.length > 0;
    return allReleases.filter((rel) => {
      if (filters.release.includes(rel.id)) return true;
      if (hasCompany && !filters.company.includes(rel.company)) return false;
      if (hasFamily && !filters.family.includes(rel.family)) return false;
      return true;
    });
  });

  const showReleaseSearch = $derived(
    scopedReleases.length > 6 || releaseSearch.trim().length > 0,
  );

  const visibleReleases = $derived.by(() => {
    const needle = releaseSearch.trim().toLowerCase();
    const list =
      needle.length === 0
        ? scopedReleases
        : scopedReleases.filter(
            (rel) =>
              filters.release.includes(rel.id) ||
              rel.name.toLowerCase().includes(needle) ||
              rel.id.toLowerCase().includes(needle) ||
              rel.company.toLowerCase().includes(needle) ||
              rel.family.toLowerCase().includes(needle),
          );
    return list
      .map((rel) => ({
        ...rel,
        checked: filters.release.includes(rel.id),
        count: facetCounts.release[rel.id] ?? 0,
      }))
      .filter((rel) => !hideZero || rel.checked || rel.count > 0);
  });

  // 6. Publishers sorted by total catalogue frequency desc, then name asc (stable order)
  const publisherItems = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const core of cores) {
      totals.set(core.publisher, (totals.get(core.publisher) ?? 0) + 1);
    }
    for (const pub of filters.publisher) {
      if (!totals.has(pub)) totals.set(pub, 0);
    }
    return Array.from(totals.keys())
      .sort(
        (a, b) => (totals.get(b) ?? 0) - (totals.get(a) ?? 0) || a.localeCompare(b),
      )
      .map((name) => ({
        name,
        checked: filters.publisher.includes(name),
        count: facetCounts.publisher[name] ?? 0,
      }))
      .filter((pub) => !hideZero || pub.checked || pub.count > 0);
  });

  // 7. Quantization methods in canonical PRECISION_METHODS order
  const quantItems = $derived.by(() => {
    const present = new Set<PrecisionMethod>();
    for (const core of cores) present.add(core.quant.method);
    for (const q of filters.quant) present.add(q);
    return PRECISION_METHODS.filter((method) => present.has(method))
      .map((method) => ({
        method,
        label: PRECISION_LABELS[method],
        checked: filters.quant.includes(method),
        count: facetCounts.quant[method] ?? 0,
      }))
      .filter((item) => !hideZero || item.checked || item.count > 0);
  });

  // 7b. Component-level precision overrides (collapsed by default; sorted by frequency desc then label asc)
  const componentItems = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const core of cores) {
      for (const comp of getCoreComponentPrecisions(core)) {
        totals.set(comp, (totals.get(comp) ?? 0) + 1);
      }
    }
    for (const comp of filters.components) {
      if (!totals.has(comp)) totals.set(comp, 0);
    }
    return Array.from(totals.keys())
      .sort(
        (a, b) =>
          (totals.get(b) ?? 0) - (totals.get(a) ?? 0) ||
          formatComponentPrecisionLabel(a).localeCompare(formatComponentPrecisionLabel(b)),
      )
      .map((key) => ({
        key,
        label: formatComponentPrecisionLabel(key),
        checked: filters.components.includes(key),
        count: facetCounts.components[key] ?? 0,
      }))
      .filter((item) => !hideZero || item.checked || item.count > 0);
  });

  // 8. Techniques
  const techniqueItems = $derived(
    TECHNIQUES.map((tech) => ({
      ...tech,
      checked: filters.techniques.includes(tech.id),
      count: facetCounts.techniques[tech.id] ?? 0,
    })).filter((tech) => !hideZero || tech.checked || tech.count > 0),
  );

  // 8b. Capabilities (Vision / Multimodal, Speculative Decoding — auto-hidden if none present)
  const capabilityItems = $derived.by(() => {
    const present = new Set<CapabilityId>();
    for (const core of cores) {
      for (const cap of getCoreCapabilities(core)) present.add(cap);
    }
    for (const cap of filters.capabilities) present.add(cap);
    return CAPABILITIES.filter((cap) => present.has(cap.id))
      .map((cap) => ({
        ...cap,
        checked: filters.capabilities.includes(cap.id),
        count: facetCounts.capabilities[cap.id] ?? 0,
      }))
      .filter((cap) => !hideZero || cap.checked || cap.count > 0);
  });

  // 8c. License (Hub-derived, sorted by frequency desc then label asc; auto-hidden when absent)
  const licenseItems = $derived.by(() => {
    const totals = new Map<string, number>();
    for (const core of cores) {
      const lic = core.hub?.license;
      if (lic) totals.set(lic, (totals.get(lic) ?? 0) + 1);
    }
    for (const lic of filters.license) {
      if (!totals.has(lic)) totals.set(lic, 0);
    }
    return Array.from(totals.keys())
      .sort(
        (a, b) =>
          (totals.get(b) ?? 0) - (totals.get(a) ?? 0) ||
          formatLicenseLabel(a).localeCompare(formatLicenseLabel(b)),
      )
      .map((slug) => ({
        slug,
        label: formatLicenseLabel(slug),
        checked: filters.license.includes(slug),
        count: facetCounts.license[slug] ?? 0,
      }))
      .filter((lic) => !hideZero || lic.checked || lic.count > 0);
  });

  // 9. BPW max bound
  const maxBpwBound = $derived.by(() => {
    let maxListed = 0;
    for (const core of cores) {
      if (core.quant.bpw !== undefined && core.quant.bpw > maxListed) {
        maxListed = core.quant.bpw;
      }
    }
    return Math.max(8, Math.ceil(maxListed));
  });

  const isBpwActive = $derived(
    filters.bpwMin !== null || filters.bpwMax !== null || !filters.includeUnlistedBpw,
  );

  // 10. Lineage + release-scoped named Variants
  const LINEAGE_OPTIONS: ReadonlyArray<{ id: LineageFilter; label: string }> = [
    { id: "base", label: "Base models" },
    { id: "derivative", label: "Derivatives & fine-tunes" },
  ];

  const lineageItems = $derived(
    LINEAGE_OPTIONS.map((item) => ({
      ...item,
      checked: filters.lineage.includes(item.id),
      count: facetCounts.lineage[item.id] ?? 0,
    })).filter((item) => !hideZero || item.checked || item.count > 0),
  );

  interface VariantItem {
    id: string;
    label: string;
    releaseNames: string[];
    checked: boolean;
    count: number;
  }

  const scopedVariants = $derived.by<VariantItem[]>(() => {
    const map = new Map<string, { label: string; releases: Set<string> }>();

    if (filters.release.length > 0) {
      for (const core of cores) {
        if (!filters.release.includes(core.releaseId)) continue;
        if (!core.isDerivative) continue;
        let entry = map.get(core.variantId);
        if (!entry) {
          entry = {
            label: core.variantName ?? core.variantId,
            releases: new Set<string>(),
          };
          map.set(core.variantId, entry);
        }
        entry.releases.add(core.releaseName);
      }
    }

    // Always expose currently selected variants so URL-seeded or active variants can be unchecked
    for (const varId of filters.variant) {
      if (!map.has(varId)) {
        const match = cores.find((c) => c.variantId === varId);
        map.set(varId, {
          label: match?.variantName ?? varId,
          releases: new Set(match ? [match.releaseName] : []),
        });
      }
    }

    return Array.from(map.entries())
      .map(([id, info]) => ({
        id,
        label: info.label,
        releaseNames: Array.from(info.releases).sort((a, b) => a.localeCompare(b)),
        checked: filters.variant.includes(id),
        count: facetCounts.variant[id] ?? 0,
      }))
      .filter((v) => !hideZero || v.checked || v.count > 0)
      .sort((a, b) => a.label.localeCompare(b.label));
  });

  // 11. Host (auto-hidden while only one host exists and no host filter is active)
  const uniqueHostCount = $derived.by(() => {
    const hosts = new Set<string>();
    for (const core of cores) hosts.add(core.host);
    for (const host of filters.host) hosts.add(host);
    return hosts.size;
  });

  const hostItems = $derived.by(() => {
    const hosts = new Set<string>();
    for (const core of cores) hosts.add(core.host);
    for (const host of filters.host) hosts.add(host);
    return Array.from(hosts)
      .sort((a, b) => a.localeCompare(b))
      .map((host) => ({
        host,
        label: formatHostLabel(host),
        checked: filters.host.includes(host),
        count: facetCounts.host[host] ?? 0,
      }))
      .filter((item) => !hideZero || item.checked || item.count > 0);
  });

  function handleReleaseToggle(releaseId: string): void {
    const nextReleases = toggleString(filters.release, releaseId);
    if (filters.variant.length > 0 && nextReleases.length < filters.release.length) {
      const validVariants = new Set<string>();
      for (const core of cores) {
        if (nextReleases.includes(core.releaseId) && core.isDerivative) {
          validVariants.add(core.variantId);
        }
      }
      const nextVariants =
        nextReleases.length === 0
          ? []
          : filters.variant.filter((v) => validVariants.has(v));
      onChange({ release: nextReleases, variant: nextVariants });
      return;
    }
    onChange({ release: nextReleases });
  }

  function handleBpwChange(next: BpwChangePayload): void {
    onChange({
      bpwMin: next.bpwMin,
      bpwMax: next.bpwMax,
      includeUnlistedBpw: next.includeUnlistedBpw,
    });
  }

  const isModelGroupActive = $derived(
    filters.company.length > 0 ||
      filters.family.length > 0 ||
      filters.release.length > 0,
  );
  const isLineageGroupActive = $derived(
    filters.lineage.length > 0 || filters.variant.length > 0,
  );
</script>

{#snippet chevron()}
  <svg
    class="filter-chevron"
    viewBox="0 0 20 20"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path d="m5 7.5 5 5 5-5" />
  </svg>
{/snippet}

<aside class="filter-sidebar" aria-label="Catalogue filters">
  <!-- 1. Search box -->
  <div class="filter-search-wrap">
    <span class="filter-search-icon" aria-hidden="true">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        focusable="false"
      >
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
    </span>
    <input
      type="text"
      inputmode="search"
      class="filter-search-input"
      placeholder="Search models, repos, quant…"
      aria-label="Search models, repositories, hardware, quantization, or notes"
      value={filters.query}
      oninput={(e) => onChange({ query: e.currentTarget.value })}
    />
    {#if filters.query.length > 0}
      <button
        type="button"
        class="filter-search-clear"
        aria-label="Clear search query"
        onclick={() => onChange({ query: "" })}
      >
        ×
      </button>
    {/if}
  </div>

  <!-- 2. Type underline tabs + Hide 0 toggle -->
  <div class="sidebar-top-controls">
    <div class="segmented-control" role="group" aria-label="Model type">
      {#each typeOptions as opt (opt.value)}
        <button
          type="button"
          class={["segmented-btn", opt.active && "is-active"]}
          aria-pressed={opt.active}
          title="{opt.label} ({opt.count})"
          onclick={() => onChange({ type: opt.value })}
        >
          {opt.label}
        </button>
      {/each}
    </div>

    <label class="hide-zero-toggle" title="Hide filter options with 0 matching cores">
      <input type="checkbox" class="filter-checkbox" bind:checked={hideZero} />
      <span>Hide 0</span>
    </label>
  </div>

  <!-- 3. Hardware (with SM & aliases) -->
  {#if hardwareItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Hardware</span>
        <span class="filter-summary-right">
          {#if filters.hardware.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="filter-scroll-list">
          {#each hardwareItems as hw (hw.id)}
            <label class={["filter-option", hw.count === 0 && !hw.checked && "is-disabled"]}>
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={hw.checked}
                  onchange={() =>
                    onChange({
                      hardware: toggleString<HardwareId>(filters.hardware, hw.id),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{hw.display} · {hw.architecture}</span>
                  {#if hw.aliases.length > 0}
                    <span class="filter-option-sub">{hw.aliases.join(" / ")}</span>
                  {/if}
                </span>
              </span>
              <span class="filter-count">{hw.count}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 3b. Architecture (auto-shown ONLY when an SM maps to >1 die in the dataset) -->
  {#if showArchitectureGroup && architectureItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Architecture</span>
        <span class="filter-summary-right">
          {#if filters.architecture.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        {#each architectureItems as item (item.arch)}
          <label
            class={[
              "filter-option",
              item.count === 0 && !item.checked && "is-disabled",
            ]}
          >
            <span class="filter-option-main">
              <input
                type="checkbox"
                class="filter-checkbox"
                checked={item.checked}
                onchange={() =>
                  onChange({
                    architecture: toggleString(filters.architecture, item.arch),
                  })}
              />
              <span class="filter-option-text">
                <span class="filter-option-label mono">{item.arch}</span>
              </span>
            </span>
            <span class="filter-count">{item.count}</span>
          </label>
        {/each}
      </div>
    </details>
  {/if}

  <!-- 4. TP size -->
  {#if tpItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>TP Size</span>
        <span class="filter-summary-right">
          {#if filters.tp.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="tp-pills" role="group" aria-label="Tensor parallel sizes">
          {#each tpItems as item (item.tp)}
            <button
              type="button"
              class={[
                "tp-pill",
                item.active && "is-active",
                item.count === 0 && !item.active && "is-disabled",
              ]}
              aria-pressed={item.active}
              onclick={() => onChange({ tp: toggleNumber(filters.tp, item.tp) })}
            >
              <span>TP{item.tp}</span>
              <span class="tp-pill-count">{item.count}</span>
            </button>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 4b. Memory & VRAM Fit -->
  <details class="filter-group" open>
    <summary class="filter-summary">
      <span>VRAM &amp; Memory Fit</span>
      <span class="filter-summary-right">
        {#if isMemoryFitActive}
          <span class="filter-active-dot" aria-hidden="true"></span>
        {/if}
        {@render chevron()}
      </span>
    </summary>
    <div class="filter-group-body">
      {#if vramItems.length > 0}
        <div class="tp-pills" role="group" aria-label="Per-GPU VRAM budget">
          {#each vramItems as item (item.tier)}
            <button
              type="button"
              class={[
                "tp-pill",
                item.active && "is-active",
                item.count === 0 && !item.active && "is-disabled",
              ]}
              aria-pressed={item.active}
              title={`Cores fitting within ${item.tier} GB per GPU`}
              onclick={() =>
                onChange({
                  vramMaxGiB: item.active ? null : item.tier,
                })}
            >
              <span>{item.label}</span>
              <span class="tp-pill-count">{item.count}</span>
            </button>
          {/each}
        </div>
      {/if}

      <label
        class={[
          "filter-option",
          facetCounts.pureVram === 0 && !filters.pureVramOnly && "is-disabled",
        ]}
        title="Hide cores that spill routed experts or KV to host RAM (-pool)"
      >
        <span class="filter-option-main">
          <input
            type="checkbox"
            class="filter-checkbox"
            checked={filters.pureVramOnly}
            onchange={(e) => onChange({ pureVramOnly: e.currentTarget.checked })}
          />
          <span class="filter-option-text">
            <span class="filter-option-label">Pure VRAM only</span>
            <span class="filter-option-sub">Hide host-RAM offload (-pool)</span>
          </span>
        </span>
        <span class="filter-count">{facetCounts.pureVram}</span>
      </label>
    </div>
  </details>

  <!-- 5. Company -> Family -> Release nested selector -->
  <details class="filter-group" open>
    <summary class="filter-summary">
      <span>Company &amp; Model</span>
      <span class="filter-summary-right">
        {#if isModelGroupActive}
          <span class="filter-active-dot" aria-hidden="true"></span>
        {/if}
        {@render chevron()}
      </span>
    </summary>
    <div class="filter-group-body">
      <div class="filter-scroll-list">
        {#each companyTree as group (group.name)}
          <div>
            <label
              class={[
                "filter-option",
                group.count === 0 && !group.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={group.checked}
                  onchange={() =>
                    onChange({
                      company: toggleString(filters.company, group.name),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{group.name}</span>
                </span>
              </span>
              <span class="filter-count">{group.count}</span>
            </label>

            {#if group.families.length > 0}
              <div class="filter-nested">
                {#each group.families as fam (fam.name)}
                  <label
                    class={[
                      "filter-option",
                      fam.count === 0 && !fam.checked && "is-disabled",
                    ]}
                  >
                    <span class="filter-option-main">
                      <input
                        type="checkbox"
                        class="filter-checkbox"
                        checked={fam.checked}
                        onchange={() =>
                          onChange({
                            family: toggleString(filters.family, fam.name),
                          })}
                      />
                      <span class="filter-option-text">
                        <span class="filter-option-label">{fam.name}</span>
                      </span>
                    </span>
                    <span class="filter-count">{fam.count}</span>
                  </label>
                {/each}
              </div>
            {/if}
          </div>
        {/each}

        {#if orphanedSelectedFamilies.length > 0}
          {#each orphanedSelectedFamilies as fam (fam.name)}
            <label class="filter-option">
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={fam.checked}
                  onchange={() =>
                    onChange({
                      family: toggleString(filters.family, fam.name),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{fam.name}</span>
                </span>
              </span>
              <span class="filter-count">{fam.count}</span>
            </label>
          {/each}
        {/if}
      </div>

      <div class="filter-sub-label">Releases</div>
      {#if showReleaseSearch}
        <input
          type="text"
          class="filter-release-search"
          placeholder="Filter releases…"
          aria-label="Filter releases by name"
          bind:value={releaseSearch}
        />
      {/if}
      <div class="filter-scroll-list">
        {#each visibleReleases as rel (rel.id)}
          <label
            class={[
              "filter-option",
              rel.count === 0 && !rel.checked && "is-disabled",
            ]}
          >
            <span class="filter-option-main">
              <input
                type="checkbox"
                class="filter-checkbox"
                checked={rel.checked}
                onchange={() => handleReleaseToggle(rel.id)}
              />
              <span class="filter-option-text">
                <span class="filter-option-label">{rel.name}</span>
              </span>
            </span>
            <span class="filter-count">{rel.count}</span>
          </label>
        {:else}
          <span class="filter-option-sub">No matching releases</span>
        {/each}
      </div>
    </div>
  </details>

  <!-- 6. Publisher -->
  {#if publisherItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Publisher</span>
        <span class="filter-summary-right">
          {#if filters.publisher.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="filter-scroll-list">
          {#each publisherItems as pub (pub.name)}
            <label
              class={[
                "filter-option",
                pub.count === 0 && !pub.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={pub.checked}
                  onchange={() =>
                    onChange({
                      publisher: toggleString(filters.publisher, pub.name),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{pub.name}</span>
                </span>
              </span>
              <span class="filter-count">{pub.count}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 7. Quantization method -->
  {#if quantItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Quantization</span>
        <span class="filter-summary-right">
          {#if filters.quant.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="filter-scroll-list">
          {#each quantItems as item (item.method)}
            <label
              class={[
                "filter-option",
                item.count === 0 && !item.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={item.checked}
                  onchange={() =>
                    onChange({
                      quant: toggleString<PrecisionMethod>(filters.quant, item.method),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{item.label}</span>
                </span>
              </span>
              <span class="filter-count">{item.count}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 7b. Component Precision (collapsed by default; auto-hidden when none present) -->
  {#if componentItems.length > 0}
    <details class="filter-group">
      <summary class="filter-summary">
        <span>Component Precision</span>
        <span class="filter-summary-right">
          {#if filters.components.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="filter-scroll-list">
          {#each componentItems as comp (comp.key)}
            <label
              class={[
                "filter-option",
                comp.count === 0 && !comp.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={comp.checked}
                  onchange={() =>
                    onChange({
                      components: toggleString(filters.components, comp.key),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{comp.label}</span>
                </span>
              </span>
              <span class="filter-count">{comp.count}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 8. Techniques -->
  {#if techniqueItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Techniques</span>
        <span class="filter-summary-right">
          {#if filters.techniques.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        {#each techniqueItems as tech (tech.id)}
          <label
            class={[
              "filter-option",
              tech.count === 0 && !tech.checked && "is-disabled",
            ]}
          >
            <span class="filter-option-main">
              <input
                type="checkbox"
                class="filter-checkbox"
                checked={tech.checked}
                onchange={() =>
                  onChange({
                    techniques: toggleString<TechniqueId>(
                      filters.techniques,
                      tech.id,
                    ),
                  })}
              />
              <span class="filter-option-text">
                <span class="filter-option-label">{tech.display}</span>
              </span>
            </span>
            <span class="filter-count">{tech.count}</span>
          </label>
        {/each}
      </div>
    </details>
  {/if}

  <!-- 8b. Capabilities (auto-hidden when none present) -->
  {#if capabilityItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Capabilities</span>
        <span class="filter-summary-right">
          {#if filters.capabilities.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        {#each capabilityItems as cap (cap.id)}
          <label
            class={[
              "filter-option",
              cap.count === 0 && !cap.checked && "is-disabled",
            ]}
          >
            <span class="filter-option-main">
              <input
                type="checkbox"
                class="filter-checkbox"
                checked={cap.checked}
                onchange={() =>
                  onChange({
                    capabilities: toggleString<CapabilityId>(
                      filters.capabilities,
                      cap.id,
                    ),
                  })}
              />
              <span class="filter-option-text">
                <span class="filter-option-label">{cap.display}</span>
              </span>
            </span>
            <span class="filter-count">{cap.count}</span>
          </label>
        {/each}
      </div>
    </details>
  {/if}

  <!-- 8c. License (collapsed by default; auto-hidden when no Hub license data present) -->
  {#if licenseItems.length > 0}
    <details class="filter-group">
      <summary class="filter-summary">
        <span>License</span>
        <span class="filter-summary-right">
          {#if filters.license.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        <div class="filter-scroll-list">
          {#each licenseItems as lic (lic.slug)}
            <label
              class={[
                "filter-option",
                lic.count === 0 && !lic.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={lic.checked}
                  onchange={() =>
                    onChange({
                      license: toggleString(filters.license, lic.slug),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{lic.label}</span>
                </span>
              </span>
              <span class="filter-count">{lic.count}</span>
            </label>
          {/each}
        </div>
      </div>
    </details>
  {/if}

  <!-- 9. BPW (collapsed by default!) -->
  <details class="filter-group">
    <summary class="filter-summary">
      <span>BPW</span>
      <span class="filter-summary-right">
        {#if isBpwActive}
          <span class="filter-active-dot" aria-hidden="true"></span>
        {/if}
        {@render chevron()}
      </span>
    </summary>
    <div class="filter-group-body">
      <BpwSlider
        minBound={1}
        maxBound={maxBpwBound}
        bpwMin={filters.bpwMin}
        bpwMax={filters.bpwMax}
        includeUnlistedBpw={filters.includeUnlistedBpw}
        onChange={handleBpwChange}
      />
    </div>
  </details>

  <!-- 10. Lineage + release-scoped Variants -->
  <details class="filter-group" open>
    <summary class="filter-summary">
      <span>Lineage</span>
      <span class="filter-summary-right">
        {#if isLineageGroupActive}
          <span class="filter-active-dot" aria-hidden="true"></span>
        {/if}
        {@render chevron()}
      </span>
    </summary>
    <div class="filter-group-body">
      {#each lineageItems as item (item.id)}
        <label
          class={[
            "filter-option",
            item.count === 0 && !item.checked && "is-disabled",
          ]}
        >
          <span class="filter-option-main">
            <input
              type="checkbox"
              class="filter-checkbox"
              checked={item.checked}
              onchange={() =>
                onChange({
                  lineage: toggleString<LineageFilter>(filters.lineage, item.id),
                })}
            />
            <span class="filter-option-text">
              <span class="filter-option-label">{item.label}</span>
            </span>
          </span>
          <span class="filter-count">{item.count}</span>
        </label>
      {/each}

      {#if scopedVariants.length > 0}
        <div class="filter-sub-label">Variants</div>
        <div class="filter-scroll-list">
          {#each scopedVariants as variant (variant.id)}
            <label
              class={[
                "filter-option",
                variant.count === 0 && !variant.checked && "is-disabled",
              ]}
            >
              <span class="filter-option-main">
                <input
                  type="checkbox"
                  class="filter-checkbox"
                  checked={variant.checked}
                  onchange={() =>
                    onChange({
                      variant: toggleString(filters.variant, variant.id),
                    })}
                />
                <span class="filter-option-text">
                  <span class="filter-option-label">{variant.label}</span>
                  {#if filters.release.length > 1 && variant.releaseNames.length > 0}
                    <span class="filter-option-sub">
                      {variant.releaseNames.join(", ")}
                    </span>
                  {/if}
                </span>
              </span>
              <span class="filter-count">{variant.count}</span>
            </label>
          {/each}
        </div>
      {/if}
    </div>
  </details>

  <!-- 11. Host (auto-hidden while uniqueHostCount <= 1 and no host filter is active) -->
  {#if (uniqueHostCount > 1 || filters.host.length > 0) && hostItems.length > 0}
    <details class="filter-group" open>
      <summary class="filter-summary">
        <span>Host</span>
        <span class="filter-summary-right">
          {#if filters.host.length > 0}
            <span class="filter-active-dot" aria-hidden="true"></span>
          {/if}
          {@render chevron()}
        </span>
      </summary>
      <div class="filter-group-body">
        {#each hostItems as item (item.host)}
          <label
            class={[
              "filter-option",
              item.count === 0 && !item.checked && "is-disabled",
            ]}
          >
            <span class="filter-option-main">
              <input
                type="checkbox"
                class="filter-checkbox"
                checked={item.checked}
                onchange={() =>
                  onChange({
                    host: toggleString(filters.host, item.host),
                  })}
              />
              <span class="filter-option-text">
                <span class="filter-option-label">{item.label}</span>
              </span>
            </span>
            <span class="filter-count">{item.count}</span>
          </label>
        {/each}
      </div>
    </details>
  {/if}
</aside>
