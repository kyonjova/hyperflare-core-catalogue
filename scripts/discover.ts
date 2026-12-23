import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatDiscoveryMarkdown,
  loadTrustedPublishersConfig,
  runDiscovery,
  type DiscoverMode,
} from "../src/lib/discover.js";
import { loadCatalogue } from "../src/lib/loader.js";

export interface DiscoverCliArgs {
  mode: DiscoverMode;
  modifiedDays: number;
  format: "markdown" | "json";
  coresDir: string;
  configPath: string;
  outPath?: string;
  jsonOutPath?: string;
  help: boolean;
}

const HELP_TEXT = [
  "Usage: npm run discover -- [options]",
  "",
  "Options:",
  "  --only all|new|drift     Checks to run (default: all)",
  "  --modified-days <1-365>  Lookback window for recently modified repos (default: 7)",
  "  --format markdown|json   Stdout / --out format (default: markdown)",
  "  --cores <dir>            Cores directory (default: cores)",
  "  --config <file>          Trusted publishers JSON (default: data/trusted-publishers.json)",
  "  --out <file>             Write formatted output to file",
  "  --json-out <file>        Also write raw DiscoveryReport JSON to file",
].join("\n");

function readFlagValue(argv: readonly string[], index: number, flag: string): string {
  const next = argv[index + 1];
  if (next === undefined || next.length === 0 || next.startsWith("-")) {
    throw new Error(`Missing value for ${flag}`);
  }
  return next;
}

export function parseDiscoverArgs(argv: readonly string[]): DiscoverCliArgs {
  let mode: DiscoverMode = "all";
  let modifiedDays = 7;
  let format: "markdown" | "json" = "markdown";
  let coresDir = "cores";
  let configPath = "data/trusted-publishers.json";
  let outPath: string | undefined;
  let jsonOutPath: string | undefined;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--only") {
      const val = readFlagValue(argv, i, arg);
      i += 1;
      if (val === "all" || val === "new" || val === "drift") {
        mode = val;
      } else {
        throw new Error(`Invalid --only value "${val}". Expected all, new, or drift.`);
      }
    } else if (arg === "--modified-days") {
      const rawVal = readFlagValue(argv, i, arg);
      i += 1;
      if (!/^\d+$/.test(rawVal)) {
        throw new Error("Invalid --modified-days value. Expected an integer between 1 and 365.");
      }
      const parsed = Number(rawVal);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
        throw new Error("Invalid --modified-days value. Expected an integer between 1 and 365.");
      }
      modifiedDays = parsed;
    } else if (arg === "--format") {
      const val = readFlagValue(argv, i, arg);
      i += 1;
      if (val === "markdown" || val === "json") {
        format = val;
      } else {
        throw new Error(`Invalid --format value "${val}". Expected markdown or json.`);
      }
    } else if (arg === "--cores") {
      coresDir = readFlagValue(argv, i, arg);
      i += 1;
    } else if (arg === "--config") {
      configPath = readFlagValue(argv, i, arg);
      i += 1;
    } else if (arg === "--out") {
      outPath = readFlagValue(argv, i, arg);
      i += 1;
    } else if (arg === "--json-out") {
      jsonOutPath = readFlagValue(argv, i, arg);
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { mode, modifiedDays, format, coresDir, configPath, outPath, jsonOutPath, help };
}

async function main() {
  const args = parseDiscoverArgs(process.argv.slice(2));
  if (args.help) {
    console.log(HELP_TEXT);
    return;
  }

  const resolvedCores = path.resolve(args.coresDir);
  const resolvedConfig = path.resolve(args.configPath);

  const { catalogue, issues } = loadCatalogue(resolvedCores);
  if (issues.length > 0) {
    console.error(`Catalogue validation failed (${issues.length} issue(s)); aborting discovery.`);
    process.exit(1);
  }

  const config = loadTrustedPublishersConfig(resolvedConfig);
  const report = await runDiscovery(catalogue, config, {
    mode: args.mode,
    modifiedWithinDays: args.modifiedDays,
  });

  const formatted =
    args.format === "json"
      ? `${JSON.stringify(report, null, 2)}\n`
      : `${formatDiscoveryMarkdown(report)}\n`;

  if (args.outPath) {
    const absOut = path.resolve(args.outPath);
    fs.mkdirSync(path.dirname(absOut), { recursive: true });
    fs.writeFileSync(absOut, formatted, "utf8");
  }

  if (args.jsonOutPath) {
    const absJson = path.resolve(args.jsonOutPath);
    fs.mkdirSync(path.dirname(absJson), { recursive: true });
    fs.writeFileSync(absJson, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (!args.outPath) {
    process.stdout.write(formatted);
  } else {
    console.log(
      `Discovery complete: ${report.newRepos.length} new repo(s), ${report.driftFindings.length} structural drift item(s), ${report.recentlyModified.length} recently modified repo(s), ${report.errors.length} warning(s).`,
    );
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
