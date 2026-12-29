import type { APIRoute } from "astro";
import {
  SUBMISSION_END_MARKER,
  SUBMISSION_START_MARKER,
} from "../lib/submission.js";
import { resolveSiteBaseUrl } from "../lib/url.js";
import {
  ALLOWED_HOSTS,
  COMPONENT_SCOPE_IDS,
  HARDWARE_LIST,
  PRECISION_METHODS,
  RELEASE_TYPES,
  TECHNIQUE_IDS,
} from "../lib/vocab.js";

export const GET: APIRoute = ({ site }) => {
  const root = resolveSiteBaseUrl(site, process.env.BASE_PATH);

  const hwList = HARDWARE_LIST.map(
    (h) => `- \`${h.id}\` (${h.display} / ${h.architecture}; aliases: ${h.aliases.join(", ")})`,
  ).join("\n");

  const text = `# Hyperflare Core Catalogue — Agent & API Guide

> Machine-readable index and automated submission interface for Hyperflare (Flare) LLM, diffusion, OCR, TTS, embedding, and reranker cores.

## Read Endpoints (Static JSON, No Auth Required)

- Full catalogue (all cores, releases, variants, and merged Hub metadata):
  \`${root}catalogue.json\`
- Live Hugging Face & ModelScope Hub stats & link-health cache:
  \`${root}hub-metadata.json\`
- Submission JSON Schema (Draft 2020-12, includes current release IDs & vocabularies):
  \`${root}schema/submission.schema.json\`
- Optional empirical sidecar JSON Schema (\`flare-catalogue.json\`, Draft 2020-12):
  \`${root}schema/export-metadata.schema.json\`
- RSS 2.0 feed of newly added cores (raw XML & human preview):
  \`${root}feed.xml\` and \`${root}rss/\`
- Per-release pages (with OpenGraph embeds):
  \`${root}models/<releaseId>/\`
- Publisher directory & per-publisher profile pages:
  \`${root}publishers/\` and \`${root}publishers/<publisherSlug>/\`
- Human web UI, About page, & submission form:
  \`${root}\`, \`${root}about/\`, and \`${root}submit/\`

## Submitting a Core Programmatically (GitHub API, \`gh\` CLI, or GitHub MCP)

Any AI agent or script with a standard GitHub token (no custom catalogue token or label permission required) can submit one or more cores by creating a GitHub Issue on \`kyonjova/hyperflare-core-catalogue\` whose body contains a valid JSON payload wrapped in the exact markers below.

The repository's \`submission.yml\` GitHub Action triggers automatically on the start marker, applies the \`core-submission\` label, validates the payload, commits a minimal YAML edit under \`cores/{company}/{release}.yml\`, opens a pull request for maintainer review, and comments the PR link (or validation errors) back on the issue.

### Option 1: \`gh\` CLI

\`\`\`bash
gh issue create \\
  --repo kyonjova/hyperflare-core-catalogue \\
  --title "Core submission: deepseek-v4-1-flash-1214 (GB10)" \\
  --body-file submission.md
\`\`\`

### Option 2: GitHub REST API (curl / fetch / GitHub MCP \`create_issue\`)

\`\`\`bash
curl -X POST https://api.github.com/repos/kyonjova/hyperflare-core-catalogue/issues \\
  -H "Authorization: Bearer $GITHUB_TOKEN" \\
  -H "Accept: application/vnd.github+json" \\
  -d '{
    "title": "Core submission: deepseek-v4-1-flash-1214 (GB10)",
    "body": "<!-- hyperflare-submission-start -->\\n\`\`\`json\\n{ ... }\\n\`\`\`\\n<!-- hyperflare-submission-end -->"
  }'
\`\`\`

### Option 3: Local stdio MCP Server (Zero Hosted Infrastructure)

Run the built-in JSON-RPC 2.0 MCP server locally from a checkout of \`kyonjova/hyperflare-core-catalogue\` (using your own \`GITHUB_TOKEN\`, \`GH_TOKEN\`, or \`gh auth login\`):

\`\`\`bash
npm run --silent mcp
\`\`\`

Exposed tools:
- \`search_cores\` — search/filter cores by query, type, hardware, TP, VRAM ceiling (\`vramMaxGiB\`), \`pureVramOnly\`, \`recentDays\`, quant, \`components\` (\`scope:method\`), techniques, capabilities, license, host, BPW range, or publisher, returning synthesized \`flare download\` and \`flare run\` commands
- \`list_releases\` — list releases (including barebones recipe skeletons with \`coreCount: 0\`)
- \`parse_astrolabe\` — parse Astrolabe Discord (\`y\`) summaries or JSON reports into catalogue metrics
- \`inspect_hf_repo\` — read-only inspection of a Hugging Face core repo/branch URL (HF metadata, optional \`flare-catalogue.json\` / \`astrolabe.json\` sidecars, \`/tree/{ref}\` package size, and bounded \`model.safetensors\` \`flare.manifest\` decoding without downloading weights or scraping shell commands)
- \`validate_submission\` — dry-run validate \`add_cores\` or \`update_metrics\` payloads against the current catalogue
- \`submit_core\` — validate and open a GitHub Issue on \`kyonjova/hyperflare-core-catalogue\` (supports \`dryRun: true\`)

### Payload Format (\`submission.md\`)

\`\`\`markdown
${SUBMISSION_START_MARKER}
\`\`\`json
{
  "schemaVersion": 1,
  "release": {
    "mode": "existing",
    "releaseId": "deepseek-v4-1-flash-1214"
  },
  "variant": {
    "mode": "base"
  },
  "cores": [
    {
      "url": "https://huggingface.co/publisher/my-core-repo/tree/gb10",
      "hardware": "gb10",
      "tp": [2],
      "quant": {
        "method": "trellismx",
        "bpw": 2.35
      },
      "techniques": ["qad", "csf"],
      "metrics": {
        "decode_c1_tps": 42.1,
        "decode_peak_tps": 210.4,
        "decode_peak_concurrency": 16,
        "prefill_tps": 4520,
        "kld": 0.0082,
        "kld_origin": "measured",
        "context_tokens": 1048576,
        "kv_cache_tokens": 131072,
        "source": "astrolabe",
        "notes": "2x DGX Spark RoCEv2, Astrolabe Standard profile"
      }
    }
  ]
}
\`\`\`
${SUBMISSION_END_MARKER}
\`\`\`

### Updating Metrics on an Existing Core (\`mode: "update_metrics"\`)

To attach or refresh benchmark metrics on an already-listed core without re-submitting the core entry, look up \`releaseId\` and \`id\` (\`coreId\`) in \`${root}catalogue.json\` and submit:

\`\`\`markdown
${SUBMISSION_START_MARKER}
\`\`\`json
{
  "schemaVersion": 1,
  "mode": "update_metrics",
  "releaseId": "deepseek-v4-1-flash-1214",
  "coreId": "huggingface:local-inference-lab/deepseek-v4.1-flash-1214-flare:gb10:",
  "metrics": {
    "decode_c1_tps": 42.1,
    "decode_peak_tps": 210.4,
    "decode_peak_concurrency": 16,
    "prefill_tps": 4520,
    "context_tokens": 1048576,
    "kv_cache_tokens": 131072,
    "source": "astrolabe",
    "notes": "4x DGX Spark RoCEv2, Astrolabe Standard profile"
  }
}
\`\`\`
${SUBMISSION_END_MARKER}
\`\`\`

## Current Vocabularies

### Release Types (\`release.type\`)
${RELEASE_TYPES.map((t) => `\`${t}\``).join(", ")}

### Hardware (\`hardware\`)
${hwList}

### Precision Methods (\`quant.method\`, \`quant.components[].method\`)
${PRECISION_METHODS.map((m) => `\`${m}\``).join(", ")}

### Component Scopes (\`quant.components[].scope\`)
${COMPONENT_SCOPE_IDS.map((s) => `\`${s}\``).join(", ")}

### Techniques (\`techniques\`)
${TECHNIQUE_IDS.map((t) => `\`${t}\``).join(", ")}

### Allowed Hosts (\`host\`)
${Object.entries(ALLOWED_HOSTS)
  .map(([domain, id]) => `\`${id}\` (\`https://${domain}/...\`)`)
  .join(", ")}

## Validation Notes

- Fetch \`${root}catalogue.json\` first to check existing \`releases[].releaseId\` values (including barebones skeletons with \`coreCount: 0\`) and avoid duplicate \`(host, publisher, repo, hardware, build)\` entries.
- Supported hosts: \`https://huggingface.co/<publisher>/<repo>[/tree/<ref>|/blob/<ref>/<file>]\` and \`https://modelscope.cn/models/<publisher>/<repo>[/summary|/files|/tree/<ref>|/blob/<ref>/<file>|/file/view/<ref>/<file>]\` (\`www.modelscope.cn\` also accepted; HTTPS only, without query strings, fragments, empty path segments, or credentials).
- \`metrics\` is optional. \`metrics.kld\` is rejected on unquantized precisions (\`bf16\`, \`fp16\`, \`fp32\`). \`metrics.kld_origin\` (\`"measured"\` or \`"upstream"\`, optional) requires \`metrics.kld\` and distinguishes live Flare KLD from upstream-checkpoint KLD.
- Optional empirical sidecars: publishers can place \`astrolabe.json\` and/or a slim \`flare-catalogue.json\` (schema at \`${root}schema/export-metadata.schema.json\`) on the target HF branch to share benchmarks and pre-quantizer metadata without duplicating structural metadata already baked into \`model.safetensors\`.
- Benchmarks can be captured with Astrolabe (\`https://github.com/original-el8/astrolabe\`).
`;

  return new Response(text, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
};
