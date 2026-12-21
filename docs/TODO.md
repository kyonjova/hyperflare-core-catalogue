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

## v1.1 Enhancements (Spec: [v1.1-spec.md](v1.1-spec.md))

- [x] **Grouped-by-model default view** (`Models | All Cores | Table` view switcher, drill-down `"← Back to all models"` bar, and `"Group by model"` toggle with underlined model headings in `All Cores`).
- [x] **Built-in `flare download` command** (`flare download ORG/NAME[@REVISION]` on cards/table + full command block in Detail Drawer, synthesized strictly from validated repo/branch fields).
- [x] **Optional Perf, KLD & KV Cache metrics + Astrolabe paste parser** (optional `metrics` YAML block with strict unquantized KLD rejection + opt-in checkbox, quick guide, and browser parser for [Astrolabe](https://github.com/original-el8/astrolabe) `y` Discord cards & JSON in `/submit`).

---

## Optional / Later Backlog

- [ ] **Option B — Cloudflare Worker + GitHub App submission backend (optional)**: Swap behind the existing Svelte form for in-page one-click PR creation without opening GitHub's New Issue page (monorepo `worker/` auto-deployed on push to `main`, GitHub OAuth with PKCE/CSRF/signed cookie, strict CORS allowlist, Cloudflare Rate Limiting or KV).
- [ ] **ModelScope (`modelscope.cn`) host support**: Add `modelscope.cn` to allowed hosts, URL parser, and metadata/link-health fetcher (schema `host` field is already extensible).
- [ ] **Per-release detail pages** and side-by-side **core comparison view**.
- [ ] **Saved filter views** in `localStorage` and **hardware-specific preset landing pages**.
- [ ] **Component-precision filter facet** (if recorded `quant.components` data shows strong user demand).
- [ ] **Extra facets**: capabilities (`vision`, `multimodal`), speculative decoding, and licenses.
- [ ] **RSS / Atom feed** for newly added cores.
- [ ] **Automated metadata suggestions** from Hub APIs in the submission form (always confirmed by submitter and maintainer).
