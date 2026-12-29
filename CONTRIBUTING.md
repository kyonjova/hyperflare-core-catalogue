# Contributing to Hyperflare Core Catalogue

Thank you for helping keep the Hyperflare Core Catalogue accurate and up to date!

All catalogue entries live as YAML files under `cores/` and are reviewed by maintainers via pull request before publication.

## Ways to Submit a Core

1. **Web Submission Form (recommended)**: Use the **Submit a core** form on the catalogue site. It validates your input against the schema, supports adding multiple hardware targets or builds at once, includes an optional **Fetch hints from HF** helper (non-destructive metadata check for Hugging Face branches, hardware, TP, quant, and optional `flare-catalogue.json`/`astrolabe.json` sidecars), a `flare inspect --json` paste helper, and an Astrolabe benchmark parser, and opens a prefilled GitHub Issue that automatically turns into a pull request. You can also switch to **Update benchmarks / metrics** mode to add or refresh metrics on an existing core.
2. **Local stdio MCP Server**: Connect an MCP client via `npm run --silent mcp` and call `inspect_hf_repo`, `validate_submission`, and `submit_core` (attributed to your own `GITHUB_TOKEN` or `gh auth login` account).
3. **Direct Pull Request**: Edit an existing file under `cores/{company}/{release}.yml` (or add a new release file) and open a pull request directly against `main`.

## Directory Layout & Naming

```text
cores/
  deepseek/
    deepseek-v4-1-flash-1214.yml
  google/
    gemma-4-31b-it.yml
  qwen/
    qwen-image-2-1.yml
```

- **Path format**: `cores/{company}/{release}.yml`.
- **Slugs**: Lowercase letters, digits, and hyphens only. Replace dots in version numbers with hyphens (e.g. `4.1` → `4-1`, `3.8` → `3-8`).
- **One file per upstream base-model release**: Fine-tunes, steering sidecars, and derivatives (such as Warmind, Artemis, Spectre, or Turbo checkpoints) belong in the base release file under `variants`, not as separate release files.
- **Release ID uniqueness**: The filename without `.yml` is the release ID and must be unique across the entire `cores/` tree.

## YAML Schema Reference

### Release file fields

| Field | Required | Description |
| --- | --- | --- |
| `name` | yes | Display name of the upstream model release. |
| `company` | yes | Organization that published the upstream base model. |
| `family` | yes | Model family label used for grouping and display. |
| `type` | yes | `llm`, `diffusion`, `ocr`, `tts`, `embedding`, or `reranker`. |
| `base_model` | yes | Hugging Face (`https://huggingface.co/<owner>/<repo>`) or ModelScope (`https://modelscope.cn/models/<owner>/<repo>`) URL of the upstream base-model repository. |
| `variants` | no | Map of `<variant-slug>` → `{ name, base_model? }`. `base` is implicit and reserved. Use variant `base_model` when a variant derives from another checkpoint (e.g. a fine-tune of another variant). |
| `cores` | yes | List of core entries. `cores: []` is allowed for barebones recipe-seeded release skeletons (these appear in the `/submit` form so contributors can attach the first core easily, while staying hidden from the public catalogue grid until populated). |

### Core entry fields

| Field | Required | Description |
| --- | --- | --- |
| `url` | yes | Canonical Hugging Face (`https://huggingface.co/<owner>/<repo>[/tree/<rev>\|/blob/<rev>/<file>]`) or ModelScope (`https://modelscope.cn/models/<owner>/<repo>[/files\|/tree/<rev>\|/blob/<rev>/<file>\|/file/view/<rev>/<file>]`) link provided by the publisher. Do not invent a branch URL that does not exist. |
| `hardware` | yes | Target GPU die from the hardware vocabulary (`gb10`, `gb202`, `ad102`, `ga102`, etc.). Must come from the core's documentation, not guessed from branch/repo names. |
| `build` | no | Optional lowercase slug distinguishing multiple builds in the **same repository for the same `hardware`** (e.g. `tp2-trellismx` vs `tp4-mxfp4`, or `nvfp4` vs `fp8`). Omit when a repo has only one build for that die. |
| `variant` | no | Variant slug declared in `variants`, or omit for `base`. |
| `tp` | yes | Non-empty list of distinct positive integers (e.g. `[2]`, `[3, 4]`, `[8]`, `[16]`). All TP sizes on one entry must share the exact same `hardware`, `variant`, and `quant` recipe. |
| `added` | yes | ISO date string `YYYY-MM-DD` (quote or format cleanly; must be a valid calendar date). |
| `quant.method` | yes | Primary weight precision/quantization method from the vocabulary below. Use `unknown` when the model card does not establish it—never guess from repo names. |
| `quant.bpw` | no | Positive number when the core's documentation explicitly states average bits per weight. |
| `quant.components` | no | List of `{ scope, method, bpw? }` for component precisions that differ from `quant.method`. |
| `quant.details` | no | Recipe notes. **Required** when `quant.method` is `mixed` or `other`, or when a component uses `scope: other`. |
| `techniques` | no | List of non-quantization techniques from the vocabulary below (e.g. `[qad, csf]`). |
| `metrics` | no | Optional performance, KLD, and context/KV cache metrics block (see below). |
| `notes` | no | Short factual note about the core. |

### Performance & quality metrics (`metrics`)

All fields in `metrics` are optional—omit the block or any individual field when unavailable. For reproducible Hyperflare throughput benchmarks, we recommend [Astrolabe](https://github.com/original-el8/astrolabe); the `/submit` form includes a built-in paste parser for Astrolabe's Discord summary card (`y`) and JSON reports.

| Field | Type / Constraint | Description |
| --- | --- | --- |
| `decode_c1_tps` | positive number | Single-request (`C=1`) decode throughput in tokens/sec. |
| `decode_peak_tps` | positive number | Peak multi-concurrency aggregate decode throughput in tokens/sec. |
| `decode_peak_concurrency` | positive integer | Concurrency level (`C#`) for `decode_peak_tps` (requires `decode_peak_tps`). |
| `prefill_tps` | positive number | Cold prefill throughput in tokens/sec (or peak encode throughput for `embedding`/`reranker` cores). |
| `kld` | number `>= 0` | KL divergence vs. unquantized reference weights (**quantized cores only**—disallowed when `quant.method` is `bf16`, `fp16`, or `fp32`). |
| `kld_origin` | `measured` \| `upstream` | Optional provenance for `kld` (requires `kld`). Use `measured` when measured directly on the compiled Flare core, or `upstream` when inherited from the source quantized checkpoint (e.g. EXL3/TrellisMX). |
| `context_tokens` | positive integer | Maximum context length in tokens (e.g. `262144` or `1048576`). |
| `kv_cache_tokens` | positive integer | Concurrent KV cache capacity in tokens (e.g. `131072`). |
| `source` | `astrolabe` \| `publisher` | Provenance of the reported metrics. |
| `notes` | string (max 500 chars) | Concise test-condition or topology note (e.g. `"4x DGX Spark RoCEv2, Astrolabe Standard profile"`). |

### Duplicate identity rule

Each core is uniquely identified by `(host, publisher, repo, hardware, build ?? "")` (case-insensitive, ignoring URL path/revision).

- Multiple hardware targets in one repo → separate entries (one per `hardware`).
- Multiple TP sizes sharing the same hardware, variant, and quant → one entry with `tp: [3, 4]`.
- Multiple distinct builds for the **same** hardware in one repo (e.g. different quants or TP-specific quant recipes) → separate entries where **every** entry in that group specifies a unique non-empty `build` slug.

## Vocabularies

### Hardware targets

| Value | Display | Architecture | Generation | Common aliases |
| --- | --- | --- | --- | --- |
| `gb10` | GB10 | SM121 | Blackwell | DGX Spark, Spark |
| `gb202` | GB202 | SM120 | Blackwell | RTX 5090, RTX Pro 6000 |
| `gb300` | GB300 | SM103 | Blackwell | B300 |
| `ad102` | AD102 | SM89 | Ada Lovelace | RTX 4090, RTX 6000 Ada, L40S, L40 |
| `ad103` | AD103 | SM89 | Ada Lovelace | RTX 4080 Super, RTX 4080, RTX 5000 Ada |
| `ad104` | AD104 | SM89 | Ada Lovelace | RTX 4070 Ti, RTX 4070 Super, RTX 4070, RTX 4500 Ada, RTX 4000 Ada, L4 |
| `ad106` | AD106 | SM89 | Ada Lovelace | RTX 4060 Ti, RTX 2000 Ada |
| `ad107` | AD107 | SM89 | Ada Lovelace | RTX 4060 |
| `ga100` | GA100 | SM80 | Ampere | A100, A800, A30 |
| `ga102` | GA102 | SM86 | Ampere | RTX 3090 Ti, RTX 3090, RTX 3080 Ti, RTX 3080, RTX A6000, RTX A5500, RTX A5000, RTX A4500, A40, A10, A10G |
| `ga103` | GA103 | SM86 | Ampere | RTX 3080 Ti Laptop, RTX 3060 Ti (GA103) |
| `ga104` | GA104 | SM86 | Ampere | RTX 3070 Ti, RTX 3070, RTX 3060 Ti, RTX A4000, A16 |
| `ga106` | GA106 | SM86 | Ampere | RTX 3060, RTX A2000 |
| `ga107` | GA107 | SM86 | Ampere | RTX 3050, RTX A1000, A2 |
| `ga10b` | GA10B | SM87 | Ampere | Jetson Orin, Orin Nano, AGX Orin |

### Precision / quantization methods (`quant.method` and `quant.components[].method`)

| Value | Meaning |
| --- | --- |
| `fp32` | Full-precision FP32 (primarily for components such as routers/norms). |
| `bf16` | Unquantized BF16 precision. |
| `fp16` | Unquantized FP16 precision (common in diffusion VAEs/text encoders). |
| `bf12` | BF12 (12-bit float) precision. |
| `fp8` | FP8 weights/cache, unscaled or generically reported. |
| `mxfp8` | MXFP8 block-scaled FP8 weights. |
| `int8` | 8-bit integer quantization. |
| `fp4` | Generic FP4 when the specific scheme is not established. |
| `mxfp4` | MXFP4 block-scaled FP4 weights. |
| `nvfp4` | NVIDIA FP4 block-scaled weights. |
| `int4` | 4-bit integer quantization. |
| `exl3` | EXL3 quantization. |
| `trellismx` | TrellisMX quantization. |
| `prq` | PRQ family (e.g. PRQ2/NRV1). |
| `bvt` | BVT (Blackwell-Vernier-Trellis) quantization family. |
| `cptc` | CPTC (e.g. CPTC-E2M1) sub-3-bit quantization. |
| `vlce8` | VLC-E8 (Variable-Length E8 Lattice) quantization. |
| `ternary` | Ternary / ~1.5–1.625 bpw quantization (e.g. PTQ1_0). |
| `mixed` | Multiple weight encodings with no single bulk method (`quant.details` required). |
| `other` | Method not yet in the vocabulary (`quant.details` required; consider extending the vocabulary via PR). |
| `unknown` | Not established by publisher documentation. |

**Not quantization methods**: `flare`, `hyperflare`, hardware/SM names (`gb10`, `sm121`), TP ranks (`tp2`), variant names (`warmind`, `turbo`), or techniques (`qad`, `csf`).

### Component scopes (`quant.components[].scope`)

Strict extendable vocabulary (extend via PR as new component types appear):

- `lm_head` — LM head
- `embeddings` — Embeddings
- `mtp_head` — MTP head
- `vision_tower` — Vision tower
- `kv_cache` — KV cache
- `router` — MoE router
- `shared_experts` — Shared experts
- `text_encoder` — Text encoder
- `vae` — VAE
- `other` — Other (`quant.details` required)

### Techniques (`techniques`)

- `qad` — Quantization-aware distillation
- `qat` — Quantization-aware training
- `csf` — Expert-scale compression

### Allowed hosts

- `huggingface.co` (`huggingface`) — `https://huggingface.co/<owner>/<repo>` (plus `/tree/<rev>` or `/blob/<rev>/<file>`)
- `modelscope.cn` / `www.modelscope.cn` (`modelscope`) — `https://modelscope.cn/models/<owner>/<repo>` (plus `/summary`, `/files`, `/tree/<rev>`, `/blob/<rev>/<file>`, or `/file/view/<rev>/<file>`)

## Example Release File

```yaml
name: DeepSeek V4.1 Flash 1214
company: DeepSeek
family: DeepSeek
type: llm
base_model: https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1214

variants:
  warmind-duo:
    name: Warmind Duo 1214

cores:
  - url: https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md
    hardware: gb10
    tp: [3, 4]
    added: 2026-12-20
    quant:
      method: mxfp4
    techniques: [csf]
  - url: https://huggingface.co/allenc87/DeepSeek-V4.1-Flash-1214-TrellisMX-2.35bpw-FLARE-GB10
    hardware: gb10
    tp: [2]
    added: 2026-12-20
    quant:
      method: trellismx
      bpw: 2.35
      components:
        - scope: lm_head
          method: bf12
    techniques: [qad, csf]
    metrics:
      decode_c1_tps: 42.1
      decode_peak_tps: 210.4
      decode_peak_concurrency: 16
      prefill_tps: 4520
      kld: 0.0082
      context_tokens: 1048576
      kv_cache_tokens: 131072
      source: astrolabe
      notes: 4x DGX Spark RoCEv2, Astrolabe Standard profile
```

## Maintainer Review Checklist

Before merging any PR to `main`, verify:

- [ ] The core URL resolves (including any referenced branch) and points to a genuine Hyperflare core for the stated GPU die.
- [ ] `hardware` matches the core's documentation (a branch or repo name is only a hint).
- [ ] `base_model`, release placement, and `variant` lineage match publisher metadata.
- [ ] `tp`, `quant.method`, `quant.bpw`, `quant.components`, and `techniques` match the model card (`unknown` used where undocumented).
- [ ] Optional `metrics` (if present) have accurate `source` attribution (`astrolabe` or `publisher`), valid units, and never include `kld` on unquantized (`bf16`/`fp16`/`fp32`) cores.
- [ ] No duplicate core or release entry is introduced, and `build` slugs are used properly if a repo has multiple builds for the same die.
- [ ] For new releases, the `cores/{company}/{release}.yml` slug is clean and consistent with existing company folders.
- [ ] Display names, `quant.details`, and `notes` are clear and accurate.

## Optional Empirical Sidecars (`astrolabe.json` & `flare-catalogue.json`)

Every compiled Hyperflare core already carries its structural truth (hardware/SM architecture, deployments, TP, static VRAM per GPU, RAM offload, max sequence, vision/speculative/tools/reasoning flags) inside `model.safetensors`, and `publisher.json` stays strictly cryptographic.

If you publish cores on Hugging Face and want contributors or agents to pick up empirical benchmarks or external pre-quantizer details automatically (without duplicating structural fields), you can optionally place either or both files on the target branch:

- **`astrolabe.json`**: Standard `AstrolabeReport` JSON produced by `astrolabe run --json astrolabe.json`.
- **`flare-catalogue.json`**: Optional slim empirical sidecar validated against `/schema/export-metadata.schema.json` (accepting only `schema_version: 1`, `base_model`, `variant`, `quant`, `techniques`, `metrics` including `kld_origin`, and `notes` — never shell commands).

## Trusted Publisher Discovery (`data/trusted-publishers.json`) & Curated Picks (`data/recommendations.json`)

Maintainers maintain a watchlist of Hugging Face publishers in `data/trusted-publishers.json` and curated Good / Better / Best Guided Mode recommendations in `data/recommendations.json` (validated in CI so stale `core_id` references are caught immediately). A daily workflow (`.github/workflows/discover.yml`) scans listed publishers for new compiled Hyperflare cores (noting any `flare-catalogue.json` / `astrolabe.json` sidecars) and checks all catalogued repositories for new hardware branches, TP deployments, or unlisted build branches. To add a publisher or dismiss an archived branch (`owner/repo@branch`), open a pull request updating `data/trusted-publishers.json`.

## Local Development & Validation

```bash
npm install
npm run typecheck  # Run TypeScript strict typechecking
npm run validate   # Validate cores/**/*.yml, recipe-suggestions.json, and trusted-publishers.json
npm test           # Run unit & integration tests (Vitest)
npm run discover   # Check trusted publishers for new cores and catalogued repo drift
npm run dev        # Run the local catalogue site
```
