# AGENTS.md — Hyperflare Core Catalogue

Concise orientation for coding agents working in or submitting to `hyperflare-core-catalogue`.

## Repository Layout

```text
cores/{company}/{release}.yml   # Source of truth (YAML 1.2); cores: [] allowed for barebones recipe skeletons
data/recipe-suggestions.json    # Curated model suggestions seeded from hyperflare-recipes & diffusion-recipes
data/trusted-publishers.json    # Extensible HF trusted-publisher watchlist + ignore rules for auto-discovery
data/recommendations.json       # Git-reviewed Good / Better / Best curated rig/release picks for Guided Mode
src/lib/
  vocab.ts                      # Single source of truth for release types, hardware dies, precisions, component scopes, techniques, capabilities, kld_origin, hosts, and plain-English glossary hints
  types.ts                      # Raw YAML and normalized catalogue types (incl. CoreMetrics & HubRepoMetadata/HubRefMetadata)
  slug.ts                       # Slug validation & deterministic slugify (max 100 chars, dots -> hyphens)
  url.ts                        # Strict HTTPS Hugging Face & ModelScope URL parsing & duplicate identity keys
  schema.ts                     # Per-file and cross-file validation rules (explicit key allowlists)
  loader.ts                     # YAML 1.2 loader (schema: "core", uniqueKeys: true) & CatalogueData compiler
  filter.ts                     # Disjunctive faceting (incl. VRAM fit, pure-VRAM, recent 7d, component precision, capabilities & license), tokenized AND search, BPW range, 5 sort modes
  publishers.ts                 # Publisher slugging, profile URLs, and deduplicated per-publisher catalogue summaries
  compare.ts                    # Pure side-by-side core diff engine (aligned components, metrics best/delta/barRatio, VRAM/disk/offload rows)
  pareto.ts                     # Pure Pareto frontier & utopia-knee engine (4 presets, auto-log scale, upstream KLD toggle)
  recommend.ts                  # Pure Guided Mode engine (VRAM-fit presets, Layer A deterministic trade-off picks, Layer B recommendations.json matcher & validator)
  url-state.ts                  # Shareable URL query-string state (mode=explorer|guided, view=models|cards|table|chart, group=1, compare=..., vramMax, pureVram, recent, components, capabilities, license)
  presets.ts                    # Quick hardware/rig presets & localStorage-backed saved filter views
  feed.ts                       # Pure RSS 2.0 XML builder & feed item selector shared by /feed.xml and /rss/
  flare-manifest.ts             # Zero-dependency bounded HTTP Range reader for model.safetensors flare.manifest Protobuf & /tree/{ref} package sizes
  flare-inspect.ts              # Pure parser for `flare inspect --unverified --memory-map --frontend --json` paste in /submit
  export-metadata.ts            # Strict parser for optional `flare-catalogue.json` empirical sidecars (no shell commands)
  hf-hints.ts                   # Non-destructive public HF metadata + sidecar (`flare-catalogue.json`, `astrolabe.json`) hint fetcher for /submit
  format.ts                     # Shared display formatters (incl. license, host, GiB labels), clipboard helper, safe buildFlareDownloadCommand & buildFlareRunCommand
  share.ts                      # Pure Discord-friendly share snippet formatters (per-release platform breakdown & per-core summary)
  astrolabe.ts                  # Pure parser for Astrolabe Discord (y) summaries & AstrolabeReport JSON
  submission.ts                 # Submission validation, yaml v2 parseDocument AST merger, GitHub Issue codec
  hub.ts                        # Unauthenticated HF & ModelScope API metadata + per-ref manifest/tree stats + link-health fetcher
  discover.ts                   # Trusted-publisher new-repo discovery (incl. sidecar detection) & all-repo structural drift detector
  mcp.ts                        # Pure JSON-RPC 2.0 local stdio MCP engine (search_cores, list_releases, parse_astrolabe, validate_submission, submit_core, inspect_hf_repo)
src/components/                 # Svelte 5 rune islands (CatalogueApp, GuidedView, ParetoChart, ModelCard, CoreCard, CoreTable, DetailDrawer, CompareModal, FilterSidebar, BpwSlider, ThemeToggle, StarfieldToggle, ShareButton, SubmissionForm, ReleaseCoresView, PublisherCoresView, RssPreview)
src/layouts/BaseLayout.astro    # Static Astro shell (dark-default astral theme + light/dark toggle)
src/pages/
  index.astro                   # Main catalogue page
  about.astro                   # Dedicated About Hyperflare & repositories page (/about/)
  submit.astro                  # Schema-driven web submission & metrics update form (/submit)
  rss.astro                     # Styled RSS feed preview page with Copy Feed URL & Copy XML (/rss/)
  models/[releaseId].astro      # Static per-release detail pages with OpenGraph embeds & Pareto chart (/models/<releaseId>/)
  publishers/index.astro        # Static community publisher directory (/publishers/)
  publishers/[publisherSlug].astro # Static per-publisher profile pages with OpenGraph embeds (/publishers/<publisherSlug>/)
  catalogue.json.ts             # Static JSON API (/catalogue.json)
  feed.xml.ts                   # Static RSS 2.0 feed of newly added cores (/feed.xml)
  llms.txt.ts                   # Agent/API discovery guide (/llms.txt)
  schema/submission.schema.json.ts      # Draft 2020-12 JSON Schema (/schema/submission.schema.json)
  schema/export-metadata.schema.json.ts # Draft 2020-12 optional sidecar JSON Schema (/schema/export-metadata.schema.json)
scripts/
  validate.ts                   # Validates cores/**/*.yml, data/recipe-suggestions.json, data/trusted-publishers.json, and data/recommendations.json
  build-data.ts                 # Emits dist/catalogue.json (merging public/hub-metadata.json if present)
  fetch-hub-metadata.ts         # Unified Hugging Face & ModelScope metadata + link-health CLI (writes public/ or dist/hub-metadata.json)
  discover.ts                   # CLI for trusted-publisher discovery & drift check (npm run discover)
  check-changed-links.ts        # PR advisory link-health checker for changed cores
  apply-submission.ts           # Applies issue payload via YAML AST edit with symlink/path-traversal guards
  mcp-server.ts                 # Zero-dependency local stdio MCP server CLI (npm run --silent mcp)
tests/                          # Vitest unit tests & valid/invalid YAML fixtures
docs/{architecture,TODO}.md     # Present-state technical architecture & open backlog
CHANGELOG.md                    # Chronological release history
.github/
  ISSUE_TEMPLATE/core-submission.md
  workflows/{ci,deploy,discover,submission}.yml
```

## Non-Negotiable Invariants

1. **Single source of truth for vocabularies (`src/lib/vocab.ts`)**:
   - Adding a new release type (`RELEASE_TYPES` + `RELEASE_TYPE_LABELS`), GPU die (`HARDWARE_LIST`), precision (`PRECISION_METHODS` + `PRECISION_LABELS`), component scope (`COMPONENT_SCOPES`), technique (`TECHNIQUES`), capability (`CAPABILITIES`), or host (`ALLOWED_HOSTS`) happens in `src/lib/vocab.ts` (plus matching rows in `CONTRIBUTING.md`). Do not duplicate label maps in Svelte components.
2. **YAML 1.2 strictness**:
   - Always load YAML with `yaml` v2 (`{ schema: "core", uniqueKeys: true }`) so unquoted ISO dates (`added: 2026-12-20`) stay strings instead of coercing to `Date` objects.
   - Use `parseDocument()` from `yaml` when editing existing release files so comments and formatting are preserved.
3. **Data & curation integrity**:
   - Never guess `hardware`, `quant.method`, `bpw`, or `metrics` from repository/branch names; derive from verified model cards or use `unknown`.
   - `metrics.kld` is strictly disallowed on unquantized precisions (`bf16`, `fp16`, `fp32`), and `metrics.kld_origin` (`measured` | `upstream`) requires `metrics.kld`.
   - Never fabricate composite "overall scores" or equate BPW across unrelated quant families; `data/recommendations.json` is validated by `npm run validate` so stale `core_id` references fail CI.
   - Duplicate identity is `(host, publisher, repo, hardware, build ?? "")`. Multiple distinct builds for the same `(host, publisher, repo, hardware)` require distinct non-empty `build` slugs on every entry in that group.
4. **Security**:
   - **Never scrape shell commands from Hugging Face READMEs.** `flare download` commands are synthesized strictly from validated `repoFullName` and verified branch names in `src/lib/format.ts`.
   - **Never interpolate untrusted issue/PR text into shell commands** in GitHub Actions or scripts; pass via files/env vars and `execFileSync` argument arrays, and escape Markdown/`@mentions`/`#refs` in bot-authored comments and PR bodies.
   - Pin all GitHub Actions in `.github/workflows/*.yml` to verified 40-char commit SHAs.
   - Keep `src/lib/*` free of `{@html}` / unsafe URL schemes and prototype-safe (`Object.create(null)` or `Object.hasOwn`).

## Common Commands

```bash
npm run typecheck   # TypeScript strict check (tsc --noEmit)
npm test            # Run full Vitest suite
npm run validate    # Validate cores/**/*.yml + data/recipe-suggestions.json + data/trusted-publishers.json
npm run build       # Build static Astro site + /catalogue.json + /llms.txt + /schema/submission.schema.json
npm run dev         # Local dev server (http://localhost:4321/hyperflare-core-catalogue/)
npm run fetch:hub -- --out public/hub-metadata.json  # Refresh live Hugging Face & ModelScope stats & link health
npm run discover                                      # Check trusted publishers for new cores + catalogued repo drift
npm run --silent mcp                                  # Start local stdio MCP server (JSON-RPC 2.0)
```

## Submitting Cores Programmatically

Agents submitting new cores to `kyonjova/hyperflare-core-catalogue` can either connect to the local stdio MCP server (`npm run --silent mcp`, exposing `search_cores`, `list_releases`, `parse_astrolabe`, `inspect_hf_repo`, `validate_submission`, and `submit_core` using `GITHUB_TOKEN`/`gh auth token`), or read `/llms.txt` and `/schema/submission.schema.json` and open a GitHub Issue via `gh issue create`, GitHub REST API, or GitHub MCP with the JSON payload wrapped in `<!-- hyperflare-submission-start -->` / `<!-- hyperflare-submission-end -->` markers. `.github/workflows/submission.yml` validates the payload, opens a PR automatically, and runs CI.
