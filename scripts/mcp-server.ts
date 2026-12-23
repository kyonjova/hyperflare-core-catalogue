#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { loadProjectCatalogue } from "../src/lib/loader.js";
import {
  DEFAULT_GITHUB_REPO,
  handleMcpMessage,
  isValidGitHubRepoSlug,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  type McpContext,
} from "../src/lib/mcp.js";
import type { CatalogueData } from "../src/lib/types.js";

const DEFAULT_CATALOGUE_URL =
  "https://kyonjova.github.io/hyperflare-core-catalogue/catalogue.json";
const MAX_LINE_BYTES = 512 * 1024;
const MAX_REMOTE_CATALOGUE_BYTES = 16 * 1024 * 1024;
const REMOTE_CACHE_TTL_MS = 60_000;
const REMOTE_FETCH_TIMEOUT_MS = 15_000;

interface CliOptions {
  catalogueUrl: string | null;
  projectRoot: string;
  repo: string;
}

function readFlagValue(argv: readonly string[], index: number, flag: string): { value: string; nextIndex: number } {
  const raw = argv[index]!;
  const eqIdx = raw.indexOf("=");
  if (eqIdx !== -1) {
    const val = raw.slice(eqIdx + 1).trim();
    if (!val) {
      process.stderr.write(`Missing value for ${flag}\n`);
      process.exit(1);
    }
    return { value: val, nextIndex: index };
  }
  const next = argv[index + 1];
  if (!next || next.startsWith("-")) {
    process.stderr.write(`Missing value for ${flag}\n`);
    process.exit(1);
  }
  return { value: next.trim(), nextIndex: index + 1 };
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const defaultRoot = path.resolve(scriptDir, "..");

  let catalogueUrl: string | null = process.env.CATALOGUE_URL?.trim() || null;
  let projectRoot = process.env.HYPERFLARE_CATALOGUE_ROOT?.trim() || defaultRoot;
  let repo = process.env.HYPERFLARE_GITHUB_REPO?.trim() || DEFAULT_GITHUB_REPO;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      process.stderr.write(
        `${MCP_SERVER_NAME} MCP server v${MCP_SERVER_VERSION} (stdio JSON-RPC 2.0)\n` +
          `Usage: tsx scripts/mcp-server.ts [--project-root <dir>] [--catalogue-url <https-url>] [--repo <owner/repo>]\n`,
      );
      process.exit(0);
    } else if (arg === "--catalogue-url" || arg.startsWith("--catalogue-url=")) {
      const parsed = readFlagValue(argv, i, "--catalogue-url");
      catalogueUrl = parsed.value;
      i = parsed.nextIndex;
    } else if (arg === "--project-root" || arg.startsWith("--project-root=")) {
      const parsed = readFlagValue(argv, i, "--project-root");
      projectRoot = path.resolve(parsed.value);
      i = parsed.nextIndex;
    } else if (arg === "--repo" || arg.startsWith("--repo=")) {
      const parsed = readFlagValue(argv, i, "--repo");
      repo = parsed.value;
      i = parsed.nextIndex;
    } else {
      process.stderr.write(`Unknown argument: "${arg}"\n`);
      process.exit(1);
    }
  }

  if (catalogueUrl !== null) {
    let parsed: URL;
    try {
      parsed = new URL(catalogueUrl);
    } catch {
      process.stderr.write(`Invalid --catalogue-url: "${catalogueUrl}"\n`);
      process.exit(1);
    }
    if (parsed.protocol !== "https:") {
      process.stderr.write(`--catalogue-url must use https: "${catalogueUrl}"\n`);
      process.exit(1);
    }
  }

  if (!isValidGitHubRepoSlug(repo)) {
    process.stderr.write(`Invalid --repo "${repo}" (expected "owner/repo")\n`);
    process.exit(1);
  }

  return { catalogueUrl, projectRoot, repo };
}

function resolveGitHubToken(): string | null {
  const fromEnv = process.env.GITHUB_TOKEN?.trim() || process.env.GH_TOKEN?.trim();
  if (fromEnv) return fromEnv;
  try {
    const token = execFileSync("gh", ["auth", "token"], {
      encoding: "utf8",
      timeout: 5_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Remote catalogue response exceeds ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))).toString(
      "utf8",
    );
  }

  const text = await res.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new Error(`Remote catalogue response exceeds ${maxBytes} bytes`);
  }
  return text;
}

function createCatalogueLoader(options: CliOptions): () => Promise<CatalogueData> {
  let cachedRemote: { data: CatalogueData; fetchedAt: number } | null = null;

  async function fetchRemoteCatalogue(url: string): Promise<CatalogueData> {
    if (cachedRemote && Date.now() - cachedRemote.fetchedAt < REMOTE_CACHE_TTL_MS) {
      return cachedRemote.data;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REMOTE_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: {
          Accept: "application/json",
          "User-Agent": `${MCP_SERVER_NAME}-mcp/${MCP_SERVER_VERSION}`,
        },
        redirect: "error",
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Failed to fetch catalogue from ${url} (HTTP ${res.status})`);
      }
      if (res.url && new URL(res.url).protocol !== "https:") {
        throw new Error(`Refusing non-HTTPS catalogue response URL: ${res.url}`);
      }
      const rawText = await readBoundedText(res, MAX_REMOTE_CATALOGUE_BYTES);
      const data = JSON.parse(rawText) as CatalogueData;
      if (!data || !Array.isArray(data.cores) || !Array.isArray(data.releases)) {
        throw new Error(`Invalid catalogue JSON structure from ${url}`);
      }
      cachedRemote = { data, fetchedAt: Date.now() };
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  return async () => {
    if (options.catalogueUrl) {
      return fetchRemoteCatalogue(options.catalogueUrl);
    }
    const localCoresDir = path.join(options.projectRoot, "cores");
    if (fs.existsSync(localCoresDir)) {
      return loadProjectCatalogue({
        projectRoot: options.projectRoot,
        includeHubMetadata: true,
      });
    }
    return fetchRemoteCatalogue(DEFAULT_CATALOGUE_URL);
  };
}

function writeResponse(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

function main(): void {
  const options = parseCliArgs(process.argv.slice(2));
  const ctx: McpContext = {
    getCatalogue: createCatalogueLoader(options),
    getGitHubToken: resolveGitHubToken,
    defaultRepo: options.repo,
  };

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  // Serialize message handling so responses preserve order and never interleave stdout writes
  let queue: Promise<void> = Promise.resolve();

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;

    queue = queue
      .then(async () => {
        if (Buffer.byteLength(trimmed, "utf8") > MAX_LINE_BYTES) {
          writeResponse({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32600,
              message: `Request exceeds maximum message size (${MAX_LINE_BYTES} bytes)`,
            },
          });
          return;
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          writeResponse({
            jsonrpc: "2.0",
            id: null,
            error: { code: -32700, message: "Parse error: invalid JSON" },
          });
          return;
        }

        const response = await handleMcpMessage(parsed, ctx);
        if (response !== null) {
          writeResponse(response);
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        process.stderr.write(`[mcp-server] Internal error: ${msg}\n`);
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: "Internal error" },
        });
      });
  });

  rl.on("close", () => {
    void queue.finally(() => {
      process.exit(0);
    });
  });
}

main();
