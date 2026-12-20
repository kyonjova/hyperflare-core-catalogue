# Hyperflare Core Catalogue — TODO

Tracking implementation milestones and optional future enhancements derived from
[the design spec](2026-12-20-hyperflare-core-catalogue-design.md).

## Phase 1: Schema, Vocabularies & Data Migration

- [x] Define shared schema and vocabularies in-repo (single source of truth for CI, build, and submission form):
  - [x] Hardware die vocabulary (`gb10`, `gb202`, `gb300`) with SM architectures and search/display aliases (`DGX Spark`, `RTX 5090 / RTX Pro 6000`, `B300`)
  - [x] Precision / weight-method vocabulary (`fp32`, `bf16`, `fp16`, `bf12`, `fp8`, `mxfp8`, `int8`, `fp4`, `mxfp4`, `nvfp4`, `int4`, `exl3`, `trellismx`, `prq`, `mixed`, `other`, `unknown`)
  - [x] Strict extendable `quant.components[].scope` vocabulary (`lm_head`, `embeddings`, `mtp_head`, `vision_tower`, `kv_cache`, `router`, `shared_experts`, `text_encoder`, `vae`, `other`)
  - [x] Techniques vocabulary (`qad`, `csf`)
  - [x] Allowed hosts (`huggingface.co` initially, extensible `host` string)
- [x] Seed curated company/family/model autocomplete suggestions from `hyperflare-recipes` and `hyperflare-diffusion-recipes` (without creating empty files under `cores/`).
- [x] Migrate all 35 existing entries from `README.md` into `cores/{company}/{release}.yml` using hyphenated version slugs (`v4-1`, `5-3`, `3-8`, `2-1`, `m3-1`).
  - [x] Backfill `added` dates from git history (fallback to migration date).
  - [x] Verify lineage, primary quant method, `bpw`, `quant.components`, and `techniques` directly from each core's Hugging Face model card (use `unknown` where silent).
  - [x] Audit linked repositories for additional verified GPU dies (`gb202`, `gb300`, etc.) and add separate core entries.
  - [x] Verify `rickybrent/NemoChonk-Flash-422B-A24B-Preview-HYPERFLARE-TP4-gb10` link health.
  - [x] Verify Warmind 1017 repos (`gb10` vs `gb202` target and `warmind` vs `warmind-duo` variant split).

## Phase 2: Validation, Metadata & Unified Deploy Pipeline

- [x] Build validation & compilation script (`cores/**/*.yml` → `catalogue.json`):
  - [x] Load YAML with implicit date coercion disabled (`yaml` v2 `core` schema) so `added` is strictly validated as `YYYY-MM-DD`.
  - [x] Validate folder/file slug format, global `{release}` uniqueness, variant references, vocabularies, and `details` requirements (`mixed`, `other`, `scope: other`).
  - [x] Enforce duplicate identity `(host, publisher, repo, hardware, build ?? "")` and require distinct non-empty `build` slugs whenever a `(host, publisher, repo, hardware)` tuple has 2+ entries.
  - [x] Write unit tests + valid/invalid fixtures covering URL parsing, normalization, duplicates, variants, components, techniques, hardware mapping, and disjunctive filtering.
- [ ] Build unified Hugging Face metadata + link-health fetch script:
  - [ ] Fetch currently published `hub-metadata.json` from the live GitHub Pages URL as a fallback cache.
  - [ ] Query `GET /api/models/{publisher}/{repo}` unauthenticated once per unique repo, plus `/refs` when a core URL explicitly names `/tree/<rev>` or `/blob/<rev>/...` (matching refs cleanly even with slashes in branch names).
  - [ ] Compute link-health status (`ok`, `missing`, `restricted` for 401/403 or `gated: true`, `error` for timeout/5xx with `error_count` persistence so warning badges only show at `error_count >= 2`).
- [ ] Configure GitHub Actions workflows:
  - [ ] `ci.yml`: run schema validation, unit tests, and advisory link-health check on changed cores for every PR (no secrets; safe on forks).
  - [ ] `deploy.yml`: unified workflow on `push` to `main`, daily `schedule`, and `workflow_dispatch` — validate, fetch HF metadata + link health, build Astro, publish `hub-metadata.json` alongside static assets, and deploy to GitHub Pages.

## Phase 3: Static Site (Astro + Svelte Island)

- [ ] Scaffold Astro + Svelte static site configured with portable `base` (`/hyperflare-core-catalogue` on GitHub Pages, or `/` for a custom domain).
- [ ] Implement filter sidebar (collapsible groups + disjunctive facet counts):
  1. Tokenized free-text search (release, variant, company, family, publisher, repo, hardware + aliases, quant, details, techniques, notes)
  2. Type segmented toggle (`All | LLM | Diffusion`)
  3. Hardware (`GB10 · SM121`, `GB202 · SM120`, `GB300 · SM103`; separate Architecture group shown automatically only if multiple dies share an SM)
  4. TP size (dynamic numeric list: `1, 2, 3, 4, 6, 8, 16…`)
  5. Company → Family → Release nested selector
  6. Publisher
  7. Quantization method
  8. Techniques
  9. BPW dual-thumb range slider (`1.0` to `max(8.0, ceil(max_bpw))`, step `0.05`/`0.1`, editable min/max inputs, "Include cores without listed BPW" checkbox, collapsed by default)
  10. Lineage (`Base` / `Derivatives`, with named variants scoped when a release is active)
  11. Host (auto-hidden while only `huggingface` exists)
- [ ] Implement results area:
  - [ ] Active filter chips + Clear all + URL query-string sync (shareable views + browser back/forward).
  - [ ] Toolbar with result count, Card / Table view toggle, sort (`Newly added`, `Recently updated on HF`, `Most downloaded`, `Most liked`, `Name`), page size (`18 / 36 / All`), and top/bottom pagination.
  - [ ] Responsive `minmax(300px, 1fr)` card grid + compact Table view + mobile filter drawer.
  - [ ] Core cards with link-health badges, `Open on Hugging Face` button, `Copy repo ID` button, and click-to-open **slide-over detail drawer** (`quant.details`, `quant.components`, `notes`, `base_model`, `build`, link-health timestamp, Hub stats).

## Phase 4: Submission Workflow (Option A) & Repo Launch

- [ ] Build schema-driven Svelte submission form:
  - [ ] Release picker (existing releases + recipe-seeded autocomplete) or new release entry.
  - [ ] Variant picker (`base`, existing variant, or new variant).
  - [ ] Multi-entry support (`+ Add another hardware target / build`) for multi-die / multi-build repos in one PR.
  - [ ] Live inline validation, live YAML preview, and "Copy YAML" manual-PR fallback.
  - [ ] Submit opens a prefilled GitHub Issue (`core-submission` label) with the validated payload.
- [ ] Build `submission.yml` GitHub Action (Issue → PR):
  - [ ] Parse and re-validate issue payload strictly as untrusted data against `main`.
  - [ ] Apply minimal YAML edits using a comment-preserving YAML AST editor (`yaml` `parseDocument`) or canonical formatter.
  - [ ] Open PR using a repository-scoped GitHub App token stored in Actions secrets (`contents: write`, `pull_requests: write`) so `ci.yml` triggers automatically, and link the PR back on the issue.
- [ ] Configure GitHub repository settings:
  - [ ] Enable GitHub Pages (GitHub Actions source).
  - [ ] Enable branch protection on `main` (require maintainer review + `ci.yml` check).
  - [ ] Enable automatic head-branch deletion on merge (plus periodic cleanup of closed/rejected submission branches).
- [ ] Rewrite `README.md` as project documentation linking to the live site, submission form, and `CONTRIBUTING.md`.

---

## Optional / Later Backlog

- [ ] **Option B — Cloudflare Worker + GitHub App submission backend (optional)**: Swap behind the existing Svelte form for in-page one-click PR creation without opening GitHub's New Issue page. If adopted later, include:
  - [ ] Monorepo `worker/` auto-deployed via GitHub Actions on push to `main` (keeps schema synced with the site).
  - [ ] GitHub OAuth with PKCE, CSRF `state`, short-lived `HttpOnly; Secure; SameSite=Lax` signed session cookie (store verified login only; no long-lived user tokens), and strict CORS allowlist.
  - [ ] Persistent per-login rate limiting via Cloudflare Rate Limiting binding or KV.
- [ ] **ModelScope (`modelscope.cn`) host support**: Add `modelscope.cn` to allowed hosts, URL parser, and metadata/link-health fetcher (schema `host` field is already extensible).
- [ ] **Per-release detail pages** and side-by-side **core comparison view**.
- [ ] **Saved filter views** in `localStorage` and **hardware-specific preset landing pages**.
- [ ] **Component-precision filter facet** (if recorded `quant.components` data shows strong user demand).
- [ ] **Extra facets**: capabilities (`vision`, `multimodal`), speculative decoding, and licenses.
- [ ] **RSS / Atom feed** for newly added cores.
- [ ] **Automated metadata suggestions** from Hub APIs in the submission form (always confirmed by submitter and maintainer).
