# Phase 1: Core Data Model, Validation, Filter Engine & Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and test the shared TypeScript schema, vocabularies, YAML validator/compiler, disjunctive filter/search/sort engine, PR CI workflow, and migrate all 35 existing `README.md` cores into `cores/{company}/{release}.yml`.

**Architecture:** A single root TypeScript package holds all pure catalogue logic under `src/lib/` so CLI scripts (`scripts/`), CI checks (`.github/workflows/ci.yml`), Vitest unit tests (`tests/`), and the future Astro/Svelte UI (`src/components/`) import the exact same vocabularies, validators, and filter functions with zero duplication. YAML parsing uses `yaml` v2 (`schema: 'core'`) so unquoted ISO dates remain strings instead of being coerced to `Date` objects, and the same library will later power comment-preserving AST edits in Phase 4.

**Tech Stack:** Node 22+ (ESM), TypeScript 5, `yaml` v2, `tsx`, `vitest`, GitHub Actions.

---

## File Structure

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`: Node/TS/Vitest setup.
- `src/lib/vocab.ts`: Hardware dies + SM architectures + search aliases, precision methods, strict component scopes, techniques, allowed hosts, release types.
- `src/lib/types.ts`: Raw YAML types (`ReleaseFile`, `VariantEntry`, `CoreEntry`) and normalized output types (`NormalizedCore`, `NormalizedRelease`, `CatalogueData`, `ValidationError`).
- `src/lib/slug.ts`: `isValidSlug` and deterministic `slugify`.
- `src/lib/url.ts`: `parseCoreUrl`, `parseBaseModelUrl`, and duplicate identity key builders.
- `src/lib/schema.ts`: Per-file validation (`validateReleaseFile`) and cross-file validation (`validateCatalogueFiles`).
- `src/lib/loader.ts`: Reads `cores/*/*.yml` via `yaml` v2 (`core` schema), validates, and compiles normalized `CatalogueData`.
- `src/lib/filter.ts`: Disjunctive faceting (`computeFacetCounts`), tokenized search, filtering (`filterCores`), and deterministic sorting (`sortCores`).
- `scripts/validate.ts`: CLI entry point for `npm run validate`.
- `scripts/build-data.ts`: CLI entry point for `npm run build:data` (emits `dist/catalogue.json`).
- `tests/*.test.ts` & `tests/fixtures/**`: Full TDD unit test suite + valid/invalid YAML fixtures.
- `.github/workflows/ci.yml`: Runs `npm test` and `npm run validate` on pull requests and pushes (no secrets).
- `data/recipe-suggestions.json`: Curated company/family/model suggestions seeded from `hyperflare-recipes` and `hyperflare-diffusion-recipes`.
- `cores/{company}/{release}.yml`: Migrated & audited release files for all 35 existing cores (plus any verified multi-die entries found during audit).

---

### Task 1: Project Scaffold (Node, TypeScript, Vitest, `yaml`)

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`

- [ ] **Step 1: Create `package.json`, `tsconfig.json`, `vitest.config.ts`, and `.gitignore`**

`package.json`:
```json
{
  "name": "hyperflare-core-catalogue",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22.0.0"
  },
  "scripts": {
    "validate": "tsx scripts/validate.ts",
    "build:data": "tsx scripts/build-data.ts",
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "yaml": "^2.7.0"
  },
  "devDependencies": {
    "@types/node": "^22.10.0",
    "tsx": "^4.19.2",
    "typescript": "^5.7.3",
    "vitest": "^3.0.5"
  }
}
```

`tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": false,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["src/**/*.ts", "scripts/**/*.ts", "tests/**/*.ts", "vitest.config.ts"]
}
```

`vitest.config.ts`:
```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
```

`.gitignore`:
```text
node_modules/
dist/
.astro/
coverage/
*.log
.DS_Store
```

- [ ] **Step 2: Install dependencies and verify toolchain**

Run: `npm install && npm run typecheck`
Expected: dependencies install cleanly (`package-lock.json` created), `tsc --noEmit` exits 0 (or reports no input files until Task 2).

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts .gitignore
git commit -m "chore: scaffold TypeScript and Vitest toolchain"
```

---

### Task 2: Vocabularies, Types & Slug Utilities

**Files:**
- Create: `src/lib/vocab.ts`
- Create: `src/lib/types.ts`
- Create: `src/lib/slug.ts`
- Test: `tests/slug.test.ts`

- [ ] **Step 1: Write the failing test in `tests/slug.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { isValidSlug, slugify } from "../src/lib/slug.js";

describe("slug utilities", () => {
  it("validates lowercase hyphenated slugs", () => {
    expect(isValidSlug("deepseek-v4-1-flash-1214")).toBe(true);
    expect(isValidSlug("gb10")).toBe(true);
    expect(isValidSlug("tp2-trellismx")).toBe(true);
  });

  it("rejects invalid slugs", () => {
    expect(isValidSlug("")).toBe(false);
    expect(isValidSlug("DeepSeek")).toBe(false);
    expect(isValidSlug("deepseek_v4")).toBe(false);
    expect(isValidSlug("deepseek-v4.1")).toBe(false);
    expect(isValidSlug("-leading")).toBe(false);
    expect(isValidSlug("trailing-")).toBe(false);
    expect(isValidSlug("double--hyphen")).toBe(false);
  });

  it("slugifies release and company names deterministically with hyphenated dots", () => {
    expect(slugify("DeepSeek V4.1 Flash 1214")).toBe("deepseek-v4-1-flash-1214");
    expect(slugify("GLM 5.3 Flash")).toBe("glm-5-3-flash");
    expect(slugify("Qwen3.8-Flash-Next")).toBe("qwen3-8-flash-next");
    expect(slugify("Qwen Image 2.1")).toBe("qwen-image-2-1");
    expect(slugify("MiniMax M3.1 Flash")).toBe("minimax-m3-1-flash");
    expect(slugify("Z.ai")).toBe("z-ai");
    expect(slugify("  --Thinking Machines!--  ")).toBe("thinking-machines");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/slug.test.ts`
Expected: FAIL — cannot resolve `../src/lib/slug.js`.

- [ ] **Step 3: Implement `src/lib/vocab.ts`, `src/lib/types.ts`, and `src/lib/slug.ts`**

`src/lib/vocab.ts`:
```ts
export interface HardwareInfo {
  readonly id: HardwareId;
  readonly display: string;
  readonly architecture: string;
  readonly aliases: readonly string[];
}

export const HARDWARE_LIST = [
  { id: "gb10", display: "GB10", architecture: "SM121", aliases: ["DGX Spark", "Spark"] },
  { id: "gb202", display: "GB202", architecture: "SM120", aliases: ["RTX 5090", "RTX Pro 6000"] },
  { id: "gb300", display: "GB300", architecture: "SM103", aliases: ["B300"] },
] as const;

export type HardwareId = (typeof HARDWARE_LIST)[number]["id"];

export const HARDWARE_MAP: Record<HardwareId, HardwareInfo> = Object.fromEntries(
  HARDWARE_LIST.map((h) => [h.id, h]),
) as Record<HardwareId, HardwareInfo>;

export const RELEASE_TYPES = ["llm", "diffusion"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const PRECISION_METHODS = [
  "fp32",
  "bf16",
  "fp16",
  "bf12",
  "fp8",
  "mxfp8",
  "int8",
  "fp4",
  "mxfp4",
  "nvfp4",
  "int4",
  "exl3",
  "trellismx",
  "prq",
  "mixed",
  "other",
  "unknown",
] as const;
export type PrecisionMethod = (typeof PRECISION_METHODS)[number];

export const COMPONENT_SCOPES = [
  { id: "lm_head", display: "LM head" },
  { id: "embeddings", display: "Embeddings" },
  { id: "mtp_head", display: "MTP head" },
  { id: "vision_tower", display: "Vision tower" },
  { id: "kv_cache", display: "KV cache" },
  { id: "router", display: "MoE router" },
  { id: "shared_experts", display: "Shared experts" },
  { id: "text_encoder", display: "Text encoder" },
  { id: "vae", display: "VAE" },
  { id: "other", display: "Other" },
] as const;
export type ComponentScope = (typeof COMPONENT_SCOPES)[number]["id"];

export const COMPONENT_SCOPE_IDS = COMPONENT_SCOPES.map((s) => s.id) as readonly ComponentScope[];

export const TECHNIQUES = [
  { id: "qad", display: "QAD" },
  { id: "csf", display: "CSF" },
] as const;
export type TechniqueId = (typeof TECHNIQUES)[number]["id"];

export const TECHNIQUE_IDS = TECHNIQUES.map((t) => t.id) as readonly TechniqueId[];

export const ALLOWED_HOSTS: Record<string, string> = {
  "huggingface.co": "huggingface",
};
```

`src/lib/types.ts`:
```ts
import type {
  ComponentScope,
  HardwareId,
  PrecisionMethod,
  ReleaseType,
  TechniqueId,
} from "./vocab.js";

export interface VariantEntry {
  name: string;
  base_model?: string;
}

export interface QuantComponent {
  scope: ComponentScope;
  method: PrecisionMethod;
  bpw?: number;
}

export interface QuantInfo {
  method: PrecisionMethod;
  bpw?: number;
  components?: QuantComponent[];
  details?: string;
}

export interface CoreEntry {
  url: string;
  hardware: HardwareId;
  build?: string;
  variant?: string;
  tp: number[];
  added: string;
  quant: QuantInfo;
  techniques?: TechniqueId[];
  notes?: string;
}

export interface ReleaseFile {
  name: string;
  company: string;
  family: string;
  type: ReleaseType;
  base_model: string;
  variants?: Record<string, VariantEntry>;
  cores: CoreEntry[];
}

export type LinkHealthStatus = "ok" | "missing" | "restricted" | "error";

export interface HubRepoMetadata {
  downloads?: number;
  likes?: number;
  lastModified?: string;
  gated?: boolean;
  health: LinkHealthStatus;
  errorCount: number;
  checkedAt: string;
}

export interface NormalizedCore {
  id: string;
  repoKey: string;
  releaseId: string;
  releaseName: string;
  company: string;
  companySlug: string;
  family: string;
  type: ReleaseType;
  baseModel: string;
  variantId: string;
  variantName: string | null;
  variantBaseModel: string | null;
  isDerivative: boolean;
  url: string;
  host: string;
  publisher: string;
  repo: string;
  repoFullName: string;
  explicitRefPath: string | null;
  hardware: HardwareId;
  hardwareDisplay: string;
  architecture: string;
  hardwareAliases: readonly string[];
  build: string | null;
  tp: number[];
  added: string;
  quant: QuantInfo;
  techniques: TechniqueId[];
  notes: string | null;
  searchText: string;
  hub?: HubRepoMetadata;
}

export interface CatalogueData {
  generatedAt: string;
  hubRefreshedAt: string | null;
  cores: NormalizedCore[];
}

export interface ValidationIssue {
  file: string;
  field: string;
  message: string;
}
```

`src/lib/slug.ts`:
```ts
const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSlug(value: string): boolean {
  return SLUG_REGEX.test(value);
}

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
```

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/slug.test.ts && npm run typecheck`
Expected: PASS (3 tests), `tsc --noEmit` exits 0.

- [ ] **Step 5: Commit**

```bash
git add src/lib/vocab.ts src/lib/types.ts src/lib/slug.ts tests/slug.test.ts
git commit -m "feat: add catalogue vocabularies, types, and slug utilities"
```

---

### Task 3: URL Parsing & Duplicate Identity Keys

**Files:**
- Create: `src/lib/url.ts`
- Test: `tests/url.test.ts`

- [ ] **Step 1: Write the failing tests in `tests/url.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  coreIdentityKey,
  coreRepoHardwareKey,
  parseBaseModelUrl,
  parseCoreUrl,
} from "../src/lib/url.js";

describe("parseCoreUrl", () => {
  it("parses bare Hugging Face repository URLs", () => {
    const parsed = parseCoreUrl("https://huggingface.co/kyonjova/DeepSeek-V4.1-Flash-1214-FLARE");
    expect(parsed).toEqual({
      ok: true,
      host: "huggingface",
      hostname: "huggingface.co",
      publisher: "kyonjova",
      repo: "DeepSeek-V4.1-Flash-1214-FLARE",
      repoKey: "huggingface:kyonjova/deepseek-v4.1-flash-1214-flare",
      explicitRefPath: null,
    });
  });

  it("extracts explicit ref paths from /tree/ and /blob/ URLs including slashed branches", () => {
    const blob = parseCoreUrl(
      "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md?foo=1#top",
    );
    expect(blob.ok).toBe(true);
    if (blob.ok) {
      expect(blob.publisher).toBe("local-inference-lab");
      expect(blob.repo).toBe("DeepSeek-V4.1-Flash-1214-FLARE");
      expect(blob.explicitRefPath).toBe("gb10/README.md");
    }

    const tree = parseCoreUrl(
      "https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/releases/gb202",
    );
    expect(tree.ok).toBe(true);
    if (tree.ok) {
      expect(tree.explicitRefPath).toBe("releases/gb202");
    }
  });

  it("rejects non-https, disallowed hosts, and incomplete repo URLs", () => {
    expect(parseCoreUrl("http://huggingface.co/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://modelscope.cn/org/repo").ok).toBe(false);
    expect(parseCoreUrl("https://huggingface.co/only-org").ok).toBe(false);
    expect(parseCoreUrl("not-a-url").ok).toBe(false);
  });
});

describe("identity keys", () => {
  it("normalizes case and distinguishes hardware and build discriminator", () => {
    const a = coreIdentityKey("huggingface", "Eidonix", "My-Repo", "gb10");
    const b = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb10");
    const c = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb202");
    const d = coreIdentityKey("huggingface", "eidonix", "my-repo", "gb10", "tp2-nvfp4");

    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).not.toBe(d);
    expect(coreRepoHardwareKey("huggingface", "Eidonix", "My-Repo", "gb10")).toBe(
      "huggingface:eidonix/my-repo:gb10",
    );
  });
});

describe("parseBaseModelUrl", () => {
  it("accepts valid Hugging Face base model URLs and rejects others", () => {
    expect(parseBaseModelUrl("https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214").ok).toBe(true);
    expect(parseBaseModelUrl("https://example.com/org/model").ok).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/url.test.ts`
Expected: FAIL — cannot resolve `../src/lib/url.js`.

- [ ] **Step 3: Implement `src/lib/url.ts`**

```ts
import { ALLOWED_HOSTS } from "./vocab.js";

export type ParsedCoreUrl =
  | {
      ok: true;
      host: string;
      hostname: string;
      publisher: string;
      repo: string;
      repoKey: string;
      explicitRefPath: string | null;
    }
  | { ok: false; error: string };

export function parseCoreUrl(rawUrl: string): ParsedCoreUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid URL: "${rawUrl}"` };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: `URL must use https: "${rawUrl}"` };
  }

  const hostname = parsed.hostname.toLowerCase();
  const host = ALLOWED_HOSTS[hostname];
  if (!host) {
    return {
      ok: false,
      error: `Host "${hostname}" is not allowed (supported: ${Object.keys(ALLOWED_HOSTS).join(", ")})`,
    };
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  if (segments.length < 2) {
    return { ok: false, error: `URL must include publisher and repository: "${rawUrl}"` };
  }

  const publisher = segments[0]!;
  const repo = segments[1]!;

  let explicitRefPath: string | null = null;
  if (segments.length >= 4 && (segments[2] === "tree" || segments[2] === "blob")) {
    explicitRefPath = segments.slice(3).join("/");
  }

  const repoKey = `${host}:${publisher.toLowerCase()}/${repo.toLowerCase()}`;

  return {
    ok: true,
    host,
    hostname,
    publisher,
    repo,
    repoKey,
    explicitRefPath,
  };
}

export function parseBaseModelUrl(rawUrl: string): ParsedCoreUrl {
  return parseCoreUrl(rawUrl);
}

export function coreRepoHardwareKey(
  host: string,
  publisher: string,
  repo: string,
  hardware: string,
): string {
  return `${host.toLowerCase()}:${publisher.toLowerCase()}/${repo.toLowerCase()}:${hardware.toLowerCase()}`;
}

export function coreIdentityKey(
  host: string,
  publisher: string,
  repo: string,
  hardware: string,
  build?: string,
): string {
  const base = coreRepoHardwareKey(host, publisher, repo, hardware);
  const discriminator = (build ?? "").toLowerCase();
  return `${base}:${discriminator}`;
}
```

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/url.test.ts && npm run typecheck`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/url.ts tests/url.test.ts
git commit -m "feat: add core URL parser and duplicate identity keys"
```

---

### Task 4: Schema & Cross-File Validation Rules

**Files:**
- Create: `src/lib/schema.ts`
- Test: `tests/schema.test.ts`

- [ ] **Step 1: Write the failing tests in `tests/schema.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import { validateCatalogueFiles, validateReleaseFile } from "../src/lib/schema.js";

const validRelease = {
  name: "DeepSeek V4.1 Flash 1214",
  company: "DeepSeek",
  family: "DeepSeek",
  type: "llm",
  base_model: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
  variants: {
    "warmind-duo": { name: "Warmind Duo 1214" },
  },
  cores: [
    {
      url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
      hardware: "gb10",
      tp: [3, 4],
      added: "2026-12-20",
      quant: {
        method: "mxfp4",
        components: [{ scope: "lm_head", method: "bf12" }],
      },
      techniques: ["csf"],
    },
  ],
};

describe("validateReleaseFile", () => {
  it("accepts a valid release file", () => {
    const issues = validateReleaseFile(
      "cores/deepseek/deepseek-v4-1-flash-1214.yml",
      "deepseek",
      "deepseek-v4-1-flash-1214",
      validRelease,
    );
    expect(issues).toEqual([]);
  });

  it("rejects reserved variant id 'base' and unknown variant references", () => {
    const withBase = {
      ...validRelease,
      variants: { base: { name: "Base" } },
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withBase).some((i) =>
        i.message.includes("reserved"),
      ),
    ).toBe(true);

    const withMissingVariant = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, variant: "nonexistent" }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withMissingVariant).some((i) =>
        i.field.includes("variant"),
      ),
    ).toBe(true);
  });

  it("enforces ISO date string and rejects invalid calendar dates or Date objects", () => {
    const withDateObj = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, added: new Date("2026-12-20") }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withDateObj).length).toBeGreaterThan(0);

    const withBadDate = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, added: "2026-02-30" }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", withBadDate).length).toBeGreaterThan(0);
  });

  it("requires quant.details when method is mixed/other or component scope is other", () => {
    const mixedNoDetails = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, quant: { method: "mixed" } }],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", mixedNoDetails).some((i) =>
        i.field.includes("quant.details"),
      ),
    ).toBe(true);

    const otherScopeNoDetails = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          quant: { method: "mxfp4", components: [{ scope: "other", method: "fp16" }] },
        },
      ],
    };
    expect(
      validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", otherScopeNoDetails).some((i) =>
        i.field.includes("quant.details"),
      ),
    ).toBe(true);
  });

  it("rejects duplicate or non-positive TP values and invalid vocab entries", () => {
    const badTp = {
      ...validRelease,
      cores: [{ ...validRelease.cores[0]!, tp: [2, 2] }],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badTp).length).toBeGreaterThan(0);

    const badScope = {
      ...validRelease,
      cores: [
        {
          ...validRelease.cores[0]!,
          quant: { method: "mxfp4", components: [{ scope: "free-text-scope", method: "bf16" }] },
        },
      ],
    };
    expect(validateReleaseFile("cores/deepseek/x.yml", "deepseek", "x", badScope).length).toBeGreaterThan(0);
  });
});

describe("validateCatalogueFiles cross-file invariants", () => {
  it("detects duplicate release IDs across different company folders", () => {
    const issues = validateCatalogueFiles([
      { file: "cores/a/shared-id.yml", companySlug: "a", releaseId: "shared-id", data: validRelease },
      { file: "cores/b/shared-id.yml", companySlug: "b", releaseId: "shared-id", data: validRelease },
    ]);
    expect(issues.some((i) => i.message.includes("Duplicate release id"))).toBe(true);
  });

  it("enforces distinct non-empty build slugs when sharing (host, publisher, repo, hardware)", () => {
    const dupWithoutBuild = {
      ...validRelease,
      cores: [
        validRelease.cores[0]!,
        {
          ...validRelease.cores[0]!,
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/main",
        },
      ],
    };
    const issues = validateCatalogueFiles([
      { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: dupWithoutBuild },
    ]);
    expect(issues.some((i) => i.message.includes("build"))).toBe(true);

    const oneWithBuildOneWithout = {
      ...validRelease,
      cores: [
        validRelease.cores[0]!,
        { ...validRelease.cores[0]!, build: "tp2-trellismx" },
      ],
    };
    const partialIssues = validateCatalogueFiles([
      { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: oneWithBuildOneWithout },
    ]);
    expect(partialIssues.some((i) => i.message.includes("must specify a non-empty `build` slug"))).toBe(true);

    const bothWithDistinctBuilds = {
      ...validRelease,
      cores: [
        { ...validRelease.cores[0]!, build: "tp4-mxfp4" },
        { ...validRelease.cores[0]!, build: "tp2-trellismx", tp: [2], quant: { method: "trellismx", bpw: 2.35 } },
      ],
    };
    expect(
      validateCatalogueFiles([
        { file: "cores/deepseek/ds.yml", companySlug: "deepseek", releaseId: "ds", data: bothWithDistinctBuilds },
      ]),
    ).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/schema.test.ts`
Expected: FAIL — cannot resolve `../src/lib/schema.js`.

- [ ] **Step 3: Implement `src/lib/schema.ts`**

```ts
import { isValidSlug } from "./slug.js";
import type { CoreEntry, ReleaseFile, ValidationIssue } from "./types.js";
import {
  coreIdentityKey,
  coreRepoHardwareKey,
  parseBaseModelUrl,
  parseCoreUrl,
} from "./url.js";
import {
  COMPONENT_SCOPE_IDS,
  HARDWARE_MAP,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
} from "./vocab.js";

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === m! - 1 &&
    date.getUTCDate() === d
  );
}

export function validateReleaseFile(
  file: string,
  companySlug: string,
  releaseId: string,
  raw: unknown,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const push = (field: string, message: string) => issues.push({ file, field, message });

  if (!isValidSlug(companySlug)) {
    push("path", `Company folder "${companySlug}" must be a lowercase hyphenated slug`);
  }
  if (!isValidSlug(releaseId)) {
    push("path", `Release filename "${releaseId}" must be a lowercase hyphenated slug`);
  }

  if (!isRecord(raw)) {
    push("root", "Release file must be a YAML mapping");
    return issues;
  }

  if (!isNonEmptyString(raw.name)) push("name", "`name` must be a non-empty string");
  if (!isNonEmptyString(raw.company)) push("company", "`company` must be a non-empty string");
  if (!isNonEmptyString(raw.family)) push("family", "`family` must be a non-empty string");

  if (typeof raw.type !== "string" || !(RELEASE_TYPES as readonly string[]).includes(raw.type)) {
    push("type", `\`type\` must be one of: ${RELEASE_TYPES.join(", ")}`);
  }

  if (!isNonEmptyString(raw.base_model)) {
    push("base_model", "`base_model` must be a non-empty URL");
  } else {
    const parsedBase = parseBaseModelUrl(raw.base_model);
    if (!parsedBase.ok) push("base_model", parsedBase.error);
  }

  const declaredVariants = new Set<string>();
  if (raw.variants !== undefined) {
    if (!isRecord(raw.variants)) {
      push("variants", "`variants` must be a mapping of variant slug to metadata");
    } else {
      for (const [variantId, variantVal] of Object.entries(raw.variants)) {
        if (variantId === "base") {
          push("variants.base", "`base` is reserved and cannot be redeclared");
          continue;
        }
        if (!isValidSlug(variantId)) {
          push(`variants.${variantId}`, `Variant id "${variantId}" must be a lowercase slug`);
        }
        if (!isRecord(variantVal)) {
          push(`variants.${variantId}`, "Variant entry must be a mapping");
          continue;
        }
        if (!isNonEmptyString(variantVal.name)) {
          push(`variants.${variantId}.name`, "Variant `name` must be a non-empty string");
        }
        if (variantVal.base_model !== undefined) {
          if (!isNonEmptyString(variantVal.base_model)) {
            push(`variants.${variantId}.base_model`, "Variant `base_model` must be a non-empty URL");
          } else {
            const parsedVariantBase = parseBaseModelUrl(variantVal.base_model);
            if (!parsedVariantBase.ok) {
              push(`variants.${variantId}.base_model`, parsedVariantBase.error);
            }
          }
        }
        declaredVariants.add(variantId);
      }
    }
  }

  if (!Array.isArray(raw.cores) || raw.cores.length === 0) {
    push("cores", "`cores` must be a non-empty list");
    return issues;
  }

  raw.cores.forEach((core, idx) => {
    const prefix = `cores[${idx}]`;
    if (!isRecord(core)) {
      push(prefix, "Core entry must be a YAML mapping");
      return;
    }

    if (!isNonEmptyString(core.url)) {
      push(`${prefix}.url`, "`url` must be a non-empty URL");
    } else {
      const parsedUrl = parseCoreUrl(core.url);
      if (!parsedUrl.ok) push(`${prefix}.url`, parsedUrl.error);
    }

    if (typeof core.hardware !== "string" || !(core.hardware in HARDWARE_MAP)) {
      push(
        `${prefix}.hardware`,
        `\`hardware\` must be one of: ${Object.keys(HARDWARE_MAP).join(", ")}`,
      );
    }

    if (core.build !== undefined) {
      if (typeof core.build !== "string" || !isValidSlug(core.build)) {
        push(`${prefix}.build`, "`build` must be a lowercase hyphenated slug");
      }
    }

    if (core.variant !== undefined) {
      if (typeof core.variant !== "string") {
        push(`${prefix}.variant`, "`variant` must be a string");
      } else if (core.variant !== "base" && !declaredVariants.has(core.variant)) {
        push(`${prefix}.variant`, `Unknown variant "${core.variant}" (not declared in \`variants\`)`);
      }
    }

    if (!Array.isArray(core.tp) || core.tp.length === 0) {
      push(`${prefix}.tp`, "`tp` must be a non-empty list of distinct positive integers");
    } else {
      const seenTp = new Set<number>();
      for (const value of core.tp) {
        if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
          push(`${prefix}.tp`, `Invalid TP value "${String(value)}" (must be a positive integer)`);
        } else if (seenTp.has(value)) {
          push(`${prefix}.tp`, `Duplicate TP value ${value}`);
        } else {
          seenTp.add(value);
        }
      }
    }

    if (!isValidIsoDate(core.added)) {
      push(`${prefix}.added`, "`added` must be a valid ISO date string (YYYY-MM-DD)");
    }

    if (!isRecord(core.quant)) {
      push(`${prefix}.quant`, "`quant` must be a mapping");
    } else {
      const method = core.quant.method;
      if (typeof method !== "string" || !(PRECISION_METHODS as readonly string[]).includes(method)) {
        push(
          `${prefix}.quant.method`,
          `\`quant.method\` must be one of: ${PRECISION_METHODS.join(", ")}`,
        );
      }

      if (core.quant.bpw !== undefined) {
        if (typeof core.quant.bpw !== "number" || !Number.isFinite(core.quant.bpw) || core.quant.bpw <= 0) {
          push(`${prefix}.quant.bpw`, "`quant.bpw` must be a positive number");
        }
      }

      let hasOtherScope = false;
      if (core.quant.components !== undefined) {
        if (!Array.isArray(core.quant.components)) {
          push(`${prefix}.quant.components`, "`quant.components` must be a list");
        } else {
          core.quant.components.forEach((comp, cIdx) => {
            const cPrefix = `${prefix}.quant.components[${cIdx}]`;
            if (!isRecord(comp)) {
              push(cPrefix, "Component entry must be a mapping");
              return;
            }
            if (typeof comp.scope !== "string" || !(COMPONENT_SCOPE_IDS as readonly string[]).includes(comp.scope)) {
              push(
                `${cPrefix}.scope`,
                `Component \`scope\` must be one of: ${COMPONENT_SCOPE_IDS.join(", ")}`,
              );
            } else if (comp.scope === "other") {
              hasOtherScope = true;
            }
            if (
              typeof comp.method !== "string" ||
              !(PRECISION_METHODS as readonly string[]).includes(comp.method)
            ) {
              push(
                `${cPrefix}.method`,
                `Component \`method\` must be one of: ${PRECISION_METHODS.join(", ")}`,
              );
            }
            if (comp.bpw !== undefined) {
              if (typeof comp.bpw !== "number" || !Number.isFinite(comp.bpw) || comp.bpw <= 0) {
                push(`${cPrefix}.bpw`, "Component `bpw` must be a positive number");
              }
            }
          });
        }
      }

      if (core.quant.details !== undefined && !isNonEmptyString(core.quant.details)) {
        push(`${prefix}.quant.details`, "`quant.details` must be a non-empty string when present");
      }

      if ((method === "mixed" || method === "other" || hasOtherScope) && !isNonEmptyString(core.quant.details)) {
        push(
          `${prefix}.quant.details`,
          "`quant.details` is required when `quant.method` is `mixed`/`other` or a component uses `scope: other`",
        );
      }
    }

    if (core.techniques !== undefined) {
      if (!Array.isArray(core.techniques)) {
        push(`${prefix}.techniques`, "`techniques` must be a list");
      } else {
        const seenTech = new Set<string>();
        for (const tech of core.techniques) {
          if (typeof tech !== "string" || !(TECHNIQUE_IDS as readonly string[]).includes(tech)) {
            push(
              `${prefix}.techniques`,
              `Unknown technique "${String(tech)}" (allowed: ${TECHNIQUE_IDS.join(", ")})`,
            );
          } else if (seenTech.has(tech)) {
            push(`${prefix}.techniques`, `Duplicate technique "${tech}"`);
          } else {
            seenTech.add(tech);
          }
        }
      }
    }

    if (core.notes !== undefined && !isNonEmptyString(core.notes)) {
      push(`${prefix}.notes`, "`notes` must be a non-empty string when present");
    }
  });

  return issues;
}

export interface RawCatalogueFileInput {
  file: string;
  companySlug: string;
  releaseId: string;
  data: unknown;
}

export function validateCatalogueFiles(files: RawCatalogueFileInput[]): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const seenReleaseIds = new Map<string, string>();

  type IdentityOccurrence = { file: string; idx: number; build?: string };
  const identityMap = new Map<string, IdentityOccurrence>();
  const repoHardwareGroups = new Map<string, IdentityOccurrence[]>();

  for (const entry of files) {
    const fileIssues = validateReleaseFile(entry.file, entry.companySlug, entry.releaseId, entry.data);
    issues.push(...fileIssues);

    const prevFile = seenReleaseIds.get(entry.releaseId);
    if (prevFile) {
      issues.push({
        file: entry.file,
        field: "path",
        message: `Duplicate release id "${entry.releaseId}" (already defined in ${prevFile})`,
      });
    } else {
      seenReleaseIds.set(entry.releaseId, entry.file);
    }

    if (!isRecord(entry.data) || !Array.isArray(entry.data.cores)) continue;
    const cores = entry.data.cores as Partial<CoreEntry>[];

    cores.forEach((core, idx) => {
      if (!core || typeof core.url !== "string" || typeof core.hardware !== "string") return;
      const parsed = parseCoreUrl(core.url);
      if (!parsed.ok) return;

      const build = typeof core.build === "string" ? core.build : undefined;
      const idKey = coreIdentityKey(parsed.host, parsed.publisher, parsed.repo, core.hardware, build);
      const existing = identityMap.get(idKey);
      if (existing) {
        issues.push({
          file: entry.file,
          field: `cores[${idx}]`,
          message: `Duplicate core identity "${idKey}" (already defined in ${existing.file} cores[${existing.idx}]; use distinct \`build\` slugs if this repo publishes multiple builds for ${core.hardware})`,
        });
      } else {
        identityMap.set(idKey, { file: entry.file, idx, build });
      }

      const rhKey = coreRepoHardwareKey(parsed.host, parsed.publisher, parsed.repo, core.hardware);
      const group = repoHardwareGroups.get(rhKey) ?? [];
      group.push({ file: entry.file, idx, build });
      repoHardwareGroups.set(rhKey, group);
    });
  }

  for (const [rhKey, group] of repoHardwareGroups.entries()) {
    if (group.length < 2) continue;
    for (const occ of group) {
      if (!occ.build) {
        issues.push({
          file: occ.file,
          field: `cores[${occ.idx}].build`,
          message: `Multiple entries share "${rhKey}", so every entry in this group must specify a non-empty \`build\` slug`,
        });
      }
    }
  }

  return issues;
}

export function isReleaseFile(data: unknown): data is ReleaseFile {
  return isRecord(data) && Array.isArray(data.cores);
}
```

- [ ] **Step 4: Run tests and typecheck**

Run: `npx vitest run tests/schema.test.ts && npm run typecheck`
Expected: PASS (7 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/schema.ts tests/schema.test.ts
git commit -m "feat: add release schema and cross-file validation rules"
```

---

### Task 5: YAML Loader, Compiler & Valid/Invalid Fixtures

**Files:**
- Create: `src/lib/loader.ts`
- Create: `tests/fixtures/valid/deepseek/deepseek-v4-1-flash-1214.yml`
- Create: `tests/fixtures/invalid/bad-date/testco/bad-date.yml`
- Create: `tests/fixtures/invalid/bad-quant/testco/bad-quant.yml`
- Create: `tests/fixtures/invalid/bad-duplicate/testco/dup.yml`
- Test: `tests/loader.test.ts`

- [ ] **Step 1: Create valid and invalid YAML fixtures**

`tests/fixtures/valid/deepseek/deepseek-v4-1-flash-1214.yml`:
```yaml
name: DeepSeek V4.1 Flash 1214
company: DeepSeek
family: DeepSeek
type: llm
base_model: https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214

variants:
  warmind-duo:
    name: Warmind Duo 1214

cores:
  - url: https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md
    hardware: gb10
    tp: [3, 4]
    added: 2026-12-20
    quant:
      method: mxfp4
      components:
        - scope: lm_head
          method: bf12
    techniques: [csf]
  - url: https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/gb202
    hardware: gb202
    variant: warmind-duo
    tp: [2]
    added: 2026-12-19
    quant:
      method: prq
      bpw: 2.5
      details: PRQ2/NRV1 hybrid
```

`tests/fixtures/invalid/bad-date/testco/bad-date.yml`:
```yaml
name: Bad Date Model
company: TestCo
family: Test
type: llm
base_model: https://huggingface.co/test/model
cores:
  - url: https://huggingface.co/test/model-flare
    hardware: gb10
    tp: [1]
    added: 2026-02-30
    quant:
      method: fp8
```

`tests/fixtures/invalid/bad-quant/testco/bad-quant.yml`:
```yaml
name: Bad Quant Model
company: TestCo
family: Test
type: llm
base_model: https://huggingface.co/test/model
cores:
  - url: https://huggingface.co/test/model-flare
    hardware: gb10
    tp: [1]
    added: 2026-12-20
    quant:
      method: mixed
```

`tests/fixtures/invalid/bad-duplicate/testco/dup.yml`:
```yaml
name: Duplicate Model
company: TestCo
family: Test
type: llm
base_model: https://huggingface.co/test/model
cores:
  - url: https://huggingface.co/test/model-flare
    hardware: gb10
    tp: [1]
    added: 2026-12-20
    quant:
      method: fp8
  - url: https://huggingface.co/test/model-flare/tree/main
    hardware: gb10
    tp: [2]
    added: 2026-12-20
    quant:
      method: fp4
```

- [ ] **Step 2: Write the failing test in `tests/loader.test.ts`**

```ts
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadCatalogue } from "../src/lib/loader.js";

const fixturesDir = path.resolve("tests/fixtures");

describe("loadCatalogue", () => {
  it("loads and normalizes valid YAML fixtures without date coercion", () => {
    const result = loadCatalogue(path.join(fixturesDir, "valid"));
    expect(result.issues).toEqual([]);
    expect(result.catalogue.cores).toHaveLength(2);

    const first = result.catalogue.cores[0]!;
    expect(first.added).toBe("2026-12-20");
    expect(first.architecture).toBe("SM121");
    expect(first.hardwareAliases).toContain("DGX Spark");
    expect(first.publisher).toBe("local-inference-lab");
    expect(first.explicitRefPath).toBe("gb10/README.md");
    expect(first.isDerivative).toBe(false);

    const second = result.catalogue.cores[1]!;
    expect(second.isDerivative).toBe(true);
    expect(second.variantName).toBe("Warmind Duo 1214");
    expect(second.architecture).toBe("SM120");
  });

  it("reports validation errors for invalid fixtures", () => {
    const badDate = loadCatalogue(path.join(fixturesDir, "invalid/bad-date")).issues;
    expect(badDate.some((i) => i.field.includes("added"))).toBe(true);

    const badQuant = loadCatalogue(path.join(fixturesDir, "invalid/bad-quant")).issues;
    expect(badQuant.some((i) => i.field.includes("quant.details"))).toBe(true);

    const badDup = loadCatalogue(path.join(fixturesDir, "invalid/bad-duplicate")).issues;
    expect(badDup.some((i) => i.message.includes("Duplicate core identity"))).toBe(true);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx vitest run tests/loader.test.ts`
Expected: FAIL — cannot resolve `../src/lib/loader.js`.

- [ ] **Step 4: Implement `src/lib/loader.ts`**

```ts
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { validateCatalogueFiles, type RawCatalogueFileInput } from "./schema.js";
import type {
  CatalogueData,
  HubRepoMetadata,
  NormalizedCore,
  ReleaseFile,
  ValidationIssue,
} from "./types.js";
import { coreIdentityKey, parseCoreUrl } from "./url.js";
import { HARDWARE_MAP } from "./vocab.js";

function collectYamlFiles(rootDir: string): { absPath: string; relPath: string }[] {
  const results: { absPath: string; relPath: string }[] = [];
  if (!fs.existsSync(rootDir)) return results;

  function walk(dir: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && !entry.name.startsWith(".")) {
        const rel = path.relative(rootDir, full).split(path.sep).join("/");
        results.push({ absPath: full, relPath: rel });
      }
    }
  }

  walk(rootDir);
  return results;
}

export interface LoadCatalogueResult {
  catalogue: CatalogueData;
  issues: ValidationIssue[];
}

export function loadCatalogue(
  coresDir: string,
  hubMetadataMap: Record<string, HubRepoMetadata> = {},
  hubRefreshedAt: string | null = null,
): LoadCatalogueResult {
  const files = collectYamlFiles(coresDir);
  const parseIssues: ValidationIssue[] = [];
  const inputs: RawCatalogueFileInput[] = [];

  for (const { absPath, relPath } of files) {
    const parts = relPath.split("/");
    if (parts.length !== 2 || !parts[1]!.endsWith(".yml")) {
      parseIssues.push({
        file: relPath,
        field: "path",
        message: `Expected path format "{company}/{release}.yml", got "${relPath}"`,
      });
      continue;
    }

    const companySlug = parts[0]!;
    const releaseId = parts[1]!.slice(0, -4);
    const content = fs.readFileSync(absPath, "utf8");

    try {
      const data = parse(content, { schema: "core", uniqueKeys: true });
      inputs.push({ file: relPath, companySlug, releaseId, data });
    } catch (err) {
      parseIssues.push({
        file: relPath,
        field: "yaml",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const schemaIssues = validateCatalogueFiles(inputs);
  const allIssues = [...parseIssues, ...schemaIssues];

  const cores: NormalizedCore[] = [];
  if (allIssues.length === 0) {
    for (const input of inputs) {
      const release = input.data as ReleaseFile;
      for (const core of release.cores) {
        const parsed = parseCoreUrl(core.url);
        if (!parsed.ok) continue;

        const hw = HARDWARE_MAP[core.hardware];
        const variantId = core.variant ?? "base";
        const variantMeta = variantId === "base" ? undefined : release.variants?.[variantId];
        const sortedTp = [...core.tp].sort((a, b) => a - b);
        const id = coreIdentityKey(
          parsed.host,
          parsed.publisher,
          parsed.repo,
          core.hardware,
          core.build,
        );
        const repoFullName = `${parsed.publisher}/${parsed.repo}`;
        const techniques = core.techniques ?? [];

        const searchParts = [
          release.name,
          variantMeta?.name ?? "",
          release.company,
          release.family,
          parsed.publisher,
          parsed.repo,
          repoFullName,
          hw.id,
          hw.display,
          hw.architecture,
          ...hw.aliases,
          core.quant.method,
          core.quant.details ?? "",
          ...techniques,
          core.notes ?? "",
        ];

        const normalized: NormalizedCore = {
          id,
          repoKey: parsed.repoKey,
          releaseId: input.releaseId,
          releaseName: release.name,
          company: release.company,
          companySlug: input.companySlug,
          family: release.family,
          type: release.type,
          baseModel: release.base_model,
          variantId,
          variantName: variantMeta?.name ?? null,
          variantBaseModel: variantMeta?.base_model ?? null,
          isDerivative: variantId !== "base",
          url: core.url,
          host: parsed.host,
          publisher: parsed.publisher,
          repo: parsed.repo,
          repoFullName,
          explicitRefPath: parsed.explicitRefPath,
          hardware: core.hardware,
          hardwareDisplay: hw.display,
          architecture: hw.architecture,
          hardwareAliases: hw.aliases,
          build: core.build ?? null,
          tp: sortedTp,
          added: core.added,
          quant: core.quant,
          techniques,
          notes: core.notes ?? null,
          searchText: searchParts.join(" ").toLowerCase(),
        };

        const hub = hubMetadataMap[parsed.repoKey];
        if (hub) normalized.hub = hub;

        cores.push(normalized);
      }
    }
  }

  return {
    catalogue: {
      generatedAt: new Date().toISOString(),
      hubRefreshedAt,
      cores,
    },
    issues: allIssues,
  };
}
```

- [ ] **Step 5: Run tests and typecheck**

Run: `npx vitest run tests/loader.test.ts && npm run typecheck`
Expected: PASS (2 tests).

- [ ] **Step 6: Commit**

```bash
git add src/lib/loader.ts tests/loader.test.ts tests/fixtures/
git commit -m "feat: add YAML 1.2 catalogue loader, normalizer, and fixtures"
```

---

### Task 6: Disjunctive Filter, Tokenized Search & Sort Engine

**Files:**
- Create: `src/lib/filter.ts`
- Test: `tests/filter.test.ts`

- [ ] **Step 1: Write the failing tests in `tests/filter.test.ts`**

```ts
import { describe, expect, it } from "vitest";
import {
  computeFacetCounts,
  DEFAULT_FILTER_STATE,
  filterCores,
  sortCores,
  type FilterState,
} from "../src/lib/filter.js";
import type { NormalizedCore } from "../src/lib/types.js";

function makeCore(overrides: Partial<NormalizedCore>): NormalizedCore {
  return {
    id: "huggingface:pub/repo:gb10:",
    repoKey: "huggingface:pub/repo",
    releaseId: "deepseek-v4-1-flash-1214",
    releaseName: "DeepSeek V4.1 Flash 1214",
    company: "DeepSeek",
    companySlug: "deepseek",
    family: "DeepSeek",
    type: "llm",
    baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
    variantId: "base",
    variantName: null,
    variantBaseModel: null,
    isDerivative: false,
    url: "https://huggingface.co/pub/repo",
    host: "huggingface",
    publisher: "pub",
    repo: "repo",
    repoFullName: "pub/repo",
    explicitRefPath: null,
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: null,
    tp: [2],
    added: "2026-12-20",
    quant: { method: "mxfp4" },
    techniques: [],
    notes: null,
    searchText: "deepseek v4.1 flash 1214 deepseek pub repo gb10 sm121 dgx spark mxfp4",
    ...overrides,
  };
}

const sampleCores: NormalizedCore[] = [
  makeCore({
    id: "1",
    hardware: "gb10",
    tp: [3, 4],
    added: "2026-12-20",
    quant: { method: "mxfp4" },
    techniques: ["csf"],
    hub: { downloads: 500, likes: 20, lastModified: "2026-12-19T00:00:00Z", health: "ok", errorCount: 0, checkedAt: "2026-12-20T00:00:00Z" },
  }),
  makeCore({
    id: "2",
    hardware: "gb202",
    hardwareDisplay: "GB202",
    architecture: "SM120",
    hardwareAliases: ["RTX 5090"],
    tp: [2],
    added: "2026-12-20",
    quant: { method: "trellismx", bpw: 2.35 },
    techniques: ["qad", "csf"],
    searchText: "deepseek v4.1 flash 1214 trellismx rtx 5090 gb202 sm120 qad csf",
    hub: { downloads: 1200, likes: 50, lastModified: "2026-12-20T00:00:00Z", health: "ok", errorCount: 0, checkedAt: "2026-12-20T00:00:00Z" },
  }),
  makeCore({
    id: "3",
    releaseId: "qwen-image-2-1",
    releaseName: "Qwen Image 2.1",
    company: "Qwen",
    companySlug: "qwen",
    family: "Qwen Image",
    type: "diffusion",
    variantId: "turbo",
    variantName: "Qwen Image 2.1 Turbo",
    isDerivative: true,
    hardware: "gb10",
    tp: [1],
    added: "2026-12-18",
    quant: { method: "fp8" },
    searchText: "qwen image 2.1 turbo qwen gb10 sm121 dgx spark fp8",
  }),
];

describe("filterCores and computeFacetCounts", () => {
  it("combines OR within a dimension and AND across dimensions", () => {
    const state: FilterState = {
      ...DEFAULT_FILTER_STATE,
      hardware: ["gb10", "gb202"],
      techniques: ["qad"],
    };
    expect(filterCores(sampleCores, state).map((c) => c.id)).toEqual(["2"]);
  });

  it("computes disjunctive facet counts so sibling hardware options stay visible", () => {
    const state: FilterState = { ...DEFAULT_FILTER_STATE, hardware: ["gb10"] };
    const counts = computeFacetCounts(sampleCores, state);
    expect(counts.hardware.gb10).toBe(2);
    expect(counts.hardware.gb202).toBe(1);
    expect(counts.type.llm).toBe(1);
    expect(counts.type.diffusion).toBe(1);
  });

  it("supports tokenized AND search across hardware aliases and quant methods", () => {
    const state: FilterState = { ...DEFAULT_FILTER_STATE, query: "5090 trellismx" };
    expect(filterCores(sampleCores, state).map((c) => c.id)).toEqual(["2"]);
  });

  it("filters BPW range and honors includeUnlistedBpw", () => {
    const rangeOnly: FilterState = {
      ...DEFAULT_FILTER_STATE,
      bpwMin: 2.0,
      bpwMax: 3.0,
      includeUnlistedBpw: false,
    };
    expect(filterCores(sampleCores, rangeOnly).map((c) => c.id)).toEqual(["2"]);

    const rangePlusUnlisted: FilterState = {
      ...rangeOnly,
      includeUnlistedBpw: true,
    };
    expect(filterCores(sampleCores, rangePlusUnlisted).map((c) => c.id)).toEqual(["1", "2", "3"]);
  });
});

describe("sortCores", () => {
  it("sorts newly added with downloads tie-breaker and puts missing Hub metadata last", () => {
    expect(sortCores(sampleCores, "newest").map((c) => c.id)).toEqual(["2", "1", "3"]);
    expect(sortCores(sampleCores, "downloads").map((c) => c.id)).toEqual(["2", "1", "3"]);
    expect(sortCores(sampleCores, "name").map((c) => c.id)).toEqual(["1", "2", "3"]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/filter.test.ts`
Expected: FAIL — cannot resolve `../src/lib/filter.js`.

- [ ] **Step 3: Implement `src/lib/filter.ts`**

```ts
import type { NormalizedCore } from "./types.js";
import type { HardwareId, PrecisionMethod, ReleaseType, TechniqueId } from "./vocab.js";

export type LineageFilter = "base" | "derivative";
export type SortMode = "newest" | "updated" | "downloads" | "likes" | "name";

export interface FilterState {
  query: string;
  type: ReleaseType | "all";
  hardware: HardwareId[];
  architecture: string[];
  tp: number[];
  company: string[];
  family: string[];
  release: string[];
  publisher: string[];
  quant: PrecisionMethod[];
  techniques: TechniqueId[];
  bpwMin: number | null;
  bpwMax: number | null;
  includeUnlistedBpw: boolean;
  lineage: LineageFilter[];
  variant: string[];
  host: string[];
}

export const DEFAULT_FILTER_STATE: FilterState = {
  query: "",
  type: "all",
  hardware: [],
  architecture: [],
  tp: [],
  company: [],
  family: [],
  release: [],
  publisher: [],
  quant: [],
  techniques: [],
  bpwMin: null,
  bpwMax: null,
  includeUnlistedBpw: true,
  lineage: [],
  variant: [],
  host: [],
};

type DimensionKey =
  | "query"
  | "type"
  | "hardware"
  | "architecture"
  | "tp"
  | "company"
  | "family"
  | "release"
  | "publisher"
  | "quant"
  | "techniques"
  | "bpw"
  | "lineage"
  | "variant"
  | "host";

function matchesFilter(core: NormalizedCore, state: FilterState, exclude?: DimensionKey): boolean {
  if (exclude !== "query" && state.query.trim().length > 0) {
    const tokens = state.query.trim().toLowerCase().split(/\s+/);
    for (const token of tokens) {
      if (!core.searchText.includes(token)) return false;
    }
  }

  if (exclude !== "type" && state.type !== "all" && core.type !== state.type) {
    return false;
  }

  if (exclude !== "hardware" && state.hardware.length > 0 && !state.hardware.includes(core.hardware)) {
    return false;
  }

  if (
    exclude !== "architecture" &&
    state.architecture.length > 0 &&
    !state.architecture.includes(core.architecture)
  ) {
    return false;
  }

  if (exclude !== "tp" && state.tp.length > 0 && !core.tp.some((t) => state.tp.includes(t))) {
    return false;
  }

  if (exclude !== "company" && state.company.length > 0 && !state.company.includes(core.company)) {
    return false;
  }

  if (exclude !== "family" && state.family.length > 0 && !state.family.includes(core.family)) {
    return false;
  }

  if (exclude !== "release" && state.release.length > 0 && !state.release.includes(core.releaseId)) {
    return false;
  }

  if (
    exclude !== "publisher" &&
    state.publisher.length > 0 &&
    !state.publisher.includes(core.publisher)
  ) {
    return false;
  }

  if (exclude !== "quant" && state.quant.length > 0 && !state.quant.includes(core.quant.method)) {
    return false;
  }

  if (
    exclude !== "techniques" &&
    state.techniques.length > 0 &&
    !core.techniques.some((t) => state.techniques.includes(t))
  ) {
    return false;
  }

  if (exclude !== "bpw" && (state.bpwMin !== null || state.bpwMax !== null)) {
    const bpw = core.quant.bpw;
    if (bpw === undefined) {
      if (!state.includeUnlistedBpw) return false;
    } else {
      if (state.bpwMin !== null && bpw < state.bpwMin) return false;
      if (state.bpwMax !== null && bpw > state.bpwMax) return false;
    }
  }

  if (exclude !== "lineage" && state.lineage.length > 0) {
    const kind: LineageFilter = core.isDerivative ? "derivative" : "base";
    if (!state.lineage.includes(kind)) return false;
  }

  if (exclude !== "variant" && state.variant.length > 0 && !state.variant.includes(core.variantId)) {
    return false;
  }

  if (exclude !== "host" && state.host.length > 0 && !state.host.includes(core.host)) {
    return false;
  }

  return true;
}

export function filterCores(cores: readonly NormalizedCore[], state: FilterState): NormalizedCore[] {
  return cores.filter((core) => matchesFilter(core, state));
}

export interface FacetCounts {
  type: Record<ReleaseType, number>;
  hardware: Record<string, number>;
  architecture: Record<string, number>;
  tp: Record<number, number>;
  company: Record<string, number>;
  family: Record<string, number>;
  release: Record<string, number>;
  publisher: Record<string, number>;
  quant: Record<string, number>;
  techniques: Record<string, number>;
  lineage: Record<LineageFilter, number>;
  variant: Record<string, number>;
  host: Record<string, number>;
}

function inc(map: Record<string, number>, key: string) {
  map[key] = (map[key] ?? 0) + 1;
}

export function computeFacetCounts(
  cores: readonly NormalizedCore[],
  state: FilterState,
): FacetCounts {
  const counts: FacetCounts = {
    type: { llm: 0, diffusion: 0 },
    hardware: {},
    architecture: {},
    tp: {},
    company: {},
    family: {},
    release: {},
    publisher: {},
    quant: {},
    techniques: {},
    lineage: { base: 0, derivative: 0 },
    variant: {},
    host: {},
  };

  for (const core of cores) {
    if (matchesFilter(core, state, "type")) counts.type[core.type] += 1;
    if (matchesFilter(core, state, "hardware")) inc(counts.hardware, core.hardware);
    if (matchesFilter(core, state, "architecture")) inc(counts.architecture, core.architecture);
    if (matchesFilter(core, state, "tp")) {
      for (const t of core.tp) counts.tp[t] = (counts.tp[t] ?? 0) + 1;
    }
    if (matchesFilter(core, state, "company")) inc(counts.company, core.company);
    if (matchesFilter(core, state, "family")) inc(counts.family, core.family);
    if (matchesFilter(core, state, "release")) inc(counts.release, core.releaseId);
    if (matchesFilter(core, state, "publisher")) inc(counts.publisher, core.publisher);
    if (matchesFilter(core, state, "quant")) inc(counts.quant, core.quant.method);
    if (matchesFilter(core, state, "techniques")) {
      for (const tech of core.techniques) inc(counts.techniques, tech);
    }
    if (matchesFilter(core, state, "lineage")) {
      counts.lineage[core.isDerivative ? "derivative" : "base"] += 1;
    }
    if (matchesFilter(core, state, "variant")) inc(counts.variant, core.variantId);
    if (matchesFilter(core, state, "host")) inc(counts.host, core.host);
  }

  return counts;
}

function compareNullableDesc(a: number | undefined, b: number | undefined): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  return b - a;
}

function compareNameAsc(a: NormalizedCore, b: NormalizedCore): number {
  return (
    a.releaseName.localeCompare(b.releaseName) ||
    (a.variantName ?? "").localeCompare(b.variantName ?? "") ||
    a.publisher.localeCompare(b.publisher) ||
    a.repo.localeCompare(b.repo)
  );
}

export function sortCores(cores: readonly NormalizedCore[], mode: SortMode): NormalizedCore[] {
  return [...cores].sort((a, b) => {
    switch (mode) {
      case "newest":
        return (
          b.added.localeCompare(a.added) ||
          compareNullableDesc(a.hub?.downloads, b.hub?.downloads) ||
          compareNameAsc(a, b)
        );
      case "updated": {
        const ta = a.hub?.lastModified ? Date.parse(a.hub.lastModified) : undefined;
        const tb = b.hub?.lastModified ? Date.parse(b.hub.lastModified) : undefined;
        return compareNullableDesc(ta, tb) || compareNameAsc(a, b);
      }
      case "downloads":
        return compareNullableDesc(a.hub?.downloads, b.hub?.downloads) || compareNameAsc(a, b);
      case "likes":
        return compareNullableDesc(a.hub?.likes, b.hub?.likes) || compareNameAsc(a, b);
      case "name":
        return compareNameAsc(a, b);
    }
  });
}
```

- [ ] **Step 4: Run full test suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add src/lib/filter.ts tests/filter.test.ts
git commit -m "feat: add disjunctive filter, tokenized search, and sort engine"
```

---

### Task 7: CLI Validation & Data Build Scripts + PR CI Workflow

**Files:**
- Create: `scripts/validate.ts`
- Create: `scripts/build-data.ts`
- Create: `.github/workflows/ci.yml`

- [ ] **Step 1: Write `scripts/validate.ts` and `scripts/build-data.ts`**

`scripts/validate.ts`:
```ts
import path from "node:path";
import { loadCatalogue } from "../src/lib/loader.js";

const coresDir = path.resolve(process.argv[2] ?? "cores");
const { catalogue, issues } = loadCatalogue(coresDir);

if (issues.length > 0) {
  console.error(`Validation failed with ${issues.length} error(s):`);
  for (const issue of issues) {
    console.error(`  - ${issue.file} [${issue.field}]: ${issue.message}`);
  }
  process.exit(1);
}

console.log(`Validated ${catalogue.cores.length} core(s) in ${coresDir} with 0 errors.`);
```

`scripts/build-data.ts`:
```ts
import fs from "node:fs";
import path from "node:path";
import { loadCatalogue } from "../src/lib/loader.js";
import type { HubRepoMetadata } from "../src/lib/types.js";

const coresDir = path.resolve("cores");
const outDir = path.resolve("dist");
const hubFile = path.join(outDir, "hub-metadata.json");

let hubMap: Record<string, HubRepoMetadata> = {};
let hubRefreshedAt: string | null = null;

if (fs.existsSync(hubFile)) {
  const parsed = JSON.parse(fs.readFileSync(hubFile, "utf8")) as {
    refreshedAt?: string;
    repos?: Record<string, HubRepoMetadata>;
  };
  hubMap = parsed.repos ?? {};
  hubRefreshedAt = parsed.refreshedAt ?? null;
}

const { catalogue, issues } = loadCatalogue(coresDir, hubMap, hubRefreshedAt);
if (issues.length > 0) {
  for (const issue of issues) {
    console.error(`${issue.file} [${issue.field}]: ${issue.message}`);
  }
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "catalogue.json"), `${JSON.stringify(catalogue, null, 2)}\n`);
console.log(`Wrote dist/catalogue.json with ${catalogue.cores.length} core(s).`);
```

- [ ] **Step 2: Write `.github/workflows/ci.yml`**

```yaml
name: Validate Catalogue

on:
  pull_request:
  push:
    branches: [main]

permissions:
  contents: read

jobs:
  validate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2
      - uses: actions/setup-node@39370e3970a6d050c480ffad7ff0ed4d3fdee5af # v4.1.0
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm test
      - run: npm run validate
```

- [ ] **Step 3: Test CLI scripts against fixtures**

Run: `npx tsx scripts/validate.ts tests/fixtures/valid && ! npx tsx scripts/validate.ts tests/fixtures/invalid/bad-quant`
Expected: Valid fixtures exit 0 (`Validated 2 core(s)...`); invalid fixtures exit non-zero with readable error.

- [ ] **Step 4: Commit**

```bash
git add scripts/validate.ts scripts/build-data.ts .github/workflows/ci.yml
git commit -m "feat: add CLI validation/build scripts and PR CI workflow"
```

---

### Task 8: Seed Recipe Autocomplete & Migrate All 35 Existing Cores

**Files:**
- Create: `data/recipe-suggestions.json`
- Create: `cores/deepseek/deepseek-v4-1-flash-1214.yml`
- Create: `cores/deepseek/deepseek-v4-1-flash-1017.yml`
- Create: `cores/google/gemma-4-31b-it.yml`
- Create: `cores/minimax/minimax-m3-1-flash.yml`
- Create: `cores/mistral/nemochonk-flash-422b-a24b-preview.yml`
- Create: `cores/mistral/nemochonk-nano-95b-a7b-preview.yml`
- Create: `cores/qwen/qwen4-35b-a3b.yml`
- Create: `cores/qwen/qwen3-8-flash-next.yml`
- Create: `cores/qwen/qwen-image-2-1.yml`
- Create: `cores/thinkingmachines/inkling-2-small.yml`
- Create: `cores/thinkingmachines/inkling-2-mini.yml`
- Create: `cores/tongyi/z-image-turbo.yml`
- Create: `cores/zai/glm-5-3-flash.yml`

- [ ] **Step 1: Backfill `added` dates from git history**

Run a quick check over `git log -p --reverse -- README.md` to record the exact ISO date (`YYYY-MM-DD`) each of the 35 core URLs first appeared in git history.

- [ ] **Step 2: Audit each core's Hugging Face model card and branches**

For each of the 35 linked Hugging Face repos:
- Verify `base_model` lineage and variant placement.
- Verify `hardware` target (`gb10`, and audit for additional verified `gb202` / `gb300` builds—paying special attention to Warmind 1017 `gb10` vs `gb202` and `rickybrent/NemoChonk-Flash-422B-A24B-Preview-HYPERFLARE-TP4-gb10`).
- Verify `tp`, `quant.method` (`unknown` if card is silent), `quant.bpw`, `quant.components`, and `techniques` (`qad`, `csf`).

- [ ] **Step 3: Populate `data/recipe-suggestions.json` from `hyperflare-recipes` & `hyperflare-diffusion-recipes`**

Check the supported model recipes in `local-inference-lab/hyperflare-recipes` and `local-inference-lab/hyperflare-diffusion-recipes` and write a structured JSON array of `{ company, family, name, type, base_model? }` entries to `data/recipe-suggestions.json` for the Phase 4 submission form autocomplete.

- [ ] **Step 4: Write all 13 release YAML files under `cores/{company}/{release}.yml`**

Create each file following the verified audit data and schema in `CONTRIBUTING.md`.

- [ ] **Step 5: Run full validation and build verification**

Run: `npm run validate && npm run build:data && npm test && npm run typecheck`
Expected:
- `Validated N core(s) in .../cores with 0 errors.` (`N >= 35`)
- `Wrote dist/catalogue.json with N core(s).`
- All Vitest tests pass and `tsc --noEmit` exits 0.

- [ ] **Step 6: Commit**

```bash
git add cores/ data/recipe-suggestions.json
git commit -m "feat: migrate existing cores to YAML and seed recipe suggestions"
```
