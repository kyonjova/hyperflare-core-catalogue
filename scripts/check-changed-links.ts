import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchAllHubMetadata, resolveCoreHubMetadata } from "../src/lib/hub.js";
import { loadCatalogue } from "../src/lib/loader.js";
import type { LinkHealthStatus } from "../src/lib/types.js";

export interface CoreLinkCheckRow {
  file: string;
  repoFullName: string;
  hardware: string;
  url: string;
  health: LinkHealthStatus;
}

function escapeTableCell(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
}

function escapeTableCodeCell(value: string): string {
  return escapeTableCell(value).replace(/`/g, "'");
}

export function formatAdvisorySummary(rows: readonly CoreLinkCheckRow[]): string {
  if (rows.length === 0) {
    return "## Advisory Link Health Check\n\nNo changed core files to check.\n";
  }

  const lines = [
    "## Advisory Link Health Check",
    "",
    "| Core | Hardware | Status | URL |",
    "| --- | --- | --- | --- |",
  ];

  for (const row of rows) {
    lines.push(
      `| \`${escapeTableCodeCell(row.repoFullName)}\` | \`${escapeTableCodeCell(row.hardware)}\` | \`${escapeTableCodeCell(row.health)}\` | ${escapeTableCell(row.url)} |`,
    );
  }

  const nonOk = rows.filter((r) => r.health !== "ok");
  lines.push("");
  if (nonOk.length > 0) {
    lines.push(
      `> **Advisory:** ${nonOk.length} checked link(s) returned non-\`ok\` status. Verify before merging (transient network errors do not block CI).`,
    );
  } else {
    lines.push(`All ${rows.length} checked core link(s) resolved cleanly.`);
  }
  lines.push("");

  return lines.join("\n");
}

function getChangedCoreFiles(baseRef: string): string[] {
  try {
    const out = execFileSync(
      "git",
      ["diff", "--name-only", "--diff-filter=ACMR", `${baseRef}...HEAD`, "--", "cores/"],
      { encoding: "utf8" },
    );
    return out
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s.endsWith(".yml"));
  } catch {
    return [];
  }
}

async function main() {
  const args = process.argv.slice(2);
  let targetFiles: string[] = [];

  const baseIdx = args.indexOf("--base");
  const baseRef = baseIdx !== -1 ? args[baseIdx + 1] : undefined;
  if (baseRef) {
    targetFiles = getChangedCoreFiles(baseRef);
  } else {
    targetFiles = args.filter((a) => a.endsWith(".yml"));
  }

  const { catalogue, issues } = loadCatalogue(path.resolve("cores"));
  if (issues.length > 0) {
    console.error("Skipping advisory link check because schema validation failed.");
    process.exit(0);
  }

  const targetSet = new Set(targetFiles.map((f) => f.replace(/^\.\//, "").replace(/^cores\//, "")));
  const targetCores =
    targetSet.size > 0
      ? catalogue.cores.filter((c) => targetSet.has(`${c.companySlug}/${c.releaseId}.yml`))
      : [];

  const rows: CoreLinkCheckRow[] = [];
  if (targetCores.length > 0) {
    const metadata = await fetchAllHubMetadata(targetCores);
    for (const core of targetCores) {
      const repoMeta = metadata.repos[core.repoKey];
      const resolved = repoMeta ? resolveCoreHubMetadata(repoMeta, core.explicitRefPath) : undefined;
      rows.push({
        file: `cores/${core.companySlug}/${core.releaseId}.yml`,
        repoFullName: core.repoFullName,
        hardware: core.hardware,
        url: core.url,
        health: resolved?.health ?? "error",
      });
    }
  }

  const markdown = formatAdvisorySummary(rows);
  console.log(markdown);

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`);
  }
}

const isEntrypoint = Boolean(
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url),
);
if (isEntrypoint) {
  main().catch((err) => {
    console.warn("Advisory link check encountered an unexpected error:", err);
    process.exit(0);
  });
}
