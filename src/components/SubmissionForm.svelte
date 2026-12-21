<script module lang="ts">
  import type { ReleaseType } from "../lib/vocab.js";

  export interface RecipeSuggestion {
    company: string;
    family: string;
    name: string;
    type: ReleaseType;
    base_model: string;
  }
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { slugify } from "../lib/slug.js";
  import {
    applySubmissionToYaml,
    buildPrefilledIssueUrl,
    MAX_CORES_PER_SUBMISSION,
    resolveTargetReleasePath,
    validateSubmissionPayload,
    type SubmissionCoreInput,
    type SubmissionPayload,
    type SubmissionReleaseInput,
    type SubmissionVariantInput,
  } from "../lib/submission.js";
  import type {
    NormalizedCore,
    NormalizedRelease,
    QuantComponent,
    QuantInfo,
    ValidationIssue,
  } from "../lib/types.js";
  import {
    COMPONENT_SCOPES,
    HARDWARE_LIST,
    PRECISION_METHODS,
    RELEASE_TYPES,
    TECHNIQUES,
    type ComponentScope,
    type HardwareId,
    type PrecisionMethod,
    type ReleaseType,
    type TechniqueId,
  } from "../lib/vocab.js";

  interface Props {
    releases: readonly NormalizedRelease[];
    cores: readonly NormalizedCore[];
    recipeSuggestions: readonly RecipeSuggestion[];
    repoSlug?: string;
    basePath: string;
  }

  interface QuantComponentDraft {
    uid: number;
    scope: ComponentScope;
    method: PrecisionMethod;
    bpwText: string;
  }

  interface CoreDraft {
    uid: number;
    url: string;
    hardware: HardwareId;
    build: string;
    tpText: string;
    quantMethod: PrecisionMethod;
    quantBpwText: string;
    quantComponents: QuantComponentDraft[];
    quantDetails: string;
    techniques: TechniqueId[];
    notes: string;
  }

  const DEFAULT_REPO_SLUG = "kyonjova/hyperflare-core-catalogue";
  const COMMON_TP_VALUES = [1, 2, 3, 4, 6, 8, 16] as const;
  const MAX_QUANT_COMPONENTS = 32;

  const QUANT_LABELS: Partial<Record<PrecisionMethod, string>> = {
    trellismx: "TrellisMX",
    mixed: "Mixed",
    other: "Other",
    unknown: "Unknown",
  };

  function formatQuantLabel(method: PrecisionMethod): string {
    return QUANT_LABELS[method] ?? method.toUpperCase();
  }

  function formatHardwareOption(hw: (typeof HARDWARE_LIST)[number]): string {
    const primaryAlias = hw.aliases[0];
    return primaryAlias
      ? `${hw.display} · ${hw.architecture} (${primaryAlias})`
      : `${hw.display} · ${hw.architecture}`;
  }

  function parseTpText(raw: string): number[] {
    return raw
      .split(/[,\s]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0)
      .map((token) => Number(token));
  }

  function parseOptionalNumber(raw: string | number | null | undefined): number | undefined {
    if (raw === null || raw === undefined) return undefined;
    const trimmed = String(raw).trim();
    if (trimmed.length === 0) return undefined;
    return Number(trimmed);
  }

  let {
    releases,
    cores,
    recipeSuggestions,
    repoSlug = DEFAULT_REPO_SLUG,
    basePath,
  }: Props = $props();

  const normalizedBasePath = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);
  const todayIso = new Date().toISOString().slice(0, 10);

  let nextUid = 1;
  function allocUid(): number {
    return nextUid++;
  }

  function createCoreDraft(hardware: HardwareId = "gb10"): CoreDraft {
    return {
      uid: allocUid(),
      url: "",
      hardware,
      build: "",
      tpText: "1",
      quantMethod: "nvfp4",
      quantBpwText: "",
      quantComponents: [],
      quantDetails: "",
      techniques: [],
      notes: "",
    };
  }

  // Step 1: Release state
  let releaseMode = $state<"existing" | "new">(releases.length > 0 ? "existing" : "new");
  let selectedReleaseId = $state<string>(releases[0]?.releaseId ?? "");
  let releaseSearch = $state<string>("");
  let onlySkeletonReleases = $state<boolean>(false);

  let newName = $state<string>("");
  let newCompany = $state<string>("");
  let newFamily = $state<string>("");
  let newType = $state<ReleaseType>("llm");
  let newBaseModel = $state<string>("");
  let selectedRecipeIdx = $state<string>("");

  // Step 2: Variant state
  let variantMode = $state<"base" | "existing" | "new">("base");
  let existingVariantId = $state<string>("");
  let newVariantName = $state<string>("");
  let newVariantId = $state<string>("");
  let variantIdManuallyEdited = $state<boolean>(false);
  let newVariantBaseModel = $state<string>("");

  // Step 3: Core entries state
  let coreDrafts = $state<CoreDraft[]>([createCoreDraft("gb10")]);

  // Clipboard feedback state
  let copiedYaml = $state<boolean>(false);
  let copiedIssueBody = $state<boolean>(false);
  let copyYamlTimer: ReturnType<typeof setTimeout> | undefined;
  let copyBodyTimer: ReturnType<typeof setTimeout> | undefined;

  onDestroy(() => {
    if (copyYamlTimer) clearTimeout(copyYamlTimer);
    if (copyBodyTimer) clearTimeout(copyBodyTimer);
  });

  // Lookup helpers
  const releaseById = $derived.by(() => {
    const map = new Map<string, NormalizedRelease>();
    for (const rel of releases) {
      map.set(rel.releaseId, rel);
    }
    return map;
  });

  const existingCompanies = $derived(
    Array.from(new Set(releases.map((r) => r.company))).sort((a, b) => a.localeCompare(b)),
  );

  const existingFamilies = $derived(
    Array.from(new Set(releases.map((r) => r.family))).sort((a, b) => a.localeCompare(b)),
  );

  const skeletonReleaseCount = $derived(releases.filter((r) => r.coreCount === 0).length);

  const filteredReleases = $derived.by(() => {
    const q = releaseSearch.trim().toLowerCase();
    return releases.filter((rel) => {
      if (onlySkeletonReleases && rel.coreCount > 0) return false;
      if (!q) return true;
      return (
        rel.name.toLowerCase().includes(q) ||
        rel.company.toLowerCase().includes(q) ||
        rel.family.toLowerCase().includes(q) ||
        rel.releaseId.toLowerCase().includes(q) ||
        rel.type.toLowerCase().includes(q)
      );
    });
  });

  const groupedFilteredReleases = $derived.by(() => {
    const groups = new Map<string, NormalizedRelease[]>();
    for (const rel of filteredReleases) {
      const list = groups.get(rel.company) ?? [];
      list.push(rel);
      groups.set(rel.company, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  });

  const selectedRelease = $derived(
    releaseMode === "existing" ? (releaseById.get(selectedReleaseId) ?? null) : null,
  );

  const selectedReleaseVariants = $derived.by(() => {
    if (!selectedRelease) return [] as Array<{ id: string; name: string; base_model?: string }>;
    return Object.entries(selectedRelease.variants)
      .map(([id, meta]) => ({ id, name: meta.name, base_model: meta.base_model }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  const hasExistingVariants = $derived(
    releaseMode === "existing" && selectedReleaseVariants.length > 0,
  );

  const collidingExistingRelease = $derived.by(() => {
    if (releaseMode !== "new") return null;
    const candidateId = slugify(newName.trim());
    if (!candidateId) return null;
    return releaseById.get(candidateId) ?? null;
  });

  // Build SubmissionPayload reactively
  const payload = $derived.by<SubmissionPayload>(() => {
    const release: SubmissionReleaseInput =
      releaseMode === "existing"
        ? { mode: "existing", releaseId: selectedReleaseId }
        : {
            mode: "new",
            name: newName,
            company: newCompany,
            family: newFamily,
            type: newType,
            base_model: newBaseModel,
          };

    let variant: SubmissionVariantInput;
    if (variantMode === "existing" && hasExistingVariants) {
      variant = { mode: "existing", variantId: existingVariantId };
    } else if (variantMode === "new") {
      const trimmedBase = newVariantBaseModel.trim();
      variant = {
        mode: "new",
        id: newVariantId,
        name: newVariantName,
        ...(trimmedBase.length > 0 ? { base_model: trimmedBase } : {}),
      };
    } else {
      variant = { mode: "base" };
    }

    const submissionCores: SubmissionCoreInput[] = coreDrafts.map((draft) => {
      const quant: QuantInfo = {
        method: draft.quantMethod,
      };
      const parsedBpw = parseOptionalNumber(draft.quantBpwText);
      if (parsedBpw !== undefined) {
        quant.bpw = parsedBpw;
      }
      if (draft.quantComponents.length > 0) {
        quant.components = draft.quantComponents.map((comp) => {
          const entry: QuantComponent = {
            scope: comp.scope,
            method: comp.method,
          };
          const compBpw = parseOptionalNumber(comp.bpwText);
          if (compBpw !== undefined) {
            entry.bpw = compBpw;
          }
          return entry;
        });
      }
      if (draft.quantDetails.trim().length > 0) {
        quant.details = draft.quantDetails;
      }

      const coreEntry: SubmissionCoreInput = {
        url: draft.url,
        hardware: draft.hardware,
        tp: parseTpText(draft.tpText),
        quant,
      };

      if (draft.build.trim().length > 0) {
        coreEntry.build = draft.build;
      }
      if (draft.techniques.length > 0) {
        coreEntry.techniques = [...draft.techniques];
      }
      if (draft.notes.trim().length > 0) {
        coreEntry.notes = draft.notes;
      }

      return coreEntry;
    });

    return {
      schemaVersion: 1,
      release,
      variant,
      cores: submissionCores,
    };
  });

  const targetPath = $derived(resolveTargetReleasePath(payload, releases));

  const validationIssues = $derived<ValidationIssue[]>(
    validateSubmissionPayload(payload, releases, cores, todayIso),
  );

  const invalidFields = $derived(new Set(validationIssues.map((issue) => issue.field)));
  const isValid = $derived(validationIssues.length === 0);

  const yamlPreview = $derived.by(() => {
    try {
      if (payload.release.mode === "new") {
        return applySubmissionToYaml(null, payload, todayIso);
      }
      return applySubmissionToYaml("cores: []\n", payload, todayIso);
    } catch (err) {
      return `# Unable to render YAML preview:\n# ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  const issueResult = $derived(buildPrefilledIssueUrl(repoSlug, payload));

  const blankIssueFallbackUrl = $derived.by(() => {
    const cleanSlug = repoSlug.replace(/^\/+|\/+$/g, "");
    const params = new URLSearchParams({
      labels: "core-submission",
      title: issueResult.title,
    });
    return `https://github.com/${cleanSlug}/issues/new?${params.toString()}`;
  });

  // Event handlers
  function switchReleaseMode(mode: "existing" | "new"): void {
    releaseMode = mode;
    if (mode === "new" && variantMode === "existing") {
      variantMode = "base";
    } else if (mode === "existing") {
      if (!releaseById.has(selectedReleaseId) && releases[0]) {
        selectedReleaseId = releases[0].releaseId;
      }
      syncVariantSelectionForRelease(selectedReleaseId);
    }
  }

  function syncVariantSelectionForRelease(releaseId: string): void {
    const rel = releaseById.get(releaseId);
    const variantIds = rel ? Object.keys(rel.variants) : [];
    if (variantIds.length === 0) {
      if (variantMode === "existing") {
        variantMode = "base";
      }
      existingVariantId = "";
    } else if (!variantIds.includes(existingVariantId)) {
      existingVariantId = variantIds[0] ?? "";
    }
  }

  function handleExistingReleaseChange(event: Event): void {
    const nextId = (event.currentTarget as HTMLSelectElement).value;
    selectedReleaseId = nextId;
    syncVariantSelectionForRelease(nextId);
  }

  function jumpToExistingRelease(releaseId: string): void {
    releaseMode = "existing";
    selectedReleaseId = releaseId;
    releaseSearch = "";
    onlySkeletonReleases = false;
    syncVariantSelectionForRelease(releaseId);
  }

  function handleRecipeQuickFill(event: Event): void {
    const idxStr = (event.currentTarget as HTMLSelectElement).value;
    selectedRecipeIdx = idxStr;
    if (!idxStr) return;
    const suggestion = recipeSuggestions[Number(idxStr)];
    if (!suggestion) return;
    newName = suggestion.name;
    newCompany = suggestion.company;
    newFamily = suggestion.family;
    newType = suggestion.type;
    newBaseModel = suggestion.base_model;
  }

  function switchVariantMode(mode: "base" | "existing" | "new"): void {
    if (mode === "existing" && !hasExistingVariants) return;
    variantMode = mode;
    if (mode === "existing" && !existingVariantId && selectedReleaseVariants[0]) {
      existingVariantId = selectedReleaseVariants[0].id;
    }
  }

  function handleNewVariantNameInput(event: Event): void {
    const value = (event.currentTarget as HTMLInputElement).value;
    newVariantName = value;
    if (!variantIdManuallyEdited) {
      newVariantId = slugify(value);
    }
  }

  function handleNewVariantIdInput(event: Event): void {
    variantIdManuallyEdited = true;
    newVariantId = (event.currentTarget as HTMLInputElement).value;
  }

  function resetVariantIdAuto(): void {
    variantIdManuallyEdited = false;
    newVariantId = slugify(newVariantName);
  }

  function addCoreEntry(): void {
    if (coreDrafts.length >= MAX_CORES_PER_SUBMISSION) return;
    const usedHw = new Set(coreDrafts.map((c) => c.hardware));
    const nextHw =
      HARDWARE_LIST.find((h) => !usedHw.has(h.id))?.id ?? HARDWARE_LIST[0].id;
    coreDrafts = [...coreDrafts, createCoreDraft(nextHw)];
  }

  function duplicateCoreEntry(index: number): void {
    if (coreDrafts.length >= MAX_CORES_PER_SUBMISSION) return;
    const source = coreDrafts[index];
    if (!source) return;
    const clone: CoreDraft = {
      ...source,
      uid: allocUid(),
      quantComponents: source.quantComponents.map((c) => ({ ...c, uid: allocUid() })),
      techniques: [...source.techniques],
    };
    const next = [...coreDrafts];
    next.splice(index + 1, 0, clone);
    coreDrafts = next;
  }

  function removeCoreEntry(index: number): void {
    if (coreDrafts.length <= 1) return;
    coreDrafts = coreDrafts.filter((_, i) => i !== index);
  }

  function toggleTpValue(coreIndex: number, value: number): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    const validPositive = parseTpText(draft.tpText).filter(
      (n) => Number.isInteger(n) && n > 0,
    );
    const set = new Set(validPositive);
    if (set.has(value)) {
      set.delete(value);
    } else {
      set.add(value);
    }
    const sorted = Array.from(set).sort((a, b) => a - b);
    draft.tpText = sorted.join(", ");
  }

  function hasTpValue(tpText: string, value: number): boolean {
    return parseTpText(tpText).includes(value);
  }

  function toggleTechnique(coreIndex: number, techId: TechniqueId): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    if (draft.techniques.includes(techId)) {
      draft.techniques = draft.techniques.filter((t) => t !== techId);
    } else {
      draft.techniques = [...draft.techniques, techId];
    }
  }

  function addQuantComponent(coreIndex: number): void {
    const draft = coreDrafts[coreIndex];
    if (!draft || draft.quantComponents.length >= MAX_QUANT_COMPONENTS) return;
    const usedScopes = new Set(draft.quantComponents.map((c) => c.scope));
    const nextScope =
      COMPONENT_SCOPES.find((s) => !usedScopes.has(s.id))?.id ?? "lm_head";
    draft.quantComponents = [
      ...draft.quantComponents,
      {
        uid: allocUid(),
        scope: nextScope,
        method: "bf16",
        bpwText: "",
      },
    ];
  }

  function removeQuantComponent(coreIndex: number, compIndex: number): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    draft.quantComponents = draft.quantComponents.filter((_, i) => i !== compIndex);
  }

  function detailsRequiredFor(draft: CoreDraft): boolean {
    return (
      draft.quantMethod === "mixed" ||
      draft.quantMethod === "other" ||
      draft.quantComponents.some((c) => c.scope === "other")
    );
  }

  async function copyToClipboard(text: string): Promise<boolean> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  async function handleCopyYaml(): Promise<void> {
    const ok = await copyToClipboard(yamlPreview);
    if (!ok) return;
    copiedYaml = true;
    if (copyYamlTimer) clearTimeout(copyYamlTimer);
    copyYamlTimer = setTimeout(() => {
      copiedYaml = false;
    }, 2000);
  }

  async function handleCopyIssueBody(): Promise<void> {
    const ok = await copyToClipboard(issueResult.body);
    if (!ok) return;
    copiedIssueBody = true;
    if (copyBodyTimer) clearTimeout(copyBodyTimer);
    copyBodyTimer = setTimeout(() => {
      copiedIssueBody = false;
    }, 2000);
  }
</script>

<div class="submit-layout">
  <!-- Left Column: Multi-step Schema-Driven Form -->
  <div class="submit-form-column">
    <!-- Step 1: Release -->
    <section class="submit-card" aria-labelledby="step-release-title">
      <div class="submit-card-header">
        <div class="submit-card-title-row">
          <span class="submit-step-badge" aria-hidden="true">1</span>
          <div>
            <h2 id="step-release-title" class="submit-card-title">Model Release</h2>
            <p class="submit-card-subtitle">
              Attach cores to an existing catalogue release ({releases.length} releases, including
              {skeletonReleaseCount} recipe skeletons ready for their first core) or register a new release.
            </p>
          </div>
        </div>
      </div>

      <div class="submit-segmented" role="tablist" aria-label="Release mode">
        <button
          type="button"
          role="tab"
          aria-selected={releaseMode === "existing"}
          class={["submit-segmented-btn", releaseMode === "existing" && "is-active"]}
          onclick={() => switchReleaseMode("existing")}
        >
          <span>Existing release</span>
          <span class="submit-segmented-sub">{releases.length} releases in catalogue</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={releaseMode === "new"}
          class={["submit-segmented-btn", releaseMode === "new" && "is-active"]}
          onclick={() => switchReleaseMode("new")}
        >
          <span>New release</span>
          <span class="submit-segmented-sub">Create a new YAML file</span>
        </button>
      </div>

      {#if releaseMode === "existing"}
        <div class="release-picker-controls">
          <div class="filter-search-wrap">
            <span class="filter-search-icon" aria-hidden="true">
              <svg
                width="14"
                height="14"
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
              type="search"
              class="filter-search-input"
              placeholder="Filter releases by name, company, family, or type…"
              aria-label="Filter existing releases"
              bind:value={releaseSearch}
            />
            {#if releaseSearch}
              <button
                type="button"
                class="filter-search-clear"
                aria-label="Clear release filter"
                onclick={() => (releaseSearch = "")}
              >
                ×
              </button>
            {/if}
          </div>

          <label class="release-filter-toggle">
            <input
              type="checkbox"
              class="filter-checkbox"
              bind:checked={onlySkeletonReleases}
            />
            <span>Ready for first core ({skeletonReleaseCount})</span>
          </label>
        </div>

        <div class="form-field">
          <div class="form-label-row">
            <label class="form-label" for="existing-release-select">
              Release <span class="form-required" aria-hidden="true">*</span>
            </label>
            <span class="form-optional">
              Showing {filteredReleases.length} of {releases.length}
            </span>
          </div>
          <select
            id="existing-release-select"
            class={["form-select", invalidFields.has("release.releaseId") && "is-invalid"]}
            value={selectedReleaseId}
            onchange={handleExistingReleaseChange}
          >
            {#if filteredReleases.length === 0}
              <option value="" disabled>No releases match your filter</option>
            {:else}
              {#if selectedRelease && !filteredReleases.some((r) => r.releaseId === selectedRelease.releaseId)}
                <optgroup label="Currently selected">
                  <option value={selectedRelease.releaseId}>
                    {selectedRelease.company} — {selectedRelease.name} ({selectedRelease.type.toUpperCase()}) · {selectedRelease.coreCount === 0
                      ? "ready for first core"
                      : `${selectedRelease.coreCount} ${selectedRelease.coreCount === 1 ? "core" : "cores"}`}
                  </option>
                </optgroup>
              {/if}
              {#each groupedFilteredReleases as [company, companyReleases] (company)}
                <optgroup label={company}>
                  {#each companyReleases as rel (rel.releaseId)}
                    <option value={rel.releaseId}>
                      {rel.name} ({rel.type.toUpperCase()}) — {rel.coreCount === 0
                        ? "ready for first core"
                        : `${rel.coreCount} ${rel.coreCount === 1 ? "core" : "cores"}`}
                    </option>
                  {/each}
                </optgroup>
              {/each}
            {/if}
          </select>
        </div>

        {#if selectedRelease}
          <div class="release-summary-box">
            <div class="release-summary-top">
              <span class="release-summary-name">{selectedRelease.name}</span>
              <div class="release-summary-meta">
                <span class="badge badge-type">{selectedRelease.type}</span>
                {#if selectedRelease.coreCount === 0}
                  <span class="badge badge-quant">Ready for first core</span>
                {:else}
                  <span class="badge">
                    {selectedRelease.coreCount} existing {selectedRelease.coreCount === 1 ? "core" : "cores"}
                  </span>
                {/if}
              </div>
            </div>
            <div class="release-summary-meta">
              <span>{selectedRelease.company}</span>
              <span aria-hidden="true">·</span>
              <span>Family: {selectedRelease.family}</span>
              <span aria-hidden="true">·</span>
              <span class="mono">{selectedRelease.filePath}</span>
            </div>
            <div class="release-summary-meta">
              <span>Base model:</span>
              <a href={selectedRelease.baseModel} target="_blank" rel="noopener noreferrer">
                {selectedRelease.baseModel} ↗
              </a>
            </div>
          </div>
        {/if}
      {:else}
        {#if recipeSuggestions.length > 0}
          <div class="recipe-quickfill">
            <label class="recipe-quickfill-title" for="recipe-quickfill-select">
              Quick-fill from Hyperflare recipe suggestions (optional)
            </label>
            <select
              id="recipe-quickfill-select"
              class="form-select"
              value={selectedRecipeIdx}
              onchange={handleRecipeQuickFill}
            >
              <option value="">Choose a recipe preset to pre-populate fields…</option>
              {#each recipeSuggestions as suggestion, idx (`${suggestion.company}:${suggestion.name}`)}
                {@const exists = releaseById.has(slugify(suggestion.name))}
                <option value={String(idx)}>
                  {suggestion.company} — {suggestion.name} ({suggestion.type.toUpperCase()}){exists
                    ? " [already in catalogue]"
                    : ""}
                </option>
              {/each}
            </select>
          </div>
        {/if}

        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="new-release-name">
              Release name <span class="form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="new-release-name"
              type="text"
              class={[
                "form-input",
                (invalidFields.has("name") || invalidFields.has("release.name")) && "is-invalid",
              ]}
              placeholder="e.g. Qwen4 35B A3B"
              bind:value={newName}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="new-release-company">
              Company / Org <span class="form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="new-release-company"
              type="text"
              list="existing-companies-datalist"
              class={["form-input", invalidFields.has("company") && "is-invalid"]}
              placeholder="e.g. Qwen"
              bind:value={newCompany}
            />
            <datalist id="existing-companies-datalist">
              {#each existingCompanies as comp (comp)}
                <option value={comp}></option>
              {/each}
            </datalist>
          </div>

          <div class="form-field">
            <label class="form-label" for="new-release-family">
              Model family <span class="form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="new-release-family"
              type="text"
              list="existing-families-datalist"
              class={["form-input", invalidFields.has("family") && "is-invalid"]}
              placeholder="e.g. Qwen"
              bind:value={newFamily}
            />
            <datalist id="existing-families-datalist">
              {#each existingFamilies as fam (fam)}
                <option value={fam}></option>
              {/each}
            </datalist>
          </div>

          <div class="form-field">
            <label class="form-label" for="new-release-type">
              Model type <span class="form-required" aria-hidden="true">*</span>
            </label>
            <select
              id="new-release-type"
              class={["form-select", invalidFields.has("type") && "is-invalid"]}
              bind:value={newType}
            >
              {#each RELEASE_TYPES as t (t)}
                <option value={t}>{t === "llm" ? "LLM (llm)" : "Diffusion (diffusion)"}</option>
              {/each}
            </select>
          </div>

          <div class="form-field form-field-full">
            <label class="form-label" for="new-release-base-model">
              Base model URL <span class="form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="new-release-base-model"
              type="url"
              class={["form-input mono", invalidFields.has("base_model") && "is-invalid"]}
              placeholder="https://huggingface.co/org/model-repo"
              bind:value={newBaseModel}
            />
            <p class="form-hint">
              Upstream Hugging Face model repository URL for the unquantized or reference base checkpoint.
            </p>
          </div>
        </div>

        <div class="form-path-preview">
          <span>Target YAML path</span>
          <code>{targetPath ? targetPath.filePath : "cores/{company}/{release}.yml"}</code>
        </div>

        {#if collidingExistingRelease}
          <div class="submit-alert submit-alert-warn" role="status">
            <p class="submit-alert-title">
              Release “{collidingExistingRelease.name}” already exists in {collidingExistingRelease.filePath}.
            </p>
            <div>
              <button
                type="button"
                class="btn btn-sm"
                onclick={() => jumpToExistingRelease(collidingExistingRelease.releaseId)}
              >
                Switch to existing release “{collidingExistingRelease.name}”
              </button>
            </div>
          </div>
        {/if}
      {/if}
    </section>

    <!-- Step 2: Variant -->
    <section class="submit-card" aria-labelledby="step-variant-title">
      <div class="submit-card-header">
        <div class="submit-card-title-row">
          <span class="submit-step-badge" aria-hidden="true">2</span>
          <div>
            <h2 id="step-variant-title" class="submit-card-title">Model Lineage / Variant</h2>
            <p class="submit-card-subtitle">
              Choose whether these cores quantize the upstream base model or a derivative fine-tune / merge.
            </p>
          </div>
        </div>
      </div>

      <div
        class={["submit-segmented", hasExistingVariants && "submit-segmented-3"]}
        role="tablist"
        aria-label="Variant mode"
      >
        <button
          type="button"
          role="tab"
          aria-selected={variantMode === "base"}
          class={["submit-segmented-btn", variantMode === "base" && "is-active"]}
          onclick={() => switchVariantMode("base")}
        >
          <span>Base model</span>
          <span class="submit-segmented-sub">Direct upstream checkpoint</span>
        </button>

        {#if hasExistingVariants}
          <button
            type="button"
            role="tab"
            aria-selected={variantMode === "existing"}
            class={["submit-segmented-btn", variantMode === "existing" && "is-active"]}
            onclick={() => switchVariantMode("existing")}
          >
            <span>Existing variant</span>
            <span class="submit-segmented-sub">
              {selectedReleaseVariants.length} declared {selectedReleaseVariants.length === 1
                ? "variant"
                : "variants"}
            </span>
          </button>
        {/if}

        <button
          type="button"
          role="tab"
          aria-selected={variantMode === "new"}
          class={["submit-segmented-btn", variantMode === "new" && "is-active"]}
          onclick={() => switchVariantMode("new")}
        >
          <span>New variant</span>
          <span class="submit-segmented-sub">Fine-tune or derivative</span>
        </button>
      </div>

      {#if variantMode === "existing" && hasExistingVariants}
        <div class="form-field">
          <label class="form-label" for="existing-variant-select">
            Select declared variant <span class="form-required" aria-hidden="true">*</span>
          </label>
          <select
            id="existing-variant-select"
            class={["form-select", invalidFields.has("variant.variantId") && "is-invalid"]}
            bind:value={existingVariantId}
          >
            {#each selectedReleaseVariants as v (v.id)}
              <option value={v.id}>{v.name} ({v.id})</option>
            {/each}
          </select>
        </div>
      {:else if variantMode === "new"}
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label" for="new-variant-name">
              Variant display name <span class="form-required" aria-hidden="true">*</span>
            </label>
            <input
              id="new-variant-name"
              type="text"
              class={["form-input", invalidFields.has("variant.name") && "is-invalid"]}
              placeholder="e.g. Heretic Instruct"
              value={newVariantName}
              oninput={handleNewVariantNameInput}
            />
          </div>

          <div class="form-field">
            <div class="form-label-row">
              <label class="form-label" for="new-variant-id">
                Variant slug ID <span class="form-required" aria-hidden="true">*</span>
              </label>
              {#if variantIdManuallyEdited}
                <button
                  type="button"
                  class="form-inline-action"
                  onclick={resetVariantIdAuto}
                >
                  Auto-slug from name
                </button>
              {/if}
            </div>
            <input
              id="new-variant-id"
              type="text"
              class={["form-input mono", invalidFields.has("variant.id") && "is-invalid"]}
              placeholder="e.g. heretic-instruct"
              value={newVariantId}
              oninput={handleNewVariantIdInput}
            />
            <p class="form-hint">Lowercase hyphenated slug (cannot be <code>base</code>).</p>
          </div>

          <div class="form-field form-field-full">
            <label class="form-label" for="new-variant-base-model">
              Variant base model URL <span class="form-optional">(optional)</span>
            </label>
            <input
              id="new-variant-base-model"
              type="url"
              class={["form-input mono", invalidFields.has("variant.base_model") && "is-invalid"]}
              placeholder="https://huggingface.co/org/derivative-checkpoint"
              bind:value={newVariantBaseModel}
            />
            <p class="form-hint">
              Link to the unquantized fine-tune or derivative checkpoint on Hugging Face, if published separately.
            </p>
          </div>
        </div>
      {/if}
    </section>

    <!-- Step 3: Core Entries -->
    <section class="submit-card" aria-labelledby="step-cores-title">
      <div class="submit-card-header">
        <div class="submit-card-title-row">
          <span class="submit-step-badge" aria-hidden="true">3</span>
          <div>
            <h2 id="step-cores-title" class="submit-card-title">
              Core Entries ({coreDrafts.length})
            </h2>
            <p class="submit-card-subtitle">
              Add one entry per hardware target or build. Multi-hardware releases can all be submitted in a single PR.
            </p>
          </div>
        </div>
      </div>

      <div class="core-entries-list">
        {#each coreDrafts as draft, idx (draft.uid)}
          {@const prefix = `cores[${idx}]`}
          {@const needsDetails = detailsRequiredFor(draft)}
          <article class="core-entry-card" aria-label={`Core entry ${idx + 1}`}>
            <div class="core-entry-header">
              <div class="core-entry-title-group">
                <h3 class="core-entry-title">Core #{idx + 1}</h3>
                <span class="badge badge-hardware">{draft.hardware.toUpperCase()}</span>
                <span class="badge badge-quant">{formatQuantLabel(draft.quantMethod)}</span>
                {#if draft.build.trim()}
                  <span class="badge mono">{draft.build.trim()}</span>
                {/if}
              </div>

              <div class="core-entry-actions">
                {#if coreDrafts.length < MAX_CORES_PER_SUBMISSION}
                  <button
                    type="button"
                    class="btn btn-ghost btn-sm"
                    onclick={() => duplicateCoreEntry(idx)}
                    title="Duplicate this core entry"
                  >
                    Duplicate
                  </button>
                {/if}
                {#if coreDrafts.length > 1}
                  <button
                    type="button"
                    class="btn btn-danger-ghost btn-sm"
                    onclick={() => removeCoreEntry(idx)}
                  >
                    Remove
                  </button>
                {/if}
              </div>
            </div>

            <div class="form-grid">
              <!-- Hugging Face URL -->
              <div class="form-field form-field-full">
                <label class="form-label" for={`core-url-${draft.uid}`}>
                  Hugging Face Core URL <span class="form-required" aria-hidden="true">*</span>
                </label>
                <input
                  id={`core-url-${draft.uid}`}
                  type="url"
                  class={[
                    "form-input mono",
                    (invalidFields.has(`${prefix}.url`) || invalidFields.has(prefix)) && "is-invalid",
                  ]}
                  placeholder="https://huggingface.co/publisher/repo (or .../tree/branch/subdir)"
                  bind:value={draft.url}
                />
              </div>

              <!-- Hardware -->
              <div class="form-field">
                <label class="form-label" for={`core-hw-${draft.uid}`}>
                  Hardware target <span class="form-required" aria-hidden="true">*</span>
                </label>
                <select
                  id={`core-hw-${draft.uid}`}
                  class={["form-select", invalidFields.has(`${prefix}.hardware`) && "is-invalid"]}
                  bind:value={draft.hardware}
                >
                  {#each HARDWARE_LIST as hw (hw.id)}
                    <option value={hw.id}>{formatHardwareOption(hw)}</option>
                  {/each}
                </select>
              </div>

              <!-- Build slug -->
              <div class="form-field">
                <label class="form-label" for={`core-build-${draft.uid}`}>
                  Build slug <span class="form-optional">(optional)</span>
                </label>
                <input
                  id={`core-build-${draft.uid}`}
                  type="text"
                  class={["form-input mono", invalidFields.has(`${prefix}.build`) && "is-invalid"]}
                  placeholder="e.g. fast-draft or 4bpw-kv8"
                  bind:value={draft.build}
                />
                <p class="form-hint">
                  Only needed if this repo publishes multiple builds for the same hardware.
                </p>
              </div>

              <!-- Tensor Parallelism -->
              <div class="form-field form-field-full">
                <label class="form-label" for={`core-tp-${draft.uid}`}>
                  Tensor Parallelism (TP) <span class="form-required" aria-hidden="true">*</span>
                </label>
                <input
                  id={`core-tp-${draft.uid}`}
                  type="text"
                  class={["form-input mono", invalidFields.has(`${prefix}.tp`) && "is-invalid"]}
                  placeholder="e.g. 2 or 3, 4"
                  bind:value={draft.tpText}
                />
                <div class="tp-chip-row" role="group" aria-label={`Quick TP values for core ${idx + 1}`}>
                  <span class="tp-chip-label">Quick toggle:</span>
                  {#each COMMON_TP_VALUES as tpVal (tpVal)}
                    {@const active = hasTpValue(draft.tpText, tpVal)}
                    <button
                      type="button"
                      class={["tp-pill", active && "is-active"]}
                      aria-pressed={active}
                      onclick={() => toggleTpValue(idx, tpVal)}
                    >
                      TP{tpVal}
                    </button>
                  {/each}
                </div>
              </div>

              <!-- Quant method -->
              <div class="form-field">
                <label class="form-label" for={`core-quant-method-${draft.uid}`}>
                  Quantization method <span class="form-required" aria-hidden="true">*</span>
                </label>
                <select
                  id={`core-quant-method-${draft.uid}`}
                  class={["form-select", invalidFields.has(`${prefix}.quant.method`) && "is-invalid"]}
                  bind:value={draft.quantMethod}
                >
                  {#each PRECISION_METHODS as method (method)}
                    <option value={method}>{formatQuantLabel(method)} ({method})</option>
                  {/each}
                </select>
              </div>

              <!-- Quant BPW -->
              <div class="form-field">
                <label class="form-label" for={`core-quant-bpw-${draft.uid}`}>
                  Bits per weight (BPW) <span class="form-optional">(optional)</span>
                </label>
                <input
                  id={`core-quant-bpw-${draft.uid}`}
                  type="text"
                  inputmode="decimal"
                  class={["form-input mono", invalidFields.has(`${prefix}.quant.bpw`) && "is-invalid"]}
                  placeholder="e.g. 4.5"
                  bind:value={draft.quantBpwText}
                />
              </div>

              <!-- Quant Components -->
              <div class="form-field form-field-full">
                <div class="quant-components-box">
                  <div class="quant-components-header">
                    <span class="form-label">
                      Per-component precision overrides <span class="form-optional">(optional)</span>
                    </span>
                    <button
                      type="button"
                      class="btn btn-sm"
                      disabled={draft.quantComponents.length >= MAX_QUANT_COMPONENTS}
                      onclick={() => addQuantComponent(idx)}
                    >
                      + Add component
                    </button>
                  </div>

                  {#if draft.quantComponents.length === 0}
                    <p class="form-hint">
                      Document different precision on specific layers (e.g. BF16 LM head, FP8 KV cache, MXFP8 shared experts).
                    </p>
                  {:else}
                    {#each draft.quantComponents as comp, cIdx (comp.uid)}
                      <div class="quant-component-row">
                        <select
                          class="form-select"
                          aria-label={`Core ${idx + 1} component ${cIdx + 1} scope`}
                          bind:value={comp.scope}
                        >
                          {#each COMPONENT_SCOPES as scope (scope.id)}
                            <option value={scope.id}>{scope.display} ({scope.id})</option>
                          {/each}
                        </select>

                        <select
                          class="form-select"
                          aria-label={`Core ${idx + 1} component ${cIdx + 1} method`}
                          bind:value={comp.method}
                        >
                          {#each PRECISION_METHODS as method (method)}
                            <option value={method}>{formatQuantLabel(method)} ({method})</option>
                          {/each}
                        </select>

                        <input
                          type="text"
                          inputmode="decimal"
                          class={[
                            "form-input mono",
                            invalidFields.has(`${prefix}.quant.components[${cIdx}].bpw`) &&
                              "is-invalid",
                          ]}
                          placeholder="BPW"
                          aria-label={`Core ${idx + 1} component ${cIdx + 1} BPW`}
                          bind:value={comp.bpwText}
                        />

                        <button
                          type="button"
                          class="btn btn-danger-ghost btn-sm"
                          aria-label={`Remove component ${cIdx + 1}`}
                          onclick={() => removeQuantComponent(idx, cIdx)}
                        >
                          Remove
                        </button>
                      </div>
                    {/each}
                  {/if}
                </div>
              </div>

              <!-- Quant Details -->
              <div class="form-field form-field-full">
                <label class="form-label" for={`core-quant-details-${draft.uid}`}>
                  Quantization details
                  {#if needsDetails}
                    <span class="form-required">* Required</span>
                  {:else}
                    <span class="form-optional">(optional)</span>
                  {/if}
                </label>
                <textarea
                  id={`core-quant-details-${draft.uid}`}
                  class={["form-textarea", invalidFields.has(`${prefix}.quant.details`) && "is-invalid"]}
                  required={needsDetails}
                  placeholder={needsDetails
                    ? "Required when method is mixed/other or a component uses scope: other…"
                    : "Optional precision breakdown, calibration recipe, or layer mix details…"}
                  bind:value={draft.quantDetails}
                ></textarea>
              </div>

              <!-- Techniques -->
              <div class="form-field form-field-full">
                <span class="form-label">
                  Quantization techniques <span class="form-optional">(optional)</span>
                </span>
                <div class="technique-checkbox-row" role="group" aria-label={`Techniques for core ${idx + 1}`}>
                  {#each TECHNIQUES as tech (tech.id)}
                    {@const checked = draft.techniques.includes(tech.id)}
                    <label class={["technique-check-pill", checked && "is-checked"]}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onchange={() => toggleTechnique(idx, tech.id)}
                      />
                      <span>{tech.display}</span>
                    </label>
                  {/each}
                </div>
              </div>

              <!-- Notes -->
              <div class="form-field form-field-full">
                <label class="form-label" for={`core-notes-${draft.uid}`}>
                  Notes <span class="form-optional">(optional)</span>
                </label>
                <input
                  id={`core-notes-${draft.uid}`}
                  type="text"
                  class={["form-input", invalidFields.has(`${prefix}.notes`) && "is-invalid"]}
                  placeholder="Optional runtime notes, context length, or benchmarks…"
                  bind:value={draft.notes}
                />
              </div>
            </div>
          </article>
        {/each}
      </div>

      <button
        type="button"
        class="btn add-core-btn"
        disabled={coreDrafts.length >= MAX_CORES_PER_SUBMISSION}
        onclick={addCoreEntry}
      >
        + Add another hardware target / build
      </button>
    </section>
  </div>

  <!-- Right Sticky Column: Live Validation, YAML Preview & Submit Actions -->
  <aside class="submit-preview-column" aria-label="Validation and submission preview">
    <!-- Live Validation Panel -->
    <section class="submit-card" aria-labelledby="validation-heading">
      <div class="submit-card-header">
        <div>
          <h2 id="validation-heading" class="submit-card-title">Live Validation</h2>
          <p class="submit-card-subtitle">
            Checked directly against the catalogue schema and existing {cores.length} indexed cores.
          </p>
        </div>
      </div>

      {#if isValid}
        <div class="submit-alert submit-alert-ok" role="status" aria-live="polite">
          <p class="submit-alert-title">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.4"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="M20 6 9 17l-5-5" />
            </svg>
            <span>Ready to submit ({coreDrafts.length} {coreDrafts.length === 1 ? "core" : "cores"})</span>
          </p>
          <span>
            Target file: <code class="mono">{targetPath?.filePath ?? "cores/..."}</code>
          </span>
        </div>
      {:else}
        <div class="submit-alert submit-alert-danger" role="alert" aria-live="polite">
          <p class="submit-alert-title">
            {validationIssues.length} {validationIssues.length === 1 ? "issue" : "issues"} to fix before submitting
          </p>
          <ul class="validation-list">
            {#each validationIssues as issue, i (`${issue.field}-${i}`)}
              <li>
                <span class="validation-field-tag">{issue.field}</span>
                <span>{issue.message}</span>
              </li>
            {/each}
          </ul>
        </div>
      {/if}

      <!-- Submit Actions -->
      <div class="submit-actions">
        {#if !isValid}
          <button type="button" class="btn btn-primary submit-primary-btn" disabled>
            Submit via GitHub Issue ↗
          </button>
        {:else if issueResult.exceedsUrlLimit}
          <div class="submit-alert submit-alert-warn" role="status">
            <p class="submit-alert-title">Submission exceeds GitHub’s URL length limit</p>
            <span>
              Your submission is valid, but the prefilled URL is {issueResult.url.length.toLocaleString()} characters.
              Copy the formatted issue body below, open a blank submission issue, and paste it directly.
            </span>
          </div>

          <button
            type="button"
            class={["btn btn-primary submit-primary-btn", copiedIssueBody && "btn-copied"]}
            onclick={handleCopyIssueBody}
          >
            {copiedIssueBody ? "Copied Issue Body!" : "Copy Issue Body"}
          </button>

          <a
            href={blankIssueFallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="btn submit-primary-btn"
          >
            Open GitHub Issue (paste body) ↗
          </a>
        {:else}
          <a
            href={issueResult.url}
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-primary submit-primary-btn"
          >
            Submit via GitHub Issue ↗
          </a>
        {/if}

        <div class="submit-secondary-row">
          <button
            type="button"
            class={["btn", copiedYaml && "btn-copied"]}
            onclick={handleCopyYaml}
          >
            {copiedYaml ? "Copied!" : "Copy YAML"}
          </button>

          {#if isValid && !issueResult.exceedsUrlLimit}
            <button
              type="button"
              class={["btn", copiedIssueBody && "btn-copied"]}
              onclick={handleCopyIssueBody}
            >
              {copiedIssueBody ? "Copied!" : "Copy Issue Body"}
            </button>
          {/if}
        </div>
      </div>
    </section>

    <!-- Live YAML Preview -->
    <section class="submit-card" aria-labelledby="yaml-preview-heading">
      <div class="yaml-preview-wrap">
        <div class="yaml-preview-bar">
          <div>
            <h2 id="yaml-preview-heading" class="submit-card-title">Live YAML Preview</h2>
            <p class="submit-card-subtitle">
              {#if payload.release.mode === "new"}
                New file: <span class="mono">{targetPath?.filePath ?? "cores/{company}/{release}.yml"}</span>
              {:else}
                YAML block to merge into <span class="mono">{targetPath?.filePath ?? "existing file"}</span>
              {/if}
            </p>
          </div>

          <button
            type="button"
            class={["btn btn-sm", copiedYaml && "btn-copied"]}
            onclick={handleCopyYaml}
          >
            {copiedYaml ? "Copied!" : "Copy YAML"}
          </button>
        </div>

        <pre class="yaml-preview-code"><code>{yamlPreview}</code></pre>

        <p class="form-hint">
          Prefer opening a pull request manually? Copy this YAML into
          <code class="mono">{targetPath?.filePath ?? "cores/{company}/{release}.yml"}</code> or
          return to the <a href={normalizedBasePath}>catalogue</a>.
        </p>
      </div>
    </section>
  </aside>
</div>
