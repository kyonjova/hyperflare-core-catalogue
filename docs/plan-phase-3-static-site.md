# Phase 3: Static Catalogue Site (Astro + Svelte Island) & Unified Deploy Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify the static Astro + Svelte catalogue site with an astral night-sky / solar-flare theme (dark mode default + light/dark toggle), full faceted sidebar filtering, Card/Table views, slide-over detail drawer, shareable URL state, and the unified GitHub Pages `deploy.yml` workflow.

**Architecture:** Astro 5 renders the static HTML shell (`BaseLayout.astro`, `index.astro`), loads all YAML files at build time via `src/lib/loader.ts` (merging `public/hub-metadata.json` when present), and passes the normalized `CatalogueData` directly to a single hydrated Svelte 5 island (`CatalogueApp.svelte`) so filtering requires zero runtime fetches. All filter/search/sort logic reuses `src/lib/filter.ts` and a new unit-tested `src/lib/url-state.ts` serializer. Styling uses clean, dependency-free CSS custom properties (`src/styles/theme.css`) with a layered CSS starfield night sky, solar-flare gradient borders, and dark/light theme support.

**Tech Stack:** Astro 5, `@astrojs/svelte`, Svelte 5, TypeScript 5, Vitest, CSS custom properties, GitHub Actions Pages deploy.

---

## File Structure

- Modify: `package.json`, `tsconfig.json`, `.gitignore` — add `astro`, `@astrojs/svelte`, `svelte`; add `dev`, `build`, `preview` scripts; ignore `public/hub-metadata.json` and `public/catalogue.json`.
- Create: `astro.config.mjs` — static output, Svelte integration, portable `site` and `base` (`/hyperflare-core-catalogue` default, env-overridable).
- Create: `src/styles/theme.css` — dark-default / light-mode tokens, layered CSS starfield background, subtle cosmic nebula glow, solar-flare gradient borders, responsive sidebar/grid/drawer layout styles.
- Create: `src/lib/url-state.ts` & `tests/url-state.test.ts` — pure bidirectional `URLSearchParams` ↔ UI state serializer (filters, sort, view, page, pageSize).
- Create: `src/components/ThemeToggle.svelte` — dark/light mode toggle persisted to `localStorage`.
- Create: `src/components/BpwSlider.svelte` — dual-thumb range slider (`1.0` to `max(8.0, ceil(maxBpw))`, step `0.05`) + editable min/max numeric inputs + "Include cores without listed BPW" checkbox.
- Create: `src/components/FilterSidebar.svelte` — 11-item ordered collapsible sidebar with disjunctive facet counts, Type toggle, combined Hardware·SM (auto-splitting Architecture only when multiple dies share an SM), dynamic TP pills, nested Company → Family → Release selector, Publisher, Quant, Techniques, collapsed BPW, Lineage + release-scoped Variants, and auto-hidden Host.
- Create: `src/components/CoreCard.svelte` — astral/flare bordered card showing full v1 card metadata, link-health badge (for `missing`, `restricted`, or `error` with `errorCount >= 2`), `Open on Hugging Face` button, `Copy repo ID` button, and Details/card click trigger (no nested `<a>` tags).
- Create: `src/components/CoreTable.svelte` — compact tabular view for power users scanning hardware, TP, quant, BPW, techniques, downloads, likes, and added date side by side.
- Create: `src/components/DetailDrawer.svelte` — accessible slide-over detail drawer showing `quant.details`, `quant.components`, `notes`, `base_model` (+ `variantBaseModel`), `build`, link-health status + checked timestamp, Hub stats, `Copy repo ID`, and `Open on Hugging Face`.
- Create: `src/components/CatalogueApp.svelte` — main interactive island coordinating state, URL sync (`pushState`/`popstate`), active filter chips, toolbar, pagination (`18 / 36 / All`), mobile filter drawer, empty state, and Hub refresh footer.
- Create: `src/layouts/BaseLayout.astro` — static page shell with anti-FOUC dark-default theme script, starfield backdrop, flare-accented header, and `ThemeToggle`.
- Create: `src/pages/index.astro` — build-time catalogue loader merging `public/hub-metadata.json` (if present) and rendering `<CatalogueApp client:load />`.
- Create: `.github/workflows/deploy.yml` — unified workflow on `push` to `main`, daily `schedule`, and `workflow_dispatch`: validate → `fetch:hub` (with live fallback) → `astro build` → deploy to GitHub Pages.

---

### Task 1: Astro + Svelte Scaffold & Astral Night-Sky Theme CSS

**Files:**
- Modify: `package.json`, `tsconfig.json`, `.gitignore`
- Create: `astro.config.mjs`
- Create: `src/styles/theme.css`

- [ ] **Step 1: Add Astro & Svelte dependencies and scripts to `package.json`, update `tsconfig.json` and `.gitignore`**

Update `package.json`:
- Add scripts: `"dev": "astro dev"`, `"build": "astro build"`, `"preview": "astro preview"`.
- Add dependencies/devDependencies: `"astro": "^5.5.0"`, `"@astrojs/svelte": "^7.0.5"`, `"svelte": "^5.25.0"`.

Update `.gitignore`: add `public/hub-metadata.json` and `public/catalogue.json`.

- [ ] **Step 2: Create `astro.config.mjs`**

```js
import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";

const base = process.env.BASE_PATH ?? "/hyperflare-core-catalogue";
const site = process.env.SITE_URL ?? "https://kyonjova.github.io";

export default defineConfig({
  site,
  base,
  output: "static",
  integrations: [svelte()],
});
```

- [ ] **Step 3: Create `src/styles/theme.css`**

Implement complete dark-default (`:root, [data-theme="dark"]`) and light (`[data-theme="light"]`) CSS variables, layered CSS pinpoint starfield + faint radial nebula backdrop (disabled/simplified in light mode and respecting `prefers-reduced-motion`), luminous solar-flare gradient border treatment (`--flare-gradient: linear-gradient(135deg, rgba(255, 138, 43, 0.55), rgba(129, 140, 248, 0.4), rgba(56, 189, 248, 0.35))`), sticky sidebar, responsive `repeat(auto-fill, minmax(300px, 1fr))` card grid, compact table view, dual-thumb slider styling, detail drawer, and mobile filter drawer styles.

- [ ] **Step 4: Install dependencies & verify `tsc --noEmit`**

Run: `npm install` (outside sandbox if network needed), then `npm run typecheck`.

- [ ] **Step 5: Commit**

---

### Task 2: Shareable URL Query-String State Serializer (TDD)

**Files:**
- Create: `src/lib/url-state.ts`
- Test: `tests/url-state.test.ts`

- [ ] **Step 1: Write failing tests in `tests/url-state.test.ts`**

Test round-trip serialization and deserialization of `CatalogueViewState` (`filters`, `sort`, `view`, `page`, `pageSize`), verifying:
- Default state serializes to empty query string `""`.
- Multi-value facets (`hardware=gb10,gb202`, `tp=2,4`, `quant=mxfp4,trellismx`), `q`, `type`, `release`, `bpwMin`/`bpwMax`/`unlistedBpw=0`, `sort`, `view=table`, `page=2`, `perPage=36` round-trip accurately.
- Invalid enum values or negative page numbers fall back cleanly to safe defaults.

- [ ] **Step 2: Run `npx vitest run tests/url-state.test.ts` to verify RED**

- [ ] **Step 3: Implement `src/lib/url-state.ts`**

Export `ViewMode`, `PageSize`, `CatalogueViewState`, `DEFAULT_VIEW_STATE`, `parseUrlState(search: string)`, and `serializeUrlState(state: CatalogueViewState)`.

- [ ] **Step 4: Run `npm test && npm run typecheck` to verify GREEN**

- [ ] **Step 5: Commit**

---

### Task 3: Filter Sidebar & Dual-Thumb BPW Slider Components

**Files:**
- Create: `src/components/ThemeToggle.svelte`
- Create: `src/components/BpwSlider.svelte`
- Create: `src/components/FilterSidebar.svelte`

- [ ] **Step 1: Implement `src/components/ThemeToggle.svelte`**

Reads current `data-theme` on mount, toggles between `"dark"` (default) and `"light"`, updates `document.documentElement.dataset.theme` and `localStorage.setItem("hf-catalogue-theme", next)`, and renders crisp inline sun/moon SVG icons with accessible `aria-label`.

- [ ] **Step 2: Implement `src/components/BpwSlider.svelte`**

Props: `minBound` (`1.0`), `maxBound` (`Math.max(8, Math.ceil(maxListedBpw))`), `bpwMin`, `bpwMax`, `includeUnlistedBpw`, `onChange`.
- Renders dual overlaid `<input type="range" step="0.05">` thumbs with a highlighted solar-flare track fill between min and max.
- Editable numeric min/max inputs beside the slider.
- Checkbox *"Include cores without listed BPW"* (auto-unchecks when user first drags a handle from the inactive state; user can re-check manually at any time).
- Reset link when active.

- [ ] **Step 3: Implement `src/components/FilterSidebar.svelte`**

Implements all 11 ordered sidebar controls with collapsible `<details>`/`<summary>` groups and disjunctive counts from `FacetCounts`:
1. Search box (with clear `×` button)
2. Type segmented toggle (`All | LLM | Diffusion`)
3. Hardware (`GB10 · SM121`, `GB202 · SM120`, `GB300 · SM103`, with subtle alias subtitle like `DGX Spark`, `RTX 5090 / Pro 6000`). Computes distinct dies per SM; renders a separate Architecture group automatically **only** if any SM maps to >1 die in the dataset.
4. TP size (dynamic numeric buttons sorted ascending, showing disjunctive counts)
5. Company → Family → Release nested selector (Company checkboxes, nested Family checkboxes, scoped Release selector with quick search when >6 releases)
6. Publisher (with count badges)
7. Quantization method
8. Techniques (`QAD`, `CSF`)
9. BPW (`BpwSlider`, collapsed by default)
10. Lineage (`Base models` / `Derivatives & fine-tunes`), plus specific named Variants shown when a single/active Release is selected
11. Host (auto-hidden while `uniqueHosts.length <= 1`)

- [ ] **Step 4: Verify `npm run typecheck`**

- [ ] **Step 5: Commit**

---

### Task 4: CoreCard, CoreTable & Slide-Over DetailDrawer Components

**Files:**
- Create: `src/components/CoreCard.svelte`
- Create: `src/components/CoreTable.svelte`
- Create: `src/components/DetailDrawer.svelte`

- [ ] **Step 1: Implement `src/components/CoreCard.svelte`**

- Astral surface card with solar-flare gradient border on hover/focus.
- Displays: release name, derivative variant badge (when `isDerivative`), `publisher / repo`, hardware + SM badge (`GB10 · SM121`), TP badges (`TP3`, `TP4`), primary quant method + BPW (explicitly labeling `unknown`), technique tags (`QAD`, `CSF`), Hub downloads & likes (formatted cleanly e.g. `1.2k`), `added` date, and link-health badge when `missing`, `restricted`, or (`error` && `errorCount >= 2`).
- Footer actions (zero nested links):
  - **Details** button (plus clicking the card header/body opens the detail drawer)
  - **Copy repo ID** button (copies `core.repoFullName` with temporary "Copied" feedback)
  - **Open on HF ↗** primary external link (`target="_blank" rel="noopener noreferrer"`)

- [ ] **Step 2: Implement `src/components/CoreTable.svelte`**

- Compact responsive horizontal-scroll table with columns: Model / Variant, Repo, Hardware, TP, Quant / BPW, Techniques, Downloads, Likes, Added, Actions (Details, Copy ID, Open on HF).
- Clicking a row opens the detail drawer.

- [ ] **Step 3: Implement `src/components/DetailDrawer.svelte`**

- Accessible slide-over dialog (`role="dialog" aria-modal="true"`) with Escape-key and backdrop dismissal.
- Displays: release name + variant badge, hardware + SM + aliases, `build` label (when present), TP sizes, primary `quant.method` + `bpw`, `quant.details`, `quant.components` breakdown table (using display labels from `COMPONENT_SCOPES`), `techniques`, `notes`, upstream `baseModel` link (and `variantBaseModel` when present), link-health status + `checkedAt` timestamp, Hub `downloads`, `likes`, `lastModified` (noting repo-wide scope), `added` date, **Copy repo ID**, and **Open on Hugging Face ↗**.

- [ ] **Step 4: Verify `npm run typecheck`**

- [ ] **Step 5: Commit**

---

### Task 5: CatalogueApp Island, Astro Shell & Unified `deploy.yml`

**Files:**
- Create: `src/components/CatalogueApp.svelte`
- Create: `src/layouts/BaseLayout.astro`
- Create: `src/pages/index.astro`
- Create: `.github/workflows/deploy.yml`

- [ ] **Step 1: Implement `src/components/CatalogueApp.svelte`**

- Accepts `catalogue: CatalogueData` and `basePath: string`.
- Initializes `CatalogueViewState` from `window.location.search` via `parseUrlState`, syncs updates with `history.replaceState` / `pushState`, and listens to `popstate`.
- Computes `filtered = filterCores(...)`, `sorted = sortCores(filtered, state.sort)`, `facetCounts = computeFacetCounts(...)`, and paginated slice (`18 | 36 | 'all'`, resetting `page = 1` on any filter or sort change).
- Renders:
  - Mobile "Filters (N)" drawer toggle button.
  - Sticky left `FilterSidebar` (and slide-over drawer on mobile).
  - Active filter chips with per-chip remove + **Clear all**.
  - Results toolbar: result count, Card/Table view toggle, 5-mode sort dropdown (`Newly added`, `Recently updated on HF`, `Most downloaded`, `Most liked`, `Name`), page size (`18 / 36 / All`), top & bottom pagination.
  - Responsive `minmax(300px, 1fr)` `CoreCard` grid or `CoreTable`, plus clean empty state with "Clear filters" CTA.
  - `DetailDrawer` bound to `selectedCore`.
  - Footer showing total cores, Hub metadata `hubRefreshedAt` timestamp (when available), and links to GitHub repo & `CONTRIBUTING.md`.

- [ ] **Step 2: Implement `src/layouts/BaseLayout.astro` and `src/pages/index.astro`**

- `BaseLayout.astro`:
  - Inline `<script is:inline>` in `<head>` setting `document.documentElement.dataset.theme = localStorage.getItem('hf-catalogue-theme') || 'dark'` before paint (no light flash).
  - Subtle CSS starfield night-sky backdrop (`aria-hidden="true"`).
  - Header with astral/flare wordmark (`Hyperflare Core Catalogue`), concise subtitle, links to GitHub & "Submit a core" (links to GitHub new issue / `CONTRIBUTING.md` until Phase 4's in-page `/submit` form replaces it), and `<ThemeToggle client:load />`.
- `index.astro`:
  - Loads `cores/` via `loadCatalogue()` at build time, reading `public/hub-metadata.json` if present, throws on validation issues, and renders `<CatalogueApp client:load catalogue={catalogue} basePath={import.meta.env.BASE_URL} />`.

- [ ] **Step 3: Create `.github/workflows/deploy.yml`**

Unified GitHub Pages workflow (pinned action SHAs) triggered on `push` to `main`, daily `schedule` (`0 6 * * *`), and `workflow_dispatch`:
1. Checkout `main`
2. Setup Node 22 + `npm ci`
3. `npm run validate`
4. `npm run fetch:hub -- --out public/hub-metadata.json`
5. `npm run build` (Astro emits `dist/` including `dist/hub-metadata.json`)
6. `actions/upload-pages-artifact` (`path: dist`) + `actions/deploy-pages`

- [ ] **Step 4: Build & verify end-to-end**

Run:
- Copy `dist/hub-metadata.json` (from Phase 2 live run) into `public/hub-metadata.json` (or run `fetch:hub`), then run `npm run build && npm test && npm run typecheck && npm run validate`.
- Verify `dist/index.html` and `dist/hub-metadata.json` exist and contain the rendered 48 cores.

- [ ] **Step 5: Update `docs/TODO.md` & `docs/implementation-plan.md`, commit**
