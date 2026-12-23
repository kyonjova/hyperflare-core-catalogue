# Hyperflare Core Catalogue

A community-maintained, searchable catalogue of compiled [Hyperflare](https://github.com/NVIDIA/hyperflare-inference) cores across NVIDIA GPU targets (**GB10** / SM121, **GB202** / SM120, **GB300** / SM103, and **GA10B** / SM87).

- **Live Catalogue:** <https://kyonjova.github.io/hyperflare-core-catalogue/>
- **Submit a Core:** <https://kyonjova.github.io/hyperflare-core-catalogue/submit/>
- **Agent & API Discovery:** [`llms.txt`](https://kyonjova.github.io/hyperflare-core-catalogue/llms.txt) · [`catalogue.json`](https://kyonjova.github.io/hyperflare-core-catalogue/catalogue.json) · [`submission.schema.json`](https://kyonjova.github.io/hyperflare-core-catalogue/schema/submission.schema.json)
- **Contribution & Schema Guide:** [CONTRIBUTING.md](CONTRIBUTING.md)

## Related Repositories

- [Hyperflare-Inference](https://github.com/NVIDIA/hyperflare-inference) — local inference server for NVIDIA GPUs built for long conversations, coding agents, and repeated tool use
- [Hyperflare-Recipes](https://github.com/local-inference-lab/hyperflare-recipes) — LLM & OCR model compilation recipes
- [Hyperflare-Diffusion-Recipes](https://github.com/local-inference-lab/hyperflare-diffusion-recipes) — diffusion model compilation recipes

## Supported GPU Targets

| Target | Architecture | Common Hardware |
| --- | --- | --- |
| `gb10` (**GB10**) | SM121 | DGX Spark |
| `gb202` (**GB202**) | SM120 | RTX 5090, RTX Pro 6000 |
| `gb300` (**GB300**) | SM103 | B300 |
| `ga10b` (**GA10B**) | SM87 | Jetson Orin, Orin Nano, AGX Orin |

## Submitting a Core

1. **Web Submission Form (recommended):** Open <https://kyonjova.github.io/hyperflare-core-catalogue/submit>, select an existing release (or add a new one), enter one or more hardware targets/builds, and click **Submit via GitHub Issue**. The `submission.yml` workflow validates the payload and opens a clean pull request for maintainer review.
2. **Direct Pull Request:** Edit or add a YAML file under `cores/` following [CONTRIBUTING.md](CONTRIBUTING.md) and open a pull request against `main`.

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
npm run validate    # Validate cores/**/*.yml, recipe-suggestions.json, and trusted-publishers.json
npm test            # Run unit & integration tests (Vitest)
npm run fetch:hub   # Refresh Hugging Face Hub metadata cache (dist/hub-metadata.json)
npm run discover    # Check trusted publishers for new cores & detect drift on existing repos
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
2. **Submission Label:** Ensure the `core-submission` label exists in **Issues → Labels**.
3. **GitHub App Secrets (recommended):** Configure repository secrets `SUBMISSION_APP_ID` and `SUBMISSION_APP_PRIVATE_KEY` for a repo-scoped GitHub App with `contents: write`, `issues: write`, and `pull-requests: write` permissions so PRs opened by `.github/workflows/submission.yml` automatically trigger `.github/workflows/ci.yml`. (If omitted, the workflow falls back to `GITHUB_TOKEN`.)

## License

The catalogue site, scripts, and YAML metadata in this repository are licensed under the [MIT License](LICENSE). Each linked Hyperflare core and upstream model remains subject to its own license on Hugging Face.
