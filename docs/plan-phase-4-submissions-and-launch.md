# Phase 4: Recipe Skeletons, Submission Workflow (Option A), README & Carbon Review Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Seed verified barebones release files for all remaining `hyperflare-recipes` & `hyperflare-diffusion-recipes` models, build the schema-driven Option A submission path (Svelte `/submit` form → prefilled GitHub Issue → `submission.yml` Action opening a clean YAML AST PR), rewrite `README.md`, and run an independent fresh Carbon model security & code quality review.

**Architecture:** `src/lib/loader.ts` exposes `releases` alongside `cores`, and `src/lib/schema.ts` allows empty `cores: []` for recipe-seeded barebones release skeletons (which populate the `/submit` dropdown while staying invisible on the public catalogue grid until a core is added). `src/lib/submission.ts` holds all submission validation, `yaml` v2 `parseDocument()` comment-preserving AST editing, and prefilled GitHub Issue encoding/decoding so both `SubmissionForm.svelte` and `scripts/apply-submission.ts` share one tested implementation.

**Tech Stack:** TypeScript 5, `yaml` v2 (`parseDocument`), Astro 5, Svelte 5, Vitest, GitHub Actions (`actions/create-github-app-token`, pinned SHAs).

---

## File Structure

- Modify: `src/lib/types.ts`, `src/lib/schema.ts`, `src/lib/loader.ts`, `tests/schema.test.ts`, `tests/loader.test.ts` — allow empty `cores: []` for barebones recipe skeletons; expose `releases: NormalizedRelease[]` on `CatalogueData`.
- Modify: `data/recipe-suggestions.json`, `docs/2026-12-20-hyperflare-core-catalogue-design.md`, `CONTRIBUTING.md` — sync with verified `hyperflare-recipes` & `hyperflare-diffusion-recipes` models and barebones skeleton rule.
- Create: barebones `cores/{company}/{release}.yml` files (`cores: []`) for remaining verified models from `hyperflare-recipes` & `hyperflare-diffusion-recipes` (`amazon/ergo.yml`, `deepseek/deepseek-v4-flash-vision-exp.yml`, `google/gemma-4-e2b-it.yml`, `google/gemma-4-e4b-it.yml`, `google/gemma-4-12b-it.yml`, `google/gemma-4-26b-a4b-it.yml`, `meta/muse-spark-open-816b-a42b.yml`, `minimax/minimax-h3-image.yml`, `moonshot/kimi-k3.yml`, `moonshot/kimi-k3-1-pro.yml`, `nvidia/cosmos3-super.yml`, `nvidia/cosmos3-super-text2image-4step.yml`, `nvidia/nemotron-3-5-bolt-74b-a9b-24gb.yml`, `nvidia/nemotron-3-5-super-vl-120b-a12b.yml`, `qwen/qwen-image-edit-2509.yml`, `qwen/qwen3-5-0-8b.yml`, `qwen/qwen3-5-4b.yml`, `qwen/qwen3-5-9b.yml`, `qwen/qwen3-8-27b.yml`, `stepfun/step-5-preview.yml`, `thinkingmachines/tml-d24-varloop-research.yml`, `xiaomi/mimo-v2-6-pro-mopd.yml`, `xiaomi/mimo-v2-6-flash-mopd.yml`, `xiaomi/mimo-v2-6-flash-rl.yml`).
- Create: `src/lib/submission.ts` & `tests/submission.test.ts` — payload validation, `yaml` v2 AST merge (`applySubmissionToYaml`), prefilled GitHub Issue URL builder, and strict issue-body extractor.
- Create: `src/components/SubmissionForm.svelte`, `src/pages/submit.astro` — schema-driven multi-hardware/build submission form with live YAML preview, prefilled GitHub Issue launch, and Copy YAML fallback.
- Modify: `src/layouts/BaseLayout.astro`, `src/styles/theme.css` — point "Submit a core" CTA to `${basePath}submit` and add clean submission form styles matching the astral/flare theme.
- Create: `scripts/apply-submission.ts`, `tests/apply-submission.test.ts`, `.github/workflows/submission.yml` — Issue-to-PR automation using repo-scoped GitHub App token (`APP_ID` / `APP_PRIVATE_KEY`), validating strictly as untrusted data and commenting PR link or validation errors on the issue.
- Modify: `README.md`, `docs/TODO.md`, `docs/implementation-plan.md` — rewrite `README.md` as concise project documentation; mark Phase 4 complete.

---

### Task 1: Allow Barebones Skeletons, Expose `releases`, and Seed All Verified Recipe Models

**Files:**
- Modify: `src/lib/types.ts`, `src/lib/schema.ts`, `src/lib/loader.ts`, `tests/schema.test.ts`, `tests/loader.test.ts`
- Modify: `data/recipe-suggestions.json`, `CONTRIBUTING.md`, `docs/2026-12-20-hyperflare-core-catalogue-design.md`
- Create: verified barebones `cores/{company}/{release}.yml` skeletons (`cores: []`) for remaining `hyperflare-recipes` & `hyperflare-diffusion-recipes` models

- [ ] **Step 1: Add `NormalizedRelease` to `src/lib/types.ts`, allow `cores: []` in `src/lib/schema.ts`, expose `releases` on `CatalogueData` in `src/lib/loader.ts`, and add tests in `tests/schema.test.ts` & `tests/loader.test.ts`**
- [ ] **Step 2: Update `data/recipe-suggestions.json` and create verified barebones `cores/{company}/{release}.yml` files**
- [ ] **Step 3: Update `CONTRIBUTING.md` & design spec for barebones `cores: []` skeletons**
- [ ] **Step 4: Run `npm run validate && npm run build:data && npm test && npm run typecheck`**
- [ ] **Step 5: Commit**

---

### Task 2: Submission Validation, Comment-Preserving YAML AST Merger & Issue Codec (TDD)

**Files:**
- Create: `src/lib/submission.ts`
- Test: `tests/submission.test.ts`

- [ ] **Step 1: Write failing tests in `tests/submission.test.ts`** covering:
  - Payload validation (existing release vs new release, new variant, multi-hardware entries, duplicate detection against existing catalogue & within the same submission).
  - `applySubmissionToYaml`: creating a brand-new release YAML file AND appending new variant + multiple cores to an existing YAML file **preserving comments and unrelated lines** via `yaml` `parseDocument()`.
  - `buildPrefilledIssueUrl` + `extractSubmissionPayloadFromIssueBody` round-trip, rejecting oversized or malformed payloads cleanly.
- [ ] **Step 2: Run `npx vitest run tests/submission.test.ts` (verify RED)**
- [ ] **Step 3: Implement `src/lib/submission.ts`**
- [ ] **Step 4: Run `npm test && npm run typecheck` (verify GREEN)**
- [ ] **Step 5: Commit**

---

### Task 3: Schema-Driven Svelte 5 `SubmissionForm.svelte` & Astro `/submit` Page

**Files:**
- Create: `src/components/SubmissionForm.svelte`
- Create: `src/pages/submit.astro`
- Modify: `src/layouts/BaseLayout.astro`, `src/styles/theme.css`

- [ ] **Step 1: Add astral-themed form styles to `src/styles/theme.css`**
- [ ] **Step 2: Implement `src/components/SubmissionForm.svelte`** (existing/skeleton release selector, New release + recipe suggestion quick-fill, base/existing/new variant, repeatable core entries with `+ Add another hardware target / build`, repeatable `quant.components`, `techniques` checkboxes, inline validation errors, live YAML preview, `Submit via GitHub Issue ↗`, and `Copy YAML` fallback)
- [ ] **Step 3: Create `src/pages/submit.astro` and link header "Submit a core" button in `src/layouts/BaseLayout.astro` to `${base}submit`**
- [ ] **Step 4: Verify `npm run build && npm test && npm run typecheck`**
- [ ] **Step 5: Commit**

---

### Task 4: Issue-to-PR CLI Script, `.github/workflows/submission.yml` & `README.md` Rewrite

**Files:**
- Create: `scripts/apply-submission.ts`
- Test: `tests/apply-submission.test.ts`
- Create: `.github/workflows/submission.yml`
- Modify: `package.json`, `README.md`, `docs/TODO.md`, `docs/implementation-plan.md`

- [ ] **Step 1: Write failing tests in `tests/apply-submission.test.ts`** (applying a valid issue body to a temp `cores/` dir — both updating an existing release and creating a new release — plus rejecting invalid/duplicate payloads cleanly)
- [ ] **Step 2: Implement `scripts/apply-submission.ts` and add `"apply:submission"` to `package.json`**
- [ ] **Step 3: Create `.github/workflows/submission.yml`** (triggered on `issues: [opened, labeled]` for `core-submission`, pinned SHAs, strict untrusted-input handling via env vars & JSON file—never shell interpolation of issue bodies—using `APP_ID`/`APP_PRIVATE_KEY` GitHub App token so opened PRs trigger `ci.yml`, posting PR link or validation errors back to the issue)
- [ ] **Step 4: Rewrite `README.md` as concise project documentation (live site URL, `/submit` link, `cores/{company}/{release}.yml` layout, `CONTRIBUTING.md`, Hyperflare/recipes links, local dev commands, and GitHub repo setup checklist)**
- [ ] **Step 5: Run `npm run build && npm test && npm run typecheck && npm run validate` and commit**

---

### Task 5: Independent Fresh Carbon Code & Security Review

- [ ] **Step 1: Dispatch a fresh read-only `Gemini Carbon (High)` reviewer subagent** to audit the entire repository for:
  - Modularity, dead code, and simplification opportunities
  - Security practices (GitHub Actions workflow injection, untrusted issue/YAML input handling, XSS/HTML escaping in Svelte/Astro, URL validation, prototype safety)
  - Correctness edge cases across `src/lib/`, `scripts/`, `src/components/`, and `.github/workflows/`
- [ ] **Step 2: Review findings, fix any real issues, re-run full verification (`npm run build && npm test && npm run typecheck && npm run validate`), and commit**
