# Changelog

All notable changes to the Hyperflare Core Catalogue are documented in this file.

## [13.0.0] — 2026-12-29

### Added
- **Discord-friendly Share buttons (`src/lib/share.ts`, `src/components/ShareButton.svelte`, `ReleaseCoresView.svelte`, `CatalogueApp.svelte`, `CoreCard.svelte`, `DetailDrawer.svelte`, `GuidedView.svelte`)**:
  - Added a rounded-square Share icon button (matching `StarfieldToggle`) across the model page controls bar (right of hardware/variant filters, respecting active filters), Explorer drill-down header, Core cards, Detail drawer header, and Guided Mode cards.
  - Copies clean, unbolded Discord-friendly summaries with inline code spec chips and unbracketed links: model-page shares summarize each GPU platform (`GB202`, `GB10`, `GB300`, etc.) with counts, TP ranges, quant methods, top speed, best KLD, and max KV plus the catalogue page URL; per-core shares copy title, hardware/TP/quant/VRAM specs, reported performance metrics (adapting `Encode` / `Context` for retrieval cores), repository URL, and catalogue URL.
- **New Audio-Video Diffusion Core & Catalogue Sync Cleanup**:
  - `cores/sand-ai/magi-2.yml`: Added `acronjob/MAGI-2-NVFP4-TP4-FLARE` (`gb202`, TP4, 4× RTX PRO 6000 Blackwell, 100% lossless NVFP4-CSF audio-video diffusion core).
  - `cores/mistral/nemochonk-nano-95b-a7b-preview.yml`: Refreshed `timbuksu/NemoChonk-Nano-95B-A7B-Preview-LocalSpark-Lossless-FLARE` (`csf` and `e4m1`) to the updated `C=16` / `nvfp4` draft head builds (`7.30M` KV / `199.0` C1 / `283.2` coding / `0.00567` KLD).
  - `data/trusted-publishers.json`: Ignored `timbuksu`'s three archived `C=32` branches (`gb202-v1`, `gb202-v2`, `gb202-e4m1-v2`), resolving Catalogue Sync Digest #43.

## [12.0.0] — 2026-12-28

### Added
- **Native Embedding (`embedding`) & Reranker (`reranker`) model modalities (`src/lib/vocab.ts`, `src/lib/filter.ts`, `src/lib/recommend.ts`, `CoreCard.svelte`, `DetailDrawer.svelte`, `BaseLayout.astro`, `CONTRIBUTING.md`)**:
  - Added `embedding` (`Embedding`) and `reranker` (`Reranker`) to `RELEASE_TYPES` and `RELEASE_TYPE_LABELS`, propagating automatically through Explorer type tabs, schema validation, `/submit/`, `/llms.txt`, `/feed.xml`, `/publishers/`, and the local MCP server.
  - Added **Embeddings** and **Reranking** tasks to Guided Mode (`GUIDED_TASKS`) with encode-throughput (`prefill_tps`) speed-callout fallback, context-length outcome display for zero-KV stateless `ENCODE` cores, and curated SM120 retrieval picks in `data/recommendations.json`.
  - Updated `CoreCard` and `DetailDrawer` to display `Encode` / `Encode Throughput` instead of `Prefill` / `Cold Prefill` on `embedding` and `reranker` cores, and updated header subtitle to `LLM, Diffusion, OCR, TTS & Retrieval Cores`.
- **First signed SM120 (`gb202`) `GraphOperation::ENCODE` retrieval cores & 3 additional community releases/cores**:
  - `cores/baai/bge-m3.yml`: `local-inference-lab/bge-m3-FLARE` (`@gb202`, TP1, lossless BF16, 1.53 GiB VRAM, 445k tok/s peak `/v1/embeddings`).
  - `cores/baai/bge-reranker-v2-m3.yml`: `local-inference-lab/bge-reranker-v2-m3-FLARE` (`@gb202`, TP1, lossless BF16, 1.55 GiB VRAM, 473k tok/s peak `/v1/rerank`).
  - `cores/tencent/hy4.yml`: `ebfio/Hy4-NVFP4-FLARE` (`@gb300`, TP1, dynamic 4-over-6 NVFP4 + CSF + DFly2 k=6, single DGX Station GB300).
  - `cores/zai/glm-5-4.yml`: `kil0rk/GLM-5.4-MXFP4-FP8-Dense-FLARE` (`@gb10-tp4`, TP4, 4× DGX Spark resident + DFlash2).
  - `cores/mistral/nemochonk-nano-95b-a7b-preview.yml`: `timbuksu/NemoChonk-Nano-95B-A7B-Preview-LocalSpark-Lossless-FLARE` (`build: csf` `@gb202` and `build: e4m1` `@gb202-e4m1`, TP1, LocalSpark Mode B).

## [11.1.0] — 2026-12-26

### Added
- **Opt-in starry background toggle (`StarfieldToggle.svelte`, `BaseLayout.astro`, `CatalogueApp.svelte`, `theme.css`)**:
  - Turned the 4-point sparkle stars **off by default** while preserving the soft astral nebula gradient across dark and light modes.
  - Added a rounded outline-star toggle button in the bottom-right footer on every page (main catalogue + all subpages via a shared footer in `BaseLayout.astro`).
  - Persists preference strictly client-side in `localStorage` (`hf-catalogue-stars`: `"on"` | `"off"`, wrapped in `try/catch`), applied before first paint in `<head>` with zero flash and cross-tab sync.

## [11.0.0] — 2026-12-25

### Added
- **VRAM Fit & "Pure VRAM Only" filtering (`src/lib/filter.ts`, `src/lib/url-state.ts`, `FilterSidebar.svelte`, `GuidedView.svelte`, `src/lib/mcp.ts`)**:
  - Added per-GPU VRAM ceiling pills (`≤ 8 GB`, `≤ 24 GB`, `≤ 32 GB`, `≤ 96 GB`, `≤ 128 GB`) and a **Pure VRAM only** toggle (hiding host-RAM `-pool` offload cores using authoritative `flare.manifest` `hasDevicePool` metadata with conservative fallback) across Explorer, Guided Mode, shareable URLs (`?vramMax=32&pureVram=1`), and the MCP `search_cores` tool.
  - Jumping from Guided Mode into Explorer now preserves the selected rig's VRAM limit and Pure VRAM preference.
- **Expanded curated rig picks (`data/recommendations.json`)**:
  - Expanded Git-reviewed Good / Better / Best tiers from 3 starter picks to 16 curated picks covering `1× RTX 5090 (32 GB)`, `1× / 2× / 4× RTX PRO 6000 (96 GB)`, `1× / 2× / 4× DGX Spark (GB10)`, `1× GB300 (SM103)`, and `Jetson Orin Nano 8 GB (GA10B)` across Chat & Coding, OCR, Image Generation, and Speech / TTS.
- **Safe `flare run` command builder (`src/lib/format.ts`, `DetailDrawer.svelte`, `src/lib/mcp.ts`)**:
  - Added strictly allowlisted `buildFlareRunCommand()` sharing validated repo/revision parsing with `buildFlareDownloadCommand()` — zero README scraping.
  - Upgraded `DetailDrawer` with a `flare download` | `flare run` switcher featuring manifest-extracted `--deployment` pills, port (`1..65535`), concurrency (`C=1..64`), and `--host 0.0.0.0` LAN toggle.
- **Static publisher directory & profile pages (`src/lib/publishers.ts`, `/publishers/`, `/publishers/<publisherSlug>/`, `PublisherCoresView.svelte`)**:
  - Added static `/publishers/` index linked from the top header navigation and dedicated per-publisher profile pages with OpenGraph metadata, hardware/modality filters, and deduplicated download/like totals.
  - Made publisher names clickable across `CoreCard`, `CoreTable`, `DetailDrawer`, and `GuidedView`.
- **"Added This Week" (`New (7d)`) filter & "Needs Benchmarks" queue (`CatalogueApp.svelte`, `CoreCard.svelte`, `SubmissionForm.svelte`, `ParetoChart.svelte`, `src/pages/submit.astro`)**:
  - Added a quick `New (7d)` pill (`?recent=7`) in Explorer and a subtle indicator dot on cores added within the last 7 days.
  - Added a prioritized **Needs Benchmarks** queue in `/submit/?mode=update_metrics` sorted by downloads so Astrolabe contributors can jump straight into benchmarking high-impact cores, and wired Pareto chart `Add metrics →` links to pre-scope the active release.

## [10.3.0] — 2026-12-25

### Added
- **Clickable changelog link in site header (`src/layouts/BaseLayout.astro`, `src/styles/theme.css`)**:
  - Turned the header version tag (`v10.3`) into an accessible, non-nested external link pointing directly to `CHANGELOG.md` on GitHub (`target="_blank" rel="noopener noreferrer"`).
- **Trusted-publisher catalogue refresh (+5 newly published cores across 2 releases)**:
  - `cores/deepseek/deepseek-v4-1-flash-1214.yml`: Added `apsis` (`Apsis 1214`) and `cobalt` (`Cobalt 1214`) variants plus 4 new cores — `local-inference-lab/DeepSeek-V4.1-Flash-1214-BVT33-PAIR8K-2.60bpw-FLARE` (`@gb202`, TP2, BVT v3.3 QAD), `local-inference-lab/DeepSeek-V4.1-Flash-1214-TrellisMX-2.50bpw-FLARE` (`@gb202`, TP1/TP2, v8 QAD TrellisMX + CSF), `kyonjova/DeepSeek-V4.1-Flash-1214-Apsis-FLARE` (`@gb10`, TP3/TP4, Cobalt v2.1 + Atlas Guardrails), and `JMNI-Labs/DeepSeek-V4.1-Flash-1214-Cobalt-FLARE` (`@main`, GB10 TP4, Cobalt v2.1 sidecar).
  - `cores/mistral/nemochonk-flash-422b-a24b-preview.yml`: Added `jcartu/WARMIND-NemoChonk-Flash-422B-BVT3-DUO-TP2-FLARE-gb202` (`@gb202`, TP2, BVT v3.1 + WARMIND DUO).

### Changed
- **Refreshed verified publisher benchmarks on recently updated cores**:
  - `cores/deepseek/deepseek-v4-1-flash-1214.yml`: Populated verified publisher metrics on `local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE` (`@gb202` & `@gb300`) and `superbolt-labs/DeepSeek-V4.1-Flash-1214-EXL3-Flare-2xGB10` (with `kld_origin: upstream`).
  - `cores/thinkingmachines/inkling-2-mini.yml`: Updated `FujitsuPolycom/Inkling-2-Mini-Jetson-Flare` (`@ga10b`, `@c2`, `@text-only`) to the `K4V4` + `b4b_10_u8s` rebuild benchmarks and expanded KV capacities.

## [10.2.0] — 2026-12-23

### Added
- **Upstream parent model metadata on per-release pages (`/models/<releaseId>/`)**:
  - Extended `src/lib/hub.ts`, `scripts/fetch-hub-metadata.ts`, and `src/lib/loader.ts` to fetch structured upstream parent model metadata (`baseModels` in `hub-metadata.json`, attached to `NormalizedRelease.baseModelHub`) from the Hugging Face and ModelScope APIs without scraping READMEs: total parameter count (`safetensors.total`), dominant native weight dtype, license, `pipeline_tag`, `config.model_type`, upstream downloads/likes, last-updated date, gated status, and validated `arxiv:<id>` paper links.
  - Added `formatParameterCount` and `formatPipelineTag` formatters in `src/lib/format.ts`.
  - Updated `src/pages/models/[releaseId].astro` so the top hero showcases parent upstream model details + direct **Model card & benchmarks ↗** and `arXiv` links, while the **Compiled Flare Cores** summary strip (`Max Context`, `VRAM / GPU Range`, `Fastest Decode C1`, `Lowest KLD`, `Max KV Cache`, `Capabilities`) sits directly above the Pareto chart and core list.
- **Pareto chart point hover tooltips (`ParetoChart.svelte`)**:
  - Added auto-flipping floating tooltips anchored right beside hovered or focused scatter-plot points showing core name, Frontier/Knee badge, exact X & Y values, hardware/TP/quant/BPW, and VRAM/offload status.

### Fixed
- Fixed `.release-header-flat` inheriting `flex-direction: column` from `.page-header-flat`, which caused `flex: 1 1 420px` to insert a 420px vertical gap above the action buttons on `/models/<releaseId>/`.
- Widened `ParetoChart.svelte` left padding (`PAD_L: 72 → 104`) so rotated Y-axis titles never overlap Y-axis tick values.

## [10.0.0] — 2026-12-23

### Added
- **Zero-sidecar `model.safetensors` manifest & package-size extraction (`src/lib/flare-manifest.ts`, `src/lib/hub.ts`, `scripts/fetch-hub-metadata.ts`)**:
  - Pure TypeScript bounded HTTP `Range` reader decoding `ProtectedCore` and legacy `ProtectedIndex` `flare.manifest` Protobuf metadata directly from Hugging Face without downloading model weights or requiring a GPU.
  - Extracts per-ref (`byRef[ref]`) static VRAM per GPU (`staticVramBytes`), significant host-RAM allocations (`staticHostBytes`), authoritative RAM-offload detection (`hasDevicePool`), `maxSequenceTokens`, `maxActive`, deployments, `recipe`, `checkpointRepository`, authoritative `vision` / `speculative` / `tools` / `reasoning` flags, and `/tree/{ref}` package disk size (`packageBytes`) plus `astrolabe.json` / `flare-catalogue.json` presence.
- **Interactive Pareto Frontier Explorer (`src/lib/pareto.ts`, `src/components/ParetoChart.svelte`)**:
  - Zero-dependency inline SVG scatter plot with 4 axis presets (Speed vs. Footprint/VRAM/BPW, Speed vs. Quality/KLD, Speed vs. Hardware Cost/TP, Speed vs. KV Capacity), Pareto frontier polyline + utopia-knee highlight, auto-log scale toggle, hollow-ring styling & toggle for upstream-origin KLD, keyboard-accessible points, and an honest sparsity coverage banner.
  - Embedded on every per-release page (`/models/<releaseId>/` in `ReleaseCoresView.svelte`) and as a top-level `Chart` view (`view=chart`) in `CatalogueApp.svelte`.
- **Artificial Analysis-style proportional metric bars**:
  - Added clean flat inline proportional bars scaled to visible rows/compared cores in `CoreTable.svelte` (Decode C1, inverted `KLD ↓`, Downloads) and `CompareModal.svelte` (plus Static VRAM/GPU, Package Size, and Memory Mode rows).
- **Dual-mode Guided Picker (`mode=guided`, `src/lib/recommend.ts`, `src/components/GuidedView.svelte`, `data/recommendations.json`)**:
  - Added an `Explorer | Guided Picker` mode bar preserving rig/task/release context in URL state (`src/lib/url-state.ts`).
  - 2-step hardware & task selector separating VRAM-constrained rigs (32 GB RTX 5090 vs. 96 GB RTX PRO 6000) via manifest-extracted VRAM/offload metadata, combining Git-reviewed Good / Better / Best curated tiers (`data/recommendations.json`, strictly validated in `scripts/validate.ts`) with deterministic Layer A objective trade-off callouts (Fastest, Highest Fidelity, Largest Context / KV, Most Adopted) and honest sparsity fallback.
  - Added single-source plain-English glossary hints (`PRECISION_HINTS`, `TECHNIQUE_HINTS`, `METRIC_HINTS`) in `src/lib/vocab.ts` surfaced across Guided Mode, `DetailDrawer`, and `CompareModal`.
- **Honest KLD provenance (`metrics.kld_origin: "measured" | "upstream"`)**:
  - Added `kld_origin` across `src/lib/vocab.ts`, `types.ts`, `schema.ts`, `loader.ts`, `submission.ts`, `SubmissionForm.svelte`, `CoreCard.svelte`, `CoreTable.svelte`, `DetailDrawer.svelte`, `CompareModal.svelte`, `ParetoChart.svelte`, `/schema/submission.schema.json`, and `/llms.txt` (strictly requiring `metrics.kld`).
- **Optional empirical sidecars, `flare inspect --json` paste, and MCP HF digestion**:
  - Added `src/lib/flare-inspect.ts` and a collapsible `flare inspect --unverified --memory-map --frontend --json` paste helper in `SubmissionForm.svelte`.
  - Added `src/lib/export-metadata.ts` and `/schema/export-metadata.schema.json` for optional slim `flare-catalogue.json` + `astrolabe.json` sidecars consumed by `src/lib/hf-hints.ts`, `SubmissionForm.svelte`, and `src/lib/discover.ts`.
  - Added read-only `inspect_hf_repo` tool (6th MCP tool) in `src/lib/mcp.ts` with strict Hugging Face URL validation (SSRF guard) returning HF hints, sidecars, `/tree/{ref}` stats, `flare.manifest` summary, and matched catalogue release.

## [9.0.0] — 2026-12-23

### Added
- **Local stdio MCP server (`src/lib/mcp.ts`, `scripts/mcp-server.ts`, `npm run --silent mcp`)**:
  - Zero-dependency JSON-RPC 2.0 MCP server (`2025-03-26` & `2024-11-05`) requiring no hosted infrastructure.
  - Exposes 5 tools: `search_cores` (returns synthesized `flare download` commands and supports all catalogue filters including component precision), `list_releases` (including barebones skeletons), `parse_astrolabe`, `validate_submission`, and `submit_core` (with `dryRun: true` preview mode and contributor-owned `GITHUB_TOKEN`/`GH_TOKEN`/`gh auth token` authentication).
  - Loads local `cores/` directly when run inside a repository checkout, or fetches published `catalogue.json` remotely via `--catalogue-url` / `CATALOGUE_URL`.
- **ModelScope (`modelscope.cn`) host support**:
  - Added `modelscope.cn` (`modelscope`) to `ALLOWED_HOSTS` in `src/lib/vocab.ts`, strict `/models/<owner>/<repo>[/files|/tree/<ref>|/blob/<ref>/<file>|/file/view/<ref>/<file>]` parsing in `src/lib/url.ts`, and unauthenticated ModelScope Hub API metadata & link-health fetching (`downloads`, `stars`, `lastModified`, `license`, `vision`/`speculative`) in `src/lib/hub.ts`.
  - Added host-aware labels (`formatHostLabel` / `formatHostShortLabel`) across `CoreCard`, `CoreTable`, `DetailDrawer`, `CompareModal`, `RssPreview`, `/feed.xml`, `/models/<releaseId>/`, `/submit`, `/llms.txt`, and `/schema/submission.schema.json`.
  - Gated `fetchHuggingFaceCoreHints` so ModelScope URLs never trigger Hugging Face API calls.
- **Component-precision filter facet (`quant.components`)**:
  - Added disjunctive `components` filtering (`scope:method`, e.g. `kv_cache:fp8`, `lm_head:bf12`, `mtp_head:nvfp4`) across `src/lib/filter.ts`, `src/lib/url-state.ts`, `src/lib/presets.ts`, `src/lib/loader.ts` (search indexing), `FilterSidebar.svelte` (collapsible **Component Precision** section), and `CatalogueApp.svelte` (active filter chips).

## [8.0.0] — 2026-12-23

### Added
- **Dedicated About page (`/about/`)** (`src/pages/about.astro`): Clean editorial overview of Hyperflare, live catalogue summary stats, the 4 official Hyperflare repositories, workflow overview, and direct links to all endpoints.
- **Header `Repos ▾` dropdown** in `src/layouts/BaseLayout.astro`: Quick access to `Hyperflare-Inference`, `Hyperflare-Recipes`, `Hyperflare-Diffusion-Recipes`, and `Hyperflare-Ampere-Ada-Recipes` from every page without occupying permanent above-the-fold space.
- **`Hide 0` sidebar toggle** in `FilterSidebar.svelte`: One-click checkbox hiding unselected facet options with zero matching cores.
- **Subtle daylight 4-point sparkle stars in Light Mode** (`src/styles/theme.css`): Replaced `--starfield-opacity: 0` in light mode with soft slate/indigo/amber daylight 4-point star SVGs.

### Changed
- **Complete de-boxed UI overhaul across dark and light themes**:
  - Removed the permanent About banner from `src/pages/index.astro` so the catalogue starts immediately above the fold, and flattened header links (`About`, `Repos ▾`, `RSS`, `GitHub`) into clean borderless nav links.
  - Replaced the boxed sidebar and segmented type toggle with a borderless hairline-separated sidebar, underline type tabs (`All | LLM | Diffusion | OCR | TTS`), and flat TP chips.
  - Flattened the drill-down header, quick hardware presets / saved views strip, active filter chips (`Filtered by: ... Reset`), and toolbar view switcher (`Models | Cards | Table`) onto the page canvas with crisp hairline dividers.
  - Simplified `CoreCard.svelte` and `ModelCard.svelte` to a single clean outer card border with zero nested rectangles: one primary quantization tag + inline dot-separated specs, borderless 4-column typographic metrics strip, and a single hairline footer with flat text actions (`Copy pull`, `Details`, `HF ↗`).
  - Extended the flat, de-boxed editorial layout to `/rss/` (`RssPreview.svelte`) and `/models/<releaseId>/` (`src/pages/models/[releaseId].astro`).

## [7.0.0] — 2026-12-23

### Added
- **Styled RSS feed preview page (`/rss/`)**:
  - Extracted pure feed helpers into `src/lib/feed.ts` shared by `/feed.xml` and the new `/rss/` page (`src/pages/rss.astro`, `src/components/RssPreview.svelte`).
  - Added one-click **Copy Feed URL**, **Copy XML**, **Open raw XML ↗**, collapsible raw RSS 2.0 XML inspector, and formatted preview cards for the latest 50 cores.
  - Updated header and footer RSS links to open `/rss/` for human visitors while keeping `<link rel="alternate" type="application/rss+xml">` pointed at `/feed.xml` for RSS readers and Discord bots.
- **Quick Hardware / Rig Presets & Saved Filter Views (`localStorage`)**:
  - Added `src/lib/presets.ts` and a compact presets bar in `CatalogueApp.svelte` offering one-click rig toggles (`1×/2×/4× RTX 5090 / PRO 6000`, `1×/2×/4× DGX Spark`, `1× GB300`, `Jetson Orin` — hiding rigs with 0 matching cores).
  - Added **`★ Save view`** bookmarking backed by `localStorage` (`hf-catalogue-saved-views-v1`, sanitized via `parseUrlState`, max 20 views) with one-click restore and removal.
- **Hugging Face metadata auto-fill hints in `/submit`**:
  - Added `src/lib/hf-hints.ts` and a **`Fetch hints from HF`** button next to each core URL in `SubmissionForm.svelte`.
  - Queries public unauthenticated Hugging Face APIs (`/api/models/...`, `/refs`, `/tree/{ref}/deployments`, and bounded `README.md` prose without ever scraping shell commands) to check repo/branch reachability and surface non-destructive click-to-apply hints for branches, hardware, TP ranks, quantization method, BPW, techniques, and matching existing releases.
- **Hub-derived Capabilities & License facets (`src/lib/hub.ts`, `src/lib/filter.ts`, `src/lib/url-state.ts`, `FilterSidebar.svelte`, `DetailDrawer.svelte`)**:
  - Automatically extracts `license`, `pipelineTag`, `vision` (`image-text-to-text` / `vision` / `multimodal`), and `speculative` (`mtp` / `dflash` / `dflash2` / `dspark` / `speculative-decoding`) into `hub-metadata.json` from the existing Hugging Face API call (plus `vision_tower` / `mtp_head` component metadata, excluding `build: text-only` from vision).
  - Added **Capabilities** (`Vision / Multimodal`, `Speculative Decoding`) and **License** sidebar filters, URL query sync (`capabilities=...`, `license=...`), active filter chips, search indexing, and `DetailDrawer` metadata display.

## [6.1.0] — 2026-12-23

### Added
- **TTS model modality (`tts`)** across `src/lib/vocab.ts`, schema validation, sidebar Type segmented toggle (`All | LLM | Diffusion | OCR | TTS`), `/llms.txt`, `/feed.xml`, and `CONTRIBUTING.md`.
- **BVT (`bvt`), CPTC (`cptc`), and VLC-E8 (`vlce8`) quantization methods** promoted into `PRECISION_METHODS` in `src/lib/vocab.ts` (and mirrored in `CONTRIBUTING.md` and `docs/architecture.md`), updating existing BVT entries from `other` to `bvt`.
- **Trusted-publisher catalogue catch-up (57 new core entries across 43 Hugging Face repositories, bringing the catalogue to 148 cores across 49 releases)**:
  - **New releases**: `Baidu / ERNIE 5.5 Flash Preview`, `Prism ML / Bonsai 2 4B`, `Prism ML / Bonsai 2 9B`, and `Qwen / Qwen3-TTS 0.6B` (`tts`).
  - **Populated recipe skeletons**: `Moonshot AI / Kimi K3.1 Pro`, `Google / Gemma 4 E2B IT`, `Qwen / Qwen3.8 27B`, `NVIDIA / Nemotron 3.5 Bolt 74B A9B`, and `NVIDIA / Nemotron 3.5 Super VL 120B A12B`.
  - **New cores across all 7 trusted publishers**: `local-inference-lab` (16 repos), `eidonix` (9 BVT/CPTC/VLC-E8 repos), `JMNI-Labs` (7 repos incl. Meta Muse Glimmer 1.5 30B, Inkling 2 Mini, Cobalt DUO, NemoChonk Nano), `FujitsuPolycom` (6 Jetson Orin `ga10b` repos), `rickybrent` (4 repos), and `kyonjova` (1 repo).
  - Updated `data/recipe-suggestions.json` and `data/trusted-publishers.json` (`ignoreBranches` for rebuildable `source` branches and archived `gb202-v1`).

### Changed
- Updated the site header subtitle in `src/layouts/BaseLayout.astro` to `LLM, Diffusion, OCR, TTS Cores`.

## [6.0.0] — 2026-12-23

### Added
- **Metrics update submission mode (`mode: "update_metrics"`)**:
  - Added `MetricsUpdateSubmissionPayload`, `validateMetricsUpdatePayload`, `applyMetricsUpdateToYaml`, and `extractAnySubmissionPayloadFromIssueBody` in `src/lib/submission.ts` plus full Issue-to-PR support in `scripts/apply-submission.ts`.
  - Added a top-level **`Update benchmarks / metrics`** mode in `/submit` (`SubmissionForm.svelte`) with Astrolabe paste parsing, deep-link query prefill (`?mode=update_metrics&release=...&core=...`), and **`+ Submit benchmarks` / `Update benchmarks →`** links inside `DetailDrawer.svelte`.
  - Updated `/schema/submission.schema.json` (`oneOf`) and `/llms.txt` with `update_metrics` schema and examples.
- **RSS 2.0 feed (`/feed.xml`)**: Static Astro endpoint (`src/pages/feed.xml.ts`) publishing the 50 most recently added cores with XML escaping, categories, metrics summaries, `<link rel="alternate" type="application/rss+xml">` autodiscovery in `BaseLayout.astro`, and a footer link.
- **Per-release detail pages (`/models/<releaseId>/`) with OpenGraph/Discord embeds**:
  - Static dynamic routes (`src/pages/models/[releaseId].astro`) and interactive `ReleaseCoresView.svelte` island supporting quick hardware/variant filtering, `DetailDrawer`, and side-by-side Core Diff, plus `Model page ↗` links from the catalogue drill-down bar and `DetailDrawer`.
  - Added OpenGraph (`og:*`), Twitter Card (`twitter:*`), and canonical URL meta tags to `BaseLayout.astro`.

### Changed
- Replaced the 1px radial-gradient dot starfield in `src/styles/theme.css` with layered 4-point SVG sparkle stars matching the astral brand mark.

## [5.0.0] — 2026-12-23

### Added
- **Ada Lovelace (`SM89`) and Ampere (`SM80`, `SM86`) GPU targets** in `src/lib/vocab.ts`: `ad102`, `ad103`, `ad104`, `ad106`, `ad107`, `ga100`, `ga102`, `ga103`, `ga104`, `ga106`, and `ga107`, with `generation` metadata (`Blackwell`, `Ada Lovelace`, `Ampere`) exposed across `/submit`, `/llms.txt`, `/schema/submission.schema.json`, and `discover.ts` (#11).
- **`Hyperflare-Ampere-Ada-Recipes` repository link** in the About Hyperflare banner (`src/pages/index.astro`) and `README.md` (#11).
- **Catalogue & watchlist additions**:
  - `rickybrent/Ergo-EXL3-3.08bpw-v2-HYPERFLARE` (`gb10`, TP4, EXL3 3.12 bpw with Astrolabe metrics) via automated submission (#8).
  - Added `rickybrent` to `data/trusted-publishers.json` (#12).

### Changed
- Grouped the `/submit` hardware selector into `<optgroup>` sections by GPU generation (`Blackwell`, `Ada Lovelace`, `Ampere`) (#11).
- Filtered the sidebar Hardware facet to show only dies present in catalogued cores (or active URL filters), wrapped it in a scroll container, and sorted the auto-split `Architecture` facet numerically descending (`SM121` → `SM80`) (#11).
- Cleaned up repository documentation (`docs/architecture.md`, `docs/TODO.md`, `CONTRIBUTING.md`, `README.md`, `AGENTS.md`), removed superseded `docs/v2.0-spec.md`, and added `CHANGELOG.md`.

## [4.0.0] — 2026-12-23

### Added
- **Trusted-publisher auto-discovery and structural drift detection** (#10):
  - Extensible watchlist and branch/repo ignore rules in `data/trusted-publishers.json` (validated by `npm run validate`).
  - Pure discovery and drift engine (`src/lib/discover.ts`) and local CLI (`npm run discover -- --only all|new|drift`) checking trusted publishers for new compiled Flare repos and scanning all catalogued repos for new hardware branches, new TP deployments, unlisted build branches, and recently modified READMEs.
  - Daily GitHub Action (`.github/workflows/discover.yml`) maintaining a single rolling `Catalogue Sync Digest` issue under the `catalogue-sync` label and auto-closing it once caught up.
- **`jcartu` catalogue expansion** (#10): added `jcartu` to `data/trusted-publishers.json` and catalogued 29 compiled `jcartu` Flare cores across 12 releases (including `WARMIND-1214-DUO-FLARE-gb300` on `gb300` / `SM103`, plus `Black Forest Labs / FLUX.1-schnell` and `Meta / Muse-Glimmer 1.5 30B`).

### Security
- Hardened digest Markdown escaping against GFM table-cell pipe breakouts, inline code breakouts, parenthesized branch URLs, `@mentions`, `#refs`, and GitHub's 65,536-character issue body limit (#10).

## [3.0.0] — 2026-12-23

### Added
- **Side-by-side Core Diff** (#9):
  - Pure comparison engine (`src/lib/compare.ts`) computing aligned component precision rows, best-in-row metric highlights, 2-core percentage deltas, and Key Deltas summary pills.
  - `CompareModal.svelte` (`Differences only` enabled by default, `Copy share link`), `+ Diff` toggles across `CoreCard`, `CoreTable`, and `DetailDrawer`, floating Compare Tray, `Diff all N` shortcut for filtered model groups, and shareable `?compare=...` URL state.

## [2.1.0] — 2026-12-21

### Added
- **OCR model modality (`ocr`)** across `src/lib/vocab.ts`, schema validation, sidebar Type segmented toggle (`All | LLM | Diffusion | OCR`), and header subtitle (`Hyperflare LLM, Diffusion, & OCR Cores`).
- Four SM120 (`gb202`) and four DGX Spark (`gb10`) OCR cores (`Nemotron 3.5 Parse`, `PaddleOCR-VL 1.8`, `OvisOCR3`, `dots.mocr`) plus the `Qwen3.5 2B` recipe skeleton.

### Changed
- Refreshed all 42 catalogued Hugging Face repositories: updated multi-TP entries (`tp: [3, 4]`), split `FujitsuPolycom` Jetson builds (`vision` / `text-only` and `c1` / `c2`), updated `eidonix` and `rickybrent` tags, and populated verified publisher metrics (#6).

## [2.0.0] — 2026-12-21

### Added
- **Model-grouped default view**: `By Model | All Cores | Table` switcher with `ModelCard.svelte` drill-down, `"← Back to all models"` navigation bar, and `"Group by model"` section headers (`?group=1`) in `All Cores` view.
- **Synthesized `flare download` commands**: `Copy flare download` buttons on cards/table and a copyable monospace `$ flare download ORG/NAME[@REVISION]` block in `DetailDrawer`, built strictly from validated repo/branch fields without scraping READMEs.
- **Performance, KLD, and KV cache metrics + Astrolabe paste parser**:
  - Optional `metrics` YAML block (`decode_c1_tps`, `decode_peak_tps`, `decode_peak_concurrency`, `prefill_tps`, `kld`, `context_tokens`, `kv_cache_tokens`, `source`, `notes`) with strict rejection of `kld` on unquantized (`bf16`, `fp16`, `fp32`) cores.
  - `src/lib/astrolabe.ts` pure parser for [Astrolabe](https://github.com/original-el8/astrolabe) Discord (`y`) summary cards and JSON reports integrated into `/submit`.
- **Tier 1 Agent & API discovery**:
  - Static machine-readable endpoints published on GitHub Pages: `/catalogue.json`, `/llms.txt`, and `/schema/submission.schema.json` (Draft 2020-12).
  - Marker-triggered `.github/workflows/submission.yml` (`<!-- hyperflare-submission-start -->`) so external agents using `gh`, GitHub REST API, or GitHub MCP can submit cores without label permissions.
- Header version badge (`v2.0`) and `AGENTS.md` contributor/agent orientation guide.

## [1.0.0] — 2026-12-20

### Added
- **Structured YAML 1.2 catalogue** under `cores/{company}/{release}.yml` with single-source-of-truth vocabularies (`src/lib/vocab.ts`), strict schema & cross-file validator (`scripts/validate.ts`), and barebones recipe skeletons seeded from `hyperflare-recipes` and `hyperflare-diffusion-recipes`.
- **Jetson Orin (`ga10b` / `SM87`)**, `ternary` quantization, and `qat` technique support.
- **Astro + Svelte 5 static site** with astral night-sky theme (dark default + light/dark toggle), About Hyperflare banner, 11-control disjunctive filter sidebar, dual-thumb BPW range slider, Card and Table views, slide-over `DetailDrawer`, and shareable URL query state.
- **Unified Hugging Face Hub metadata & link-health pipeline** (`scripts/fetch-hub-metadata.ts`, `.github/workflows/deploy.yml`) with live-site `hub-metadata.json` fallback cache, per-branch `/refs` verification, and PR advisory link checking (`scripts/check-changed-links.ts`).
- **Schema-driven `/submit` web form and Issue-to-PR workflow** (`SubmissionForm.svelte`, `src/lib/submission.ts`, `scripts/apply-submission.ts`, `.github/workflows/submission.yml`) using comment-preserving `yaml` v2 AST edits.
- `CONTRIBUTING.md`, MIT `LICENSE`, and GitHub Pages deployment.
