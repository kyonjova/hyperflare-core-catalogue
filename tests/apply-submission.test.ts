import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadCatalogue } from "../src/lib/loader.js";
import {
  buildIssuePayloadBlock,
  type MetricsUpdateSubmissionPayload,
  type SubmissionPayload,
} from "../src/lib/submission.js";
import {
  applySubmissionFromIssueBody,
  sanitizeAuthorForBranch,
} from "../scripts/apply-submission.js";

const tempDirs: string[] = [];

function createTempCoresDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-apply-sub-"));
  tempDirs.push(dir);

  fs.mkdirSync(path.join(dir, "deepseek"), { recursive: true });
  fs.mkdirSync(path.join(dir, "amazon"), { recursive: true });

  fs.writeFileSync(
    path.join(dir, "deepseek", "deepseek-v4-1-flash-1214.yml"),
    [
      "# DeepSeek V4.1 Flash 1214 release catalogue",
      "name: DeepSeek V4.1 Flash 1214",
      "company: DeepSeek",
      "family: DeepSeek",
      "type: llm",
      "base_model: https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214",
      "",
      "variants:",
      "  warmind-duo:",
      "    name: Warmind Duo 1214",
      "",
      "cores:",
      "  # Official reference core",
      "  - url: https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
      "    hardware: gb10",
      "    tp: [3, 4]",
      "    added: 2026-12-20",
      "    quant:",
      "      method: mxfp4",
      "    techniques: [csf]",
      "",
    ].join("\n"),
    "utf8",
  );

  fs.writeFileSync(
    path.join(dir, "amazon", "ergo.yml"),
    [
      "# Barebones skeleton seeded from hyperflare-recipes",
      "name: Amazon Ergo",
      "company: Amazon",
      "family: Ergo",
      "type: llm",
      "base_model: https://huggingface.co/Amazon-FMR/Ergo",
      "cores: []",
      "",
    ].join("\n"),
    "utf8",
  );

  return dir;
}

function snapshotTree(rootDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  function walk(dir: string) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(rootDir, full).split(path.sep).join("/");
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        out[rel] = fs.readFileSync(full, "utf8");
      }
    }
  }
  walk(rootDir);
  return out;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("sanitizeAuthorForBranch", () => {
  it("normalizes GitHub logins to lowercase [a-z0-9-] branch segments", () => {
    expect(sanitizeAuthorForBranch("Kyo_Njova")).toBe("kyo-njova");
    expect(sanitizeAuthorForBranch("Alice.Smith--42!")).toBe("alice-smith-42");
    expect(sanitizeAuthorForBranch("___")).toBe("contributor");
    expect(sanitizeAuthorForBranch("")).toBe("contributor");
  });
});

describe("applySubmissionFromIssueBody", () => {
  it("appends a new core to an existing release YAML while preserving comments and existing cores", () => {
    const coresDir = createTempCoresDir();
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "existing", variantId: "warmind-duo" },
      cores: [
        {
          url: "https://huggingface.co/community/DeepSeek-V4.1-Flash-1214-WARMIND-FLARE",
          hardware: "gb202",
          tp: [4, 2],
          quant: {
            method: "nvfp4",
            bpw: 4.5,
          },
          techniques: ["qad"],
          notes: "Tested on RTX 5090.",
        },
      ],
    };

    const issueBody = buildIssuePayloadBlock(payload);
    const result = applySubmissionFromIssueBody({
      issueBody,
      issueNumber: 42,
      author: "Alice_Dev",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(result.ok).toBe(true);
    expect(result.errors).toBeUndefined();
    expect(result.filePath).toBe("cores/deepseek/deepseek-v4-1-flash-1214.yml");
    expect(result.branchName).toBe("submission/issue-42-alice-dev");
    expect(result.commitMessage).toContain("DeepSeek V4.1 Flash 1214");
    expect(result.prTitle).toContain("DeepSeek V4.1 Flash 1214");
    expect(result.prBody).toContain("Closes #42");

    const updatedText = fs.readFileSync(
      path.join(coresDir, "deepseek", "deepseek-v4-1-flash-1214.yml"),
      "utf8",
    );
    expect(updatedText).toContain("# DeepSeek V4.1 Flash 1214 release catalogue");
    expect(updatedText).toContain("# Official reference core");
    expect(updatedText).toContain(
      "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
    );
    expect(updatedText).toContain(
      "https://huggingface.co/community/DeepSeek-V4.1-Flash-1214-WARMIND-FLARE",
    );
    expect(updatedText).toContain("variant: warmind-duo");
    expect(updatedText).toContain("tp: [2, 4]");
    expect(updatedText).toContain("added: 2026-12-21");

    const loaded = loadCatalogue(coresDir);
    expect(loaded.issues).toEqual([]);
    expect(loaded.catalogue.cores).toHaveLength(2);
    const addedCore = loaded.catalogue.cores.find(
      (c) => c.publisher === "community" && c.hardware === "gb202",
    );
    expect(addedCore?.variantId).toBe("warmind-duo");
    expect(addedCore?.tp).toEqual([2, 4]);
  });

  it("appends a core to a barebones cores: [] skeleton file producing clean block YAML", () => {
    const coresDir = createTempCoresDir();
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "ergo" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/alice/Amazon-Ergo-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: {
            method: "mxfp4",
          },
        },
      ],
    };

    const issueBody = buildIssuePayloadBlock(payload);
    const result = applySubmissionFromIssueBody({
      issueBody,
      issueNumber: 17,
      author: "alice",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("cores/amazon/ergo.yml");
    expect(result.branchName).toBe("submission/issue-17-alice");

    const updatedText = fs.readFileSync(path.join(coresDir, "amazon", "ergo.yml"), "utf8");
    expect(updatedText).toContain("# Barebones skeleton seeded from hyperflare-recipes");
    expect(updatedText).not.toContain("cores: []");
    expect(updatedText).toMatch(/cores:\n\s+- url: https:\/\/huggingface\.co\/alice\/Amazon-Ergo-FLARE-GB10/);

    const loaded = loadCatalogue(coresDir);
    expect(loaded.issues).toEqual([]);
    const ergoRelease = loaded.catalogue.releases.find((r) => r.releaseId === "ergo");
    expect(ergoRelease?.coreCount).toBe(1);
  });

  it("creates a brand-new release file and reuses an existing company folder when company matches", () => {
    const coresDir = createTempCoresDir();
    const payloadSameCompany: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "DeepSeek V4.2 Preview",
        company: "deepseek", // case-insensitive match to existing "DeepSeek" -> deepseek/
        family: "DeepSeek",
        type: "llm",
        base_model: "https://huggingface.co/deepseek-ai/DeepSeek-V4.2-Preview",
      },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/bob/DeepSeek-V4.2-Preview-FLARE/tree/gb300",
          hardware: "gb300",
          tp: [8],
          quant: {
            method: "fp8",
          },
        },
      ],
    };

    const res1 = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(payloadSameCompany),
      issueNumber: 99,
      author: "bob",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(res1.ok).toBe(true);
    expect(res1.filePath).toBe("cores/deepseek/deepseek-v4-2-preview.yml");
    expect(fs.existsSync(path.join(coresDir, "deepseek", "deepseek-v4-2-preview.yml"))).toBe(true);

    const payloadNewCompany: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Mistral Large 3",
        company: "Mistral AI",
        family: "Mistral",
        type: "llm",
        base_model: "https://huggingface.co/mistralai/Mistral-Large-3",
      },
      variant: {
        mode: "new",
        id: "instruct",
        name: "Mistral Large 3 Instruct",
      },
      cores: [
        {
          url: "https://huggingface.co/bob/Mistral-Large-3-Instruct-FLARE",
          hardware: "gb10",
          tp: [2],
          quant: {
            method: "exl3",
            bpw: 3.5,
          },
        },
      ],
    };

    const res2 = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(payloadNewCompany),
      issueNumber: 100,
      author: "bob",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(res2.ok).toBe(true);
    expect(res2.filePath).toBe("cores/mistral-ai/mistral-large-3.yml");
    expect(fs.existsSync(path.join(coresDir, "mistral-ai", "mistral-large-3.yml"))).toBe(true);

    const loaded = loadCatalogue(coresDir);
    expect(loaded.issues).toEqual([]);
    expect(loaded.catalogue.releases.map((r) => r.releaseId)).toEqual(
      expect.arrayContaining(["deepseek-v4-2-preview", "mistral-large-3"]),
    );
  });

  it("returns structured errors without modifying disk for malformed, invalid, or duplicate submissions", () => {
    const coresDir = createTempCoresDir();
    const before = snapshotTree(coresDir);

    // 1. Malformed issue body (missing markers)
    const malformedRes = applySubmissionFromIssueBody({
      issueBody: "Hello! Please add my model https://huggingface.co/foo/bar",
      issueNumber: 5,
      author: "charlie",
      coresDir,
      addedDate: "2026-12-21",
    });
    expect(malformedRes.ok).toBe(false);
    expect(malformedRes.errors && malformedRes.errors.length).toBeGreaterThan(0);
    expect(snapshotTree(coresDir)).toEqual(before);

    // 2. Schema-invalid payload (invalid URL host / unknown hardware)
    const invalidPayload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "ergo" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://example.com/not-huggingface/repo",
          hardware: "gb10",
          tp: [1],
          quant: { method: "mxfp4" },
        },
      ],
    };
    const invalidRes = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(invalidPayload),
      issueNumber: 6,
      author: "charlie",
      coresDir,
      addedDate: "2026-12-21",
    });
    expect(invalidRes.ok).toBe(false);
    expect(invalidRes.errors?.some((e) => e.message.toLowerCase().includes("huggingface"))).toBe(
      true,
    );
    expect(snapshotTree(coresDir)).toEqual(before);

    // 3. Duplicate core identity against existing catalogue
    const duplicatePayload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "deepseek-v4-1-flash-1214" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/tree/gb10",
          hardware: "gb10",
          tp: [4],
          quant: { method: "mxfp4" },
        },
      ],
    };
    const dupRes = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(duplicatePayload),
      issueNumber: 7,
      author: "charlie",
      coresDir,
      addedDate: "2026-12-21",
    });
    expect(dupRes.ok).toBe(false);
    expect(dupRes.errors?.some((e) => e.message.toLowerCase().includes("duplicate"))).toBe(true);
    expect(snapshotTree(coresDir)).toEqual(before);
  });

  it("refuses to write through a symlinked company directory escaping coresDir", () => {
    const coresDir = createTempCoresDir();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-outside-"));
    tempDirs.push(outsideDir);

    fs.symlinkSync(outsideDir, path.join(coresDir, "evil-co"));

    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Evil Model",
        company: "Evil Co",
        family: "Evil",
        type: "llm",
        base_model: "https://huggingface.co/evil/Evil-Model",
      },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/mallory/Evil-Model-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: { method: "mxfp4" },
        },
      ],
    };

    const res = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(payload),
      issueNumber: 88,
      author: "mallory",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(res.ok).toBe(false);
    expect(res.errors?.some((e) => e.message.toLowerCase().includes("symlink"))).toBe(true);
    expect(fs.readdirSync(outsideDir)).toEqual([]);
  });

  it("refuses to write through a dangling symlink pointing outside coresDir", () => {
    const coresDir = createTempCoresDir();
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-dangling-"));
    tempDirs.push(outsideDir);

    const externalTargetFile = path.join(outsideDir, "escaped.yml");
    fs.mkdirSync(path.join(coresDir, "dangling-co"), { recursive: true });
    fs.symlinkSync(externalTargetFile, path.join(coresDir, "dangling-co", "dangling-model.yml"));

    const filePayload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Dangling Model",
        company: "Dangling Co",
        family: "Dangling",
        type: "llm",
        base_model: "https://huggingface.co/dangling/Dangling-Model",
      },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/mallory/Dangling-Model-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: { method: "mxfp4" },
        },
      ],
    };

    const fileRes = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(filePayload),
      issueNumber: 89,
      author: "mallory",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(fileRes.ok).toBe(false);
    expect(fileRes.errors?.some((e) => e.message.toLowerCase().includes("symlink"))).toBe(true);
    expect(fs.existsSync(externalTargetFile)).toBe(false);

    // Also test a dangling symlink at the company directory level.
    const externalTargetDir = path.join(outsideDir, "nonexistent-company-dir");
    fs.symlinkSync(externalTargetDir, path.join(coresDir, "dangling-dir-co"));

    const dirPayload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Dangling Dir Model",
        company: "Dangling Dir Co",
        family: "Dangling",
        type: "llm",
        base_model: "https://huggingface.co/dangling/Dangling-Dir-Model",
      },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/mallory/Dangling-Dir-Model-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: { method: "mxfp4" },
        },
      ],
    };

    const dirRes = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(dirPayload),
      issueNumber: 90,
      author: "mallory",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(dirRes.ok).toBe(false);
    expect(dirRes.errors?.some((e) => e.message.toLowerCase().includes("symlink"))).toBe(true);
    expect(fs.existsSync(externalTargetDir)).toBe(false);
  });

  it("neutralizes @mentions, Markdown links, and closing keywords in PR title, commit message, and PR body", () => {
    const coresDir = createTempCoresDir();
    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: {
        mode: "new",
        name: "Model @team [link](https://evil.com) Closes #1",
        company: "Acme @org [co](https://evil.com)",
        family: "Fam Fixes #2",
        type: "llm",
        base_model: "https://huggingface.co/acme/Model-Test",
      },
      variant: {
        mode: "new",
        id: "spicy-var",
        name: "Var @admins [click](https://evil.com) Closes #3",
      },
      cores: [
        {
          url: "https://huggingface.co/alice/Model-Test-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: { method: "mxfp4" },
        },
      ],
    };

    const res = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(payload),
      issueNumber: 77,
      author: "alice",
      coresDir,
      addedDate: "2026-12-21",
    });

    expect(res.ok).toBe(true);
    expect(res.prTitle).toBeDefined();
    expect(res.commitMessage).toBeDefined();
    expect(res.prBody).toBeDefined();

    for (const field of [res.prTitle!, res.commitMessage!, res.prBody!]) {
      expect(field).not.toContain("@team");
      expect(field).not.toContain("[link](https://evil.com)");
      expect(field).not.toContain("https://evil.com");
      expect(field).not.toContain("Closes #1");
    }

    expect(res.prBody!).not.toContain("@org");
    expect(res.prBody!).not.toContain("@admins");
    expect(res.prBody!).not.toContain("[click](https://evil.com)");
    expect(res.prBody!).not.toContain("Fixes #2");
    expect(res.prBody!).not.toContain("Closes #3");
    // Legitimate issue reference remains intact.
    expect(res.prBody!).toContain("Closes #77");
  });

  it("supports CLI --body-file and --result-out without shell interpolation", () => {
    const coresDir = createTempCoresDir();
    const scratchDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperflare-cli-"));
    tempDirs.push(scratchDir);

    const bodyFile = path.join(scratchDir, "issue-body.md");
    const resultFile = path.join(scratchDir, "result.json");

    const payload: SubmissionPayload = {
      schemaVersion: 1,
      release: { mode: "existing", releaseId: "ergo" },
      variant: { mode: "base" },
      cores: [
        {
          url: "https://huggingface.co/alice/Amazon-Ergo-FLARE-GB10",
          hardware: "gb10",
          tp: [1],
          quant: { method: "nvfp4" },
          notes: "Tested with $(echo not-executed) and `backticks`",
        },
      ],
    };
    fs.writeFileSync(bodyFile, buildIssuePayloadBlock(payload), "utf8");

    const tsxBin = path.resolve("node_modules/.bin/tsx");
    execFileSync(
      tsxBin,
      [
        path.resolve("scripts/apply-submission.ts"),
        "--body-file",
        bodyFile,
        "--issue",
        "55",
        "--author",
        "Alice_Test",
        "--cores",
        coresDir,
        "--date",
        "2026-12-21",
        "--result-out",
        resultFile,
      ],
      { stdio: "pipe" },
    );

    const writtenResult = JSON.parse(fs.readFileSync(resultFile, "utf8")) as {
      ok: boolean;
      filePath?: string;
      branchName?: string;
      prBody?: string;
    };
    expect(writtenResult.ok).toBe(true);
    expect(writtenResult.filePath).toBe("cores/amazon/ergo.yml");
    expect(writtenResult.branchName).toBe("submission/issue-55-alice-test");
    expect(writtenResult.prBody).toContain("Closes #55");
  });

  it("applies mode: 'update_metrics' submissions in-place while preserving YAML comments", () => {
    const coresDir = createTempCoresDir();
    const initial = loadCatalogue(coresDir);
    expect(initial.issues).toEqual([]);
    const existingCore = initial.catalogue.cores[0]!;

    const updatePayload: MetricsUpdateSubmissionPayload = {
      schemaVersion: 1,
      mode: "update_metrics",
      releaseId: existingCore.releaseId,
      coreId: existingCore.id,
      metrics: {
        decode_c1_tps: 43.2,
        decode_peak_tps: 215.0,
        decode_peak_concurrency: 16,
        prefill_tps: 4600,
        source: "astrolabe",
        notes: "4x DGX Spark RoCEv2, Astrolabe standard",
      },
    };

    const res = applySubmissionFromIssueBody({
      issueBody: buildIssuePayloadBlock(updatePayload),
      issueNumber: 88,
      author: "benchmarker",
      coresDir,
    });

    expect(res.ok).toBe(true);
    expect(res.filePath).toBe("cores/deepseek/deepseek-v4-1-flash-1214.yml");
    expect(res.prTitle).toContain("Update metrics for DeepSeek V4.1 Flash 1214 (GB10)");
    expect(res.prBody).toContain("Closes #88");
    expect(res.prBody).toContain("43.2 tok/s");

    const updatedText = fs.readFileSync(
      path.join(coresDir, "deepseek", "deepseek-v4-1-flash-1214.yml"),
      "utf8",
    );
    expect(updatedText).toContain("# DeepSeek V4.1 Flash 1214 release catalogue");

    const reloaded = loadCatalogue(coresDir);
    expect(reloaded.issues).toEqual([]);
    const updatedCore = reloaded.catalogue.cores.find((c) => c.id === existingCore.id);
    expect(updatedCore?.metrics?.decode_c1_tps).toBe(43.2);
    expect(updatedCore?.metrics?.source).toBe("astrolabe");
  });
});
