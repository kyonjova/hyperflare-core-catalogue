import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadCatalogue } from "../src/lib/loader.js";
import { isValidSlug } from "../src/lib/slug.js";
import {
  applySubmissionToYaml,
  escapeMarkdownInline,
  extractSubmissionPayloadFromIssueBody,
  resolveTargetReleasePath,
  validateSubmissionPayload,
  type SubmissionPayload,
} from "../src/lib/submission.js";
import type { NormalizedRelease } from "../src/lib/types.js";
import { HARDWARE_MAP } from "../src/lib/vocab.js";

export interface ApplySubmissionOptions {
  issueBody: string;
  issueNumber: number;
  author: string;
  coresDir: string;
  addedDate?: string;
}

export interface ApplySubmissionError {
  file?: string;
  field?: string;
  message: string;
}

export interface ApplySubmissionResult {
  ok: boolean;
  errors?: ApplySubmissionError[];
  filePath?: string;
  branchName?: string;
  commitMessage?: string;
  prTitle?: string;
  prBody?: string;
}

export function sanitizeAuthorForBranch(author: string): string {
  const cleaned = author
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 39)
    .replace(/-+$/g, "");
  return cleaned.length > 0 ? cleaned : "contributor";
}

function sanitizeSingleLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
}

function neutralizeUntrustedText(text: string): string {
  return escapeMarkdownInline(sanitizeSingleLine(text))
    .replace(/:\/\//g, ":\u200B//")
    .replace(/\b(GH-)(\d+)/gi, "$1\u200B$2");
}

function sanitizeCodeSpan(text: string): string {
  return sanitizeSingleLine(text)
    .replace(/`/g, "'")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B")
    .replace(/\b(GH-)(\d+)/gi, "$1\u200B$2");
}

function sanitizeUrlInline(text: string): string {
  return text
    .replace(/[\r\n\s]+/g, "")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([`[\]()])/g, "\\$1")
    .replace(/@/g, "@\u200B")
    .replace(/#/g, "#\u200B");
}

function sanitizeGithubLoginDisplay(author: string): string {
  const cleaned = author.trim().replace(/[^A-Za-z0-9-]/g, "");
  return cleaned.length > 0 ? `@${cleaned}` : "a contributor";
}

function todayUtcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function resolveSafeTargetPath(
  coresDir: string,
  companySlug: string,
  releaseId: string,
): { ok: true; absPath: string; companyDir: string } | { ok: false; error: string } {
  if (!isValidSlug(companySlug) || !isValidSlug(releaseId)) {
    return {
      ok: false,
      error: `Invalid target slug(s): company="${companySlug}", release="${releaseId}"`,
    };
  }

  const resolvedCoresDir = path.resolve(coresDir);
  const companyDir = path.resolve(resolvedCoresDir, companySlug);
  const absPath = path.resolve(companyDir, `${releaseId}.yml`);

  const rel = path.relative(resolvedCoresDir, absPath);
  const segments = rel.split(path.sep);
  if (
    rel.startsWith("..") ||
    path.isAbsolute(rel) ||
    segments.length !== 2 ||
    segments[0] !== companySlug ||
    segments[1] !== `${releaseId}.yml`
  ) {
    return {
      ok: false,
      error: `Resolved path escapes cores directory: ${rel}`,
    };
  }

  const coresDirStat = fs.lstatSync(resolvedCoresDir, { throwIfNoEntry: false });
  if (coresDirStat?.isSymbolicLink()) {
    return {
      ok: false,
      error: "Refusing to write through a symlinked cores directory",
    };
  }

  const companyDirStat = fs.lstatSync(companyDir, { throwIfNoEntry: false });
  if (companyDirStat?.isSymbolicLink()) {
    return {
      ok: false,
      error: "Refusing to write through a symlinked company directory",
    };
  }

  const absPathStat = fs.lstatSync(absPath, { throwIfNoEntry: false });
  if (absPathStat?.isSymbolicLink()) {
    return {
      ok: false,
      error: "Refusing to write through a symlinked target file",
    };
  }

  if (coresDirStat && companyDirStat) {
    const realCoresDir = fs.realpathSync(resolvedCoresDir);
    const realCompanyDir = fs.realpathSync(companyDir);
    const realRel = path.relative(realCoresDir, realCompanyDir);
    if (realRel.startsWith("..") || path.isAbsolute(realRel) || realRel !== companySlug) {
      return {
        ok: false,
        error: "Target company directory symlink escapes cores directory",
      };
    }
  }

  return { ok: true, absPath, companyDir };
}

function buildPrMetadata(
  payload: SubmissionPayload,
  filePath: string,
  issueNumber: number,
  author: string,
  existingRelease: NormalizedRelease | undefined,
): {
  branchName: string;
  commitMessage: string;
  prTitle: string;
  prBody: string;
} {
  const safeAuthor = sanitizeAuthorForBranch(author);
  const branchName = `submission/issue-${issueNumber}-${safeAuthor}`;
  const rawReleaseName =
    payload.release.mode === "existing"
      ? (existingRelease?.name ?? payload.release.releaseId)
      : payload.release.name;
  const releaseName = neutralizeUntrustedText(rawReleaseName);

  const uniqueHardware = Array.from(
    new Set(
      payload.cores.map((c) =>
        Object.hasOwn(HARDWARE_MAP, c.hardware)
          ? HARDWARE_MAP[c.hardware].display
          : neutralizeUntrustedText(c.hardware),
      ),
    ),
  );
  const hwSummary = uniqueHardware.join(", ");
  const coreCount = payload.cores.length;
  const coreNoun = coreCount === 1 ? "core" : "cores";

  const commitMessage =
    payload.release.mode === "new"
      ? sanitizeSingleLine(`feat(cores): add ${releaseName} (${hwSummary})`)
      : sanitizeSingleLine(`feat(cores): add ${coreCount} ${coreNoun} for ${releaseName} (${hwSummary})`);

  const prTitle = sanitizeSingleLine(
    payload.release.mode === "new"
      ? `Add ${releaseName} (${hwSummary})`
      : `Add ${releaseName} (${hwSummary}) ${coreNoun}`,
  );

  const variantLine =
    payload.variant.mode === "base"
      ? "Base model"
      : payload.variant.mode === "existing"
        ? `\`${sanitizeCodeSpan(payload.variant.variantId)}\` (existing variant)`
        : `${neutralizeUntrustedText(payload.variant.name)} (\`${sanitizeCodeSpan(payload.variant.id)}\`, new variant)`;

  const coreLines = payload.cores.map((core) => {
    const hwLabel = Object.hasOwn(HARDWARE_MAP, core.hardware)
      ? HARDWARE_MAP[core.hardware].display
      : neutralizeUntrustedText(core.hardware);
    const tpLabel = `TP ${[...core.tp].sort((a, b) => a - b).join("/")}`;
    const bpwLabel = core.quant.bpw !== undefined ? ` (${core.quant.bpw} bpw)` : "";
    const buildLabel = core.build ? ` [${neutralizeUntrustedText(core.build)}]` : "";
    return `- **${hwLabel}** · ${tpLabel} · \`${sanitizeCodeSpan(core.quant.method)}\`${bpwLabel}${buildLabel} — ${sanitizeUrlInline(core.url)}`;
  });

  const releaseMetaLines =
    payload.release.mode === "new"
      ? [
          `- **Company:** ${neutralizeUntrustedText(payload.release.company)}`,
          `- **Family:** ${neutralizeUntrustedText(payload.release.family)}`,
        ]
      : [];

  const prBody = [
    `Automated core submission from ${sanitizeGithubLoginDisplay(author)}.`,
    "",
    `Closes #${issueNumber}`,
    "",
    "### Summary",
    `- **File:** \`${sanitizeCodeSpan(filePath)}\``,
    `- **Release:** ${releaseName} (${payload.release.mode === "new" ? "new release" : "existing release"})`,
    ...releaseMetaLines,
    `- **Variant:** ${variantLine}`,
    "",
    `### Submitted ${coreCount === 1 ? "Core" : `Cores (${coreCount})`}`,
    ...coreLines,
    "",
    "### Maintainer Review",
    "- Verify the Hugging Face link(s), target GPU die, TP sizes, quantization recipe, and `CONTRIBUTING.md` checklist before merging.",
  ].join("\n");

  return { branchName, commitMessage, prTitle, prBody };
}

export function applySubmissionFromIssueBody(
  options: ApplySubmissionOptions,
): ApplySubmissionResult {
  const { issueBody, issueNumber, author, coresDir } = options;
  const addedDate = options.addedDate ?? todayUtcDate();

  if (!Number.isInteger(issueNumber) || issueNumber <= 0) {
    return {
      ok: false,
      errors: [{ field: "issue", message: "Issue number must be a positive integer" }],
    };
  }

  const resolvedCoresDir = path.resolve(coresDir);
  const initialLoad = loadCatalogue(resolvedCoresDir);
  if (initialLoad.issues.length > 0) {
    return {
      ok: false,
      errors: initialLoad.issues.map((issue) => ({
        file: issue.file,
        field: issue.field,
        message: `Existing catalogue error: ${issue.message}`,
      })),
    };
  }

  const extracted = extractSubmissionPayloadFromIssueBody(issueBody);
  if (!extracted.ok) {
    return {
      ok: false,
      errors: [{ field: "body", message: extracted.error }],
    };
  }

  const { payload } = extracted;
  const validationIssues = validateSubmissionPayload(
    payload,
    initialLoad.catalogue.releases,
    initialLoad.catalogue.cores,
    addedDate,
  );
  if (validationIssues.length > 0) {
    return {
      ok: false,
      errors: validationIssues.map((issue) => ({
        file: issue.file,
        field: issue.field,
        message: issue.message,
      })),
    };
  }

  const target = resolveTargetReleasePath(payload, initialLoad.catalogue.releases);
  if (!target) {
    return {
      ok: false,
      errors: [{ field: "release", message: "Could not resolve target release file path" }],
    };
  }

  const safePath = resolveSafeTargetPath(resolvedCoresDir, target.companySlug, target.releaseId);
  if (!safePath.ok) {
    return {
      ok: false,
      errors: [{ file: target.filePath, field: "path", message: safePath.error }],
    };
  }

  const { absPath, companyDir } = safePath;
  const existedBefore = fs.existsSync(absPath);
  const companyDirExisted = fs.existsSync(companyDir);

  if (payload.release.mode === "existing" && !existedBefore) {
    return {
      ok: false,
      errors: [
        {
          file: target.filePath,
          field: "release",
          message: `Expected existing release file at ${target.filePath}, but it does not exist on disk`,
        },
      ],
    };
  }
  if (payload.release.mode === "new" && existedBefore) {
    return {
      ok: false,
      errors: [
        {
          file: target.filePath,
          field: "release",
          message: `Target release file ${target.filePath} already exists on disk`,
        },
      ],
    };
  }

  const previousContent = existedBefore ? fs.readFileSync(absPath, "utf8") : null;

  let updatedYaml: string;
  try {
    updatedYaml = applySubmissionToYaml(previousContent, payload, addedDate);
  } catch (err) {
    return {
      ok: false,
      errors: [
        {
          file: target.filePath,
          field: "yaml",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  const rollback = () => {
    try {
      if (existedBefore && previousContent !== null) {
        fs.writeFileSync(absPath, previousContent, "utf8");
      } else {
        fs.rmSync(absPath, { force: true });
        if (!companyDirExisted && fs.existsSync(companyDir)) {
          const remaining = fs.readdirSync(companyDir);
          if (remaining.length === 0) {
            fs.rmdirSync(companyDir);
          }
        }
      }
    } catch {
      // Best-effort rollback
    }
  };

  try {
    fs.mkdirSync(companyDir, { recursive: true });
    fs.writeFileSync(absPath, updatedYaml, "utf8");
  } catch (err) {
    rollback();
    return {
      ok: false,
      errors: [
        {
          file: target.filePath,
          field: "io",
          message: err instanceof Error ? err.message : String(err),
        },
      ],
    };
  }

  const postCheck = loadCatalogue(resolvedCoresDir);
  if (postCheck.issues.length > 0) {
    rollback();
    return {
      ok: false,
      errors: postCheck.issues.map((issue) => ({
        file: issue.file,
        field: issue.field,
        message: issue.message,
      })),
    };
  }

  const existingReleaseId =
    payload.release.mode === "existing" ? payload.release.releaseId : undefined;
  const existingRelease =
    existingReleaseId !== undefined
      ? initialLoad.catalogue.releases.find((r) => r.releaseId === existingReleaseId)
      : undefined;

  const prMeta = buildPrMetadata(payload, target.filePath, issueNumber, author, existingRelease);

  return {
    ok: true,
    filePath: target.filePath,
    ...prMeta,
  };
}

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function writeResultOut(resultOutPath: string | undefined, result: ApplySubmissionResult) {
  if (!resultOutPath) return;
  const resolved = path.resolve(resultOutPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(result, null, 2)}\n`, "utf8");
}

function runCli() {
  const bodyFile = getArg("--body-file");
  const issueArg = getArg("--issue");
  const author = getArg("--author") ?? process.env.SUBMISSION_ISSUE_AUTHOR ?? "contributor";
  const coresDir = getArg("--cores") ?? "cores";
  const addedDate = getArg("--date");
  const resultOut = getArg("--result-out");

  let issueBody: string | undefined;
  if (bodyFile) {
    try {
      issueBody = fs.readFileSync(path.resolve(bodyFile), "utf8");
    } catch (err) {
      const failure: ApplySubmissionResult = {
        ok: false,
        errors: [
          {
            field: "body-file",
            message: `Failed to read issue body file: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
      writeResultOut(resultOut, failure);
      console.error(failure.errors?.[0]?.message);
      process.exit(1);
    }
  } else if (typeof process.env.SUBMISSION_ISSUE_BODY === "string") {
    issueBody = process.env.SUBMISSION_ISSUE_BODY;
  }

  if (issueBody === undefined) {
    const failure: ApplySubmissionResult = {
      ok: false,
      errors: [
        {
          field: "body",
          message: "Provide issue body via --body-file <path> or SUBMISSION_ISSUE_BODY env var",
        },
      ],
    };
    writeResultOut(resultOut, failure);
    console.error(failure.errors?.[0]?.message);
    process.exit(1);
  }

  const issueNumber = Number(issueArg);
  if (!issueArg || !Number.isInteger(issueNumber) || issueNumber <= 0) {
    const failure: ApplySubmissionResult = {
      ok: false,
      errors: [
        {
          field: "issue",
          message: "Provide a valid positive integer issue number via --issue <number>",
        },
      ],
    };
    writeResultOut(resultOut, failure);
    console.error(failure.errors?.[0]?.message);
    process.exit(1);
  }

  const result = applySubmissionFromIssueBody({
    issueBody,
    issueNumber,
    author,
    coresDir,
    ...(addedDate ? { addedDate } : {}),
  });

  writeResultOut(resultOut, result);

  if (!result.ok) {
    console.error(`Submission validation failed (${result.errors?.length ?? 0} error(s)):`);
    for (const err of result.errors ?? []) {
      const prefix = [err.file, err.field].filter(Boolean).join(" ");
      console.error(`  - ${prefix ? `[${prefix}] ` : ""}${err.message}`);
    }
    process.exit(1);
  }

  console.log(
    `Applied submission for issue #${issueNumber} to ${result.filePath} (branch: ${result.branchName}).`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  runCli();
}
