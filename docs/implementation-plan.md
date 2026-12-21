# Hyperflare Core Catalogue — Phased Implementation Roadmap

**Spec:** [2026-12-20-hyperflare-core-catalogue-design.md](2026-12-20-hyperflare-core-catalogue-design.md)  
**Checklist:** [TODO.md](TODO.md)

This project is split into **four self-contained, testable phases**. Each phase produces working, verified software on its own before moving to the next.

## Shared Repository Layout

```text
hyperflare-core-catalogue/
├── cores/{company}/{release}.yml      # Source of truth (Phase 1)
├── data/recipe-suggestions.json       # Autocomplete seed from hyperflare-recipes (Phase 1)
├── src/
│   ├── lib/                           # Pure TypeScript modules shared by CLI, CI, and UI
│   │   ├── vocab.ts                   # Hardware dies + aliases, precisions, scopes, techniques, hosts (Phase 1)
│   │   ├── types.ts                   # Data model & normalized catalogue interfaces (Phase 1)
│   │   ├── slug.ts                    # Slug validation & deterministic slugify (Phase 1)
│   │   ├── url.ts                     # Core & base_model URL parsing + identity keys (Phase 1)
│   │   ├── schema.ts                  # Per-file & cross-file validation rules (Phase 1)
│   │   ├── loader.ts                  # YAML 1.2 loader & catalogue compiler (Phase 1)
│   │   ├── filter.ts                  # Disjunctive faceting, tokenized search, 5 sort modes (Phase 1)
│   │   └── hub.ts                     # HF API metadata + /refs link-health fetcher (Phase 2)
│   ├── components/                    # Svelte interactive islands (Phases 3 & 4)
│   └── pages/                         # Astro static shell (Phase 3)
├── scripts/
│   ├── validate.ts                    # Validates cores/**/*.yml (Phase 1)
│   ├── build-data.ts                  # Emits catalogue.json (Phase 1; merges hub metadata in Phase 2)
│   ├── fetch-hub-metadata.ts          # Unified HF metadata + link-health script (Phase 2)
│   ├── check-changed-links.ts         # PR advisory link-health check (Phase 2)
│   └── apply-submission.ts            # Issue payload → YAML AST edit for PRs (Phase 4)
├── tests/                             # Vitest unit tests & valid/invalid YAML fixtures (Phases 1–4)
└── .github/workflows/
    ├── ci.yml                         # PR validation, unit tests, advisory link check (Phases 1 & 2)
    ├── deploy.yml                     # Unified push/daily/dispatch metadata + Astro Pages deploy (Phases 2 & 3)
    └── submission.yml                 # Issue-to-PR automation via repo-scoped GitHub App (Phase 4)
```

## Phase Breakdown

| Phase | Plan File | Deliverables | Exit Criteria |
| --- | --- | --- | --- |
| **Phase 1: Data Model, Validation & Migration** | [plan-phase-1-data-and-validation.md](plan-phase-1-data-and-validation.md) | `package.json`, `src/lib/*` (vocab, types, slug, url, schema, loader, filter), full Vitest test suite + fixtures, `scripts/validate.ts`, `scripts/build-data.ts`, `ci.yml`, `data/recipe-suggestions.json`, and all 35 `README.md` cores migrated & audited into `cores/{company}/{release}.yml`. | `npm test` and `npm run validate` pass cleanly against all migrated YAML files; PR CI passes on GitHub. |
| **Phase 2: Unified HF Metadata & Link Health** | [plan-phase-2-metadata-and-deploy.md](plan-phase-2-metadata-and-deploy.md) | `src/lib/hub.ts`, `scripts/fetch-hub-metadata.ts` (unauthenticated HF API + `/refs` check + live-site fallback + `error_count >= 2`), `scripts/check-changed-links.ts`, PR advisory step in `ci.yml`, and metadata merge in `build-data.ts`. | Mocked unit tests pass for `ok`/`missing`/`restricted`/`error` transitions and slashed branch refs; dry-run fetch succeeds against real migrated cores. |
| **Phase 3: Static Catalogue Site (Astro + Svelte)** | [plan-phase-3-static-site.md](plan-phase-3-static-site.md) | Astro + Svelte scaffold with portable `base`, astral night-sky / solar-flare theme (dark default + light/dark toggle), sticky sidebar with all 11 ordered controls (disjunctive counts, BPW dual-thumb slider, auto-hidden Host), responsive `minmax(300px, 1fr)` Card/Table views, slide-over detail drawer, Copy repo ID, URL query sync, and `deploy.yml` deploying to GitHub Pages. | `npm run build` produces working static site; manual & automated checks verify filtering, sorting, URL sharing, mobile drawer, and live GitHub Pages deploy. |
| **Phase 4: Submissions (Option A) & Launch** | `docs/plan-phase-4-submissions-and-launch.md` *(written after Phase 3)* | Schema-driven Svelte submission form (multi-hardware/build support, recipe autocomplete, live YAML preview, prefilled GitHub Issue link + Copy YAML fallback), `scripts/apply-submission.ts` (`yaml` AST edits), `submission.yml` Action (repo-scoped GitHub App token), branch protection + auto-delete head branches, and `README.md` rewrite. | End-to-end test submission creates a clean PR that triggers `ci.yml`, merges cleanly, closes the issue, deletes the branch, and publishes live on Pages. |
