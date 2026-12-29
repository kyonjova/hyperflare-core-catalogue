# Hyperflare Core Catalogue

A community-maintained, searchable catalogue of compiled [Hyperflare](https://github.com/NVIDIA/hyperflare-inference) cores across NVIDIA GPU architectures (**Blackwell** SM103/SM120/SM121, **Ada Lovelace** SM89, and **Ampere** SM80/SM86/SM87).

- **Live Catalogue:** <https://kyonjova.github.io/hyperflare-core-catalogue/> · [About (`/about/`)](https://kyonjova.github.io/hyperflare-core-catalogue/about/)
- **Submit a Core / Metrics:** <https://kyonjova.github.io/hyperflare-core-catalogue/submit/>
- **RSS Feed:** [Preview & Subscribe (`/rss/`)](https://kyonjova.github.io/hyperflare-core-catalogue/rss/) · [`feed.xml`](https://kyonjova.github.io/hyperflare-core-catalogue/feed.xml)
- **Agent & API Discovery:** [`llms.txt`](https://kyonjova.github.io/hyperflare-core-catalogue/llms.txt) · [`catalogue.json`](https://kyonjova.github.io/hyperflare-core-catalogue/catalogue.json) · [`submission.schema.json`](https://kyonjova.github.io/hyperflare-core-catalogue/schema/submission.schema.json) · [`export-metadata.schema.json`](https://kyonjova.github.io/hyperflare-core-catalogue/schema/export-metadata.schema.json)
- **Docs & History:** [CONTRIBUTING.md](CONTRIBUTING.md) · [Architecture](docs/architecture.md) · [Changelog](CHANGELOG.md) · [Backlog](docs/TODO.md)

## Related Repositories

- [Hyperflare-Inference](https://github.com/NVIDIA/hyperflare-inference) — local inference server for NVIDIA GPUs built for long conversations, coding agents, and repeated tool use
- [Hyperflare-Recipes](https://github.com/local-inference-lab/hyperflare-recipes) — Blackwell (SM103/SM120/SM121) LLM, OCR, TTS, embedding, & reranker model compilation recipes
- [Hyperflare-Diffusion-Recipes](https://github.com/local-inference-lab/hyperflare-diffusion-recipes) — diffusion model compilation recipes
- [Hyperflare-Ampere-Ada-Recipes](https://github.com/local-inference-lab/hyperflare-ampere-ada-recipes) — Ampere (SM80/SM86) & Ada Lovelace (SM89) model compilation recipes

## Supported GPU Targets

| Target | Architecture | Generation | Common Hardware |
| --- | --- | --- | --- |
| `gb10` (**GB10**) | SM121 | Blackwell | DGX Spark |
| `gb202` (**GB202**) | SM120 | Blackwell | RTX 5090, RTX Pro 6000 |
| `gb300` (**GB300**) | SM103 | Blackwell | B300 |
| `ad102` (**AD102**) | SM89 | Ada Lovelace | RTX 4090, RTX 6000 Ada, L40S, L40 |
| `ad103` (**AD103**) | SM89 | Ada Lovelace | RTX 4080 Super, RTX 4080, RTX 5000 Ada |
| `ad104` (**AD104**) | SM89 | Ada Lovelace | RTX 4070 Ti, RTX 4070 Super, RTX 4070, RTX 4500 Ada, RTX 4000 Ada, L4 |
| `ad106` (**AD106**) | SM89 | Ada Lovelace | RTX 4060 Ti, RTX 2000 Ada |
| `ad107` (**AD107**) | SM89 | Ada Lovelace | RTX 4060 |
| `ga100` (**GA100**) | SM80 | Ampere | A100, A800, A30 |
| `ga102` (**GA102**) | SM86 | Ampere | RTX 3090 Ti, RTX 3090, RTX 3080 Ti, RTX 3080, RTX A6000, A40, A10/A10G |
| `ga103` (**GA103**) | SM86 | Ampere | RTX 3080 Ti Laptop, RTX 3060 Ti (GA103) |
| `ga104` (**GA104**) | SM86 | Ampere | RTX 3070 Ti, RTX 3070, RTX 3060 Ti, RTX A4000, A16 |
| `ga106` (**GA106**) | SM86 | Ampere | RTX 3060, RTX A2000 |
| `ga107` (**GA107**) | SM86 | Ampere | RTX 3050, RTX A1000, A2 |
| `ga10b` (**GA10B**) | SM87 | Ampere | Jetson Orin, Orin Nano, AGX Orin |

## Submitting a Core

1. **Web Submission Form (recommended):** Open <https://kyonjova.github.io/hyperflare-core-catalogue/submit>, select an existing release (or add a new one), enter one or more hardware targets/builds on Hugging Face (`huggingface.co`) or ModelScope (`modelscope.cn/models/...`) (with optional **Fetch hints from HF**, `flare inspect --json` paste, optional `flare-catalogue.json`/`astrolabe.json` sidecar auto-fill, and Astrolabe benchmark parsing), and click **Submit via GitHub Issue**. The `submission.yml` workflow validates the payload and opens a clean pull request for maintainer review. You can also use **Update benchmarks / metrics** mode on `/submit` to attach metrics to an existing core.
2. **Local stdio MCP Server (for AI coding agents):** Run `npm run --silent mcp` to expose `search_cores`, `list_releases`, `parse_astrolabe`, `inspect_hf_repo`, `validate_submission`, and `submit_core` over JSON-RPC 2.0 stdio with zero hosted infrastructure (authenticates `submit_core` via `GITHUB_TOKEN`, `GH_TOKEN`, or `gh auth token`).
3. **Direct Pull Request:** Edit or add a YAML file under `cores/` following [CONTRIBUTING.md](CONTRIBUTING.md) and open a pull request against `main`.

### Connecting an MCP Client (Claude Code, Cursor, etc.)

```json
{
  "mcpServers": {
    "hyperflare-core-catalogue": {
      "command": "npm",
      "args": ["run", "--silent", "mcp"],
      "cwd": "/path/to/hyperflare-core-catalogue"
    }
  }
}
```

Pass `--catalogue-url` via `--` (`npm run --silent mcp -- --catalogue-url https://kyonjova.github.io/hyperflare-core-catalogue/catalogue.json`, or `"args": ["run", "--silent", "mcp", "--", "--catalogue-url", "..."]`, or set `CATALOGUE_URL`) to query the live published site instead of a local `cores/` checkout. Set `dryRun: true` on `submit_core` to preview the exact validated GitHub Issue payload without opening an issue.

## Data Layout

Catalogue entries are stored as one YAML file per upstream base-model release under `cores/{company}/{release}.yml`:

```text
cores/
  deepseek/
    deepseek-v4-1-flash-1214.yml
  google/
    gemma-4-31b-it.yml
  qwen/
    qwen-image-2-1.yml
```

- Derivatives and fine-tunes (such as Warmind, Artemis, Spectre, or Turbo checkpoints) are modeled as `variants` inside their base release file.
- Recipe-seeded barebones release skeletons (`cores: []`) appear in the `/submit` form dropdown while staying hidden on the public catalogue grid until populated.
- See [CONTRIBUTING.md](CONTRIBUTING.md) for the complete schema, vocabularies, duplicate-identity rules, and maintainer review checklist.

## Local Development & Validation

Requires Node.js `>=22.0.0`.

```bash
npm install
npm run validate    # Validate cores/**/*.yml, recipe-suggestions.json, trusted-publishers.json, and recommendations.json
npm test            # Run unit & integration tests (Vitest)
npm run fetch:hub   # Refresh Hugging Face & ModelScope Hub metadata + model.safetensors manifest stats (dist/hub-metadata.json)
npm run discover    # Check trusted publishers for new cores & detect drift on existing repos
npm run --silent mcp # Start local stdio MCP server (JSON-RPC 2.0)
npm run dev         # Start local Astro development server
npm run build       # Build static catalogue site into dist/
```

Additional helper commands:

```bash
npm run typecheck   # Run TypeScript typechecking
npm run build:data  # Emit dist/catalogue.json
```

## GitHub Repository Setup

To enable the full automated deployment and Issue-to-PR submission flow:

1. **GitHub Pages:** Set **Settings → Pages → Source** to **GitHub Actions** (`.github/workflows/deploy.yml` builds and publishes daily and on pushes to `main`).
2. **Labels:** Ensure the `core-submission` label exists in **Issues → Labels** (`.github/workflows/discover.yml` automatically creates `catalogue-sync` on first run).
3. **GitHub App Secrets (recommended):** Configure repository secrets `SUBMISSION_APP_ID` and `SUBMISSION_APP_PRIVATE_KEY` for a repo-scoped GitHub App with `contents: write`, `issues: write`, and `pull-requests: write` permissions so PRs opened by `.github/workflows/submission.yml` automatically trigger `.github/workflows/ci.yml`. (If omitted, the workflow falls back to `GITHUB_TOKEN`.)

## License

The catalogue site, scripts, and YAML metadata in this repository are licensed under the [MIT License](LICENSE). Each linked Hyperflare core and upstream model remains subject to its own license on Hugging Face or ModelScope.
