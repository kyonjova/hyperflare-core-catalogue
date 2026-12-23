import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { validateReleaseFile } from "../src/lib/schema.js";
import {
  ISSUE_URL_SOFT_LIMIT,
  MAX_CORES_PER_SUBMISSION,
  MAX_QUANT_COMPONENTS,
  MAX_SUBMISSION_BODY_BYTES,
  MAX_SUBMISSION_PAYLOAD_BYTES,
  MAX_TECHNIQUES,
  MAX_TP_ENTRIES,
  SUBMISSION_END_MARKER,
  SUBMISSION_START_MARKER,
  applyMetricsUpdateToYaml,
  applySubmissionToYaml,
  buildIssuePayloadBlock,
  buildPrefilledIssueUrl,
  escapeMarkdownInline,
  extractAnySubmissionPayloadFromIssueBody,
  extractSubmissionPayloadFromIssueBody,
  resolveTargetReleasePath,
  validateMetricsUpdatePayload,
  validateSubmissionPayload,
  type MetricsUpdateSubmissionPayload,
  type SubmissionCoreInput,
  type SubmissionPayload,
} from "../src/lib/submission.js";
import type { NormalizedCore, NormalizedRelease } from "../src/lib/types.js";

const existingReleases: NormalizedRelease[] = [
  {
    releaseId: "deepseek-v4-1-flash-1214",
    name: "DeepSeek V4.1 Flash 1214",
    company: "DeepSeek",
    companySlug: "deepseek",
    family: "DeepSeek",
    type: "llm",
    baseModel: "https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
    variants: {
      "warmind-duo": { name: "Warmind Duo 1214" },
    },
    filePath: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
    coreCount: 2,
  },
  {
    releaseId: "gemma-4-12b-it",
    name: "Gemma 4 12B IT",
    company: "Google",
    companySlug: "google",
    family: "Gemma",
    type: "llm",
    baseModel: "https://huggingface.co/google/gemma-4-12B-it",
    variants: {},
    filePath: "cores/google/gemma-4-12b-it.yml",
    coreCount: 0,
  },
];

const existingCores: NormalizedCore[] = [
  {
    id: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare:gb10:",
    repoKey: "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare",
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
    url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10",
    host: "huggingface",
    publisher: "local-inference-lab",
    repo: "DeepSeek-V4.1-Flash-1214-FLARE",
    repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
    explicitRefPath: "gb10",
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: null,
    tp: [3, 4],
    added: "2026-12-17",
    quant: { method: "mxfp4" },
    techniques: ["csf"],
    notes: null,
    searchText: "deepseek v4.1 flash 1214 gb10",
  },
  {
    id: "huggingface:community/multi-build-repo:gb10:tp4-mxfp4",
    repoKey: "huggingface:community/multi-build-repo",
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
    url: "https://huggingface.co/community/multi-build-repo/tree/tp4",
    host: "huggingface",
    publisher: "community",
    repo: "multi-build-repo",
    repoFullName: "community/multi-build-repo",
    explicitRefPath: "tp4",
    hardware: "gb10",
    hardwareDisplay: "GB10",
    architecture: "SM121",
    hardwareAliases: ["DGX Spark", "Spark"],
    build: "tp4-mxfp4",
    tp: [4],
    added: "2026-12-18",
    quant: { method: "mxfp4" },
    techniques: [],
    notes: null,
    searchText: "community multi-build-repo gb10",
  },
];

function makeCore(overrides: Partial<SubmissionCoreInput> = {}): SubmissionCoreInput {
  return {
    url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/gb10",
    hardware: "gb10",
    tp: [1],
    quant: {
      method: "nvfp4",
    },
    ...overrides,
  };
}

describe("resolveTargetReleasePath", () => {
  it("resolves an existing release path from existingReleases", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    expect(resolveTargetReleasePath(payload, existingReleases)).toEqual({
      companySlug: "google",
      releaseId: "gemma-4-12b-it",
      filePath: "cores/google/gemma-4-12b-it.yml",
    });
  });

  it("returns null when existing releaseId is unknown", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "does-not-exist" },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    expect(resolveTargetReleasePath(payload, existingReleases)).toBeNull();
  });

  it("reuses existing companySlug case-insensitively for a new release", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "DeepSeek V5 Preview",
        company: "deepseek",
        family: "DeepSeek",
        type: "llm",
        base_model: "https://huggingface.co/deepseek-ai/DeepSeek-V5-Preview",
      },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    expect(resolveTargetReleasePath(payload, existingReleases)).toEqual({
      companySlug: "deepseek",
      releaseId: "deepseek-v5-preview",
      filePath: "cores/deepseek/deepseek-v5-preview.yml",
    });
  });

  it("slugifies brand-new company and release names", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Flux 2.1 Dev",
        company: "Black Forest Labs",
        family: "Flux",
        type: "diffusion",
        base_model: "https://huggingface.co/black-forest-labs/FLUX.2.1-dev",
      },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    expect(resolveTargetReleasePath(payload, existingReleases)).toEqual({
      companySlug: "black-forest-labs",
      releaseId: "flux-2-1-dev",
      filePath: "cores/black-forest-labs/flux-2-1-dev.yml",
    });
  });

  it("returns null when new release company or name cannot be slugified", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "!!!",
        company: "Valid Co",
        family: "Valid",
        type: "llm",
        base_model: "https://huggingface.co/valid/model",
      },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    expect(resolveTargetReleasePath(payload, existingReleases)).toBeNull();
  });
});

describe("validateSubmissionPayload", () => {
  const addedDate = "2026-12-21";

  it("accepts a valid multi-hardware submission to an existing release", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [1],
          quant: {
            method: "nvfp4",
            components: [{ scope: "vision_tower", method: "bf16" }],
          },
          techniques: ["qad"],
          notes: "GB10 TP1 core.",
        }),
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/gb202",
          hardware: "gb202",
          tp: [1, 2],
          quant: { method: "nvfp4" },
        }),
      ],
    };
    expect(validateSubmissionPayload(payload, existingReleases, existingCores, addedDate)).toEqual([]);
  });

  it("accepts a valid submission with a new variant on an existing release", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: {
        mode: "new",
        id: "artemis-12b",
        name: "Artemis 12B v1",
        base_model: "https://huggingface.co/TheDrummer/Artemis-12B-v1",
      },
      cores: [makeCore()],
    };
    expect(validateSubmissionPayload(payload, existingReleases, existingCores, addedDate)).toEqual([]);
  });

  it("accepts a valid submission targeting an existing variant", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "existing", variantId: "warmind-duo" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Warmind-Duo-FLARE",
          hardware: "gb202",
          tp: [2],
          quant: { method: "mxfp4" },
        }),
      ],
    };
    expect(validateSubmissionPayload(payload, existingReleases, existingCores, addedDate)).toEqual([]);
  });

  it("accepts a valid submission for a brand-new release", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Flux 2.1 Dev",
        company: "Black Forest Labs",
        family: "Flux",
        type: "diffusion",
        base_model: "https://huggingface.co/black-forest-labs/FLUX.2.1-dev",
      },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/FLUX.2.1-dev-FLARE",
          hardware: "gb202",
          tp: [1],
          quant: {
            method: "fp8",
            components: [
              { scope: "text_encoder", method: "bf16" },
              { scope: "vae", method: "fp32" },
            ],
          },
        }),
      ],
    };
    expect(validateSubmissionPayload(payload, existingReleases, existingCores, addedDate)).toEqual([]);
  });

  it("rejects unknown existing release and colliding new release", () => {
    const missingRelease: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "no-such-release" },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    const missingIssues = validateSubmissionPayload(
      missingRelease,
      existingReleases,
      existingCores,
      addedDate,
    );
    expect(missingIssues.some((i) => i.field === "release.releaseId")).toBe(true);

    const collidingNew: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Gemma 4 12B IT",
        company: "Other Org",
        family: "Gemma",
        type: "llm",
        base_model: "https://huggingface.co/other/gemma-4-12b-it",
      },
      variant: { mode: "base" },
      cores: [makeCore()],
    };
    const collidingIssues = validateSubmissionPayload(
      collidingNew,
      existingReleases,
      existingCores,
      addedDate,
    );
    expect(collidingIssues.some((i) => i.message.toLowerCase().includes("already exists"))).toBe(true);
  });

  it("validates variant rules (existing variant on new release, unknown variant, prototype keys, duplicate new variant, reserved base)", () => {
    const existingVarOnNew: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Brand New Model",
        company: "Acme",
        family: "Acme",
        type: "llm",
        base_model: "https://huggingface.co/acme/brand-new",
      },
      variant: { mode: "existing", variantId: "warmind-duo" },
      cores: [makeCore()],
    };
    expect(
      validateSubmissionPayload(existingVarOnNew, existingReleases, existingCores, addedDate).some((i) =>
        i.field.startsWith("variant"),
      ),
    ).toBe(true);

    const protoVar: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "existing", variantId: "toString" },
      cores: [makeCore()],
    };
    expect(
      validateSubmissionPayload(protoVar, existingReleases, existingCores, addedDate).some((i) =>
        i.field.startsWith("variant"),
      ),
    ).toBe(true);

    const dupNewVar: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "new", id: "warmind-duo", name: "Duplicate Warmind" },
      cores: [makeCore()],
    };
    expect(
      validateSubmissionPayload(dupNewVar, existingReleases, existingCores, addedDate).some((i) =>
        i.message.toLowerCase().includes("already exists"),
      ),
    ).toBe(true);

    const reservedBase: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "new", id: "base", name: "Base" },
      cores: [makeCore()],
    };
    expect(
      validateSubmissionPayload(reservedBase, existingReleases, existingCores, addedDate).some((i) =>
        i.message.toLowerCase().includes("reserved"),
      ),
    ).toBe(true);
  });

  it("rejects empty cores list, oversized cores list, and invalid schema fields", () => {
    const emptyCores: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [],
    };
    expect(
      validateSubmissionPayload(emptyCores, existingReleases, existingCores, addedDate).some(
        (i) => i.field === "cores",
      ),
    ).toBe(true);

    const tooManyCores: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: Array.from({ length: MAX_CORES_PER_SUBMISSION + 1 }, (_, i) =>
        makeCore({ url: `https://huggingface.co/alice/repo-${i}` }),
      ),
    };
    expect(
      validateSubmissionPayload(tooManyCores, existingReleases, existingCores, addedDate).some(
        (i) => i.field === "cores" && i.message.includes(String(MAX_CORES_PER_SUBMISSION)),
      ),
    ).toBe(true);

    const mixedNoDetails: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [makeCore({ quant: { method: "mixed" } })],
    };
    expect(
      validateSubmissionPayload(mixedNoDetails, existingReleases, existingCores, addedDate).some((i) =>
        i.field.includes("quant.details"),
      ),
    ).toBe(true);

    const badDate = validateSubmissionPayload(
      {
        schemaVersion: 1,
        release: { mode: "existing", releaseId: "gemma-4-12b-it" },
        variant: { mode: "base" },
        cores: [makeCore()],
      },
      existingReleases,
      existingCores,
      "2026-02-30",
    );
    expect(badDate.some((i) => i.field.includes("added"))).toBe(true);
  });

  it("enforces MAX_TP_ENTRIES, MAX_SUBMISSION_PAYLOAD_BYTES, and MAX_SUBMISSION_BODY_BYTES in validateSubmissionPayload", () => {
    const tooManyTp: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          tp: Array.from({ length: MAX_TP_ENTRIES + 1 }, (_, i) => i + 1),
        }),
      ],
    };
    expect(
      validateSubmissionPayload(tooManyTp, existingReleases, existingCores, addedDate).some(
        (i) => i.field === "cores[0].tp" && i.message.includes(String(MAX_TP_ENTRIES)),
      ),
    ).toBe(true);

    const oversizedPayload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          notes: "a".repeat(MAX_SUBMISSION_PAYLOAD_BYTES + 1024),
        }),
      ],
    };
    const payloadIssues = validateSubmissionPayload(
      oversizedPayload,
      existingReleases,
      existingCores,
      addedDate,
    );
    expect(payloadIssues.some((i) => i.field === "payload")).toBe(true);

    const oversizedBody: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          notes: "b".repeat(MAX_SUBMISSION_BODY_BYTES + 1024),
        }),
      ],
    };
    const bodyIssues = validateSubmissionPayload(
      oversizedBody,
      existingReleases,
      existingCores,
      addedDate,
    );
    expect(bodyIssues.some((i) => i.field === "payload")).toBe(true);
    expect(bodyIssues.some((i) => i.field === "body")).toBe(true);
  });

  it("emits variant.name and variant.base_model field keys when a new variant has a valid id but invalid name or base_model", () => {
    const invalidNewVariant: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: {
        mode: "new",
        id: "artemis-v2",
        name: "   ",
        base_model: "https://example.com/not-hf/model",
      },
      cores: [makeCore()],
    };
    const issues = validateSubmissionPayload(
      invalidNewVariant,
      existingReleases,
      existingCores,
      addedDate,
    );
    expect(issues.some((i) => i.field === "variant.name")).toBe(true);
    expect(issues.some((i) => i.field === "variant.base_model")).toBe(true);
    expect(issues.some((i) => i.field === "variants.artemis-v2.name")).toBe(false);
    expect(issues.some((i) => i.field === "variants.artemis-v2.base_model")).toBe(false);
  });

  it("detects duplicates against existing catalogue cores and enforces shared (repo, hardware) build slug rules", () => {
    // 1. Exact duplicate of existing core without build
    const exactDup: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
          hardware: "gb10",
        }),
      ],
    };
    expect(
      validateSubmissionPayload(exactDup, existingReleases, existingCores, addedDate).some((i) =>
        i.message.toLowerCase().includes("duplicate"),
      ),
    ).toBe(true);

    // 2. Submitting with build slug when existing core on same (repo, hardware) has NO build slug
    const conflictExistingNoBuild: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/v2",
          hardware: "gb10",
          build: "v2",
        }),
      ],
    };
    expect(
      validateSubmissionPayload(conflictExistingNoBuild, existingReleases, existingCores, addedDate).some(
        (i) => i.message.includes("build"),
      ),
    ).toBe(true);

    // 3. Submitting WITHOUT build slug when existing core on same (repo, hardware) HAS a build slug
    const missingBuildOnExistingGroup: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/community/multi-build-repo/tree/tp2",
          hardware: "gb10",
        }),
      ],
    };
    expect(
      validateSubmissionPayload(missingBuildOnExistingGroup, existingReleases, existingCores, addedDate).some(
        (i) => i.field === "cores[0].build",
      ),
    ).toBe(true);

    // 4. Submitting WITH duplicate build slug on same (repo, hardware)
    const dupBuild: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/community/multi-build-repo/tree/tp4-alt",
          hardware: "gb10",
          build: "tp4-mxfp4",
        }),
      ],
    };
    expect(
      validateSubmissionPayload(dupBuild, existingReleases, existingCores, addedDate).some((i) =>
        i.message.toLowerCase().includes("duplicate"),
      ),
    ).toBe(true);

    // 5. Submitting WITH distinct build slug on same (repo, hardware) as existing built core -> VALID!
    const distinctBuild: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/community/multi-build-repo/tree/tp2",
          hardware: "gb10",
          build: "tp2-trellismx",
          tp: [2],
          quant: { method: "trellismx", bpw: 2.35 },
        }),
      ],
    };
    expect(validateSubmissionPayload(distinctBuild, existingReleases, existingCores, addedDate)).toEqual([]);
  });

  it("detects duplicates and missing build slugs within the same submission", () => {
    const dupWithinNoBuild: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v1",
          hardware: "gb10",
        }),
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v2",
          hardware: "gb10",
        }),
      ],
    };
    const issues = validateSubmissionPayload(dupWithinNoBuild, existingReleases, existingCores, addedDate);
    expect(issues.some((i) => i.message.toLowerCase().includes("duplicate"))).toBe(true);
    expect(issues.some((i) => i.field.endsWith(".build"))).toBe(true);

    const partialBuildWithin: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v1",
          hardware: "gb10",
          build: "tp1-nvfp4",
        }),
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v2",
          hardware: "gb10",
        }),
      ],
    };
    expect(
      validateSubmissionPayload(partialBuildWithin, existingReleases, existingCores, addedDate).some(
        (i) => i.field === "cores[1].build",
      ),
    ).toBe(true);

    const distinctBuildsWithin: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v1",
          hardware: "gb10",
          build: "tp1-nvfp4",
        }),
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/v2",
          hardware: "gb10",
          build: "tp2-mxfp4",
          tp: [2],
          quant: { method: "mxfp4" },
        }),
      ],
    };
    expect(
      validateSubmissionPayload(distinctBuildsWithin, existingReleases, existingCores, addedDate),
    ).toEqual([]);
  });

  it("validates optional core metrics and rejects kld on unquantized methods", () => {
    const validWithMetrics: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          quant: { method: "nvfp4" },
          metrics: {
            decode_c1_tps: 42.1,
            decode_peak_tps: 210.4,
            decode_peak_concurrency: 16,
            prefill_tps: 4520,
            kld: 0.0082,
            context_tokens: 1048576,
            kv_cache_tokens: 131072,
            source: "astrolabe",
            notes: "  4x DGX Spark RoCEv2  ",
          },
        }),
      ],
    };
    expect(
      validateSubmissionPayload(validWithMetrics, existingReleases, existingCores, addedDate),
    ).toEqual([]);

    const kldOnBf16: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          quant: { method: "bf16" },
          metrics: {
            decode_c1_tps: 38.0,
            kld: 0.002,
            source: "publisher",
          },
        }),
      ],
    };
    const issues = validateSubmissionPayload(kldOnBf16, existingReleases, existingCores, addedDate);
    expect(issues.some((i) => i.field === "cores[0].metrics.kld")).toBe(true);
  });
});

describe("applySubmissionToYaml", () => {
  const addedDate = "2026-12-21";

  it("creates a brand-new release YAML file with clean schema-valid output and no empty optional fields", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Flux 2.1 Dev",
        company: "Black Forest Labs",
        family: "Flux",
        type: "diffusion",
        base_model: "https://huggingface.co/black-forest-labs/FLUX.2.1-dev",
      },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/alice/FLUX.2.1-dev-FLARE",
          hardware: "gb202",
          build: "   ",
          tp: [2, 1],
          quant: {
            method: "fp8",
            components: [],
            details: "   ",
          },
          techniques: [],
          notes: "",
        },
      ],
    };

    const yamlOut = applySubmissionToYaml(null, payload, addedDate);
    expect(yamlOut).not.toContain("build:");
    expect(yamlOut).not.toContain("variant:");
    expect(yamlOut).not.toContain("techniques:");
    expect(yamlOut).not.toContain("components:");
    expect(yamlOut).not.toContain("details:");
    expect(yamlOut).not.toContain("notes:");
    expect(yamlOut).not.toContain("undefined");
    expect(yamlOut).toContain("tp: [1, 2]");

    const parsed: unknown = parse(yamlOut, { schema: "core", uniqueKeys: true });
    expect(
      validateReleaseFile(
        "cores/black-forest-labs/flux-2-1-dev.yml",
        "black-forest-labs",
        "flux-2-1-dev",
        parsed,
      ),
    ).toEqual([]);
  });

  it("converts barebones skeleton cores: [] flow sequence to block sequence while preserving comments", () => {
    const skeletonYaml = [
      "# Barebones release skeleton seeded from hyperflare-recipes — add verified core entries below.",
      "name: Gemma 4 12B IT",
      "company: Google",
      "family: Gemma",
      "type: llm",
      "base_model: https://huggingface.co/google/gemma-4-12B-it",
      "",
      "cores: []",
      "",
    ].join("\n");

    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [1],
          quant: {
            method: "nvfp4",
            bpw: 4.25,
            components: [{ scope: "vision_tower", method: "bf16" }],
            details: "NVFP4 weights with BF16 vision tower",
          },
          techniques: ["qad"],
          notes: "Verified on 1x DGX Spark.",
        }),
      ],
    };

    const updated = applySubmissionToYaml(skeletonYaml, payload, addedDate);
    expect(updated).toContain(
      "# Barebones release skeleton seeded from hyperflare-recipes — add verified core entries below.",
    );
    expect(updated).not.toContain("cores: [");
    expect(updated).toContain("cores:\n  - url: https://huggingface.co/alice/Gemma-4-12B-FLARE/tree/gb10");
    expect(updated).toContain("techniques: [qad]");

    const parsed: unknown = parse(updated, { schema: "core", uniqueKeys: true });
    expect(
      validateReleaseFile("cores/google/gemma-4-12b-it.yml", "google", "gemma-4-12b-it", parsed),
    ).toEqual([]);
  });

  it("preserves comments and unrelated entries when appending a new variant and multiple cores to an existing YAML file", () => {
    const existingYaml = [
      "# Top comment that must remain intact",
      "name: DeepSeek V4.1 Flash 1214",
      "company: DeepSeek # inline company comment",
      "family: DeepSeek",
      "type: llm",
      "base_model: https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
      "",
      "# Existing community variants",
      "variants:",
      "  warmind-duo:",
      "    name: Warmind Duo 1214",
      "",
      "cores:",
      "  # First official core",
      "  - url: https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10",
      "    hardware: gb10",
      "    tp: [3, 4]",
      "    added: 2026-12-17",
      "    quant:",
      "      method: mxfp4",
      "    techniques: [csf]",
      "",
    ].join("\n");

    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: {
        mode: "new",
        id: "helios-v2",
        name: "Helios V2 Tune",
        base_model: "https://huggingface.co/helios-lab/Helios-V2",
      },
      cores: [
        makeCore({
          url: "https://huggingface.co/helios-lab/Helios-V2-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [2],
          quant: { method: "trellismx", bpw: 2.5 },
          techniques: ["qad", "csf"],
        }),
        makeCore({
          url: "https://huggingface.co/helios-lab/Helios-V2-FLARE/tree/gb202",
          hardware: "gb202",
          build: "tp2-trellismx",
          tp: [2],
          quant: { method: "trellismx", bpw: 2.5 },
        }),
      ],
    };

    const updated = applySubmissionToYaml(existingYaml, payload, addedDate);
    expect(updated).toContain("# Top comment that must remain intact");
    expect(updated).toContain("# inline company comment");
    expect(updated).toContain("# Existing community variants");
    expect(updated).toContain("# First official core");
    expect(updated).toContain("warmind-duo:");
    expect(updated).toContain("helios-v2:");
    expect(updated).toContain("name: Helios V2 Tune");
    expect(updated).toContain("base_model: https://huggingface.co/helios-lab/Helios-V2");
    expect(updated).toContain("variant: helios-v2");
    expect(updated).toContain("build: tp2-trellismx");

    const parsed = parse(updated, { schema: "core", uniqueKeys: true }) as {
      variants: Record<string, unknown>;
      cores: unknown[];
    };
    expect(Object.keys(parsed.variants)).toEqual(["warmind-duo", "helios-v2"]);
    expect(parsed.cores).toHaveLength(3);
    expect(
      validateReleaseFile(
        "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        "deepseek",
        "deepseek-v4-1-flash-1214",
        parsed,
      ),
    ).toEqual([]);
  });

  it("inserts a new variants block before cores when an existing YAML file had no variants section", () => {
    const existingYaml = [
      "name: Gemma 4 12B IT",
      "company: Google",
      "family: Gemma",
      "type: llm",
      "base_model: https://huggingface.co/google/gemma-4-12B-it",
      "",
      "cores: []",
      "",
    ].join("\n");

    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "gemma-4-12b-it" },
      variant: { mode: "new", id: "artemis", name: "Artemis 12B", base_model: "" },
      cores: [makeCore()],
    };

    const updated = applySubmissionToYaml(existingYaml, payload, addedDate);
    expect(updated.indexOf("variants:")).toBeGreaterThan(-1);
    expect(updated.indexOf("variants:")).toBeLessThan(updated.indexOf("cores:"));
    expect(updated).not.toContain("base_model: \"\"");

    const parsed: unknown = parse(updated, { schema: "core", uniqueKeys: true });
    expect(
      validateReleaseFile("cores/google/gemma-4-12b-it.yml", "google", "gemma-4-12b-it", parsed),
    ).toEqual([]);
  });

  it("emits a clean metrics block when metrics are provided and omits it when empty", () => {
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Flux 2.1 Dev",
        company: "Black Forest Labs",
        family: "Flux",
        type: "diffusion",
        base_model: "https://huggingface.co/black-forest-labs/FLUX.2.1-dev",
      },
      variant: { mode: "base" },
      cores: [
        makeCore({
          url: "https://huggingface.co/alice/FLUX.2.1-dev-FLARE/tree/gb10",
          hardware: "gb10",
          metrics: {
            decode_c1_tps: 42.1,
            decode_peak_tps: 210.4,
            decode_peak_concurrency: 16,
            prefill_tps: 4520,
            kld: 0.0082,
            context_tokens: 1048576,
            kv_cache_tokens: 131072,
            source: "astrolabe",
            notes: "  4x DGX Spark  ",
          },
        }),
        makeCore({
          url: "https://huggingface.co/alice/FLUX.2.1-dev-FLARE/tree/gb202",
          hardware: "gb202",
          metrics: {
            notes: "   ",
          },
        }),
      ],
    };

    const yamlOut = applySubmissionToYaml(null, payload, addedDate);
    expect(yamlOut).toContain("metrics:");
    expect(yamlOut).toContain("decode_c1_tps: 42.1");
    expect(yamlOut).toContain("decode_peak_concurrency: 16");
    expect(yamlOut).toContain("kld: 0.0082");
    expect(yamlOut).toContain("source: astrolabe");
    expect(yamlOut).toContain("notes: 4x DGX Spark");

    const parsed = parse(yamlOut, { schema: "core", uniqueKeys: true }) as {
      cores: Array<{ metrics?: Record<string, unknown> }>;
    };
    expect(parsed.cores[0]?.metrics).toEqual({
      decode_c1_tps: 42.1,
      decode_peak_tps: 210.4,
      decode_peak_concurrency: 16,
      prefill_tps: 4520,
      kld: 0.0082,
      context_tokens: 1048576,
      kv_cache_tokens: 131072,
      source: "astrolabe",
      notes: "4x DGX Spark",
    });
    expect(parsed.cores[1]?.metrics).toBeUndefined();
    expect(
      validateReleaseFile(
        "cores/black-forest-labs/flux-2-1-dev.yml",
        "black-forest-labs",
        "flux-2-1-dev",
        parsed,
      ),
    ).toEqual([]);
  });
});

describe("GitHub Issue codec (buildIssuePayloadBlock, buildPrefilledIssueUrl, extractSubmissionPayloadFromIssueBody)", () => {
  const samplePayload: SubmissionPayload = {
    schemaVersion: 1,
    release: { mode: "existing", releaseId: "gemma-4-12b-it" },
    variant: { mode: "new", id: "artemis", name: "Artemis 12B" },
    cores: [
      makeCore({
        url: "https://huggingface.co/alice/Artemis-12B-FLARE/tree/gb10",
        hardware: "gb10",
        tp: [1],
        quant: {
          method: "nvfp4",
          bpw: 4.5,
          components: [{ scope: "lm_head", method: "bf16" }],
          details: "NVFP4 weights with BF16 lm_head",
        },
        techniques: ["qad"],
        notes: "Single Spark core.",
      }),
    ],
  };

  it("round-trips payload through buildIssuePayloadBlock and extractSubmissionPayloadFromIssueBody", () => {
    const body = buildIssuePayloadBlock(samplePayload);
    expect(body).toContain(SUBMISSION_START_MARKER);
    expect(body).toContain(SUBMISSION_END_MARKER);
    expect(body).toContain("```json");

    const extracted = extractSubmissionPayloadFromIssueBody(body);
    expect(extracted).toEqual({ ok: true, payload: samplePayload });
  });

  it("builds a prefilled GitHub Issue URL and round-trips its body query param", () => {
    const built = buildPrefilledIssueUrl("hyperflare-ai/hyperflare-core-catalogue", samplePayload);
    expect(built.url.startsWith("https://github.com/hyperflare-ai/hyperflare-core-catalogue/issues/new?")).toBe(
      true,
    );
    expect(built.exceedsUrlLimit).toBe(false);

    const parsedUrl = new URL(built.url);
    expect(parsedUrl.searchParams.get("template")).toBe("core-submission.md");
    expect(parsedUrl.searchParams.get("labels")).toBe("core-submission");
    expect(parsedUrl.searchParams.get("title")).toBe(built.title);
    const decodedBody = parsedUrl.searchParams.get("body") ?? "";
    expect(decodedBody).toBe(built.body);

    const extracted = extractSubmissionPayloadFromIssueBody(decodedBody);
    expect(extracted).toEqual({ ok: true, payload: samplePayload });
  });

  it("flags exceedsUrlLimit when prefilled URL exceeds the soft limit", () => {
    const largePayload: SubmissionPayload = {
      ...samplePayload,
      cores: [
        makeCore({
          notes: "x".repeat(ISSUE_URL_SOFT_LIMIT),
        }),
      ],
    };
    const built = buildPrefilledIssueUrl("hyperflare-ai/hyperflare-core-catalogue", largePayload);
    expect(built.exceedsUrlLimit).toBe(true);
    expect(built.url.length).toBeGreaterThan(ISSUE_URL_SOFT_LIMIT);
  });

  it("safely round-trips notes containing marker strings and triple backticks", () => {
    const trickyPayload: SubmissionPayload = {
      ...samplePayload,
      cores: [
        makeCore({
          notes: `Tricky ${SUBMISSION_END_MARKER} and \`\`\`json fake block`,
        }),
      ],
    };
    const body = buildIssuePayloadBlock(trickyPayload);
    const extracted = extractSubmissionPayloadFromIssueBody(body);
    expect(extracted).toEqual({ ok: true, payload: trickyPayload });
  });

  it("rejects missing markers, duplicate blocks, malformed JSON, wrong schemaVersion, oversized payloads, and too many cores", () => {
    expect(extractSubmissionPayloadFromIssueBody("No markers here").ok).toBe(false);

    const dupBlocks = `${buildIssuePayloadBlock(samplePayload)}\n${buildIssuePayloadBlock(samplePayload)}`;
    expect(extractSubmissionPayloadFromIssueBody(dupBlocks).ok).toBe(false);

    const badJson = `${SUBMISSION_START_MARKER}\n\`\`\`json\n{not valid json}\n\`\`\`\n${SUBMISSION_END_MARKER}`;
    expect(extractSubmissionPayloadFromIssueBody(badJson).ok).toBe(false);

    const wrongVersion = `${SUBMISSION_START_MARKER}\n\`\`\`json\n${JSON.stringify({
      ...samplePayload,
      schemaVersion: 2,
    })}\n\`\`\`\n${SUBMISSION_END_MARKER}`;
    expect(extractSubmissionPayloadFromIssueBody(wrongVersion).ok).toBe(false);

    const tooManyCoresPayload: SubmissionPayload = {
      ...samplePayload,
      cores: Array.from({ length: MAX_CORES_PER_SUBMISSION + 1 }, (_, i) =>
        makeCore({ url: `https://huggingface.co/alice/repo-${i}` }),
      ),
    };
    const tooManyRes = extractSubmissionPayloadFromIssueBody(buildIssuePayloadBlock(tooManyCoresPayload));
    expect(tooManyRes.ok).toBe(false);

    const oversizedPayload: SubmissionPayload = {
      ...samplePayload,
      cores: [makeCore({ notes: "a".repeat(MAX_SUBMISSION_PAYLOAD_BYTES + 1024) })],
    };
    const oversizedRes = extractSubmissionPayloadFromIssueBody(buildIssuePayloadBlock(oversizedPayload));
    expect(oversizedRes.ok).toBe(false);

    const protoPolluted = `${SUBMISSION_START_MARKER}\n\`\`\`json\n{"__proto__":{"polluted":true},"schemaVersion":1,"release":{"mode":"existing","releaseId":"gemma-4-12b-it"},"variant":{"mode":"base"},"cores":[{"url":"https://huggingface.co/a/b","hardware":"gb10","tp":[1],"quant":{"method":"mxfp4"}}]}\n\`\`\`\n${SUBMISSION_END_MARKER}`;
    expect(extractSubmissionPayloadFromIssueBody(protoPolluted).ok).toBe(false);
  });

  it("escapes inline Markdown, @mentions, #refs, backticks, and HTML comments in issue summaries", () => {
    const escaped = escapeMarkdownInline(
      "Hi @admin Fixes #42 [click](https://evil.com) `code` **bold** <!-- x -->\nnext",
    );
    expect(escaped).not.toContain("@admin");
    expect(escaped).not.toContain("#42");
    expect(escaped).not.toContain("[click](https://evil.com)");
    expect(escaped).not.toContain("<!--");
    expect(escaped).not.toContain("\n");
    expect(escaped).toContain("@\u200Badmin");
    expect(escaped).toContain("#\u200B42");
    expect(escaped).toContain("\\`code\\`");
    expect(escaped).toContain("\\*\\*bold\\*\\*");

    const untrustedPayload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Model @org-admin Closes #123 [link](https://evil.com)",
        company: "Acme `corp`",
        family: "Acme",
        type: "llm",
        base_model: "https://huggingface.co/acme/model",
      },
      variant: {
        mode: "new",
        id: "tune-v1",
        name: "Tune @maintainer Fixes #99",
      },
      cores: [makeCore()],
    };
    const body = buildIssuePayloadBlock(untrustedPayload);
    const summarySection = body.slice(0, body.indexOf(SUBMISSION_START_MARKER));
    expect(summarySection).not.toContain("@org-admin");
    expect(summarySection).not.toContain("#123");
    expect(summarySection).not.toContain("@maintainer");
    expect(summarySection).not.toContain("#99");
    expect(summarySection).not.toContain("[link](https://evil.com)");

    // Ensure JSON payload itself still round-trips verbatim.
    const extracted = extractSubmissionPayloadFromIssueBody(body);
    expect(extracted).toEqual({ ok: true, payload: untrustedPayload });
  });

  it("round-trips metrics through issue payload codec and rejects unknown keys or bad types in metrics", () => {
    const withMetrics: SubmissionPayload = {
      ...samplePayload,
      cores: [
        makeCore({
          metrics: {
            decode_c1_tps: 42.1,
            decode_peak_tps: 210.4,
            decode_peak_concurrency: 16,
            prefill_tps: 4520,
            kld: 0.0082,
            context_tokens: 1048576,
            kv_cache_tokens: 131072,
            source: "astrolabe",
            notes: "4x DGX Spark",
          },
        }),
      ],
    };

    const body = buildIssuePayloadBlock(withMetrics);
    const extracted = extractSubmissionPayloadFromIssueBody(body);
    expect(extracted).toEqual({ ok: true, payload: withMetrics });

    // Unknown key in metrics rejected
    const unknownMetricKeyBody = `${SUBMISSION_START_MARKER}\n\`\`\`json\n${JSON.stringify({
      ...samplePayload,
      cores: [
        {
          ...makeCore(),
          metrics: { decode_c1_tps: 42.1, injected: "evil" },
        },
      ],
    })}\n\`\`\`\n${SUBMISSION_END_MARKER}`;
    expect(extractSubmissionPayloadFromIssueBody(unknownMetricKeyBody).ok).toBe(false);

    // Non-numeric field type in metrics rejected
    const badMetricTypeBody = `${SUBMISSION_START_MARKER}\n\`\`\`json\n${JSON.stringify({
      ...samplePayload,
      cores: [
        {
          ...makeCore(),
          metrics: { decode_c1_tps: "42.1" },
        },
      ],
    })}\n\`\`\`\n${SUBMISSION_END_MARKER}`;
    expect(extractSubmissionPayloadFromIssueBody(badMetricTypeBody).ok).toBe(false);
  });

  it("exports MAX_QUANT_COMPONENTS and MAX_TECHNIQUES and fast-rejects multi-MB bodies", () => {
    expect(MAX_QUANT_COMPONENTS).toBe(32);
    expect(MAX_TECHNIQUES).toBe(16);

    const hugeBody = "x".repeat(2_000_000);
    const start = performance.now();
    const res = extractSubmissionPayloadFromIssueBody(hugeBody);
    const elapsedMs = performance.now() - start;
    expect(res.ok).toBe(false);
    expect(elapsedMs).toBeLessThan(100);
  });
});

describe("update_metrics submission mode", () => {
  const targetCoreId = existingCores[0]!.id;

  it("validates valid update_metrics payloads and rejects invalid release, core, empty metrics, or unquantized KLD", () => {
    const validUpdate: MetricsUpdateSubmissionPayload = {
      schemaVersion: 1,
      mode: "update_metrics",
      releaseId: "deepseek-v4-1-flash-1214",
      coreId: targetCoreId,
      metrics: {
        decode_c1_tps: 44.2,
        decode_peak_tps: 218.5,
        decode_peak_concurrency: 16,
        prefill_tps: 4820,
        kld: 0.0082,
        context_tokens: 1048576,
        kv_cache_tokens: 131072,
        source: "astrolabe",
        notes: "4x DGX Spark RoCEv2",
      },
    };
    expect(validateMetricsUpdatePayload(validUpdate, existingReleases, existingCores)).toEqual([]);

    const missingCore = validateMetricsUpdatePayload(
      { ...validUpdate, coreId: "huggingface:nobody/missing:gb10:" },
      existingReleases,
      existingCores,
    );
    expect(missingCore.some((i) => i.field === "coreId")).toBe(true);

    const unknownRelease = validateMetricsUpdatePayload(
      { ...validUpdate, releaseId: "nonexistent-release" },
      existingReleases,
      existingCores,
    );
    expect(unknownRelease.some((i) => i.field === "releaseId")).toBe(true);

    const wrongRelease = validateMetricsUpdatePayload(
      { ...validUpdate, releaseId: "gemma-4-12b-it" },
      existingReleases,
      existingCores,
    );
    expect(wrongRelease.some((i) => i.field === "coreId")).toBe(true);

    const emptyMetrics = validateMetricsUpdatePayload(
      { ...validUpdate, metrics: { source: "astrolabe" } },
      existingReleases,
      existingCores,
    );
    expect(emptyMetrics.some((i) => i.field === "metrics")).toBe(true);

    const bf16Core: NormalizedCore = {
      ...existingCores[0]!,
      id: "huggingface:org/bf16-core:gb202:",
      repoKey: "huggingface:org/bf16-core",
      quant: { method: "bf16" },
    };
    const kldOnBf16 = validateMetricsUpdatePayload(
      { ...validUpdate, coreId: bf16Core.id },
      existingReleases,
      [...existingCores, bf16Core],
    );
    expect(kldOnBf16.some((i) => i.field === "metrics.kld")).toBe(true);

    // Identical no-op metrics update is rejected
    const coreWithExistingMetrics: NormalizedCore = {
      ...existingCores[0]!,
      metrics: { ...validUpdate.metrics },
    };
    const noOpUpdate = validateMetricsUpdatePayload(
      validUpdate,
      existingReleases,
      [coreWithExistingMetrics],
    );
    expect(noOpUpdate.some((i) => i.field === "metrics" && i.message.includes("identical"))).toBe(
      true,
    );
  });

  it("updates metrics in-place via YAML AST while preserving comments and sibling entries", () => {
    const existingYaml = [
      "# Release header comment",
      "name: DeepSeek V4.1 Flash 1214",
      "company: DeepSeek",
      "family: DeepSeek",
      "type: llm",
      "base_model: https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
      "",
      "cores:",
      "  # Keep this comment",
      "  - url: https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
      "    hardware: gb10",
      "    tp: [3, 4]",
      "    added: 2026-12-20",
      "    quant:",
      "      method: mxfp4",
      "    notes: Primary core",
      "",
    ].join("\n");

    const updatePayload: MetricsUpdateSubmissionPayload = {
      schemaVersion: 1,
      mode: "update_metrics",
      releaseId: "deepseek-v4-1-flash-1214",
      coreId: targetCoreId,
      metrics: {
        decode_c1_tps: 42.1,
        prefill_tps: 4520,
        source: "astrolabe",
      },
    };

    const updatedYaml = applyMetricsUpdateToYaml(existingYaml, updatePayload);
    expect(updatedYaml).toContain("# Release header comment");
    expect(updatedYaml).toContain("# Keep this comment");
    const parsed = parse(updatedYaml, { schema: "core" }) as {
      cores: Array<{ metrics?: { decode_c1_tps?: number; prefill_tps?: number; source?: string }; notes?: string }>;
    };
    expect(parsed.cores[0]?.metrics).toEqual({
      decode_c1_tps: 42.1,
      prefill_tps: 4520,
      source: "astrolabe",
    });
    expect(parsed.cores[0]?.notes).toBe("Primary core");

    // Re-updating replaces the existing metrics block cleanly and preserves kld_origin
    const secondYaml = applyMetricsUpdateToYaml(updatedYaml, {
      ...updatePayload,
      metrics: { decode_c1_tps: 48.9, kld: 0.042, kld_origin: "upstream", source: "publisher" },
    });
    const parsedSecond = parse(secondYaml, { schema: "core" }) as {
      cores: Array<{
        metrics?: {
          decode_c1_tps?: number;
          kld?: number;
          kld_origin?: string;
          source?: string;
        };
      }>;
    };
    expect(parsedSecond.cores[0]?.metrics).toEqual({
      decode_c1_tps: 48.9,
      kld: 0.042,
      kld_origin: "upstream",
      source: "publisher",
    });
  });

  it("round-trips update_metrics through issue codec and buildPrefilledIssueUrl", () => {
    const updatePayload: MetricsUpdateSubmissionPayload = {
      schemaVersion: 1,
      mode: "update_metrics",
      releaseId: "deepseek-v4-1-flash-1214",
      coreId: targetCoreId,
      metrics: {
        decode_c1_tps: 41.5,
        kv_cache_tokens: 131072,
        source: "astrolabe",
      },
    };
    const built = buildPrefilledIssueUrl("kyonjova/hyperflare-core-catalogue", updatePayload);
    expect(built.title).toContain("Metrics update: deepseek-v4-1-flash-1214 (GB10)");
    expect(built.body).toContain("### Hyperflare Core Metrics Update");

    const extracted = extractAnySubmissionPayloadFromIssueBody(built.body);
    expect(extracted).toEqual({ ok: true, payload: updatePayload });
    expect(extractSubmissionPayloadFromIssueBody(built.body).ok).toBe(false);
  });
});
