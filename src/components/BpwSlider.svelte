<script module lang="ts">
  export interface BpwChangePayload {
    bpwMin: number | null;
    bpwMax: number | null;
    includeUnlistedBpw: boolean;
  }

  export interface BpwSliderProps {
    minBound?: number;
    maxBound?: number;
    bpwMin: number | null;
    bpwMax: number | null;
    includeUnlistedBpw: boolean;
    onChange: (next: BpwChangePayload) => void;
  }
</script>

<script lang="ts">
  const STEP = 0.05;
  const uid = $props.id();

  let {
    minBound = 1.0,
    maxBound = 8.0,
    bpwMin,
    bpwMax,
    includeUnlistedBpw,
    onChange,
  }: BpwSliderProps = $props();

  let editingMin = $state(false);
  let editingMax = $state(false);
  let minDraft = $state("");
  let maxDraft = $state("");

  function roundStep(value: number): number {
    return Math.round(value * 100) / 100;
  }

  function clamp(value: number, lo: number, hi: number): number {
    return Math.min(Math.max(value, lo), hi);
  }

  function formatBpw(value: number): string {
    return value.toFixed(2);
  }

  const safeMinBound = $derived(roundStep(Math.max(0.05, minBound)));
  const safeMaxBound = $derived(roundStep(Math.max(maxBound, safeMinBound + STEP)));
  const isRangeActive = $derived(bpwMin !== null || bpwMax !== null);
  const canReset = $derived(isRangeActive || !includeUnlistedBpw);

  const effectiveMin = $derived(
    bpwMin === null ? safeMinBound : clamp(roundStep(bpwMin), safeMinBound, safeMaxBound),
  );
  const effectiveMax = $derived(
    bpwMax === null ? safeMaxBound : clamp(roundStep(bpwMax), safeMinBound, safeMaxBound),
  );

  const lowVal = $derived(Math.min(effectiveMin, effectiveMax));
  const highVal = $derived(Math.max(effectiveMin, effectiveMax));

  const span = $derived(safeMaxBound - safeMinBound);
  const leftPct = $derived(span > 0 ? ((lowVal - safeMinBound) / span) * 100 : 0);
  const rightPct = $derived(span > 0 ? ((safeMaxBound - highVal) / span) * 100 : 0);

  function emitBounds(nextMin: number | null, nextMax: number | null, fromDragOrInput: boolean): void {
    const normalizedMin =
      nextMin !== null && nextMin <= safeMinBound ? null : nextMin;
    const normalizedMax =
      nextMax !== null && nextMax >= safeMaxBound ? null : nextMax;

    const nextActive = normalizedMin !== null || normalizedMax !== null;

    let nextIncludeUnlisted = includeUnlistedBpw;
    if (!nextActive) {
      nextIncludeUnlisted = true;
    } else if (fromDragOrInput && !isRangeActive) {
      // Auto-uncheck when the user first activates the BPW range from inactive state
      nextIncludeUnlisted = false;
    }

    onChange({
      bpwMin: normalizedMin,
      bpwMax: normalizedMax,
      includeUnlistedBpw: nextIncludeUnlisted,
    });
  }

  function handleMinRangeInput(event: Event): void {
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const clamped = roundStep(clamp(raw, safeMinBound, highVal));
    emitBounds(clamped, bpwMax, true);
  }

  function handleMaxRangeInput(event: Event): void {
    const raw = Number((event.currentTarget as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const clamped = roundStep(clamp(raw, lowVal, safeMaxBound));
    emitBounds(bpwMin, clamped, true);
  }

  function handleMinNumFocus(): void {
    editingMin = true;
    minDraft = bpwMin !== null ? String(bpwMin) : formatBpw(safeMinBound);
  }

  function handleMinNumInput(event: Event): void {
    const text = (event.currentTarget as HTMLInputElement).value;
    minDraft = text;
    const trimmed = text.trim();
    if (trimmed === "") return;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= safeMinBound && parsed <= highVal) {
      emitBounds(roundStep(parsed), bpwMax, true);
    }
  }

  function handleMinNumBlur(): void {
    editingMin = false;
    const trimmed = minDraft.trim();
    if (trimmed === "") {
      emitBounds(null, bpwMax, false);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const clamped = roundStep(clamp(parsed, safeMinBound, highVal));
    emitBounds(clamped, bpwMax, true);
  }

  function handleMaxNumFocus(): void {
    editingMax = true;
    maxDraft = bpwMax !== null ? String(bpwMax) : formatBpw(safeMaxBound);
  }

  function handleMaxNumInput(event: Event): void {
    const text = (event.currentTarget as HTMLInputElement).value;
    maxDraft = text;
    const trimmed = text.trim();
    if (trimmed === "") return;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed) && parsed >= lowVal && parsed <= safeMaxBound) {
      emitBounds(bpwMin, roundStep(parsed), true);
    }
  }

  function handleMaxNumBlur(): void {
    editingMax = false;
    const trimmed = maxDraft.trim();
    if (trimmed === "") {
      emitBounds(bpwMin, null, false);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    const clamped = roundStep(clamp(parsed, lowVal, safeMaxBound));
    emitBounds(bpwMin, clamped, true);
  }

  function handleUnlistedToggle(event: Event): void {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    onChange({
      bpwMin,
      bpwMax,
      includeUnlistedBpw: checked,
    });
  }

  function handleReset(): void {
    editingMin = false;
    editingMax = false;
    onChange({
      bpwMin: null,
      bpwMax: null,
      includeUnlistedBpw: true,
    });
  }
</script>

<div class="bpw-slider">
  <div class="bpw-track-wrap">
    <div class="bpw-track" aria-hidden="true">
      <div
        class="bpw-track-fill"
        style:left="{leftPct}%"
        style:right="{rightPct}%"
      ></div>
    </div>

    <input
      type="range"
      class="bpw-range-input"
      min={safeMinBound}
      max={safeMaxBound}
      step={STEP}
      value={lowVal}
      aria-label="Minimum bits per weight"
      style:z-index={lowVal >= safeMaxBound - STEP ? 4 : 2}
      oninput={handleMinRangeInput}
    />
    <input
      type="range"
      class="bpw-range-input"
      min={safeMinBound}
      max={safeMaxBound}
      step={STEP}
      value={highVal}
      aria-label="Maximum bits per weight"
      style:z-index={3}
      oninput={handleMaxRangeInput}
    />
  </div>

  <div class="bpw-inputs">
    <div class="bpw-num-field">
      <label for="{uid}-bpw-min">Min BPW</label>
      <input
        id="{uid}-bpw-min"
        type="number"
        class="bpw-num-input"
        min={safeMinBound}
        max={safeMaxBound}
        step={STEP}
        value={editingMin ? minDraft : formatBpw(lowVal)}
        onfocus={handleMinNumFocus}
        oninput={handleMinNumInput}
        onblur={handleMinNumBlur}
      />
    </div>

    <span class="bpw-sep" aria-hidden="true">–</span>

    <div class="bpw-num-field">
      <label for="{uid}-bpw-max">Max BPW</label>
      <input
        id="{uid}-bpw-max"
        type="number"
        class="bpw-num-input"
        min={safeMinBound}
        max={safeMaxBound}
        step={STEP}
        value={editingMax ? maxDraft : formatBpw(highVal)}
        onfocus={handleMaxNumFocus}
        oninput={handleMaxNumInput}
        onblur={handleMaxNumBlur}
      />
    </div>
  </div>

  <label class="bpw-checkbox-row">
    <input
      type="checkbox"
      class="filter-checkbox"
      checked={includeUnlistedBpw}
      onchange={handleUnlistedToggle}
    />
    <span>Include cores without listed BPW</span>
  </label>

  {#if canReset}
    <button type="button" class="bpw-reset-btn" onclick={handleReset}>
      Reset BPW range
    </button>
  {/if}
</div>
