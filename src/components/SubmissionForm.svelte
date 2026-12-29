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
  import { onDestroy, onMount } from "svelte";
  import { parseAstrolabeInput } from "../lib/astrolabe.js";
  import { coreHasBenchmarkMetrics, getCoresMissingBenchmarks } from "../lib/filter.js";
  import { parseFlareInspectJson } from "../lib/flare-inspect.js";
  import { copyToClipboard, formatCompactNumber, formatGiB } from "../lib/format.js";
  import {
    fetchHuggingFaceCoreHints,
    matchReleaseByBaseModels,
    type HfCoreHints,
  } from "../lib/hf-hints.js";
  import { slugify } from "../lib/slug.js";
  import { parseCoreUrl } from "../lib/url.js";
  import {
    applyMetricsUpdateToYaml,
    applySubmissionToYaml,
    buildPrefilledIssueUrl,
    MAX_CORES_PER_SUBMISSION,
    resolveTargetReleasePath,
    validateMetricsUpdatePayload,
    validateSubmissionPayload,
    type AnySubmissionPayload,
    type MetricsUpdateSubmissionPayload,
    type SubmissionCoreInput,
    type SubmissionPayload,
    type SubmissionReleaseInput,
    type SubmissionVariantInput,
  } from "../lib/submission.js";
  import type {
    CoreMetrics,
    NormalizedCore,
    NormalizedRelease,
    QuantComponent,
    QuantInfo,
    ValidationIssue,
  } from "../lib/types.js";
  import {
    COMPONENT_SCOPES,
    HARDWARE_LIST,
    HARDWARE_MAP,
    KLD_ORIGIN_LABELS,
    KLD_ORIGINS,
    METRICS_SOURCES,
    PRECISION_LABELS,
    PRECISION_METHODS,
    RELEASE_TYPE_LABELS,
    RELEASE_TYPES,
    TECHNIQUE_LABELS,
    TECHNIQUES,
    UNQUANTIZED_PRECISION_METHODS,
    type ComponentScope,
    type HardwareId,
    type KldOrigin,
    type MetricsSource,
    type PrecisionMethod,
    type ReleaseType,
    type TechniqueId,
  } from "../lib/vocab.js";

  interface Props {
    releases: readonly NormalizedRelease[];
    cores: readonly NormalizedCore[];
    recipeSuggestions: readonly RecipeSuggestion[];
    releaseYamlById?: Record<string, string>;
    repoSlug?: string;
    basePath: string;
  }

  interface QuantComponentDraft {
    uid: number;
    scope: ComponentScope;
    method: PrecisionMethod;
    bpwText: string;
  }

  interface AstrolabeFeedback {
    kind: "ok" | "warn";
    message: string;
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
    includeMetrics: boolean;
    astrolabeRaw: string;
    astrolabeFeedback: AstrolabeFeedback | null;
    metricsDecodeC1Text: string;
    metricsDecodePeakText: string;
    metricsDecodePeakConcurrencyText: string;
    metricsPrefillText: string;
    metricsContextTokensText: string;
    metricsKvCacheTokensText: string;
    metricsKldText: string;
    metricsKldOrigin: "" | KldOrigin;
    metricsSource: "" | MetricsSource;
    metricsNotes: string;
    notes: string;
    hfLoading: boolean;
    hfHints: HfCoreHints | null;
    hfAppliedMessage: string | null;
    inspectRaw: string;
    inspectFeedback: AstrolabeFeedback | null;
    inspectMatchedRelease: { releaseId: string; name: string; company: string; variantId: string | null } | null;
  }

  const DEFAULT_REPO_SLUG = "kyonjova/hyperflare-core-catalogue";
  const ASTROLABE_REPO_URL = "https://github.com/original-el8/astrolabe";
  const COMMON_TP_VALUES = [1, 2, 3, 4, 6, 8, 16] as const;
  const MAX_QUANT_COMPONENTS = 32;

  const ASTROLABE_FIELD_LABELS: Record<string, string> = {
    decode_c1_tps: "Decode C1",
    decode_peak_tps: "Peak Decode",
    decode_peak_concurrency: "Peak Concurrency",
    prefill_tps: "Cold Prefill",
    context_tokens: "Max Context",
    kv_cache_tokens: "KV Cache",
    notes: "Notes",
  };

  const METRICS_SOURCE_LABELS: Record<MetricsSource, string> = {
    astrolabe: "Astrolabe (astrolabe)",
    publisher: "Publisher-reported (publisher)",
  };

  function formatHardwareOption(hw: (typeof HARDWARE_LIST)[number]): string {
    const primaryAlias = hw.aliases[0];
    return primaryAlias
      ? `${hw.display} · ${hw.architecture} (${primaryAlias})`
      : `${hw.display} · ${hw.architecture}`;
  }

  const hardwareGroups = (() => {
    const groups: Array<{
      generation: string;
      items: Array<(typeof HARDWARE_LIST)[number]>;
    }> = [];
    for (const hw of HARDWARE_LIST) {
      let group = groups.find((g) => g.generation === hw.generation);
      if (!group) {
        group = { generation: hw.generation, items: [] };
        groups.push(group);
      }
      group.items.push(hw);
    }
    return groups;
  })();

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
    releaseYamlById = {},
    repoSlug = DEFAULT_REPO_SLUG,
    basePath,
  }: Props = $props();

  const normalizedBasePath = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);
  let todayIso = $state(new Date().toISOString().slice(0, 10));

  onMount(() => {
    todayIso = new Date().toISOString().slice(0, 10);
  });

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
      includeMetrics: false,
      astrolabeRaw: "",
      astrolabeFeedback: null,
      metricsDecodeC1Text: "",
      metricsDecodePeakText: "",
      metricsDecodePeakConcurrencyText: "",
      metricsPrefillText: "",
      metricsContextTokensText: "",
      metricsKvCacheTokensText: "",
      metricsKldText: "",
      metricsKldOrigin: "",
      metricsSource: "",
      metricsNotes: "",
      notes: "",
      hfLoading: false,
      hfHints: null,
      hfAppliedMessage: null,
      inspectRaw: "",
      inspectFeedback: null,
      inspectMatchedRelease: null,
    };
  }

  // Top-level submission mode
  let submissionMode = $state<"add_cores" | "update_metrics">("add_cores");
  let benchmarkQueueScope = $state<"all" | "release">("all");
  let benchmarkQueueOpen = $state(true);

  // Update-metrics mode state
  const populatedReleases = $derived(releases.filter((r) => r.coreCount > 0));
  let metricsReleaseId = $state<string>(releases.find((r) => r.coreCount > 0)?.releaseId ?? "");
  let metricsCoreId = $state<string>("");
  let umAstrolabeRaw = $state<string>("");
  let umAstrolabeFeedback = $state<AstrolabeFeedback | null>(null);
  let umDecodeC1Text = $state<string>("");
  let umDecodePeakText = $state<string>("");
  let umDecodePeakConcurrencyText = $state<string>("");
  let umPrefillText = $state<string>("");
  let umContextTokensText = $state<string>("");
  let umKvCacheTokensText = $state<string>("");
  let umKldText = $state<string>("");
  let umKldOrigin = $state<"" | KldOrigin>("");
  let umSource = $state<"" | MetricsSource>("");
  let umNotes = $state<string>("");

  const metricsCoresForRelease = $derived(
    cores.filter((c) => c.releaseId === metricsReleaseId),
  );
  const selectedMetricsCore = $derived(
    metricsCoresForRelease.find((c) => c.id.toLowerCase() === metricsCoreId.toLowerCase()) ??
      metricsCoresForRelease[0] ??
      null,
  );
  const selectedMetricsCoreUnquantized = $derived(
    selectedMetricsCore
      ? UNQUANTIZED_PRECISION_METHODS.has(selectedMetricsCore.quant.method)
      : false,
  );

  function loadCoreMetricsIntoUpdateForm(core: NormalizedCore | null): void {
    umAstrolabeRaw = "";
    umAstrolabeFeedback = null;
    const m = core?.metrics;
    umDecodeC1Text = m?.decode_c1_tps !== undefined ? String(m.decode_c1_tps) : "";
    umDecodePeakText = m?.decode_peak_tps !== undefined ? String(m.decode_peak_tps) : "";
    umDecodePeakConcurrencyText =
      m?.decode_peak_concurrency !== undefined ? String(m.decode_peak_concurrency) : "";
    umPrefillText = m?.prefill_tps !== undefined ? String(m.prefill_tps) : "";
    umContextTokensText = m?.context_tokens !== undefined ? String(m.context_tokens) : "";
    umKvCacheTokensText = m?.kv_cache_tokens !== undefined ? String(m.kv_cache_tokens) : "";
    const canHaveKld = !(core && UNQUANTIZED_PRECISION_METHODS.has(core.quant.method));
    umKldText = m?.kld !== undefined && canHaveKld ? String(m.kld) : "";
    umKldOrigin = m?.kld !== undefined && canHaveKld && m?.kld_origin ? m.kld_origin : "";
    umSource = m?.source ?? "";
    umNotes = m?.notes ?? "";
  }

  function handleMetricsReleaseChange(nextReleaseId: string): void {
    metricsReleaseId = nextReleaseId;
    const firstCore = cores.find((c) => c.releaseId === nextReleaseId) ?? null;
    metricsCoreId = firstCore?.id ?? "";
    loadCoreMetricsIntoUpdateForm(firstCore);
  }

  function handleMetricsCoreChange(nextCoreId: string): void {
    metricsCoreId = nextCoreId;
    const match =
      cores.find((c) => c.id.toLowerCase() === nextCoreId.toLowerCase()) ?? null;
    loadCoreMetricsIntoUpdateForm(match);
  }

  function switchSubmissionMode(nextMode: "add_cores" | "update_metrics"): void {
    submissionMode = nextMode;
    if (nextMode === "update_metrics") {
      if (!metricsReleaseId || !populatedReleases.some((r) => r.releaseId === metricsReleaseId)) {
        const fallback = populatedReleases[0]?.releaseId ?? "";
        handleMetricsReleaseChange(fallback);
      } else if (!metricsCoreId) {
        const firstCore = cores.find((c) => c.releaseId === metricsReleaseId) ?? null;
        metricsCoreId = firstCore?.id ?? "";
        loadCoreMetricsIntoUpdateForm(firstCore);
      }
    }
  }

  function handleParseUpdateAstrolabe(): void {
    const result = parseAstrolabeInput(umAstrolabeRaw);
    if (!result.ok) {
      umAstrolabeFeedback = { kind: "warn", message: result.error };
      return;
    }
    const parsed = result.metrics;
    umDecodeC1Text = parsed.decode_c1_tps !== undefined ? String(parsed.decode_c1_tps) : "";
    umDecodePeakText = parsed.decode_peak_tps !== undefined ? String(parsed.decode_peak_tps) : "";
    umDecodePeakConcurrencyText =
      parsed.decode_peak_concurrency !== undefined ? String(parsed.decode_peak_concurrency) : "";
    umPrefillText = parsed.prefill_tps !== undefined ? String(parsed.prefill_tps) : "";
    umContextTokensText = parsed.context_tokens !== undefined ? String(parsed.context_tokens) : "";
    if (parsed.kv_cache_tokens !== undefined) {
      umKvCacheTokensText = String(parsed.kv_cache_tokens);
    }
    if (parsed.source !== undefined) umSource = parsed.source;
    if (parsed.notes !== undefined) umNotes = parsed.notes;

    const labels = result.extractedFields.map((f) => ASTROLABE_FIELD_LABELS[f] ?? f);
    const count = result.extractedFields.length;
    umAstrolabeFeedback = {
      kind: "ok",
      message: `Parsed ${count} ${count === 1 ? "field" : "fields"} from Astrolabe (${labels.join(", ")})`,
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

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    const qMode = params.get("mode");
    const qRelease = params.get("release")?.trim() ?? "";
    const qCore = params.get("core")?.trim() ?? "";

    if (qMode === "update_metrics" && populatedReleases.length > 0) {
      submissionMode = "update_metrics";
      if (qRelease) {
        benchmarkQueueScope = "release";
      }
      if (qCore) {
        const targetCore = cores.find((c) => c.id.toLowerCase() === qCore.toLowerCase());
        if (targetCore && coreHasBenchmarkMetrics(targetCore)) {
          benchmarkQueueOpen = false;
        }
      }
      const targetCore = qCore
        ? cores.find((c) => c.id.toLowerCase() === qCore.toLowerCase()) ?? null
        : null;
      const targetRelId =
        targetCore?.releaseId ??
        (populatedReleases.some((r) => r.releaseId === qRelease)
          ? qRelease
          : populatedReleases[0]?.releaseId ?? "");
      metricsReleaseId = targetRelId;
      const resolvedCore =
        targetCore ?? cores.find((c) => c.releaseId === targetRelId) ?? null;
      metricsCoreId = resolvedCore?.id ?? "";
      loadCoreMetricsIntoUpdateForm(resolvedCore);
      return;
    }

    if (qRelease && releases.some((r) => r.releaseId === qRelease)) {
      releaseMode = "existing";
      selectedReleaseId = qRelease;
      syncVariantSelectionForRelease(qRelease);
    }
  });

  const hfReqIds = new Map<number, number>();
  const hfControllers = new Map<number, AbortController>();

  onDestroy(() => {
    if (copyYamlTimer) clearTimeout(copyYamlTimer);
    if (copyBodyTimer) clearTimeout(copyBodyTimer);
    for (const ctrl of hfControllers.values()) {
      ctrl.abort();
    }
    hfControllers.clear();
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
        rel.type.toLowerCase().includes(q) ||
        RELEASE_TYPE_LABELS[rel.type].toLowerCase().includes(q)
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
      if (draft.includeMetrics) {
        const metrics: CoreMetrics = {};
        const decodeC1 = parseOptionalNumber(draft.metricsDecodeC1Text);
        if (decodeC1 !== undefined) {
          metrics.decode_c1_tps = decodeC1;
        }
        const decodePeak = parseOptionalNumber(draft.metricsDecodePeakText);
        if (decodePeak !== undefined) {
          metrics.decode_peak_tps = decodePeak;
        }
        const decodePeakConc = parseOptionalNumber(draft.metricsDecodePeakConcurrencyText);
        if (decodePeakConc !== undefined) {
          metrics.decode_peak_concurrency = decodePeakConc;
        }
        const prefill = parseOptionalNumber(draft.metricsPrefillText);
        if (prefill !== undefined) {
          metrics.prefill_tps = prefill;
        }
        const contextTokens = parseOptionalNumber(draft.metricsContextTokensText);
        if (contextTokens !== undefined) {
          metrics.context_tokens = contextTokens;
        }
        const kvCacheTokens = parseOptionalNumber(draft.metricsKvCacheTokensText);
        if (kvCacheTokens !== undefined) {
          metrics.kv_cache_tokens = kvCacheTokens;
        }
        const kld = !UNQUANTIZED_PRECISION_METHODS.has(draft.quantMethod)
          ? parseOptionalNumber(draft.metricsKldText)
          : undefined;
        if (kld !== undefined) {
          metrics.kld = kld;
          if (draft.metricsKldOrigin !== "") {
            metrics.kld_origin = draft.metricsKldOrigin;
          }
        }

        const hasAnyNumericInput =
          decodeC1 !== undefined ||
          decodePeak !== undefined ||
          decodePeakConc !== undefined ||
          prefill !== undefined ||
          contextTokens !== undefined ||
          kvCacheTokens !== undefined ||
          kld !== undefined;

        if (hasAnyNumericInput) {
          if (draft.metricsSource !== "") {
            metrics.source = draft.metricsSource;
          }
          if (draft.metricsNotes.trim().length > 0) {
            metrics.notes = draft.metricsNotes;
          }
          coreEntry.metrics = metrics;
        }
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

  const metricsUpdatePayload = $derived.by<MetricsUpdateSubmissionPayload>(() => {
    const metrics: CoreMetrics = {};
    const decodeC1 = parseOptionalNumber(umDecodeC1Text);
    const decodePeak = parseOptionalNumber(umDecodePeakText);
    const decodePeakConc = parseOptionalNumber(umDecodePeakConcurrencyText);
    const prefill = parseOptionalNumber(umPrefillText);
    const contextTokens = parseOptionalNumber(umContextTokensText);
    const kvCacheTokens = parseOptionalNumber(umKvCacheTokensText);
    const kld = selectedMetricsCoreUnquantized ? undefined : parseOptionalNumber(umKldText);

    if (decodeC1 !== undefined) metrics.decode_c1_tps = decodeC1;
    if (decodePeak !== undefined) metrics.decode_peak_tps = decodePeak;
    if (decodePeakConc !== undefined) metrics.decode_peak_concurrency = decodePeakConc;
    if (prefill !== undefined) metrics.prefill_tps = prefill;
    if (contextTokens !== undefined) metrics.context_tokens = contextTokens;
    if (kvCacheTokens !== undefined) metrics.kv_cache_tokens = kvCacheTokens;
    if (kld !== undefined) {
      metrics.kld = kld;
      if (umKldOrigin !== "") metrics.kld_origin = umKldOrigin;
    }
    if (umSource !== "") metrics.source = umSource;
    if (umNotes.trim().length > 0) metrics.notes = umNotes;

    return {
      schemaVersion: 1,
      mode: "update_metrics",
      releaseId: selectedMetricsCore?.releaseId ?? metricsReleaseId,
      coreId: selectedMetricsCore?.id ?? metricsCoreId,
      metrics,
    };
  });

  const activePayload = $derived<AnySubmissionPayload>(
    submissionMode === "update_metrics" ? metricsUpdatePayload : payload,
  );

  const targetPath = $derived(resolveTargetReleasePath(activePayload, releases));

  const validationIssues = $derived<ValidationIssue[]>(
    submissionMode === "update_metrics"
      ? validateMetricsUpdatePayload(metricsUpdatePayload, releases, cores)
      : validateSubmissionPayload(payload, releases, cores, todayIso),
  );

  const invalidFields = $derived(new Set(validationIssues.map((issue) => issue.field)));
  const isValid = $derived(validationIssues.length === 0);

  const yamlPreview = $derived.by(() => {
    try {
      if (submissionMode === "update_metrics") {
        const relId = metricsUpdatePayload.releaseId;
        const existingYaml = releaseYamlById?.[relId];
        if (!existingYaml) {
          return "# Select a catalogued core to preview updated YAML";
        }
        const hasAnyNumericMetric = Object.keys(metricsUpdatePayload.metrics).some(
          (k) => k !== "source" && k !== "notes" && k !== "kld_origin",
        );
        if (!hasAnyNumericMetric) {
          return "# Enter at least one benchmark metric to preview updated YAML";
        }
        return applyMetricsUpdateToYaml(existingYaml, metricsUpdatePayload);
      }
      const existingYaml =
        payload.release.mode === "existing"
          ? (releaseYamlById?.[selectedReleaseId] ?? null)
          : null;
      return applySubmissionToYaml(existingYaml, payload, todayIso);
    } catch (err) {
      return `# Unable to render YAML preview:\n# ${err instanceof Error ? err.message : String(err)}`;
    }
  });

  const issueResult = $derived(buildPrefilledIssueUrl(repoSlug, activePayload));

  const blankIssueFallbackUrl = $derived.by(() => {
    const cleanSlug = repoSlug.replace(/^\/+|\/+$/g, "");
    const params = new URLSearchParams({
      template: "core-submission.md",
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
      astrolabeRaw: "",
      astrolabeFeedback: null,
      hfLoading: false,
      hfHints: null,
      hfAppliedMessage: null,
      inspectRaw: "",
      inspectFeedback: null,
      inspectMatchedRelease: null,
    };
    const next = [...coreDrafts];
    next.splice(index + 1, 0, clone);
    coreDrafts = next;
  }

  function removeCoreEntry(index: number): void {
    if (coreDrafts.length <= 1) return;
    const removed = coreDrafts[index];
    if (removed) {
      hfControllers.get(removed.uid)?.abort();
      hfControllers.delete(removed.uid);
      hfReqIds.delete(removed.uid);
    }
    coreDrafts = coreDrafts.filter((_, i) => i !== index);
  }

  function isNonHfCoreUrl(rawUrl: string): boolean {
    const trimmed = rawUrl.trim();
    if (!trimmed) return false;
    const parsed = parseCoreUrl(trimmed);
    return parsed.ok && parsed.host !== "huggingface";
  }

  function handleCoreUrlInput(draft: CoreDraft): void {
    if (!draft.hfHints) return;
    const parsed = parseCoreUrl(draft.url.trim());
    const expectedRepo = draft.hfHints.repoFullName.toLowerCase();
    const matchesFetched =
      parsed.ok &&
      expectedRepo.length > 0 &&
      parsed.host === draft.hfHints.host &&
      `${parsed.publisher}/${parsed.repo}`.toLowerCase() === expectedRepo;
    if (!matchesFetched) {
      draft.hfHints = null;
      draft.hfAppliedMessage = null;
    }
  }

  async function handleFetchHfHints(draft: CoreDraft): Promise<void> {
    const requestedUrl = draft.url.trim();
    if (!requestedUrl) return;

    hfControllers.get(draft.uid)?.abort();
    const controller = new AbortController();
    hfControllers.set(draft.uid, controller);
    const reqId = (hfReqIds.get(draft.uid) ?? 0) + 1;
    hfReqIds.set(draft.uid, reqId);

    draft.hfLoading = true;
    draft.hfAppliedMessage = null;
    try {
      const hints = await fetchHuggingFaceCoreHints(requestedUrl, fetch, controller.signal);
      if (hfReqIds.get(draft.uid) !== reqId || draft.url.trim() !== requestedUrl) return;
      draft.hfHints = hints;
    } finally {
      if (hfReqIds.get(draft.uid) === reqId) {
        draft.hfLoading = false;
        hfControllers.delete(draft.uid);
      }
    }
  }

  function applyHfBranchUrl(draft: CoreDraft, branch: string): void {
    if (!draft.hfHints?.repoFullName) return;
    const encodedBranch = branch
      .split("/")
      .map((seg) => encodeURIComponent(seg))
      .join("/");
    draft.url = `https://huggingface.co/${draft.hfHints.repoFullName}/tree/${encodedBranch}`;
    void handleFetchHfHints(draft);
  }

  function applyMatchedReleaseHint(releaseId: string, variantId: string | null): void {
    jumpToExistingRelease(releaseId);
    if (variantId) {
      variantMode = "existing";
      existingVariantId = variantId;
    }
  }

  function applyMetricsHintsToDraft(draft: CoreDraft, m: CoreMetrics): void {
    draft.includeMetrics = true;
    if (m.decode_c1_tps !== undefined) draft.metricsDecodeC1Text = String(m.decode_c1_tps);
    if (m.decode_peak_tps !== undefined) draft.metricsDecodePeakText = String(m.decode_peak_tps);
    if (m.decode_peak_concurrency !== undefined) {
      draft.metricsDecodePeakConcurrencyText = String(m.decode_peak_concurrency);
    }
    if (m.prefill_tps !== undefined) draft.metricsPrefillText = String(m.prefill_tps);
    if (m.context_tokens !== undefined) draft.metricsContextTokensText = String(m.context_tokens);
    if (m.kv_cache_tokens !== undefined) {
      draft.metricsKvCacheTokensText = String(m.kv_cache_tokens);
    }
    if (!UNQUANTIZED_PRECISION_METHODS.has(draft.quantMethod) && m.kld !== undefined) {
      draft.metricsKldText = String(m.kld);
      draft.metricsKldOrigin = m.kld_origin ?? "";
    }
    if (m.source !== undefined) draft.metricsSource = m.source;
    if (m.notes !== undefined) draft.metricsNotes = m.notes;
  }

  function applyAllHfHints(draft: CoreDraft): void {
    const hints = draft.hfHints;
    if (!hints) return;
    const applied: string[] = [];
    if (hints.hardware) {
      draft.hardware = hints.hardware;
      applied.push(`Hardware: ${HARDWARE_MAP[hints.hardware].display}`);
    }
    if (hints.tp.length > 0) {
      draft.tpText = hints.tp.join(", ");
      applied.push(`TP: ${hints.tp.map((t) => `TP${t}`).join("/")}`);
    }
    if (hints.quantMethod) {
      draft.quantMethod = hints.quantMethod;
      if (UNQUANTIZED_PRECISION_METHODS.has(hints.quantMethod)) {
        draft.metricsKldText = "";
        draft.metricsKldOrigin = "";
      }
      applied.push(`Quant: ${PRECISION_LABELS[hints.quantMethod]}`);
    }
    if (hints.bpw !== null) {
      draft.quantBpwText = String(hints.bpw);
      applied.push(`BPW: ${hints.bpw}`);
    }
    if (hints.quantComponents && hints.quantComponents.length > 0) {
      draft.quantComponents = hints.quantComponents.map((c) => ({
        uid: allocUid(),
        scope: c.scope,
        method: c.method,
        bpwText: c.bpw !== undefined ? String(c.bpw) : "",
      }));
      applied.push(`Components (${hints.quantComponents.length})`);
    }
    if (hints.quantDetails) {
      draft.quantDetails = hints.quantDetails;
      applied.push("Quant details");
    }
    if (hints.techniques.length > 0) {
      draft.techniques = Array.from(new Set([...draft.techniques, ...hints.techniques]));
      applied.push(
        `Techniques: ${hints.techniques.map((t) => TECHNIQUE_LABELS[t]).join(", ")}`,
      );
    }
    if (hints.metrics) {
      applyMetricsHintsToDraft(draft, hints.metrics);
      applied.push(`Metrics (${hints.metricsSource ?? "sidecar"})`);
    }
    if (hints.notes && !draft.notes.trim()) {
      draft.notes = hints.notes;
      applied.push("Notes");
    }
    draft.hfAppliedMessage =
      applied.length > 0
        ? `Applied ${applied.join(" · ")}. Verify against the model card before submitting.`
        : "No additional fields to apply.";
  }

  function applySingleHfHint(
    draft: CoreDraft,
    field: "hardware" | "tp" | "quant" | "bpw" | "techniques" | "metrics" | "notes",
  ): void {
    const hints = draft.hfHints;
    if (!hints) return;
    if (field === "hardware" && hints.hardware) {
      draft.hardware = hints.hardware;
      draft.hfAppliedMessage = `Applied hardware ${HARDWARE_MAP[hints.hardware].display}.`;
    } else if (field === "tp" && hints.tp.length > 0) {
      draft.tpText = hints.tp.join(", ");
      draft.hfAppliedMessage = `Applied TP ${hints.tp.join(", ")}.`;
    } else if (field === "quant" && hints.quantMethod) {
      draft.quantMethod = hints.quantMethod;
      if (UNQUANTIZED_PRECISION_METHODS.has(hints.quantMethod)) {
        draft.metricsKldText = "";
        draft.metricsKldOrigin = "";
      }
      if (hints.quantComponents && hints.quantComponents.length > 0) {
        draft.quantComponents = hints.quantComponents.map((c) => ({
          uid: allocUid(),
          scope: c.scope,
          method: c.method,
          bpwText: c.bpw !== undefined ? String(c.bpw) : "",
        }));
      }
      if (hints.quantDetails) {
        draft.quantDetails = hints.quantDetails;
      }
      draft.hfAppliedMessage = `Applied quantization ${PRECISION_LABELS[hints.quantMethod]}.`;
    } else if (field === "bpw" && hints.bpw !== null) {
      draft.quantBpwText = String(hints.bpw);
      draft.hfAppliedMessage = `Applied BPW ${hints.bpw}.`;
    } else if (field === "techniques" && hints.techniques.length > 0) {
      draft.techniques = Array.from(new Set([...draft.techniques, ...hints.techniques]));
      draft.hfAppliedMessage = `Applied techniques ${hints.techniques.map((t) => TECHNIQUE_LABELS[t]).join(", ")}.`;
    } else if (field === "metrics" && hints.metrics) {
      applyMetricsHintsToDraft(draft, hints.metrics);
      draft.hfAppliedMessage = `Applied metrics from ${hints.metricsSource ?? "sidecar"}.`;
    } else if (field === "notes" && hints.notes) {
      draft.notes = hints.notes;
      draft.hfAppliedMessage = "Applied notes from flare-catalogue.json.";
    }
  }

  function handleParseFlareInspect(coreIndex: number): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    const parsed = parseFlareInspectJson(draft.inspectRaw);
    if (!parsed.ok) {
      draft.inspectFeedback = { kind: "warn", message: parsed.error };
      draft.inspectMatchedRelease = null;
      return;
    }
    const data = parsed.data;
    const summary: string[] = [];
    if (data.hardware) {
      draft.hardware = data.hardware;
      summary.push(`Hardware: ${HARDWARE_MAP[data.hardware].display}`);
    }
    if (data.tp.length > 0) {
      draft.tpText = data.tp.join(", ");
      summary.push(`TP: ${data.tp.map((t) => `TP${t}`).join("/")}`);
    }
    if (data.maxSequenceTokens !== null) {
      if (draft.includeMetrics && !draft.metricsContextTokensText.trim()) {
        draft.metricsContextTokensText = String(data.maxSequenceTokens);
      }
      summary.push(`Max Seq: ${data.maxSequenceTokens.toLocaleString()}`);
    }
    if (data.staticVramBytes !== null) {
      summary.push(`VRAM/GPU: ~${formatGiB(data.staticVramBytes)}`);
    }
    if (data.hasDevicePool) {
      summary.push("RAM offload");
    }
    const matched = data.checkpointRepository
      ? matchReleaseByBaseModels([data.checkpointRepository], releases)
      : null;
    draft.inspectMatchedRelease = matched
      ? {
          releaseId: matched.release.releaseId,
          name: matched.release.name,
          company: matched.release.company,
          variantId: matched.variantId,
        }
      : null;
    draft.inspectFeedback = {
      kind: "ok",
      message: `Parsed flare inspect (${summary.join(" · ") || parsed.extractedFields.join(", ")})`,
    };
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

  function clearCoreMetrics(draft: CoreDraft): void {
    draft.astrolabeRaw = "";
    draft.astrolabeFeedback = null;
    draft.metricsDecodeC1Text = "";
    draft.metricsDecodePeakText = "";
    draft.metricsDecodePeakConcurrencyText = "";
    draft.metricsPrefillText = "";
    draft.metricsContextTokensText = "";
    draft.metricsKvCacheTokensText = "";
    draft.metricsKldText = "";
    draft.metricsKldOrigin = "";
    draft.metricsSource = "";
    draft.metricsNotes = "";
  }

  function handleToggleIncludeMetrics(coreIndex: number, checked: boolean): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    draft.includeMetrics = checked;
    if (!checked) {
      clearCoreMetrics(draft);
    }
  }

  function handleQuantMethodChange(coreIndex: number, nextMethod: PrecisionMethod): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;
    draft.quantMethod = nextMethod;
    if (UNQUANTIZED_PRECISION_METHODS.has(nextMethod)) {
      draft.metricsKldText = "";
      draft.metricsKldOrigin = "";
    }
  }

  function handleParseAstrolabe(coreIndex: number): void {
    const draft = coreDrafts[coreIndex];
    if (!draft) return;

    const result = parseAstrolabeInput(draft.astrolabeRaw);
    if (!result.ok) {
      draft.astrolabeFeedback = {
        kind: "warn",
        message: result.error,
      };
      return;
    }

    const parsed = result.metrics;
    draft.metricsDecodeC1Text = "";
    draft.metricsDecodePeakText = "";
    draft.metricsDecodePeakConcurrencyText = "";
    draft.metricsPrefillText = "";
    draft.metricsContextTokensText = "";
    if (draft.metricsSource === "astrolabe" || draft.metricsSource === "") {
      draft.metricsNotes = "";
    }

    if (parsed.decode_c1_tps !== undefined) {
      draft.metricsDecodeC1Text = String(parsed.decode_c1_tps);
    }
    if (parsed.decode_peak_tps !== undefined) {
      draft.metricsDecodePeakText = String(parsed.decode_peak_tps);
    }
    if (parsed.decode_peak_concurrency !== undefined) {
      draft.metricsDecodePeakConcurrencyText = String(parsed.decode_peak_concurrency);
    }
    if (parsed.prefill_tps !== undefined) {
      draft.metricsPrefillText = String(parsed.prefill_tps);
    }
    if (parsed.context_tokens !== undefined) {
      draft.metricsContextTokensText = String(parsed.context_tokens);
    }
    if (parsed.kv_cache_tokens !== undefined) {
      draft.metricsKvCacheTokensText = String(parsed.kv_cache_tokens);
    }
    if (parsed.source !== undefined) {
      draft.metricsSource = parsed.source;
    }
    if (parsed.notes !== undefined) {
      draft.metricsNotes = parsed.notes;
    }

    const labels = result.extractedFields.map((field) => ASTROLABE_FIELD_LABELS[field] ?? field);
    const count = result.extractedFields.length;
    draft.astrolabeFeedback = {
      kind: "ok",
      message: `Parsed ${count} ${count === 1 ? "field" : "fields"} from Astrolabe (${labels.join(", ")})`,
    };
  }

  async function handleCopyYaml(): Promise<void> {
    if (!isValid) return;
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
    <!-- Top Mode Selector -->
    <section class="submit-card" aria-label="Submission type">
      <div class="submit-segmented" role="tablist" aria-label="Submission mode">
        <button
          type="button"
          role="tab"
          aria-selected={submissionMode === "add_cores"}
          class={["submit-segmented-btn", submissionMode === "add_cores" && "is-active"]}
          onclick={() => switchSubmissionMode("add_cores")}
        >
          <span>Submit new core(s)</span>
          <span class="submit-segmented-sub">Add a core to an existing or new release</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={submissionMode === "update_metrics"}
          class={["submit-segmented-btn", submissionMode === "update_metrics" && "is-active"]}
          disabled={populatedReleases.length === 0}
          onclick={() => switchSubmissionMode("update_metrics")}
        >
          <span>Update benchmarks / metrics</span>
          <span class="submit-segmented-sub">Attach or refresh metrics on an existing core</span>
        </button>
      </div>
    </section>

    {#if submissionMode === "update_metrics"}
      {@const missingQueueAll = getCoresMissingBenchmarks(cores, 10)}
      {@const missingQueueRelease = getCoresMissingBenchmarks(metricsCoresForRelease, 8)}
      {@const effectiveQueueScope =
        benchmarkQueueScope === "release" && missingQueueRelease.length > 0 ? "release" : "all"}
      {@const activeQueue =
        effectiveQueueScope === "release" ? missingQueueRelease : missingQueueAll}
      {#if missingQueueAll.length > 0}
        <details class="submit-card benchmark-queue-card" bind:open={benchmarkQueueOpen}>
          <summary class="benchmark-queue-summary">
            <span>
              <strong>Needs Benchmarks</strong> — Popular cores still missing decode / prefill / KLD metrics
              ({missingQueueRelease.length > 0 ? `${missingQueueRelease.length} in this release · ` : ""}{missingQueueAll.length} top overall)
            </span>
            <svg
              class="benchmark-queue-chevron"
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
          </summary>
          <div class="benchmark-queue-body">
            <div class="benchmark-queue-head-row">
              <p class="form-hint">
                Click any core below to pre-select it for an Astrolabe or publisher benchmark update.
              </p>
              {#if missingQueueRelease.length > 0}
                <div class="tp-pills" role="group" aria-label="Needs benchmarks queue scope">
                  <button
                    type="button"
                    class={["tp-pill", effectiveQueueScope === "all" && "is-active"]}
                    aria-pressed={effectiveQueueScope === "all"}
                    onclick={() => (benchmarkQueueScope = "all")}
                  >
                    Top overall ({missingQueueAll.length})
                  </button>
                  <button
                    type="button"
                    class={["tp-pill", effectiveQueueScope === "release" && "is-active"]}
                    aria-pressed={effectiveQueueScope === "release"}
                    onclick={() => (benchmarkQueueScope = "release")}
                  >
                    This release ({missingQueueRelease.length})
                  </button>
                </div>
              {/if}
            </div>
            <div class="benchmark-queue-list">
              {#each activeQueue as qCore (qCore.id)}
                {@const isActive = selectedMetricsCore?.id === qCore.id}
                <button
                  type="button"
                  class={["benchmark-queue-item", isActive && "is-active"]}
                  onclick={() => {
                    metricsReleaseId = qCore.releaseId;
                    handleMetricsCoreChange(qCore.id);
                  }}
                >
                  <span class="benchmark-queue-main">
                    <span class="benchmark-queue-name">
                      {qCore.isDerivative && qCore.variantName ? qCore.variantName : qCore.releaseName}
                    </span>
                    <span class="benchmark-queue-meta mono">
                      {qCore.hardwareDisplay} · TP{qCore.tp.join("/")} · {PRECISION_LABELS[qCore.quant.method]}{qCore.quant.bpw !== undefined ? ` ${qCore.quant.bpw}bpw` : ""} · {qCore.repoFullName}
                    </span>
                  </span>
                  <span class="benchmark-queue-right mono">
                    {#if qCore.hub?.downloads !== undefined}
                      <span>↓ {formatCompactNumber(qCore.hub.downloads)}</span>
                    {/if}
                    <span class="benchmark-queue-cta">{isActive ? "Selected" : "Benchmark →"}</span>
                  </span>
                </button>
              {/each}
            </div>
          </div>
        </details>
      {/if}

      <section class="submit-card" aria-labelledby="um-core-title">
        <div class="submit-card-header">
          <div class="submit-card-title-row">
            <span class="submit-step-badge" aria-hidden="true">1</span>
            <div>
              <h2 id="um-core-title" class="submit-card-title">Select Existing Core</h2>
              <p class="submit-card-subtitle">
                Pick the catalogued core you benchmarked. Existing metrics (if any) are pre-loaded so
                you can add KLD, KV cache, or fresh throughput numbers.
              </p>
            </div>
          </div>
        </div>

        <div class="form-grid">
          <div class="form-field form-field-full">
            <label class="form-label" for="um-release-select">
              Model release <span class="form-required" aria-hidden="true">*</span>
            </label>
            <select
              id="um-release-select"
              class={["form-select", invalidFields.has("releaseId") && "is-invalid"]}
              value={metricsReleaseId}
              onchange={(e) => handleMetricsReleaseChange(e.currentTarget.value)}
            >
              {#each populatedReleases as rel (rel.releaseId)}
                <option value={rel.releaseId}>
                  {rel.company} — {rel.name} ({rel.coreCount} {rel.coreCount === 1 ? "core" : "cores"})
                </option>
              {/each}
            </select>
          </div>

          <div class="form-field form-field-full">
            <label class="form-label" for="um-core-select">
              Core entry <span class="form-required" aria-hidden="true">*</span>
            </label>
            <select
              id="um-core-select"
              class={["form-select", invalidFields.has("coreId") && "is-invalid"]}
              value={selectedMetricsCore?.id ?? ""}
              onchange={(e) => handleMetricsCoreChange(e.currentTarget.value)}
            >
              {#each metricsCoresForRelease as c (c.id)}
                <option value={c.id}>
                  {c.hardwareDisplay} · TP{c.tp.join("/")} · {PRECISION_LABELS[c.quant.method]}{c.quant.bpw !== undefined ? ` (${c.quant.bpw} bpw)` : ""}{c.build ? ` [${c.build}]` : ""} — {c.repoFullName}{c.metrics ? " (has metrics)" : ""}
                </option>
              {/each}
            </select>
            {#if selectedMetricsCore}
              <p class="form-hint mono">Core ID: {selectedMetricsCore.id}</p>
            {/if}
          </div>
        </div>
      </section>

      <section class="submit-card" aria-labelledby="um-metrics-title">
        <div class="submit-card-header">
          <div class="submit-card-title-row">
            <span class="submit-step-badge" aria-hidden="true">2</span>
            <div>
              <h2 id="um-metrics-title" class="submit-card-title">Performance &amp; Quality Metrics</h2>
              <p class="submit-card-subtitle">
                Paste an <a href={ASTROLABE_REPO_URL} target="_blank" rel="noopener noreferrer">Astrolabe ↗</a>
                Discord summary (<code>y</code>) or JSON report, or enter verified values manually.
              </p>
            </div>
          </div>
        </div>

        <div class="astrolabe-paste-box">
          <label class="form-label" for="um-astrolabe-paste">
            Paste Astrolabe summary (<code>y</code>) or JSON
          </label>
          <textarea
            id="um-astrolabe-paste"
            class="form-textarea mono"
            rows="4"
            placeholder="Paste Astrolabe Discord summary card or AstrolabeReport JSON…"
            bind:value={umAstrolabeRaw}
          ></textarea>
          <div class="astrolabe-paste-actions">
            <button
              type="button"
              class="btn btn-sm"
              disabled={!umAstrolabeRaw.trim()}
              onclick={handleParseUpdateAstrolabe}
            >
              Parse &amp; Auto-fill
            </button>
            {#if umAstrolabeFeedback}
              <span
                class={[
                  "astrolabe-feedback",
                  umAstrolabeFeedback.kind === "ok" ? "is-ok" : "is-warn",
                ]}
                role={umAstrolabeFeedback.kind === "ok" ? "status" : "alert"}
              >
                {umAstrolabeFeedback.message}
              </span>
            {/if}
          </div>
        </div>

        <div class="form-grid" style="margin-top: 1rem;">
          <div class="form-field">
            <label class="form-label" for="um-decode-c1">
              Decode C1 <span class="form-optional">(tok/s)</span>
            </label>
            <input
              id="um-decode-c1"
              type="text"
              inputmode="decimal"
              class={["form-input mono", invalidFields.has("metrics.decode_c1_tps") && "is-invalid"]}
              placeholder="e.g. 42.1"
              bind:value={umDecodeC1Text}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-prefill">
              {selectedMetricsCore?.type === "embedding" || selectedMetricsCore?.type === "reranker"
                ? "Encode Throughput"
                : "Cold Prefill"}
              <span class="form-optional">(tok/s)</span>
            </label>
            <input
              id="um-prefill"
              type="text"
              inputmode="decimal"
              class={["form-input mono", invalidFields.has("metrics.prefill_tps") && "is-invalid"]}
              placeholder="e.g. 4520"
              bind:value={umPrefillText}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-decode-peak">
              Peak Decode <span class="form-optional">(agg tok/s)</span>
            </label>
            <input
              id="um-decode-peak"
              type="text"
              inputmode="decimal"
              class={["form-input mono", invalidFields.has("metrics.decode_peak_tps") && "is-invalid"]}
              placeholder="e.g. 210.4"
              bind:value={umDecodePeakText}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-decode-peak-conc">
              Peak Concurrency <span class="form-optional">(C#)</span>
            </label>
            <input
              id="um-decode-peak-conc"
              type="text"
              inputmode="numeric"
              class={[
                "form-input mono",
                invalidFields.has("metrics.decode_peak_concurrency") && "is-invalid",
              ]}
              placeholder="e.g. 16"
              bind:value={umDecodePeakConcurrencyText}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-ctx">
              Max Context <span class="form-optional">(tokens)</span>
            </label>
            <input
              id="um-ctx"
              type="text"
              inputmode="numeric"
              class={["form-input mono", invalidFields.has("metrics.context_tokens") && "is-invalid"]}
              placeholder="e.g. 1048576"
              bind:value={umContextTokensText}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-kv">
              KV Cache Capacity <span class="form-optional">(tokens)</span>
            </label>
            <input
              id="um-kv"
              type="text"
              inputmode="numeric"
              class={["form-input mono", invalidFields.has("metrics.kv_cache_tokens") && "is-invalid"]}
              placeholder="e.g. 131072"
              bind:value={umKvCacheTokensText}
            />
          </div>

          <div class="form-field">
            <label class="form-label" for="um-kld">KL Divergence vs reference</label>
            <input
              id="um-kld"
              type="text"
              inputmode="decimal"
              disabled={selectedMetricsCoreUnquantized}
              class={[
                "form-input mono",
                invalidFields.has("metrics.kld") && "is-invalid",
                selectedMetricsCoreUnquantized && "metrics-input-disabled",
              ]}
              placeholder={selectedMetricsCoreUnquantized ? "Not applicable" : "e.g. 0.0082"}
              bind:value={umKldText}
            />
            {#if selectedMetricsCoreUnquantized}
              <p class="form-hint metrics-kld-note">KLD only applies to quantized cores</p>
            {:else}
              <p class="form-hint">Measured on Flare or reported by the upstream quant checkpoint.</p>
            {/if}
          </div>

          <div class="form-field">
            <label class="form-label" for="um-kld-origin">
              KLD provenance <span class="form-optional">(optional)</span>
            </label>
            <select
              id="um-kld-origin"
              disabled={selectedMetricsCoreUnquantized || !umKldText.trim()}
              class={[
                "form-select",
                invalidFields.has("metrics.kld_origin") && "is-invalid",
                (selectedMetricsCoreUnquantized || !umKldText.trim()) && "metrics-input-disabled",
              ]}
              bind:value={umKldOrigin}
            >
              <option value="">Unspecified (optional)</option>
              {#each KLD_ORIGINS as origin (origin)}
                <option value={origin}>{KLD_ORIGIN_LABELS[origin]} ({origin})</option>
              {/each}
            </select>
            <p class="form-hint">
              Choose <code>upstream</code> if KLD is inherited from the source EXL3/TrellisMX checkpoint rather than measured live on Flare.
            </p>
          </div>

          <div class="form-field">
            <label class="form-label" for="um-source">Metrics source</label>
            <select
              id="um-source"
              class={["form-select", invalidFields.has("metrics.source") && "is-invalid"]}
              bind:value={umSource}
            >
              <option value="">Unspecified (optional)</option>
              {#each METRICS_SOURCES as src (src)}
                <option value={src}>{METRICS_SOURCE_LABELS[src]}</option>
              {/each}
            </select>
          </div>

          <div class="form-field form-field-full">
            <label class="form-label" for="um-notes">
              Benchmark notes <span class="form-optional">(optional)</span>
            </label>
            <input
              id="um-notes"
              type="text"
              class={["form-input", invalidFields.has("metrics.notes") && "is-invalid"]}
              placeholder="e.g. 4x DGX Spark RoCEv2, Astrolabe Standard profile"
              bind:value={umNotes}
            />
          </div>
        </div>
      </section>
    {:else}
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
                    {selectedRelease.company} — {selectedRelease.name} ({RELEASE_TYPE_LABELS[selectedRelease.type]}) · {selectedRelease.coreCount === 0
                      ? "ready for first core"
                      : `${selectedRelease.coreCount} ${selectedRelease.coreCount === 1 ? "core" : "cores"}`}
                  </option>
                </optgroup>
              {/if}
              {#each groupedFilteredReleases as [company, companyReleases] (company)}
                <optgroup label={company}>
                  {#each companyReleases as rel (rel.releaseId)}
                    <option value={rel.releaseId}>
                      {rel.name} ({RELEASE_TYPE_LABELS[rel.type]}) — {rel.coreCount === 0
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
                <span class="badge badge-type">{RELEASE_TYPE_LABELS[selectedRelease.type]}</span>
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
                  {suggestion.company} — {suggestion.name} ({RELEASE_TYPE_LABELS[suggestion.type]}){exists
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
                <option value={t}>{`${RELEASE_TYPE_LABELS[t]} (${t})`}</option>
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
              placeholder="https://huggingface.co/org/model-repo or https://modelscope.cn/models/org/model-repo"
              bind:value={newBaseModel}
            />
            <p class="form-hint">
              Upstream Hugging Face or ModelScope repository URL for the unquantized or reference base checkpoint.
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
              placeholder="https://huggingface.co/org/derivative-checkpoint or https://modelscope.cn/models/org/derivative-checkpoint"
              bind:value={newVariantBaseModel}
            />
            <p class="form-hint">
              Link to the unquantized fine-tune or derivative checkpoint on Hugging Face or ModelScope, if published separately.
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
          {@const isUnquantized = UNQUANTIZED_PRECISION_METHODS.has(draft.quantMethod)}
          {@const nonHfUrl = isNonHfCoreUrl(draft.url)}
          <article class="core-entry-card" aria-label={`Core entry ${idx + 1}`}>
            <div class="core-entry-header">
              <div class="core-entry-title-group">
                <h3 class="core-entry-title">Core #{idx + 1}</h3>
                <span class="badge badge-hardware">{draft.hardware.toUpperCase()}</span>
                <span class="badge badge-quant">{PRECISION_LABELS[draft.quantMethod]}</span>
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
              <!-- Core URL + HF metadata hint fetcher -->
              <div class="form-field form-field-full">
                <label class="form-label" for={`core-url-${draft.uid}`}>
                  Core URL (Hugging Face or ModelScope) <span class="form-required" aria-hidden="true">*</span>
                </label>
                <div class="hf-url-input-row">
                  <input
                    id={`core-url-${draft.uid}`}
                    type="url"
                    class={[
                      "form-input mono",
                      (invalidFields.has(`${prefix}.url`) || invalidFields.has(prefix)) && "is-invalid",
                    ]}
                    placeholder="https://huggingface.co/publisher/repo or https://modelscope.cn/models/publisher/repo"
                    bind:value={draft.url}
                    oninput={() => handleCoreUrlInput(draft)}
                  />
                  <button
                    type="button"
                    class="btn btn-sm hf-fetch-btn"
                    disabled={draft.hfLoading || draft.url.trim().length === 0 || nonHfUrl}
                    onclick={() => handleFetchHfHints(draft)}
                    title={nonHfUrl
                      ? "Auto-fill hints are only available for Hugging Face URLs"
                      : "Query public Hugging Face metadata to check link health and suggest hardware, TP, and quant hints"}
                  >
                    {draft.hfLoading ? "Fetching…" : "Fetch hints from HF"}
                  </button>
                </div>

                {#if draft.hfHints}
                  {@const hints = draft.hfHints}
                  {@const matched = matchReleaseByBaseModels(hints.baseModels, releases)}
                  {@const matchedNeedsSwitch = Boolean(
                    matched &&
                      (releaseMode !== "existing" ||
                        selectedReleaseId !== matched.release.releaseId ||
                        (matched.variantId !== null &&
                          (variantMode !== "existing" || existingVariantId !== matched.variantId))),
                  )}
                  {@const hasAnyHint = Boolean(
                    hints.hardware ||
                      hints.tp.length > 0 ||
                      hints.quantMethod ||
                      hints.bpw !== null ||
                      hints.techniques.length > 0 ||
                      hints.metrics ||
                      hints.notes,
                  )}
                  <div
                    class={[
                      "hf-hints-panel",
                      hints.status === "ok"
                        ? "is-ok"
                        : hints.status === "restricted"
                          ? "is-warn"
                          : "is-error",
                    ]}
                    role="status"
                  >
                    <div class="hf-hints-head">
                      <span class="hf-hints-status">{hints.statusMessage}</span>
                      <div class="hf-hints-head-actions">
                        {#if hasAnyHint}
                          <button
                            type="button"
                            class="btn btn-primary btn-sm"
                            onclick={() => applyAllHfHints(draft)}
                          >
                            Apply all hints
                          </button>
                        {/if}
                        <button
                          type="button"
                          class="btn btn-ghost btn-sm"
                          onclick={() => {
                            draft.hfHints = null;
                            draft.hfAppliedMessage = null;
                          }}
                          aria-label="Dismiss Hugging Face hints"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>

                    {#if hints.branches.length > 0}
                      <div class="hf-hints-row">
                        <span class="hf-hints-row-label">Branches:</span>
                        <div class="hf-hints-chips">
                          {#each hints.branches.slice(0, 10) as branch (branch)}
                            <button
                              type="button"
                              class={[
                                "hf-hint-chip mono",
                                hints.requestedBranch === branch && "is-active",
                              ]}
                              onclick={() => applyHfBranchUrl(draft, branch)}
                              title={`Use branch @${branch} and refresh hints`}
                            >
                              @{branch}
                            </button>
                          {/each}
                        </div>
                      </div>
                    {/if}

                    {#if hints.sidecarsDetected && hints.sidecarsDetected.length > 0}
                      <div class="hf-hints-row">
                        <span class="hf-hints-row-label">Sidecars found:</span>
                        <div class="hf-hints-chips">
                          {#each hints.sidecarsDetected as sc (sc)}
                            <span class="badge mono">{sc}</span>
                          {/each}
                        </div>
                      </div>
                    {/if}

                    {#if hasAnyHint}
                      <div class="hf-hints-row">
                        <span class="hf-hints-row-label">Click to apply:</span>
                        <div class="hf-hints-chips">
                          {#if hints.hardware}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "hardware")}
                              title={hints.hardwareSource ?? undefined}
                            >
                              + Hardware: <strong>{HARDWARE_MAP[hints.hardware].display}</strong>
                              {#if hints.hardwareSource}
                                <span class="hf-hint-source">({hints.hardwareSource})</span>
                              {/if}
                            </button>
                          {/if}
                          {#if hints.tp.length > 0}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "tp")}
                              title={hints.tpSource ?? undefined}
                            >
                              + TP: <strong>{hints.tp.map((t) => `TP${t}`).join("/")}</strong>
                              {#if hints.tpSource}
                                <span class="hf-hint-source">({hints.tpSource})</span>
                              {/if}
                            </button>
                          {/if}
                          {#if hints.quantMethod}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "quant")}
                              title={hints.quantSource ?? undefined}
                            >
                              + Quant: <strong>{PRECISION_LABELS[hints.quantMethod]}</strong>
                              {#if hints.quantSource}
                                <span class="hf-hint-source">({hints.quantSource})</span>
                              {/if}
                            </button>
                          {/if}
                          {#if hints.bpw !== null}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "bpw")}
                              title={hints.bpwSource ?? undefined}
                            >
                              + BPW: <strong>{hints.bpw}</strong>
                            </button>
                          {/if}
                          {#if hints.techniques.length > 0}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "techniques")}
                              title={hints.techniquesSource ?? undefined}
                            >
                              + Techniques:
                              <strong>
                                {hints.techniques.map((t) => TECHNIQUE_LABELS[t]).join(", ")}
                              </strong>
                            </button>
                          {/if}
                          {#if hints.metrics}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "metrics")}
                              title={hints.metricsSource ?? undefined}
                            >
                              + Metrics
                              {#if hints.metricsSource}
                                <span class="hf-hint-source">({hints.metricsSource})</span>
                              {/if}
                            </button>
                          {/if}
                          {#if hints.notes}
                            <button
                              type="button"
                              class="hf-hint-chip"
                              onclick={() => applySingleHfHint(draft, "notes")}
                            >
                              + Notes <span class="hf-hint-source">(flare-catalogue.json)</span>
                            </button>
                          {/if}
                        </div>
                      </div>
                    {/if}

                    {#if matched && matchedNeedsSwitch}
                      {@const matchedVariantName =
                        matched.variantId ? matched.release.variants[matched.variantId]?.name : null}
                      <div class="hf-hints-row">
                        <span class="hf-hints-row-label">Base model match:</span>
                        <button
                          type="button"
                          class="hf-hint-chip"
                          onclick={() =>
                            applyMatchedReleaseHint(matched.release.releaseId, matched.variantId)}
                        >
                          Select release: <strong>{matched.release.name}</strong> ({matched.release.company})
                          {#if matchedVariantName}
                            · variant <strong>{matchedVariantName}</strong>
                          {/if}
                        </button>
                      </div>
                    {/if}

                    {#if draft.hfAppliedMessage}
                      <p class="hf-hints-applied">{draft.hfAppliedMessage}</p>
                    {/if}

                    <p class="hf-hints-disclaimer">
                      Hints are advisory from Hugging Face metadata — always verify against the model card before submitting.
                    </p>
                  </div>
                {/if}

                <details class="inspect-paste-details">
                  <summary class="inspect-paste-summary">
                    Optional: paste <code>flare inspect --unverified --memory-map --frontend --json model.safetensors</code>
                  </summary>
                  <div class="astrolabe-paste-box" style="margin-top: 0.5rem;">
                    <textarea
                      id={`core-inspect-paste-${draft.uid}`}
                      class="form-textarea mono astrolabe-textarea"
                      rows="3"
                      placeholder="Paste JSON output from flare inspect --json to prefill hardware, TP, and match base release…"
                      bind:value={draft.inspectRaw}
                    ></textarea>
                    <div class="astrolabe-paste-actions">
                      <button
                        type="button"
                        class="btn btn-sm"
                        disabled={!draft.inspectRaw.trim()}
                        onclick={() => handleParseFlareInspect(idx)}
                      >
                        Parse flare inspect JSON
                      </button>
                      {#if draft.inspectFeedback}
                        <span
                          class={[
                            "astrolabe-feedback",
                            draft.inspectFeedback.kind === "ok" ? "is-ok" : "is-warn",
                          ]}
                          role={draft.inspectFeedback.kind === "ok" ? "status" : "alert"}
                        >
                          {draft.inspectFeedback.message}
                        </span>
                      {/if}
                      {#if draft.inspectMatchedRelease}
                        {@const mRel = draft.inspectMatchedRelease}
                        <button
                          type="button"
                          class="hf-hint-chip"
                          onclick={() => applyMatchedReleaseHint(mRel.releaseId, mRel.variantId)}
                        >
                          Select release: <strong>{mRel.name}</strong> ({mRel.company})
                        </button>
                      {/if}
                    </div>
                  </div>
                </details>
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
                  {#each hardwareGroups as group (group.generation)}
                    <optgroup label={group.generation}>
                      {#each group.items as hw (hw.id)}
                        <option value={hw.id}>{formatHardwareOption(hw)}</option>
                      {/each}
                    </optgroup>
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
                  value={draft.quantMethod}
                  onchange={(event) =>
                    handleQuantMethodChange(
                      idx,
                      (event.currentTarget as HTMLSelectElement).value as PrecisionMethod,
                    )}
                >
                  {#each PRECISION_METHODS as method (method)}
                    <option value={method}>{PRECISION_LABELS[method]} ({method})</option>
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
                            <option value={method}>{PRECISION_LABELS[method]} ({method})</option>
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

              <!-- Optional Benchmark / Performance Metrics -->
              <div class="form-field form-field-full">
                <div class="metrics-optin-box">
                  <label class="metrics-optin-toggle" for={`core-include-metrics-${draft.uid}`}>
                    <input
                      id={`core-include-metrics-${draft.uid}`}
                      type="checkbox"
                      class="filter-checkbox"
                      checked={draft.includeMetrics}
                      onchange={(event) =>
                        handleToggleIncludeMetrics(
                          idx,
                          (event.currentTarget as HTMLInputElement).checked,
                        )}
                    />
                    <span class="metrics-optin-title">
                      Include benchmark / performance metrics <span class="form-optional">(optional)</span>
                    </span>
                  </label>

                  {#if draft.includeMetrics}
                    <div class="metrics-subpanel">
                      <!-- 1. Astrolabe Quick Guide -->
                      <div class="astrolabe-guide">
                        <p class="astrolabe-guide-lead">
                          Recommended: benchmark your running core with
                          <a
                            href={ASTROLABE_REPO_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            class="astrolabe-link"
                          >
                            <strong>Astrolabe</strong> ↗
                          </a>:
                        </p>
                        <ul class="astrolabe-guide-list">
                          <li>
                            <strong>Interactive TUI:</strong> run <code>astrolabe</code> → press
                            <kbd>r</kbd> (runs Prefill &amp; Decode suites) → press <kbd>y</kbd> to copy
                            the Discord summary card.
                          </li>
                          <li>
                            <strong>Headless CLI:</strong>
                            <code>astrolabe run --profile standard --suites prefill,decode --json report.json</code>
                            and <code>astrolabe discord report.json --copy</code> (or paste
                            <code>report.json</code> directly).
                          </li>
                        </ul>
                      </div>

                      <!-- 2. Paste & Auto-fill -->
                      <div class="astrolabe-paste-box">
                        <div class="form-label-row">
                          <label class="form-label" for={`core-astrolabe-paste-${draft.uid}`}>
                            Paste Astrolabe output <span class="form-optional">(auto-fill)</span>
                          </label>
                          {#if draft.astrolabeRaw.length > 0}
                            <button
                              type="button"
                              class="form-inline-action"
                              onclick={() => {
                                draft.astrolabeRaw = "";
                                draft.astrolabeFeedback = null;
                              }}
                            >
                              Clear paste
                            </button>
                          {/if}
                        </div>
                        <textarea
                          id={`core-astrolabe-paste-${draft.uid}`}
                          class="form-textarea mono astrolabe-textarea"
                          placeholder="Paste Astrolabe Discord summary (y) or JSON report here..."
                          bind:value={draft.astrolabeRaw}
                        ></textarea>
                        <div class="astrolabe-paste-actions">
                          <button
                            type="button"
                            class="btn btn-primary btn-sm"
                            onclick={() => handleParseAstrolabe(idx)}
                          >
                            Parse &amp; Auto-fill
                          </button>
                          {#if draft.astrolabeFeedback}
                            <span
                              class={[
                                "astrolabe-feedback",
                                draft.astrolabeFeedback.kind === "ok" ? "is-ok" : "is-warn",
                              ]}
                              role={draft.astrolabeFeedback.kind === "ok" ? "status" : "alert"}
                              aria-live="polite"
                            >
                              {draft.astrolabeFeedback.message}
                            </span>
                          {/if}
                        </div>
                      </div>

                      <!-- 3. Editable Structured Metrics Inputs -->
                      <div class="form-grid">
                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-c1-${draft.uid}`}>
                            Decode C=1 <span class="form-optional">(tok/s)</span>
                          </label>
                          <input
                            id={`core-metrics-c1-${draft.uid}`}
                            type="text"
                            inputmode="decimal"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.decode_c1_tps`) && "is-invalid",
                            ]}
                            placeholder="e.g. 42.1"
                            bind:value={draft.metricsDecodeC1Text}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-prefill-${draft.uid}`}>
                            {(releaseMode === "new" ? newType : selectedRelease?.type) === "embedding" ||
                            (releaseMode === "new" ? newType : selectedRelease?.type) === "reranker"
                              ? "Encode Throughput"
                              : "Cold Prefill"}
                            <span class="form-optional">(tok/s)</span>
                          </label>
                          <input
                            id={`core-metrics-prefill-${draft.uid}`}
                            type="text"
                            inputmode="decimal"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.prefill_tps`) && "is-invalid",
                            ]}
                            placeholder="e.g. 4520"
                            bind:value={draft.metricsPrefillText}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-peak-${draft.uid}`}>
                            Peak Decode Aggregate <span class="form-optional">(tok/s)</span>
                          </label>
                          <input
                            id={`core-metrics-peak-${draft.uid}`}
                            type="text"
                            inputmode="decimal"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.decode_peak_tps`) && "is-invalid",
                            ]}
                            placeholder="e.g. 210.4"
                            bind:value={draft.metricsDecodePeakText}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-peak-conc-${draft.uid}`}>
                            Peak Concurrency <span class="form-optional">(C#)</span>
                          </label>
                          <input
                            id={`core-metrics-peak-conc-${draft.uid}`}
                            type="text"
                            inputmode="numeric"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.decode_peak_concurrency`) &&
                                "is-invalid",
                            ]}
                            placeholder="e.g. 16"
                            bind:value={draft.metricsDecodePeakConcurrencyText}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-ctx-${draft.uid}`}>
                            Max Context <span class="form-optional">(tokens)</span>
                          </label>
                          <input
                            id={`core-metrics-ctx-${draft.uid}`}
                            type="text"
                            inputmode="numeric"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.context_tokens`) && "is-invalid",
                            ]}
                            placeholder="e.g. 262144 or 1048576"
                            bind:value={draft.metricsContextTokensText}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-kv-${draft.uid}`}>
                            KV Cache Capacity <span class="form-optional">(tokens)</span>
                          </label>
                          <input
                            id={`core-metrics-kv-${draft.uid}`}
                            type="text"
                            inputmode="numeric"
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.kv_cache_tokens`) && "is-invalid",
                            ]}
                            placeholder="e.g. 131072"
                            bind:value={draft.metricsKvCacheTokensText}
                          />
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-kld-${draft.uid}`}>
                            KL Divergence vs reference
                          </label>
                          <input
                            id={`core-metrics-kld-${draft.uid}`}
                            type="text"
                            inputmode="decimal"
                            disabled={isUnquantized}
                            class={[
                              "form-input mono",
                              invalidFields.has(`${prefix}.metrics.kld`) && "is-invalid",
                              isUnquantized && "metrics-input-disabled",
                            ]}
                            placeholder={isUnquantized ? "Not applicable" : "e.g. 0.0082"}
                            bind:value={draft.metricsKldText}
                          />
                          {#if isUnquantized}
                            <p class="form-hint metrics-kld-note">
                              KLD only applies to quantized cores
                            </p>
                          {:else}
                            <p class="form-hint">
                              Measured on Flare or inherited from the upstream quantized checkpoint.
                            </p>
                          {/if}
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-kld-origin-${draft.uid}`}>
                            KLD provenance <span class="form-optional">(optional)</span>
                          </label>
                          <select
                            id={`core-metrics-kld-origin-${draft.uid}`}
                            disabled={isUnquantized || !draft.metricsKldText.trim()}
                            class={[
                              "form-select",
                              invalidFields.has(`${prefix}.metrics.kld_origin`) && "is-invalid",
                              (isUnquantized || !draft.metricsKldText.trim()) &&
                                "metrics-input-disabled",
                            ]}
                            bind:value={draft.metricsKldOrigin}
                          >
                            <option value="">Unspecified (optional)</option>
                            {#each KLD_ORIGINS as origin (origin)}
                              <option value={origin}>{KLD_ORIGIN_LABELS[origin]} ({origin})</option>
                            {/each}
                          </select>
                          <p class="form-hint">
                            Mark <code>upstream</code> if inherited from source EXL3/TrellisMX checkpoint.
                          </p>
                        </div>

                        <div class="form-field">
                          <label class="form-label" for={`core-metrics-source-${draft.uid}`}>
                            Metrics source
                          </label>
                          <select
                            id={`core-metrics-source-${draft.uid}`}
                            class={[
                              "form-select",
                              invalidFields.has(`${prefix}.metrics.source`) && "is-invalid",
                            ]}
                            bind:value={draft.metricsSource}
                          >
                            <option value="">Unspecified (optional)</option>
                            {#each METRICS_SOURCES as src (src)}
                              <option value={src}>{METRICS_SOURCE_LABELS[src]}</option>
                            {/each}
                          </select>
                        </div>

                        <div class="form-field form-field-full">
                          <label class="form-label" for={`core-metrics-notes-${draft.uid}`}>
                            Benchmark notes <span class="form-optional">(optional)</span>
                          </label>
                          <input
                            id={`core-metrics-notes-${draft.uid}`}
                            type="text"
                            class={[
                              "form-input",
                              invalidFields.has(`${prefix}.metrics.notes`) && "is-invalid",
                            ]}
                            placeholder="e.g. 4x DGX Spark RoCEv2, Astrolabe Standard profile"
                            bind:value={draft.metricsNotes}
                          />
                        </div>
                      </div>
                    </div>
                  {/if}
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
    {/if}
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
            <span>
              {#if submissionMode === "update_metrics"}
                Ready to submit (metrics update)
              {:else}
                Ready to submit ({coreDrafts.length} {coreDrafts.length === 1 ? "core" : "cores"})
              {/if}
            </span>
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
            disabled={!isValid}
            title={!isValid ? "Fix validation issues before copying YAML" : undefined}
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
              {#if submissionMode !== "update_metrics" && payload.release.mode === "new"}
                New file: <span class="mono">{targetPath?.filePath ?? "cores/{company}/{release}.yml"}</span>
              {:else}
                Updated file: <span class="mono">{targetPath?.filePath ?? "existing file"}</span>
              {/if}
            </p>
          </div>

          <button
            type="button"
            class={["btn btn-sm", copiedYaml && "btn-copied"]}
            disabled={!isValid}
            title={!isValid ? "Fix validation issues before copying YAML" : undefined}
            onclick={handleCopyYaml}
          >
            {copiedYaml ? "Copied!" : "Copy YAML"}
          </button>
        </div>

        <pre class="yaml-preview-code"><code>{yamlPreview}</code></pre>

        <p class="form-hint">
          {#if !isValid}
            Fix the validation issues above to copy the complete YAML file for
            <code class="mono">{targetPath?.filePath ?? "cores/{company}/{release}.yml"}</code>, or
            return to the <a href={normalizedBasePath}>catalogue</a>.
          {:else}
            Prefer opening a pull request manually? Copy this complete YAML file into
            <code class="mono">{targetPath?.filePath ?? "cores/{company}/{release}.yml"}</code> or
            return to the <a href={normalizedBasePath}>catalogue</a>.
          {/if}
        </p>
      </div>
    </section>
  </aside>
</div>

<style>
  .metrics-optin-box {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    padding: 0.72rem 0.85rem;
    border-radius: var(--radius-sm);
    background: rgba(6, 9, 19, 0.34);
    border: 1px solid var(--border-subtle);
  }

  :global([data-theme="light"]) .metrics-optin-box {
    background: #f8fafd;
  }

  .metrics-optin-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    cursor: pointer;
    user-select: none;
  }

  .metrics-optin-title {
    font-size: 0.83rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .metrics-subpanel {
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
    padding-top: 0.7rem;
    border-top: 1px solid var(--border-subtle);
  }

  .astrolabe-guide {
    padding: 0.68rem 0.8rem;
    border-radius: var(--radius-sm);
    background: var(--flare-gradient-soft);
    border: 1px solid rgba(255, 140, 43, 0.28);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    font-size: 0.78rem;
    color: var(--text-secondary);
    line-height: 1.45;
  }

  :global([data-theme="light"]) .astrolabe-guide {
    border-color: rgba(217, 91, 0, 0.22);
  }

  .astrolabe-guide-lead {
    margin: 0;
    color: var(--text-primary);
  }

  .astrolabe-link {
    color: var(--accent-primary);
    text-decoration: none;
  }

  .astrolabe-link:hover {
    text-decoration: underline;
  }

  .astrolabe-guide-list {
    margin: 0;
    padding-left: 1.1rem;
    display: flex;
    flex-direction: column;
    gap: 0.28rem;
  }

  .astrolabe-guide-list code {
    font-family: var(--font-mono);
    font-size: 0.74rem;
    padding: 0.06rem 0.3rem;
    border-radius: var(--radius-xs);
    background: rgba(6, 9, 19, 0.35);
    color: var(--text-primary);
    word-break: break-word;
  }

  :global([data-theme="light"]) .astrolabe-guide-list code {
    background: rgba(15, 23, 42, 0.08);
  }

  .astrolabe-guide-list kbd {
    display: inline-block;
    padding: 0.04rem 0.32rem;
    font-family: var(--font-mono);
    font-size: 0.72rem;
    font-weight: 700;
    line-height: 1.3;
    border-radius: var(--radius-xs);
    border: 1px solid var(--border-strong);
    background: var(--bg-input);
    color: var(--text-primary);
  }

  .astrolabe-paste-box {
    display: flex;
    flex-direction: column;
    gap: 0.42rem;
  }

  .astrolabe-textarea {
    min-height: 82px;
    font-size: 0.77rem;
  }

  .astrolabe-paste-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.55rem;
  }

  .astrolabe-feedback {
    display: inline-flex;
    align-items: center;
    padding: 0.28rem 0.6rem;
    border-radius: var(--radius-sm);
    font-size: 0.76rem;
    font-weight: 600;
    line-height: 1.35;
    border: 1px solid transparent;
  }

  .astrolabe-feedback.is-ok {
    background: var(--status-ok-bg);
    border-color: var(--status-ok-border);
    color: var(--status-ok-text);
  }

  .astrolabe-feedback.is-warn {
    background: var(--status-warn-bg);
    border-color: var(--status-warn-border);
    color: var(--status-warn-text);
  }

  .metrics-input-disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .metrics-kld-note {
    color: var(--text-secondary);
    font-style: italic;
  }

  .inspect-paste-details {
    margin-top: 0.45rem;
    padding-top: 0.45rem;
    border-top: 1px solid var(--border-subtle);
  }

  .inspect-paste-summary {
    cursor: pointer;
    font-size: 0.77rem;
    color: var(--text-secondary);
    user-select: none;
  }

  .inspect-paste-summary:hover {
    color: var(--text-primary);
  }

  .inspect-paste-summary code {
    font-family: var(--font-mono);
    font-size: 0.73rem;
  }
</style>
