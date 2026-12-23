# Hyperflare Core Catalogue — TODO

Tracking completed milestones, final launch steps, and optional future
enhancements. See [architecture.md](architecture.md) for full design rationale.

## Completed Phases (1–4)

- [x] **Phase 1 — Schema, Vocabularies & Data Migration**: Shared TypeScript vocabularies (`gb10`, `gb202`, `gb300`, `ga10b`, precision methods, strict `quant.components[].scope`, `qad`/`qat`/`csf`), YAML 1.2 validator & normalizer, disjunctive filter/search/sort engine, 50 verified cores across 38 release files (including 23 barebones recipe skeletons), and `data/recipe-suggestions.json`.
- [x] **Phase 2 — Unified HF Metadata & Link Health**: Unauthenticated Hugging Face metadata + `/refs` fetcher with live-site `hub-metadata.json` fallback, `errorCount >= 2` persistence, per-branch missing detection, and PR advisory link check in `.github/workflows/ci.yml`.
- [x] **Phase 3 — Static Site (Astro + Svelte Island)**: Astral night-sky / solar-flare theme (dark default + light/dark toggle), 11-control sticky sidebar with disjunctive counts & dual-thumb BPW slider, responsive `minmax(300px, 1fr)` Card + Table views, slide-over detail drawer, Copy repo ID, URL query sync, and unified `.github/workflows/deploy.yml`.
- [x] **Phase 4 — Submission Path (Option A) & Docs**: Schema-driven `/submit` Svelte form (multi-hardware/build support, recipe autocomplete, live YAML preview, Copy YAML fallback), comment-preserving YAML AST merger, `.github/workflows/submission.yml` (Issue → PR via repo-scoped GitHub App token), `CONTRIBUTING.md`, and rewritten `README.md`.

---

## Phase 5: Human Walkthrough

- [x] Run `npm run dev` locally and walk through `http://localhost:4321/hyperflare-core-catalogue/`:
  - [x] Verify dark mode default, light/dark toggle, starfield backdrop, and solar-flare card borders on desktop and mobile widths.
  - [x] Test sidebar filters (Type, Hardware, TP, Company → Family → Release, Publisher, Quant, Techniques, BPW dual-thumb slider, Lineage/Variants), disjunctive counts, active filter chips, and shareable URL reload / browser back-forward.
  - [x] Test Card view, Table view, Detail Drawer (`quant.details`, `quant.components`, `notes`, `base_model`, link health), and Copy repo ID.
  - [x] Test `/submit`: existing release, barebones skeleton release, new release with recipe autocomplete, multi-hardware entry (`+ Add another hardware target / build`), validation errors, Copy YAML, and prefilled GitHub Issue link.
- [x] Spot-check migrated YAML files under `cores/` (especially Warmind 1017, NemoChonk, multi-die GB202/GB300 entries, and the two `ga10b` Jetson Orin cores).

## Phase 6: GitHub Settings & Pages Launch

- [x] Push `main` to GitHub (`git push origin main`).
- [x] **GitHub Pages**: Settings → Pages → Source: **GitHub Actions**; verified `.github/workflows/deploy.yml` published `https://kyonjova.github.io/hyperflare-core-catalogue/`, `/submit/`, and `hub-metadata.json` (37 repos).
- [x] **Branch protection on `main`**: Require pull request with maintainer review and require status check **`validate`** (`ci.yml`); disallow force pushes and branch deletion (`enforce_admins: false` so repo admin can merge cleanly).
- [x] **Auto-delete head branches**: Enabled **Automatically delete head branches** on merge and set repository homepage URL.
- [x] **Labels**: Created the `core-submission` issue/PR label.
- [x] **GitHub App for `submission.yml`**: Created repo-scoped GitHub App and configured `SUBMISSION_APP_ID` / `SUBMISSION_APP_PRIVATE_KEY` secrets.
- [x] Run one live end-to-end test: submitted NemoChonk-Flash GB202 via `/submit` → `submission.yml` opened PR #5 → `ci.yml` ran & passed → merged → Issue #4 closed, branch deleted, and `deploy.yml` published live in ~30s.

---

## v2.0 Enhancements (Spec: [v2.0-spec.md](v2.0-spec.md))

- [x] **Grouped-by-model default view** (`Models | All Cores | Table` view switcher, drill-down `"← Back to all models"` bar, and `"Group by model"` toggle with underlined model headings in `All Cores`).
- [x] **Built-in `flare download` command** (`flare download ORG/NAME[@REVISION]` on cards/table + full command block in Detail Drawer, synthesized strictly from validated repo/branch fields).
- [x] **Optional Perf, KLD & KV Cache metrics + Astrolabe paste parser** (optional `metrics` YAML block with strict unquantized KLD rejection + opt-in checkbox, quick guide, and browser parser for [Astrolabe](https://github.com/original-el8/astrolabe) `y` Discord cards & JSON in `/submit`).
- [x] **Tier 1 Agent & API Support (zero hosted server)**:
  - [x] Trigger `.github/workflows/submission.yml` on `<!-- hyperflare-submission-start -->` marker in opened issues (auto-applying `core-submission` label via GitHub App token so external agents using `gh issue create`, GitHub REST API, or GitHub MCP work without needing Triage/Write label permissions).
  - [x] Publish static machine-readable endpoints on GitHub Pages: `/catalogue.json`, `/schema/submission.schema.json` (Draft 2020-12 generated from `vocab.ts` + live releases), and `/llms.txt` (agent submission & API guide).

---

## Optional / Later Backlog (v2.1+)

### Agent, REST API & MCP Tiers (Tier 2 & Tier 3)

- [ ] **Submit benchmark/metrics update for an *existing* core (`mode: "update_metrics"`)**:
  - Extend `SubmissionPayload` and `applySubmissionToYaml` so publishers or Astrolabe/agent pipelines can attach or update `metrics` on an already-listed core (matched by core identity `(host, publisher, repo, hardware, build)`) via a clean PR without re-submitting the core.
- [ ] **Tier 2 — Local Stdio MCP Server (`npx` / repo CLI, zero hosted infra)**:
  - Ship a lightweight local stdio MCP server wrapping `src/lib/submission.ts`, `src/lib/astrolabe.ts`, and live `catalogue.json` so Claude Desktop, Cursor, Windsurf, and Antigravity users get native tools (`search_cores`, `list_releases`, `parse_astrolabe`, `validate_submission`, `submit_core`).
  - Authenticates using the publisher's own `GITHUB_TOKEN` / `gh auth token` (zero hosted server, zero custom token database, every PR attributed to the publisher's real GitHub account and human-reviewed before merge).
- [ ] **Tier 3 — Hosted REST API + Remote MCP (Streamable HTTP) + Custom Publisher Tokens (Cloudflare Worker + KV + GitHub App, pairs with Option B)**:
  - Host a Cloudflare Worker exposing:
    1. A clean JSON REST API (`POST /api/v1/submissions`, `POST /api/v1/metrics`, `GET /api/v1/releases`) for automated release/CI scripts and the optional 1-click web `/submit` backend (Option B).
    2. A Remote MCP Streamable HTTP endpoint (`POST /mcp`) exposing `search_cores`, `list_releases`, `parse_astrolabe`, `validate_submission`, `submit_core`, and `update_metrics`.
  - **Publisher token model**:
    - Maintainers mint per-publisher bearer tokens (`Bearer hfcat_...`), storing **only SHA-256 hashes** in Cloudflare KV mapped to `{ github_login, allowed_hf_orgs, scopes, rate_limit, revoked_at }`.
    - Enforce org-scoping so a publisher token issued to e.g. `eidonix` can only submit/update `https://huggingface.co/eidonix/*` repos (preventing lateral abuse if a single token leaks).
    - All submissions still open reviewed PRs via the repo-scoped GitHub App (`contents: write`, `pull_requests: write`) — never auto-merge blindly.
  - **Web Option B OAuth (if replacing GitHub Issue flow for human browser users)**:
    - Monorepo `worker/` auto-deployed via GitHub Actions on push to `main` so schema validation never drifts.
    - GitHub OAuth with PKCE, CSRF `state`, short-lived `HttpOnly; Secure; SameSite=Lax` signed session cookie (store verified login only; no long-lived user tokens), strict CORS allowlist, and persistent per-login rate limiting via Cloudflare Rate Limiting binding or KV.

### Other Later Enhancements

- [ ] **ModelScope (`modelscope.cn`) host support**: Add `modelscope.cn` to allowed hosts, URL parser, and metadata/link-health fetcher (schema `host` field is already extensible).
- [x] **Side-by-side core comparison / diff view (`v3.0`)** (`Diff` selection on cards/table/drawer, floating Compare Tray, `Differences only` default modal with Key Deltas summary, aligned component precision matrix, metric best-in-row highlights, and shareable `?compare=...` URLs).
- [x] **Trusted-publisher auto-discovery & drift digest (`v4.0`)** (`data/trusted-publishers.json` watchlist, two-check `src/lib/discover.ts` + `npm run discover` CLI for trusted new-repo discovery & all-repo branch/TP/README drift, plus daily `.github/workflows/discover.yml` rolling `Catalogue Sync Digest` issue).
- [ ] **Per-release detail pages**.
- [ ] **Saved filter views** in `localStorage` and **hardware-specific preset landing pages**.
- [ ] **Component-precision filter facet** (if recorded `quant.components` data shows strong user demand).
- [ ] **Extra facets**: capabilities (`vision`, `multimodal`), speculative decoding, and licenses.
- [ ] **RSS / Atom feed** for newly added cores.
- [ ] **Automated metadata suggestions** from Hub APIs in the submission form (always confirmed by submitter and maintainer).
