import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateTrustedPublishersFile } from "../src/lib/discover.js";
import { loadCatalogue } from "../src/lib/loader.js";
import { validateRecommendationsData } from "../src/lib/recommend.js";
import type { ValidationIssue } from "../src/lib/types.js";
import { parseBaseModelUrl } from "../src/lib/url.js";
import { RELEASE_TYPES } from "../src/lib/vocab.js";

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateRecipeSuggestionsFile(filePath: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!fs.existsSync(filePath)) return issues;

  const relLabel = path.relative(process.cwd(), filePath) || filePath;
  const push = (field: string, message: string) => issues.push({ file: relLabel, field, message });

  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (err) {
    push("root", `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`);
    return issues;
  }

  if (!Array.isArray(parsed)) {
    push("root", "Recipe suggestions file must contain a JSON array");
    return issues;
  }

  parsed.forEach((entry, idx) => {
    const prefix = `[${idx}]`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      push(prefix, "Recipe suggestion entry must be a JSON object");
      return;
    }

    const record = entry as Record<string, unknown>;
    if (!isNonEmptyString(record.company)) {
      push(`${prefix}.company`, "`company` must be a non-empty string");
    }
    if (!isNonEmptyString(record.family)) {
      push(`${prefix}.family`, "`family` must be a non-empty string");
    }
    if (!isNonEmptyString(record.name)) {
      push(`${prefix}.name`, "`name` must be a non-empty string");
    }
    if (
      typeof record.type !== "string" ||
      !(RELEASE_TYPES as readonly string[]).includes(record.type)
    ) {
      push(`${prefix}.type`, `\`type\` must be one of: ${RELEASE_TYPES.join(", ")}`);
    }
    if (record.base_model !== undefined) {
      if (!isNonEmptyString(record.base_model)) {
        push(`${prefix}.base_model`, "`base_model` must be a non-empty URL when present");
      } else {
        const parsedBase = parseBaseModelUrl(record.base_model);
        if (!parsedBase.ok) {
          push(`${prefix}.base_model`, parsedBase.error);
        }
      }
    }
  });

  return issues;
}

function main() {
  const coresDir = path.resolve(process.argv[2] ?? "cores");
  const { catalogue, issues } = loadCatalogue(coresDir);

  const suggestionsPath = path.resolve(path.dirname(coresDir), "data/recipe-suggestions.json");
  const suggestionIssues = validateRecipeSuggestionsFile(suggestionsPath);
  const publishersPath = path.resolve(path.dirname(coresDir), "data/trusted-publishers.json");
  const publisherIssues = validateTrustedPublishersFile(publishersPath, {
    allowMissing: Boolean(process.argv[2]),
  });

  const recommendationsPath = path.resolve(path.dirname(coresDir), "data/recommendations.json");
  let recommendationIssues: ValidationIssue[] = [];
  const allowMissingRecs = Boolean(process.argv[2]);
  if (!fs.existsSync(recommendationsPath)) {
    if (!allowMissingRecs) {
      recommendationIssues = [
        {
          file: path.relative(process.cwd(), recommendationsPath) || recommendationsPath,
          field: "root",
          message: "Missing required data/recommendations.json",
        },
      ];
    }
  } else {
    try {
      const parsedRecs: unknown = JSON.parse(fs.readFileSync(recommendationsPath, "utf8"));
      const liveCoreIds = new Set(catalogue.cores.map((c) => c.id));
      const coresById = new Map(catalogue.cores.map((c) => [c.id, c]));
      const liveReleaseIds = new Set(catalogue.releases.map((r) => r.releaseId));
      recommendationIssues = validateRecommendationsData(
        parsedRecs,
        liveCoreIds,
        liveReleaseIds,
        path.relative(process.cwd(), recommendationsPath) || recommendationsPath,
        coresById,
      );
    } catch (err) {
      recommendationIssues = [
        {
          file: path.relative(process.cwd(), recommendationsPath) || recommendationsPath,
          field: "root",
          message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
        },
      ];
    }
  }

  const allIssues = [...issues, ...suggestionIssues, ...publisherIssues, ...recommendationIssues];

  if (allIssues.length > 0) {
    console.error(`Validation failed with ${allIssues.length} error(s):`);
    for (const issue of allIssues) {
      console.error(`  - ${issue.file} [${issue.field}]: ${issue.message}`);
    }
    process.exit(1);
  }

  console.log(
    `Validated ${catalogue.cores.length} core(s) across ${catalogue.releases.length} release(s) in ${coresDir} with 0 errors.`,
  );
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main();
}
