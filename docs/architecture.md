# Hyperflare Core Catalogue: data structure, static site, and submissions

**Status:** reviewed design (all open questions resolved), 2026-12-20.

## Purpose

The repository is a curated catalogue of Hyperflare (Flare) inference cores for
NVIDIA GB10 and other supported GPU targets. The catalogue is currently a
single README list. This design moves the catalogue into per-model YAML files,
serves a static GitHub Pages site over that data, and accepts new cores
through GitHub with maintainer approval before publication.

The repository is `hyperflare-core-catalogue`; the expected Pages URL is
`https://kyonjova.github.io/hyperflare-core-catalogue/` unless a custom domain
is configured.

## Goals

- Keep one structured source of truth for the catalogue under `cores/`.
- Provide a static site with faceted filtering, text search, sorting, and
  shareable filter URLs.
- Let anyone submit a core without needing to edit YAML; route every
  submission through maintainer review.
- Avoid file sprawl: one YAML file per upstream model release, not per core.
- Treat quantization as data, separate from the runtime and from unrelated
  technique names.
- Treat the target hardware as a first-class dimension. One repository may
  publish builds for GB10, GB202, GB300, or other targets, and different
  publishers lay out those builds differently.
- Support Hugging Face now and another core host (ModelScope is the expected
  candidate) later.
- Replace the README core list with project documentation that points at the
  site and the submission process.

## Non-goals

- No server, database, user accounts, or non-GitHub moderation interface.
- The site does not host, verify, benchmark, or run cores.
- Automated checks do not establish that a core works, that its quantization
  claim is accurate, or that its base-model lineage is correct. Maintainers
  verify those.

## Decisions

- YAML files under `cores/` are the source of truth. The README is rewritten as
  project documentation and no longer lists cores.
- The directory and file naming are `cores/{company}/{release}.yml`.
- One file covers one upstream base-model release and every known core derived
  from it, including fine-tunes and quantized derivatives. Derived models are
  recorded as variants inside that file.
- `type` is `llm`, `diffusion`, or `ocr`.
- Hyperflare/Flare is the runtime and package format, not a quantization method.
- Each core entry describes one core build for one target hardware family. The
  hardware target is explicit data; it is not derived from a branch name,
  repository name, or TP label. A repository that publishes builds for several
  targets produces several entries.
- The core's host (Hugging Face, ModelScope) and the core's publisher (the
  account or organization that published it) are separate filter dimensions.
- Submission approval is the maintainer merge to `main`. The site deploys only
  from `main`, so an unapproved submission never appears on the site.

## Data model

### Directory layout

```text
cores/
  deepseek/
    deepseek-v4-1-flash-1017.yml
    deepseek-v4-1-flash-1214.yml
  google/
    gemma-4-31b-it.yml
  minimax/
    minimax-m3-1-flash.yml
  mistral/
    nemochonk-flash-422b-a24b-preview.yml
    nemochonk-nano-95b-a7b-preview.yml
  qwen/
    qwen-image-2-1.yml
    qwen4-35b-a3b.yml
    qwen3-8-flash-next.yml
  thinkingmachines/
    inkling-2-mini.yml
    inkling-2-small.yml
  tongyi/
    z-image-turbo.yml
  zai/
    glm-5-3-flash.yml
```

Rules:

- Folder and file names are lowercase slugs using letters, digits, and hyphens.
  Dots in version numbers are replaced with hyphens (for example `4.1` ->
  `4-1`, `3.8` -> `3-8`) so versions stay unambiguous.
- The file name without `.yml` is the model release identifier. It appears in
  URLs and deep links and does not change when display text changes.
- The folder is `{company}`. The YAML carries the display names `company` and
  `family` so Company -> Family filtering works without extra directory depth.
- Default slugify rule for new submissions: lowercase, replace `.` and
  non-alphanumeric runs with `-`, collapse repeated `-`, and trim leading or
  trailing `-`. When a submission introduces a new release, the submission
  service reuses an existing `cores/{company}/` folder if a matching `company`
  display name already exists, and otherwise proposes
  `cores/{slug(company)}/{slug(name)}.yml`. Validation enforces slug format and
  global uniqueness of `{release}` (not a strict formula), so maintainers can
  adjust a proposed path during PR review before merging.
- Known companies, families, and supported model names from
  `hyperflare-recipes` and `hyperflare-diffusion-recipes` can be pre-seeded as
  barebones release skeleton files under `cores/` with `cores: []` (as well as
  in `data/recipe-suggestions.json`). Barebones skeletons appear in
  `catalogue.releases` for the `/submit` form so contributors can select an
  existing release without re-entering metadata, while contributing zero cards
  to the public catalogue grid until at least one verified core entry is added.
- A release file is created for an upstream base model. A fine-tune, a
  steering sidecar variant, or a derivative that upstream metadata identifies
  as derived from that base model is a variant in the same file.

### Release file fields

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Display name of the release. |
| `company` | yes | Organization that published the upstream base model. |
| `family` | yes | Model family label used for grouping and display. |
| `type` | yes | `llm`, `diffusion`, or `ocr`. |
| `base_model` | yes | URL of the upstream base-model repository. |
| `variants` | no | Mapping of variant id to metadata. The id `base` is implicit and cannot be redeclared. |
| `cores` | yes | List of core entries (`cores: []` is allowed for barebones recipe-seeded release skeletons, which appear in the submission form but not in the public catalogue grid until populated). |

A variant entry has a required `name` and an optional `base_model` URL. The
latter identifies the checkpoint a variant derives from when it is not the
file's `base_model`, such as a fine-tune of another variant.

### Core entry fields

| Field | Required | Meaning |
| --- | --- | --- |
| `url` | yes | Link to the core on its host. May be the repository root, a branch, or a branch's README path. |
| `hardware` | yes | Target GPU die from the vocabulary below, for example `gb10`, `gb202`, or `gb300`. |
| `build` | no | Optional lowercase slug distinguishing multiple builds in the same repository for the same `hardware` (e.g. `tp2-trellismx`, `fp8`). Omit when a repo has only one build for that hardware target. |
| `variant` | no | Variant id; defaults to `base`. Must name a declared variant or `base`. |
| `tp` | yes | Tensor-parallel degree(s) the core supports, as a list of positive integers (e.g. `[2]`, `[3, 4]`, `[8]`, `[16]`). All listed TP values must share the same `hardware`, `variant`, and `quant` recipe. |
| `added` | yes | ISO date (`YYYY-MM-DD`) when the core was added to the catalogue. The submission workflow sets it; migration backfills it. |
| `quant.method` | yes | Primary model-weight quantization method from the vocabulary below. |
| `quant.bpw` | no | Average bits per weight when the source states it. |
| `quant.components` | no | Component-specific precisions; each has a `scope` and a `method` from the weight-method vocabulary, plus optional `bpw`. |
| `quant.details` | no | Recipe detail, component nuance, or the reason `mixed`/`other`/`unknown` applies. |
| `techniques` | no | List of filterable non-quantization techniques, for example `[qad]`. |
| `notes` | no | Any other short fact about the core. |

Derived values, not stored in YAML:

- `host`, `publisher`, `repo`, and the link target come from `url`. For
  `https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md`
  the host is `huggingface`, publisher `local-inference-lab`, repo
  `DeepSeek-V4.1-Flash-1214-FLARE`, and the remainder is the link target.
- The release id comes from the path under `cores/`.
- A core's identity for duplicate detection is `(host, publisher, repo,
  hardware, build ?? "")`, compared case-insensitively and ignoring revision,
  path, query, and fragment. One repository hosting multiple TP ranks that
  share the same `hardware`, `variant`, and `quant` recipe is one core entry
  with multiple `tp` values (rendered as one card). Separate hardware targets
  produce separate entries. If one repository exposes two or more distinct
  builds for the same `hardware` target (for example different quantizations,
  TP-specific quant recipes, or different variants on separate branches or
  subfolders), every entry for that `(host, publisher, repo, hardware)` tuple
  must specify a distinct non-empty `build` slug.

Allowed hosts are currently restricted to `huggingface.co`. The schema and
parser keep `host` as an extensible string (not a hard-coded Hugging Face
assumption) so additional hosts such as `modelscope.cn` can be added later
without breaking the data model.

### Hardware targets

`hardware` identifies the target GPU die a core build runs on. Initial values:

| Value | Display | Architecture | Search / display aliases |
| --- | --- | --- | --- |
| `gb10` | GB10 | SM121 | DGX Spark, Spark |
| `gb202` | GB202 | SM120 | RTX 5090, RTX Pro 6000 |
| `gb300` | GB300 | SM103 | B300 |

No runtime version or compatibility field is tracked. The value comes from the
core's own hardware claim (its documentation, release notes, or card metadata),
not from its branch name. Publication layouts differ:

- Some repositories keep the target in the repository name and publish the
  core on `main`, for example the [Gemma 4 31B IT
  core](https://huggingface.co/rickybrent/Gemma-4-31B-IT-NVFP4-HYPERFLARE-TP1-gb10).
- Some target-specific repositories use a plain `tree/main` link, for example
  the [DeepSeek V4.1 Flash 1214 TrellisMX
  core](https://huggingface.co/allenc87/DeepSeek-V4.1-Flash-1214-TrellisMX-2.35bpw-FLARE-GB10/tree/main).
- Some repositories publish one branch per target, for example `gb10` and
  `gb202` in
  `eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE`.
- Other repositories encode target and TP in the repository name and have no
  corresponding branch.

The entry URL is the navigation path the publisher provides for that target.
`hardware` and `tp` remain the canonical filter values. Do not invent a branch
URL that does not exist, and do not treat a branch name as the hardware field.
The architecture is derived from the hardware vocabulary and is exposed as a
filter alongside the hardware target.

### Variants

A variant groups cores that use different weights from the release's base
model. The README's Warmind entries, the TheDrummer Gemma fine-tunes, and
Qwen-Image-2.1 Turbo are variants under this rule. A quantized derivative that
keeps the base model's identity, such as the CSF-QAD Qwen3.8-Flash-Next core,
stays a core of the `base` variant; its quantization details belong in `quant`,
and QAD and CSF belong in `techniques` when recorded.

Conditions such as `QAD`, `CSF`, and speculation features do not create
variants by themselves. Fine-tunes stay in the base release file. If a
derivative later turns out to be a separately published base model with its own
release lineage, it can be promoted to its own file; the old file keeps a
variant entry or a link during migration.

### Quantization

`quant` records precision at three levels:

- `quant.method` is the primary encoding of the model's bulk weights.
- `quant.bpw` is the average bits per weight when the source states it.
- `quant.components` records component-specific precisions that differ from the
  primary method, such as `lm_head` at `bf12`, `mtp_head` at `mxfp8`,
  `vision_tower` at `bf16`, or `kv_cache` at `bf16`. Each component has a
  `scope` from the strict extendable component-scope vocabulary below and a
  `method` from the precision vocabulary (plus optional `bpw`). Component
  precisions are shown in the core detail view and are not a top-level filter
  in v1.

Techniques that are not weight encodings, such as QAD and CSF, are recorded in
the core-level `techniques` list and are filterable. They do not change the
primary quantization method.

Precision / weight-method vocabulary:

| Value | Meaning |
| --- | --- |
| `fp32` | Full-precision FP32 (mainly used in `quant.components`, e.g. routers/norms). |
| `bf16` | Unquantized BF16 precision. |
| `fp16` | Unquantized FP16 precision (common in diffusion VAEs/text encoders or components). |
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
| `prq` | PRQ family (for example PRQ2/NRV1). |
| `mixed` | More than one weight encoding with no single primary method; `details` is required. |
| `other` | A method not yet in the vocabulary; `details` is required. |
| `unknown` | Not yet established. |

Component-scope vocabulary (strict, extended via PR as new component types appear):

| Value | Display |
| --- | --- |
| `lm_head` | LM head |
| `embeddings` | Embeddings |
| `mtp_head` | MTP head |
| `vision_tower` | Vision tower |
| `kv_cache` | KV cache |
| `router` | MoE router |
| `shared_experts` | Shared experts |
| `text_encoder` | Text encoder |
| `vae` | VAE |
| `other` | Other (explain in `quant.details`) |

Values are derived from the core's model card or other publisher information,
not guessed from the repository name. When the card does not establish the
method, the entry uses `unknown` and the site labels it that way. New methods
extend the vocabulary instead of being encoded in free text.

For a mixed-precision core, record the bulk method when one exists and put the
other encodings in `quant.components`; use `mixed` when there is no single bulk
method. The 35 repositories currently listed expose tags for `bf16`, `bf12`,
`fp8`, `mxfp8`, `fp4`, `mxfp4`, `nvfp4`, `exl3`, `trellismx`, and `prq`, plus
subtypes such as `hybrid-trellismx` and `prq2_nrv1_h128` that fit those
families. Tags for KV caches, draft heads, PLE embeddings, and vision towers
describe components rather than the primary method.

Techniques vocabulary:

| Value | Meaning |
| --- | --- |
| `qad` | Quantization-aware distillation; recorded on the core and exposed as a filter. |
| `csf` | Expert-scale compression; recorded on the core and exposed as a filter. |

The technique list is extended as new named techniques appear.

Not quantization methods, and therefore not values of `quant.method`:
`flare`, `hyperflare`, `gb10`, `gb202`, `gb300`, `dgx-spark`, `sm103`, `sm120`,
`sm121`, `tp1`/`tp2`/`tp3`/`tp4`, `mtp`, `dspark`, `warmind`, `turbo`,
`vision`, and `multimodal`. Some describe the runtime, hardware, parallelism, a
variant, or an operational technique. `qad` and `csf` go in `techniques`.

`bpw` is recorded only when the core's documentation states a number. It is not
computed from tensor metadata or inferred from a method name.

### Example release file

Partial contents of `cores/deepseek/deepseek-v4-1-flash-1214.yml`:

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
    techniques: [qad, csf]
  - url: https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/gb10
    hardware: gb10
    tp: [2]
    added: 2026-12-20
    quant:
      method: prq
      details: PRQ2/NRV1 hybrid with per-layer bit allocation
  - url: https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/gb202
    hardware: gb202
    tp: [2]
    added: 2026-12-20
    quant:
      method: prq
      details: PRQ2/NRV1 hybrid with the published GB202 recipe
  - url: https://huggingface.co/JMNI-Labs/DeepSeek-V4.1-Flash-1214-WARMIND-DUO-FLARE-GB10
    hardware: gb10
    variant: warmind-duo
    tp: [4]
    added: 2026-12-20
    quant:
      method: mxfp4
    techniques: [csf]
```

The example's quantization values come from the current Hugging Face model
tags; the migration still verifies them against the cards. The two eidonix
entries show one repository contributing cores for two hardware targets. The
second target is part of the initial migration, which includes non-GB10
targets.

### Proposed placement of the current catalogue

Lineage below was checked against Hugging Face `base_model` metadata on
2026-12-20 where that metadata exists. The current README lists GB10 cores, so
every migrated entry receives `hardware: gb10`. Repositories in this list that
also publish cores for GB202, GB300, or another target gain verified additional
entries under the same release file in the initial migration.

| Release file | Upstream base | Variants and current headings |
| --- | --- | --- |
| `cores/deepseek/deepseek-v4-1-flash-1214.yml` | `deepseek-ai/DeepSeek-V4.1-Flash-1214` | `base`: DeepSeek V4.1 Flash 1214; `warmind-duo`: Warmind Duo 1214 |
| `cores/deepseek/deepseek-v4-1-flash-1017.yml` | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | `base`: DeepSeek V4.1 Flash 1017; `warmind` / `warmind-duo`: Warmind 1017 (verify hardware target GB10 vs GB202 and whether single or two variants during migration) |
| `cores/zai/glm-5-3-flash.yml` | `zai-org/GLM-5.3-Flash` | `base`: GLM 5.3 Flash; `glm-steam`: TheDrummer GLM-Steam-320B-A18B-v2 |
| `cores/google/gemma-4-31b-it.yml` | `google/gemma-4-31B-it` | `base`: Gemma 4 31B IT; `artemis`: TheDrummer Artemis 31B v1.2; `spectre`: TheDrummer Spectre 37B v1 (derived from Artemis) |
| `cores/qwen/qwen4-35b-a3b.yml` | `Qwen/Qwen4-35B-A3B` | `base`: Qwen4-35-A3B; `warmind-duo`: Qwen4-35-A3B Warmind Duo |
| `cores/qwen/qwen3-8-flash-next.yml` | `Qwen/Qwen3.8-Flash-Next` (verify) | `base`: Qwen3.8-Flash-Next, including the CSF-QAD core |
| `cores/qwen/qwen-image-2-1.yml` | `Qwen/Qwen-Image-2.1` | `base`: Qwen Image 2.1; `turbo`: Qwen Image 2.1 Turbo |
| `cores/mistral/nemochonk-flash-422b-a24b-preview.yml` | `mistralai/NemoChonk-Flash-422B-A24B-Preview` | `base` |
| `cores/mistral/nemochonk-nano-95b-a7b-preview.yml` | `mistralai/NemoChonk-Nano-95B-A7B-Preview` | `base` |
| `cores/thinkingmachines/inkling-2-small.yml` | `thinkingmachines/Inkling-2-Small-MXFP8` (verify exact release) | `base` |
| `cores/thinkingmachines/inkling-2-mini.yml` | `thinkingmachines/Inkling-2-Mini` | `base` |
| `cores/minimax/minimax-m3-1-flash.yml` | `MiniMaxAI/MiniMax-M3.1-Flash` | `base` |
| `cores/tongyi/z-image-turbo.yml` | `Tongyi-MAI/Z-Image-Turbo` | `base` |

The placement follows upstream metadata:

- TheDrummer GLM-Steam cites `zai-org/GLM-5.3-Flash`.
- Artemis cites `google/gemma-4-31B-it`; Spectre cites Artemis.
- Qwen-Image-2.1 Turbo cites `Qwen/Qwen-Image-2.1`.
- Warmind cores cite `deepseek-ai/DeepSeek-V4.1-Flash-1214` plus a steering
  sidecar.

Migration notes:

- Verify the `rickybrent/NemoChonk-Flash-422B-A24B-Preview-HYPERFLARE-TP4-gb10`
  link (the current README entry) against Hugging Face during migration.
- Verify hardware targets (`gb10` vs `gb202`) and variant split (`warmind` vs
  `warmind-duo`) on the Warmind 1017 repositories during migration, rather than
  assuming every README entry is GB10.

## Site

One catalogue page is the primary interface. It loads the generated JSON data
and filters it entirely in the browser.

Filter dimensions:

- tokenized free-text query (space-separated tokens AND-matched) over release
  name, variant name, company, family, type, publisher, repo, hardware and hardware
  aliases (e.g. `dgx spark`, `rtx 5090`, `sm121`), `quant.method`,
  `quant.details`, `techniques`, and `notes`;
- type (`All | LLM | Diffusion | OCR`);
- hardware target (`GB10 · SM121`, `GB202 · SM120`, `GB300 · SM103`, and later
  values), with a separate architecture facet shown automatically only when
  multiple dies share the same SM architecture;
- TP size (dynamically populated from the dataset and sorted numerically, e.g.
  `1, 2, 3, 4, 6, 8, 16`);
- company, family, and release;
- publisher;
- primary quantization method;
- techniques (`QAD`, `CSF`, and later values);
- bits per weight (BPW) range plus "BPW not listed";
- lineage (`Base` vs `Derivatives / Fine-tunes`), plus specific named variants
  when a release is selected;
- host (hidden automatically while only a single host exists in the dataset).

Filters combine as OR within a dimension and AND across dimensions. Facet
counts use disjunctive faceting: for any dimension `D`, option counts are
computed against all active filters except `D`, so selecting one value (such as
`GB10`) still displays non-zero counts for sibling options (`GB202`) that can
be OR-added. Active filters appear as removable chips and a clear-all control
resets them. It has an empty state and a compact layout for narrow screens.

### Catalogue layout

Desktop and tablet use a two-column layout: a sticky left filter sidebar and a
wider results area. The sidebar controls, in order, are:

1. Search box
2. Type segmented toggle (`All | LLM | Diffusion | OCR`)
3. Hardware (`GB10 · SM121`, `GB202 · SM120`, `GB300 · SM103`; a separate
   Architecture group appears automatically only if multiple dies share an SM)
4. TP size
5. Company -> Family -> Release
6. Publisher
7. Quantization method
8. Techniques
9. BPW (collapsed by default)
10. Lineage (`Base` / `Derivatives`, with named variants shown when a release
    is selected)
11. Host (auto-hidden while only Hugging Face is present)

Hardware and TP size come first because together they determine whether a core
fits a user's machine; company/family/release and publisher follow because they
are the main way people browse. Each sidebar group is collapsible and shows
disjunctive result counts.

Company, family, and release form a nested selector: company first, families
nested under it, and releases scoped underneath (or searchable). Company and
family remain independent filter values, so a family can be selected directly
and a company selection includes all its families.

BPW uses a dual-thumb numeric range slider (min to max, stepping by `0.05` or
`0.1`, paired with editable numeric min/max inputs) with bounds from `1.0` to
`max(8.0, ceil(highest listed BPW))`, plus an "Include cores without listed
BPW" checkbox (checked by default when inactive). Dragging either handle
activates the range filter and unchecks the "not listed" option (which can be
re-checked manually), naturally narrowing to variable-bitrate cores with a
stated BPW (such as EXL3, TrellisMX, or PRQ) without mutating checkboxes in the
quantization method group.

Above the results is a toolbar with the result count, Card/Table view toggle,
sort control, page size, and pagination. Pagination also appears below the
results. Sort options are:

- **Newly added** (default): `added` descending, tie-broken by Hub `downloads`
  descending, then release name ascending.
- **Recently updated on Hugging Face**: Hub `lastModified` descending (missing
  or restricted metadata sorts last; note `lastModified`, downloads, and likes
  are repo-wide, not branch-specific).
- **Most downloaded**: Hub `downloads` descending (missing sorts last).
- **Most liked**: Hub `likes` descending (missing sorts last).
- **Name**: release name ascending, tie-broken by variant name and publisher.

TP size and BPW are handled by filters rather than sort options.

One card (or table row in Table view) represents one core entry. The card grid
uses a responsive `minmax(300px, 1fr)` layout (typically two to three columns
on standard desktop screens, four on ultrawide, and one on phones) so long
repository names and metadata badges fit cleanly. Page size can be 18, 36, or
All (default 18). A card shows the release name, variant, core publisher and
repository, hardware and architecture, TP sizes, primary quantization method
and BPW, techniques, Hub downloads and likes, link-health badge (when
non-`ok`), and when it was added. Cards with `unknown` quantization are labeled
as such.

Clicking a card (or its "Details" button) opens a lightweight slide-over detail
drawer/modal displaying the full schema data for that core: `quant.details`,
`quant.components`, `notes`, `base_model` (and variant `base_model` when
different), `build` label (when present), link-health status and last-check
timestamp, and Hub stats. Each card also exposes a primary "Open on Hugging
Face" external link and a one-click "Copy repo ID" action (avoiding redundant
or nested links).

Changing a filter or sort resets pagination to page one. Filter, sort, and page
are stored in the query string:

```text
/?hardware=gb10&type=llm&release=deepseek-v4-1-flash-1214&sort=newest&page=2
```

The page reads this state on load and updates it as filters change, so a
filtered view is a shareable link and browser back/forward works. Each core
links out to its host. A "Submit a core" button opens the in-page submission
form. The default view includes every hardware target; a view restricted to one
target is just a query string value. On phones the sidebar becomes a filter
drawer or accordion, and cards use one column.

Optional later additions: per-release detail pages, a comparison view, saved
views in local storage, and a filter for component-level precision. None is
required for the initial catalogue page.

### Site implementation

The site uses Astro with a Svelte island. Astro renders the catalogue shell and
static content to HTML at build time. Svelte handles the interactive parts: the
filter UI, detail drawer, and submission form. Only those islands hydrate; the
rest of the page ships no application JavaScript. Svelte compiles to a small
runtime and keeps facet counts, filter state, and form validation
straightforward. The same validation schema can check form input and YAML
data. Astro and Svelte both produce static assets that GitHub Pages serves. All
internal links, static assets, and query-string URLs respect Astro's configured
`base` (`/hyperflare-core-catalogue` on default GitHub Pages, or `/` if a
custom domain is configured).

For fast loads, the build embeds the catalogue data in the page while the
dataset is small, so filtering needs no network round trip after load. If the
catalogue grows, the same step can emit `catalogue.json` and the page can fetch
it. Filtering stays in memory. Styling can use Tailwind CSS or plain CSS; no
heavy component library is needed.

Alternatives considered:

- Vite with vanilla TypeScript has the smallest runtime but requires more
  hand-written state and accessibility work for the filter UI and form.
- Jekyll builds natively on Pages but is a poor fit for the interactive UI and
  for sharing validation code with the submission workflow.
- A server-rendered framework such as Next.js adds runtime and hosting
  requirements that a static catalogue does not need.

### Build pipeline

1. Read every `cores/**/*.yml`.
2. Validate each file and invariants across files.
3. Normalize data: derive release ids, host, publisher, variant metadata, and
   facet values; emit `catalogue.json`.
4. Fetch Hub metadata and link-health statuses in a single pass, falling back
   to the previously deployed `hub-metadata.json` on transient host errors, and
   merge the result by repository identity.
5. Build the site into a static output directory, publishing
   `hub-metadata.json` alongside the site assets so subsequent runs can use it
   as a fallback cache.
6. Deploy that directory to GitHub Pages from `main` with a single unified
   Actions workflow triggered on `push` to `main`, on a daily `schedule`, and
   via `workflow_dispatch`.

Validation and data compilation live in scripts callable from both CI and the
site build. The generated JSON is not committed to `main`; it is produced and
published by the deploy workflow. Pull-request validation runs in a separate
lightweight CI workflow without secrets (safe for forks).

### Hugging Face metadata

The Hugging Face Hub API exposes per-repository information that the catalogue
can show without storing it in YAML. `GET /api/models/{publisher}/{repo}`
returns downloads for the last month, likes, `createdAt`, `lastModified`, the
commit SHA, `gated` and `private` flags, tags, `pipeline_tag`, `library_name`,
`cardData` fields such as license and base model, and file information.
`GET /api/models/{publisher}/{repo}/refs` returns branch and tag names; the
eidonix DeepSeek PRQ repository, for example, reports `main`, `gb10`, and
`gb202`. Public storage and safetensors metadata are also present, but they
are not treated as authoritative for quantized cores.

The site uses the repository-level values for card display and sorting:
downloads, likes, and `lastModified` power the "Most downloaded", "Most liked",
and "Recently updated" sorts. "Newly added" uses the curated `added` date, not
the Hub creation date. A repository with several hardware entries repeats the
same repository-level counts on each card; they are not per-target counts.
Downloads are a last-month activity signal and can include automated pulls;
they are not a quality or compatibility measure.

Metadata and link health are fetched together by the unified deploy workflow
(on push to `main`, daily schedule, and manual dispatch), not by each visitor
or by every pull-request build. Requests to Hugging Face are unauthenticated so
private and gated repositories report the same status public visitors see. The
workflow fetches the currently published `hub-metadata.json` from the live
Pages site as a fallback cache, queries each unique repository once (plus
`/refs` when a core URL names a branch), writes the updated
`hub-metadata.json`, merges it into the site build, and publishes it with the
deploy. The site shows the metadata's last-refresh time. Missing or restricted
metadata leaves the fields blank and sorts those cards last. Public storage and
safetensors file sizes are not displayed because they are unreliable for
quantized cores; TP size is the primary sizing signal. Curated fields such as
hardware, TP, quantization, lineage, and `added` are never auto-filled from
these tags; maintainers verify them.

## Submission and approval

### Public submission path

The site serves a schema-driven form rather than an issue form. Separate fields
map to the release and core schema:

- choose an existing release (populated from the catalogue data, plus curated
  autocomplete suggestions seeded from `hyperflare-recipes` and
  `hyperflare-diffusion-recipes`) or enter a new release name, company, family,
  type, and base-model URL;
- choose the base variant or a named variant, or enter a new variant and its
  upstream model;
- enter one or more core entries for that release—each with core URL, hardware
  target, optional `build` slug (when adding multiple builds for the same
  hardware in one repo), TP sizes, primary quantization method, optional bpw,
  optional component precisions, optional techniques (QAD and CSF are
  checkboxes), and notes—using an "+ Add another hardware target / build"
  action so a multi-target repository produces a single clean pull request;
- see a live YAML preview and inline validation errors before submitting.

The form uses the same schema and vocabularies as the build, so field options
cannot drift from accepted data. Derived values such as release id (using the
default slugify rule when creating a new release), host, publisher, repo, and
architecture are generated automatically, not typed by the submitter. The form
asks for the target hardware and the canonical core link, not a branch name,
because publishers use branches, repository names, and `main` inconsistently.
When updating an existing release file, edits use a comment-preserving YAML AST
editor (such as `yaml`'s `parseDocument`) or a canonical YAML formatter
enforced in CI so generated pull-request diffs remain minimal and clean.

For v1, the site uses a zero-infrastructure **Svelte form -> prefilled GitHub
Issue -> GitHub Action PR** flow (Option A). No external server, database, or
OAuth backend is required; GitHub handles contributor authentication, rate
limiting, and abuse protection natively, and the Action executes directly from
this repository so validation and schema definitions can never drift.

The submission flow:

1. The browser validates the form with the shared schema and generates a
   validated submission payload (supporting one or more hardware/build entries
   for the same release).
2. Clicking Submit opens a prefilled GitHub Issue URL in this repository
   containing the structured payload (tagged with a `core-submission` label).
   The contributor reviews it and clicks **Create** on GitHub.
3. A GitHub Action triggered on `core-submission` issues parses and re-validates
   the payload strictly as data (never executing submitted text), reads the
   target file from `main`, checks for duplicates, applies a minimal
   comment-preserving YAML edit (or creates a new `cores/{company}/{release}.yml`
   file), commits to a dedicated submission branch, and opens a pull request
   attributing the GitHub issue author. The Action uses a repository-scoped
   GitHub App token stored in Actions secrets (`contents: write`,
   `pull_requests: write`) so the opened pull request automatically triggers
   the normal PR validation workflow (`ci.yml`), and posts the PR link back on
   the issue. The Action never merges.
4. Normal pull-request validation and advisory link checks run. A maintainer
   reviews the PR, edits the branch or file path if needed, and merges to
   `main` (which automatically closes the linked submission issue and deletes
   the head branch). Publication happens only through the unified deploy
   workflow on `main`.

A direct pull request that edits YAML remains valid and runs the same checks.
The form also offers a "Copy YAML" fallback for contributors who prefer opening
a manual pull request directly. Because the Svelte form, shared schema, and
YAML generator are decoupled from the transport, an optional Cloudflare Worker
+ GitHub App backend for in-page one-click PR creation can be swapped behind
the same form later if needed (tracked in `docs/TODO.md`).

### Review and publication

1. The submission Action or a direct contributor opens a pull request with the
   YAML change. The PR is labeled for review.
2. The validation Action runs on every pull request. It checks the schema,
   cross-file invariants, and duplicate core identities. Link checks for changed
   cores are reported as an advisory; transient network failures do not block
   review.
3. A maintainer reviews the change and merges to `main`. Branch protection
   requires review and the validation check; only maintainers can merge. Enable
   GitHub's automatic head-branch deletion on merge (and periodically prune
   closed/rejected submission branches).
4. The unified deploy workflow runs on `push` to `main`, fetches live Hub
   metadata and link health, builds, and publishes the site so the new core
   appears immediately with fresh metadata.

Maintainer review checklist:

- The core URL resolves and points at a Hyperflare core for the stated
  hardware target.
- The hardware target matches the core's documentation; a branch or repository
  name is a hint, not the source of truth.
- The base model, variant placement, and lineage match the publisher's metadata.
- TP values and quantization method match the core's documentation; `unknown`
  is used when they do not.
- No duplicate core or release entry is introduced.
- The variant's display name and any details are readable and correct.

Workflow code treats form, issue, and PR text as untrusted input: it does not
execute submitted commands, checks only allowed URL hosts, uses pinned actions,
and runs validation without secrets on pull requests from forks.

### Link health

Link checks run in GitHub Actions as part of the unified metadata fetch, not in
visitors' browsers. A check queries the host API unauthenticated for the core's
repository (`GET /api/models/{publisher}/{repo}`). Only when the core URL
explicitly names a revision (`/tree/<rev>` or `/blob/<rev>/...`) does it also
query `/refs` to verify that the referenced branch or tag exists—matching
against the returned ref list so branch names containing slashes are handled
correctly. A repository that keeps a GB10 core on `main` (even with `GB10` in
the repository name) links to the repo root or `/tree/main`, so the checker
does not invent or expect a `gb10` branch; conversely, if a submitter pastes a
broken `/tree/gb10` link for a `main`-only repo, the PR advisory check catches
it before merge.

- A Hugging Face repository (and referenced branch, if specified in the URL)
  that resolves is `ok`.
- A missing repository (HTTP 404) or a referenced branch absent from `/refs` is
  `missing` (red badge).
- A 401 or 403 response, or a repository marked `gated: true` in Hub metadata,
  is `restricted` (amber badge, since gated cores can still be valid).
- A timeout or 5xx server error is `error` and does not prove the core is gone.
  On `error`, the workflow retains the previous known metadata from the live
  site's `hub-metadata.json` and increments `error_count`; a neutral warning
  badge is shown only after 2 or more consecutive failed runs. ModelScope uses
  the equivalent check when it is supported.
- The unified deploy workflow recomputes link health daily and on every merge
  to `main`; statuses are published alongside `hub-metadata.json` as build
  artifacts, not edits to `cores/`.
- Pull-request validation runs the check only for changed cores and reports it
  as an advisory. A transient network failure never blocks a merge.
- Policy (confirmed): flag affected cores on the site with their status badge
  and last-check timestamp; never hide or remove entries automatically.
  Maintainers decide whether to replace, retain, or remove the entry.

## README and documentation

The README becomes a short project page:

- what the catalogue is, which hardware targets it covers, and who it is for;
- the site URL and the submission link;
- the data layout (`cores/{company}/{release}.yml`) and a link to the
  contribution guide;
- links to Hyperflare, recipes, and related projects;
- local development commands.

It does not list cores. A `CONTRIBUTING.md` or equivalent covers the data
rules, the quantization vocabulary, the review checklist, and local validation
commands. The JSON schema and vocabulary live in the repository so contributors
and the site build share one definition.

## Validation rules

- Folder and file names use lowercase slugs; files end in `.yml`; release ids
  are unique.
- Required fields are present with correct types; `type` is `llm`, `diffusion`,
  or `ocr`; `hardware` is in the hardware vocabulary; `tp` is a non-empty
  list of distinct positive integers. Each hardware value maps to an
  architecture for the architecture filter.
- `url` and `base_model` are valid URLs on allowed hosts (`huggingface.co`
  initially; extensible to additional hosts such as `modelscope.cn`); a core
  URL parses into host, publisher, and repo.
- `added` is a valid ISO date string (`YYYY-MM-DD`). YAML loading must disable
  implicit date coercion (e.g. `JSON_SCHEMA`) so unquoted dates are validated
  strictly as ISO date strings rather than coerced to `Date` objects. New
  submissions receive `added` from the submission workflow; migrated entries
  use the date first seen in git history, or the migration date when that
  cannot be recovered.
- Variant ids are slugs; `base` is reserved; core `variant` references an
  existing variant or defaults to `base`; variant `base_model` URLs are valid.
- `quant.method` is in the precision vocabulary; `mixed` and `other` require
  `details`; `bpw` is a positive number when present; each `quant.components`
  entry has a `scope` in the component-scope vocabulary and a `method` from
  the precision vocabulary (`scope: other` requires `quant.details`).
- Each entry in `techniques` is in the technique vocabulary.
- Core identity `(host, publisher, repo, hardware, build ?? "")` (normalized)
  is unique across the catalogue. When `build` is present it must be a
  lowercase slug; if two or more entries share `(host, publisher, repo,
  hardware)`, every entry in that group must specify a distinct non-empty
  `build` slug.
- `cores` is a list (`cores: []` is permitted for barebones recipe-seeded
  release skeletons, which are exposed in `catalogue.releases` for the
  submission form but omitted from the public catalogue grid until populated).

Unit tests cover URL parsing, normalization, duplicate detection, variant
references, component and technique validation, hardware-to-architecture
mapping, and the filter function's OR-within/AND-across behavior. Test fixtures
include at least one valid file and one invalid case per rule. The build and
filter tests run in CI.

## Migration

1. Create the release files listed above and move every current core into the
   appropriate file with its variant and `hardware: gb10`. Backfill `added`
   from the date the core first appeared in git history; use the migration date
   when that cannot be recovered.
2. Verify lineage, primary quantization method, component precisions, and
   techniques from each core's model card. Use `unknown` where the card is
   silent; do not infer a method from the runtime name. QAD and CSF go in
   `techniques`, not `quant.method`.
3. Audit the linked repositories for every published hardware target,
   including GB202 and GB300, and add each verified target as a separate core
   entry in the initial migration. Do not use a branch name as evidence of the
   target.
4. Add schema, validation scripts, the site, the in-page submission form, and
   the issue-to-PR submission workflow; wire the PR validation CI workflow and
   the unified deploy/metadata/link-health workflow.
5. Enable GitHub Pages, branch protection, and required checks.
6. Rewrite the README and add the contribution guide.
7. Complete the link and hardware audit (including NemoChonk Flash and Warmind
   1017) and open the submission path.

## Resolved decisions (former open questions)

1. **Component-level precision filtering**: Display-only in the core detail
   drawer for v1 (not a top-level sidebar filter), using a strict extendable
   `quant.components[].scope` vocabulary so a filter can be added cleanly later
   if needed.
2. **Submission path**: Ship v1 with the zero-infrastructure Svelte form ->
   prefilled GitHub Issue -> GitHub Action PR flow (using a repo-scoped GitHub
   App token in Actions secrets so PR CI triggers automatically). Keep an
   optional Cloudflare Worker + GitHub App backend in `docs/TODO.md` as a
   non-breaking later upgrade if needed.
3. **Link-health policy**: Flag non-`ok` cores on the site with status badges
   (`missing`, `restricted`, or `error` after 2+ consecutive failures) and
   last-check timestamp; never hide or auto-remove entries.

## Later possibilities

- Optional Cloudflare Worker + GitHub App backend for in-page one-click PR
  creation (swapping behind the existing Svelte form with monorepo deploy sync,
  Cloudflare KV/Rate Limiting, and PKCE/cookie OAuth).
- ModelScope (`modelscope.cn`) host support, URL parsing, and metadata/health
  extraction.
- Hardware-specific preset landing pages.
- A component-precision facet, if the recorded data shows it would be useful.
- Extra facets for capabilities (vision, multimodal), speculative decoding, and
  licenses.
- Per-release pages, saved views, and comparisons.
- Recent additions and an RSS or Atom feed for the catalogue.
- Automated metadata suggestions from host APIs, always confirmed by a
  maintainer before publication.
