# Hyperflare Core Catalogue — Architecture

Present-state technical specification for `hyperflare-core-catalogue` (published at
`https://kyonjova.github.io/hyperflare-core-catalogue/`).

## Overview

Hyperflare Core Catalogue is a static, Git-backed index of compiled
[Hyperflare](https://github.com/NVIDIA/hyperflare-inference) (Flare) inference
cores across NVIDIA GPU targets:

- **Source of truth**: One YAML 1.2 file per upstream base-model release under
  `cores/{company}/{release}.yml`.
- **Static site**: Astro shell with Svelte 5 rune islands deployed to GitHub
  Pages from `main`.
- **Machine-readable API**: Static JSON and text endpoints (`/catalogue.json`,
  `/hub-metadata.json`, `/schema/submission.schema.json`,
  `/schema/export-metadata.schema.json`, `/llms.txt`) emitted during the static
  build.
- **Submissions**: Browser-validated `/submit` form or programmatic GitHub Issue
  payload converted into a pull request by `.github/workflows/submission.yml`.
  Maintainer merge to `main` is the sole publication gate.
- **Daily sync**: `.github/workflows/deploy.yml` refreshes live Hugging Face and
  ModelScope stats and link health; `.github/workflows/discover.yml` scans
  trusted Hugging Face publishers for uncatalogued cores and checks catalogued
  HF repos for structural drift.

### Non-goals

- No application server, database, or user accounts.
- The site does not host, benchmark, or execute model weights.
- Automated checks validate schema, URLs, and link reachability; maintainers
  verify quantization claims, hardware targets, lineage, and benchmark accuracy
  before merging.

## Data Model

### Directory Layout & Identity

```text
cores/{company}/{release}.yml
```

- Folder and file names are lowercase hyphenated slugs (`^[a-z0-9]+(?:-[a-z0-9]+)*$`,
  max 100 chars; version dots become hyphens, e.g. `4.1` → `4-1`).
- `{release}` (filename without `.yml`) is the stable release ID used in URLs
  and must be globally unique across `cores/`.
- One file represents one upstream base-model release. Fine-tunes, steering
  variants, and derivatives belong in `variants` inside the base release file.
- `cores: []` is allowed for barebones recipe-seeded skeletons so contributors
  can select a supported model in `/submit` without re-entering metadata; empty
  skeletons are hidden from the public catalogue grid.
- Duplicate core identity is `(host, publisher, repo, hardware, build ?? "")`
  compared case-insensitively (ignoring URL revision/path). Multiple TP ranks
  sharing the same `hardware`, `variant`, and `quant` recipe belong on one entry
  (`tp: [3, 4]`). Multiple distinct builds for the same
  `(host, publisher, repo, hardware)` require a distinct non-empty `build` slug
  on every entry in that group.

### Vocabularies (`src/lib/vocab.ts`)

All vocabularies live in `src/lib/vocab.ts` (and are mirrored in
[CONTRIBUTING.md](../CONTRIBUTING.md), `/llms.txt`, and
`/schema/submission.schema.json`):

- **Release types (`RELEASE_TYPES`)**: `llm`, `diffusion`, `ocr`, `tts`, `embedding`, `reranker`.
- **Hardware targets (`HARDWARE_LIST`)**: 15 GPU dies grouped into three
  generations (`Blackwell`, `Ada Lovelace`, `Ampere`):
  - Blackwell: `gb10` (`SM121`), `gb202` (`SM120`), `gb300` (`SM103`)
  - Ada Lovelace: `ad102`, `ad103`, `ad104`, `ad106`, `ad107` (`SM89`)
  - Ampere: `ga100` (`SM80`), `ga102`, `ga103`, `ga104`, `ga106`, `ga107`
    (`SM86`), `ga10b` (`SM87`, Jetson Orin)
- **Precision methods (`PRECISION_METHODS`)**: `fp32`, `bf16`, `fp16`, `bf12`,
  `fp8`, `mxfp8`, `int8`, `fp4`, `mxfp4`, `nvfp4`, `int4`, `exl3`, `trellismx`,
  `prq`, `bvt`, `cptc`, `vlce8`, `ternary`, `mixed`, `other`, `unknown`.
- **Component scopes (`COMPONENT_SCOPES`)**: `lm_head`, `embeddings`,
  `mtp_head`, `vision_tower`, `kv_cache`, `router`, `shared_experts`,
  `text_encoder`, `vae`, `other`.
- **Techniques (`TECHNIQUES`)**: `qad`, `qat`, `csf`.
- **Capabilities (`CAPABILITIES`)**: `vision` (`Vision / Multimodal`),
  `speculative` (`Speculative Decoding`) — derived automatically from Hub
  metadata (Hugging Face & ModelScope) and `quant.components` without extra YAML
  fields.
- **Allowed hosts (`ALLOWED_HOSTS`)**: `huggingface.co` (`huggingface`) and
  `modelscope.cn` / `www.modelscope.cn` (`modelscope`, requiring
  `/models/<owner>/<repo>`).

### YAML Loading & Validation

- `src/lib/loader.ts` parses YAML 1.2 via `yaml` v2 with
  `{ schema: "core", uniqueKeys: true }` so unquoted ISO dates (`added: 2026-12-20`)
  stay strings rather than coercing to `Date` objects.
- `src/lib/schema.ts` enforces explicit key allowlists at every object level,
  strict slug rules, HTTPS URL parsing (`src/lib/url.ts`), required
  `quant.details` when `quant.method` is `mixed`/`other` or any component uses
  `scope: other`, and rejects `metrics.kld` on unquantized precisions
  (`bf16`, `fp16`, `fp32`).
- `scripts/validate.ts` validates all `cores/**/*.yml`,
  `data/recipe-suggestions.json`, `data/trusted-publishers.json`, and
  `data/recommendations.json` (verifying every curated `core_id` and
  `release_id` resolves cleanly).

## Static Site & Interactive UI

Built with Astro (`src/layouts/BaseLayout.astro`, `src/pages/`) and Svelte 5
islands (`src/components/`), styled with a clean de-boxed hierarchy across both
dark night-sky and light daylight-observatory themes (soft astral nebula gradient
always visible, with an opt-in 4-point sparkle starfield toggle via
`StarfieldToggle.svelte` in the footer—off by default, persisted in
`localStorage`—and a light/dark toggle via `ThemeToggle.svelte`). Header navigation links directly to `/publishers/`, `/about/`, a `Repos`
dropdown of the four official Hyperflare repositories, `/rss/`, GitHub, and
`/submit/`, while the version tag links directly to `CHANGELOG.md`.

- **Guided Mode, Pareto Charts, Core Diff & Discord Sharing**:
  - `GuidedView.svelte` + `src/lib/recommend.ts` pair rig presets and task selectors with curated Good/Better/Best tiers (`data/recommendations.json`) and deterministic trade-off picks.
  - `ParetoChart.svelte` + `src/lib/pareto.ts` plot pure inline SVG Pareto frontiers.
  - `CompareModal.svelte` + `src/lib/compare.ts` compare up to 4 cores side-by-side.
  - `ShareButton.svelte` + `src/lib/share.ts` copy clean, unbolded Discord-friendly summaries for model pages (grouped by hardware platform, respecting active filters) and individual cores across cards, detail drawers, and Guided Mode.

### Filtering, Search, and Sorting (`src/lib/filter.ts`, `FilterSidebar.svelte`)

- **Boolean semantics**: OR within a facet, AND across facets, with disjunctive
  facet counts so sibling options remain visible while a facet is active.
- **Controls**:
  1. Tokenized AND search across release/variant names, company, family, type,
     host, publisher, repo, hardware/aliases/SM, quant method/details, component
     precision scopes/methods (`scope:method`), techniques, Hub license,
     VRAM & memory fit (`≤ 8/24/32/96/128 GB`, `Pure VRAM only`), `New (7d)`,
     capabilities, and notes.
  2. Underline type tabs (`All | LLM | Diffusion | OCR | TTS | Embedding | Reranker`; hides empty types
     unless active) plus a `Hide 0` toggle to collapse zero-match facet options.
  3. Hardware die checkboxes (shows dies present in the catalogue or active URL
     filters, with SM and GPU aliases) plus an automatic **Architecture** facet
     (sorted numerically descending `SM121` → `SM80`) whenever multiple catalogued
     dies share an SM.
  4. Tensor parallelism (`TP1`, `TP2`, `TP3`, `TP4`, …).
  5. Company → Family → Release nested selector (with release search).
  6. Publisher (sorted by frequency).
  7. Primary quantization method.
  8. Component Precision (`quant.components`, formatted as `Scope · Method`,
     e.g. `KV cache · FP8`, `LM head · BF12`; collapsed by default, sorted by
     frequency, synced via `components=scope:method`).
  9. Techniques (`QAD`, `QAT`, `CSF`).
  10. Capabilities (`Vision / Multimodal`, `Speculative Decoding` — derived from
      Hub metadata and component scopes, excluding `build: text-only` from vision).
  11. License (Hub-derived, collapsed by default, auto-hidden if Hub metadata is
      absent).
  12. BPW dual-thumb range slider (`BpwSlider.svelte`) with "Include cores
      without listed BPW".
  13. Lineage (`Base` vs `Derivatives & fine-tunes`) and release-scoped named
      variants.
  14. Host (`Hugging Face`, `ModelScope` — hidden automatically while only a
      single host is present).
- **Sort modes**: `newest` (`added` desc, tie-broken by downloads), `updated`
  (Hub `lastModified` desc), `downloads`, `likes`, and `name`.

### Views, Guided Mode, Pareto Explorer, Core Diff, and URL State

- **Dual-mode shell (`CatalogueApp.svelte`)**:
  - **Explorer (`mode=explorer`, default)**: Full 14-facet catalogue with four
    views:
    - **By Model (`view=models`, default)**: Aggregates filtered cores into
      `ModelCard` summaries; clicking drills into that release's cores with a
      `"← Back to all models"` bar.
    - **All Cores (`view=cards`)**: Responsive `minmax(300px, 1fr)` `CoreCard`
      grid with optional `"Group by model"` section headings (`group=1`).
    - **Table (`view=table`)**: Compact sortable tabular view (`CoreTable`) with
      Artificial Analysis-style proportional inline metric bars under Decode C1,
      inverted KLD (`KLD ↓` with `up` upstream-origin tags), and Downloads.
    - **Pareto Chart (`view=chart`, `src/lib/pareto.ts`, `ParetoChart.svelte`)**:
      Zero-dependency responsive inline SVG scatter plot with 4 axis presets
      (Speed vs. Footprint/VRAM/BPW, Speed vs. Quality/KLD, Speed vs. Hardware
      Cost/TP, Speed vs. KV Capacity), Pareto frontier polyline + utopia-knee
      highlight, auto-log scale toggle, hollow rings + toggle for
      `kld_origin: "upstream"`, keyboard-focusable points, and an honest
      sparsity coverage banner. Also embedded directly on every per-release
      page (`/models/<releaseId>/` in `ReleaseCoresView.svelte`).
  - **Guided Picker (`mode=guided`, `src/lib/recommend.ts`, `GuidedView.svelte`)**:
    Focused 2-step hardware-and-task picker that separates VRAM-sensitive rigs
    (e.g., 32 GB RTX 5090 vs. 96 GB RTX PRO 6000) using manifest-extracted
    `staticVramBytes` / `hasDevicePool`, displays Git-reviewed Good / Better /
    Best tiers from `data/recommendations.json` alongside deterministic Layer A
    objective trade-off callouts (Fastest, Highest Fidelity, Largest Context /
    KV, Most Adopted) with honest sparsity fallback, and links straight into
    Explorer mode without losing rig filters.
- **Detail Drawer (`DetailDrawer.svelte`)**: Slide-over inspector displaying
  synthesized `$ flare download ORG/NAME[@REVISION]` command, `Copy repo ID`,
  `quant.details`, `quant.components`, performance/KLD (with `kld_origin`
  provenance)/KV cache metrics, manifest-derived Static VRAM/GPU, Package Size,
  and RAM offload status, plain-English glossary tooltips from `src/lib/vocab.ts`,
  lineage `base_model` links, Hub stats, and link-health status.
- **Side-by-Side Core Diff (`src/lib/compare.ts`, `CompareModal.svelte`)**:
  Compare 2–4 cores via `+ Diff` toggles, floating Compare Tray, or
  `Diff all N` on a model group. Defaults to `Differences only` with Key Deltas
  pills, aligned component precision rows, proportional inline metric bars,
  VRAM/package/memory-mode rows, best-in-row metric highlights, 2-core
  percentage deltas, and shareable `?compare=...` URLs.
- **URL query sync (`src/lib/url-state.ts`)**: Encodes active mode (`guided` |
  `explorer`), filters, sort, view (`models` | `cards` | `table` | `chart`),
  grouping, page, and compared core IDs in the query string with browser
  history support.
- **Quick Hardware Presets & Saved Views (`src/lib/presets.ts`)**: Provides
  one-click rig presets (`1×/2×/4× RTX 5090 / PRO 6000`, `1×/2×/4× DGX Spark`,
  `1× GB300`, `Jetson Orin`) and `localStorage`-backed saved filter views
  sanitized through `parseUrlState`.
- **RSS 2.0 Feed & Preview (`src/lib/feed.ts`, `src/pages/feed.xml.ts`,
  `src/pages/rss.astro`)**: Publishes the 50 newest cores as RSS 2.0 XML at
  `/feed.xml` (autodiscovered via `<link rel="alternate">`) alongside a styled
  `/rss/` preview page with Copy Feed URL and Copy XML actions.

## Hub Metadata, Link Health & Auto-Discovery

### Hub Metadata, Manifest Extraction & Link Health (`src/lib/hub.ts`, `src/lib/flare-manifest.ts`, `scripts/fetch-hub-metadata.ts`)

- Queries Hugging Face (`GET https://huggingface.co/api/models/{owner}/{repo}`,
  plus `/refs` when a core URL specifies an explicit revision path) and
  ModelScope (`GET https://modelscope.cn/api/v1/models/{owner}/{repo}`, plus
  `/revisions` when an explicit revision path is present) unauthenticated,
  capturing downloads, likes/stars, `lastModified`, canonicalized `license`,
  `vision`, and `speculative` flags (plus `pipelineTag` on Hugging Face)
  alongside link health. Also queries each release's upstream `base_model`
  into `hub-metadata.json`'s `baseModels` map (`parameterCount`, `nativeDtype`,
  `license`, `pipelineTag`, `modelType`, `arxivId`, upstream downloads/likes,
  and timestamps) for per-release `/models/<releaseId>/` pages.
- On Hugging Face cores (`includeManifests: true`, default in `fetch:hub`),
  performs zero-weight-download inspection per target ref (`byRef[ref]`):
  - Queries `/api/models/{owner}/{repo}/tree/{ref}?recursive=true` to sum exact
    `packageBytes` and detect optional `astrolabe.json` / `flare-catalogue.json`
    sidecars.
  - Issues two bounded HTTP `Range` requests against `model.safetensors`
    (Safetensors header <= 1 MiB, `flare.manifest` <= 24 MiB, zstd external
    bodies <= 4 MiB / 24 MiB decoded) and decodes `ProtectedCore` / legacy
    `ProtectedIndex` Protobuf fields in pure TypeScript to extract per-GPU
    `staticVramBytes`, `staticHostBytes`, authoritative `hasDevicePool` (RAM
    offload), `maxSequenceTokens`, `maxActive`, `deployments`, `recipe`,
    `checkpointRepository`, and authoritative `vision` / `speculative` /
    `tools` / `reasoning` flags.
- Fetches the previously deployed `hub-metadata.json` from GitHub Pages as a
  fallback cache on transient errors.
- Status policy:
  - `ok`: Repo (and explicit ref, if any) resolves.
  - `missing`: Repo returns 404 or explicit ref is absent from `/refs`.
  - `restricted`: Repo returns 401/403 or is `gated`.
  - `error`: Timeout/5xx retains cached stats and increments `errorCount`
    (warning badge shown after `errorCount >= 2`).
- Affected cores are flagged visually and never auto-deleted.
- Pull requests run `scripts/check-changed-links.ts` as a non-blocking advisory
  check on changed cores only.

### Auto-Discovery & Drift Detection (`src/lib/discover.ts`, `scripts/discover.ts`)

Two checks run locally (`npm run discover`) and daily via
`.github/workflows/discover.yml` (12:00 UTC):

1. **New cores from trusted publishers (`--only new`)**: Queries each publisher
   in `data/trusted-publishers.json`, filters out private/gated/non-Flare and
   standalone `*-Steering-Sidecar` repos, inspects branch structure (`weights/`,
   `deployments/`, `publisher.json`), and matches `README.md` frontmatter
   `base_model` values against canonical and variant `base_model` URLs.
2. **Structural drift across all catalogued repos (`--only drift`)**: Detects
   new hardware branches, new TP deployments, and unlisted build branches
   (respecting global and `owner/repo@branch` entries in `ignoreBranches`), plus
   a collapsible 7-day list of recently modified repositories.

Full scheduled runs update a single rolling `Catalogue Sync Digest` issue under
the `catalogue-sync` label and close it when caught up (unless transient scan
errors occurred). Partial manual runs (`new` or `drift`) write to the Actions
job summary without modifying the rolling issue.

## Submission & Publishing Pipeline

1. **Human submission (`/submit`, `SubmissionForm.svelte`)**: Validates against
   the shared schema (`src/lib/submission.ts`), supports multi-hardware/build
   entries, recipe autocomplete (`data/recipe-suggestions.json`), non-destructive
   Hugging Face metadata + sidecar (`flare-catalogue.json`, `astrolabe.json`)
   hints (`src/lib/hf-hints.ts`, `src/lib/export-metadata.ts`),
   `flare inspect --json` paste parsing (`src/lib/flare-inspect.ts`), opt-in
   Astrolabe summary/JSON paste parsing (`src/lib/astrolabe.ts`), optional
   `kld_origin` attribution, live YAML preview, Copy YAML fallback, and
   prefilled GitHub Issue creation.
2. **Agent / API & Local MCP submission**:
   - **Local stdio MCP server (`src/lib/mcp.ts`, `scripts/mcp-server.ts`)**:
     Zero-dependency JSON-RPC 2.0 MCP server (`npm run --silent mcp`) exposing
     `search_cores`, `list_releases`, `parse_astrolabe`, `inspect_hf_repo`,
     `validate_submission`, and `submit_core` (with `dryRun` support and
     contributor-owned `GITHUB_TOKEN`/`GH_TOKEN`/`gh auth token`
     authentication). Loads local `cores/` when inside a checkout or fetches
     `/catalogue.json` remotely.
   - **Direct GitHub API**: Agents read `/llms.txt` and
     `/schema/submission.schema.json` and open a GitHub Issue containing the
     JSON payload between `<!-- hyperflare-submission-start -->` and
     `<!-- hyperflare-submission-end -->` markers.
3. **Issue → PR automation (`.github/workflows/submission.yml`,
   `scripts/apply-submission.ts`)**: Triggers on the `core-submission` label or
   payload start marker, re-validates strictly as data, merges via
   comment-preserving `yaml` `parseDocument()` AST editing with symlink and
   path-traversal guards, opens a PR via a repo-scoped GitHub App token (so
   `ci.yml` runs automatically), and comments the PR link back on the issue.
4. **CI & Deploy**: `.github/workflows/ci.yml` runs `typecheck`, `test`,
   `validate`, `build`, and advisory changed-link checks on every PR without
   secrets. Merging to `main` triggers `.github/workflows/deploy.yml`, which
   refreshes `public/hub-metadata.json`, builds `dist/`, and publishes to GitHub
   Pages.

## Security Invariants

- **Synthesized shell commands only**: `flare download` commands are built
  exclusively from validated `repoFullName` and regex-checked revision names in
  `src/lib/format.ts`; READMEs are never scraped for commands.
- **No shell interpolation of untrusted text**: Workflows and scripts pass
  untrusted issue/PR/HF strings via files, environment variables, and
  `execFileSync` argument arrays, and escape Markdown tables, inline code spans,
  URLs, `@mentions`, `#refs`, and `GH-` refs in bot-authored issues/comments.
- **Pinned GitHub Actions**: All Actions in `.github/workflows/*.yml` are pinned
  to verified 40-character commit SHAs.
- **Browser & prototype safety**: No `{@html}` injection or non-HTTPS URLs in
  `src/`; dynamic count maps use `Object.create(null)` or `Map`/`Set`.
