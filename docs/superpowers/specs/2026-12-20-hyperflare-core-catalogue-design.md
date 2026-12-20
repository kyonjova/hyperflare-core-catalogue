# Hyperflare Core Catalogue: data structure, static site, and submissions

**Status:** design draft for maintainer review, 2026-12-20.

## Purpose

The repository is a curated catalogue of Hyperflare (Flare) inference cores for
NVIDIA GB10 and other supported GPU targets. The catalogue is currently a
single README list. This design moves the catalogue into per-model YAML files,
serves a static GitHub Pages site over that data, and accepts new cores
through GitHub with maintainer approval before publication.

The repository and site are renamed from `hyperflare-gb10-core-catalogue` to
`hyperflare-core-catalogue`; the expected Pages URL is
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
- The directory and file naming are
  `cores/{company}-{family}/{release}.yml`.
- One file covers one upstream base-model release and every known core derived
  from it, including fine-tunes and quantized derivatives. Derived models are
  recorded as variants inside that file.
- `type` is `llm` or `diffusion`.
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
  deepseek-deepseek/
    deepseek-v41-flash-1017.yml
    deepseek-v41-flash-1214.yml
  google-gemma/
    gemma-4-31b-it.yml
  mistral-nemochonk/
    nemochonk-flash-422b-a24b-preview.yml
    nemochonk-nano-95b-a7b-preview.yml
  qwen-qwen/
    qwen-image-21.yml
    qwen4-35b-a3b.yml
    qwen38-flash-next.yml
  zai-glm/
    glm-53-flash.yml
```

Rules:

- Folder and file names are lowercase slugs using letters, digits, and hyphens.
- The file name without `.yml` is the model release identifier. It appears in
  URLs and deep links and does not change when display text changes.
- The folder is a `{company}-{family}` grouping. The YAML carries the display
  names `company` and `family`; folder slugs are curated labels rather than
  mechanically generated slugs. Validation enforces folder and file name
  format and uniqueness, not a derived spelling. The pattern is kept even when
  the two labels repeat, for example `qwen-qwen`; company and family remain
  independent filter values and diverge when a company publishes another model
  line.
- A release file is created for an upstream base model. A fine-tune, a
  steering sidecar variant, or a derivative that upstream metadata identifies
  as derived from that base model is a variant in the same file.

### Release file fields

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | Display name of the release. |
| `company` | yes | Organization that published the upstream base model. |
| `family` | yes | Model family label used for grouping and display. |
| `type` | yes | `llm` or `diffusion`. |
| `base_model` | yes | URL of the upstream base-model repository. |
| `variants` | no | Mapping of variant id to metadata. The id `base` is implicit and cannot be redeclared. |
| `cores` | yes | Non-empty list of core entries. |

A variant entry has a required `name` and an optional `base_model` URL. The
latter identifies the checkpoint a variant derives from when it is not the
file's `base_model`, such as a fine-tune of another variant.

### Core entry fields

| Field | Required | Meaning |
| --- | --- | --- |
| `url` | yes | Link to the core on its host. May be the repository root, a branch, or a branch's README path. |
| `hardware` | yes | Target hardware family from the vocabulary below, for example `gb10`, `gb202`, or `gb300`. |
| `variant` | no | Variant id; defaults to `base`. Must name a declared variant or `base`. |
| `tp` | yes | Tensor-parallel degree(s) the core supports, as a list of positive integers, e.g. `[2]` or `[3, 4]`. |
| `added` | yes | ISO date (`YYYY-MM-DD`) when the core was added to the catalogue. The submission service sets it; migration backfills it. |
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
- A core's identity for duplicate detection is host plus publisher plus repo
  plus hardware, compared case-insensitively and ignoring revision, path,
  query, and fragment. One repository hosting multiple TP ranks for one
  hardware target is one core with multiple `tp` values. Separate hardware
  targets produce separate entries. If one repository exposes two distinct
  builds for the same hardware target, an explicit discriminator must be
  added; the current catalogue has none.

Allowed hosts are `huggingface.co` and `modelscope.cn`. ModelScope URL parsing
is added when the first ModelScope core is accepted; the schema's host value is
a string rather than a hard-coded Hugging Face assumption.

### Hardware targets

`hardware` identifies the GPU target a core build runs on. Initial values:

| Value | Display | Architecture reported by publisher metadata |
| --- | --- | --- |
| `gb10` | GB10 | SM121 |
| `gb202` | GB202 | SM120 |
| `gb300` | GB300 | SM103 |

The value comes from the core's own hardware claim (its documentation,
release notes, or card metadata), not from its branch name. Publication
layouts differ:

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

`quant` records weight precision at three levels:

- `quant.method` is the primary encoding of the model's bulk weights.
- `quant.bpw` is the average bits per weight when the source states it.
- `quant.components` records component-specific precisions that differ from the
  primary method, such as an `lm_head` at `bf12`, an `MTP head` at `mxfp8`, a
  `vision tower` at `bf16`, or a `KV cache` at `bf16`. Each component has a
  `scope` string and a `method` from the weight-method vocabulary.

Techniques that are not weight encodings, such as QAD and CSF, are recorded in
the core-level `techniques` list and are filterable. They do not change the
primary quantization method.

Weight-method vocabulary:

| Value | Meaning |
| --- | --- |
| `bf16` | Unquantized BF16 weights. |
| `bf12` | BF12 (12-bit float) weights. |
| `fp8` | FP8 weights, unscaled or generically reported. |
| `mxfp8` | MXFP8 block-scaled FP8 weights. |
| `fp4` | Generic FP4 when the specific scheme is not established. |
| `mxfp4` | MXFP4 block-scaled FP4 weights. |
| `nvfp4` | NVIDIA FP4 block-scaled weights. |
| `exl3` | EXL3 quantization. |
| `trellismx` | TrellisMX quantization. |
| `prq` | PRQ family (for example PRQ2/NRV1). |
| `mixed` | More than one weight encoding with no single primary method; `details` is required. |
| `other` | A method not yet in the vocabulary; `details` is required. |
| `unknown` | Not yet established. |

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

Partial contents of `cores/deepseek-deepseek/deepseek-v41-flash-1214.yml`:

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
| `cores/deepseek-deepseek/deepseek-v41-flash-1214.yml` | `deepseek-ai/DeepSeek-V4.1-Flash-1214` | `base`: DeepSeek V4.1 Flash 1214; `warmind-duo`: Warmind 1214 |
| `cores/deepseek-deepseek/deepseek-v41-flash-1017.yml` | `deepseek-ai/DeepSeek-V4.1-Flash-1017` | `base`: DeepSeek V4.1 Flash 1017; `warmind`: Warmind 1017 |
| `cores/zai-glm/glm-53-flash.yml` | `zai-org/GLM-5.3-Flash` | `base`: GLM 5.3 Flash; `glm-steam`: TheDrummer GLM-Steam-320B-A18B-v2 |
| `cores/google-gemma/gemma-4-31b-it.yml` | `google/gemma-4-31B-it` | `base`: Gemma 4 31B IT; `artemis`: Artemis 31B v1.2; `spectre`: Spectre 37B v1 (derived from Artemis) |
| `cores/qwen-qwen/qwen4-35b-a3b.yml` | `Qwen/Qwen4-35B-A3B` | `base`: Qwen4-35-A3B; `warmind-duo`: Qwen4-35-A3B Warmind Duo |
| `cores/qwen-qwen/qwen38-flash-next.yml` | `Qwen/Qwen3.8-Flash-Next` (verify) | `base`: Qwen3.8-Flash-Next, including the CSF-QAD core |
| `cores/qwen-qwen/qwen-image-21.yml` | `Qwen/Qwen-Image-2.1` | `base`: Qwen Image 2.1; `turbo`: Qwen Image 2.1 Turbo |
| `cores/mistral-nemochonk/nemochonk-flash-422b-a24b-preview.yml` | `mistralai/NemoChonk-Flash-422B-A24B-Preview` | `base` |
| `cores/mistral-nemochonk/nemochonk-nano-95b-a7b-preview.yml` | `mistralai/NemoChonk-Nano-95B-A7B-Preview` | `base` |
| `cores/thinkingmachines-inkling/inkling-2-small.yml` | `thinkingmachines/Inkling-2-Small-MXFP8` (verify exact release) | `base` |
| `cores/thinkingmachines-inkling/inkling-2-mini.yml` | `thinkingmachines/Inkling-2-Mini` | `base` |
| `cores/minimax-minimax/minimax-m31-flash.yml` | `MiniMaxAI/MiniMax-M3.1-Flash` | `base` |
| `cores/tongyi-zimage/z-image-turbo.yml` | `Tongyi-MAI/Z-Image-Turbo` | `base` |

The placement follows upstream metadata:

- TheDrummer GLM-Steam cites `zai-org/GLM-5.3-Flash`.
- Artemis cites `google/gemma-4-31B-it`; Spectre cites Artemis.
- Qwen-Image-2.1 Turbo cites `Qwen/Qwen-Image-2.1`.
- Warmind cores cite `deepseek-ai/DeepSeek-V4.1-Flash-1214` plus a steering
  sidecar.

One current link,
`https://huggingface.co/JMNI-Labs/NemoChonk-Flash-422B-A24B-Preview-HYPERFLARE-TP4-gb10`,
returned HTTP 401 on 2026-12-20. It needs to be replaced or removed during
migration.

## Site

One catalogue page is the primary interface. It loads the generated JSON data
and filters it entirely in the browser.

Filter dimensions:

- free-text query over release name, variant name, publisher, repo, and notes;
- hardware target (GB10, GB202, GB300, and later values);
- architecture (SM121, SM120, SM103, and later values), derived from the hardware target;
- type (LLM, diffusion);
- company and family as separate filter dimensions;
- release;
- variant (base or a named variant);
- primary quantization method;
- bits per weight (BPW), when listed;
- techniques (QAD, CSF, and later values);
- TP size (1, 2, 3, 4, 6, and any other declared value);
- publisher;
- host.

Filters combine as OR within a dimension and AND across dimensions. Facet
counts reflect the current result set. Active filters appear as removable chips
and a clear-all control resets them. It has an empty state and a compact layout
for narrow screens.

### Catalogue layout

Desktop and tablet use a two-column layout: a sticky left filter sidebar and a
wider results area. The sidebar groups, in order, are hardware and architecture,
company and model family, quantization method, BPW, techniques, type and
variant, TP size, publisher, and host. Hardware comes first because it
determines whether a core can run at all; company and model family come next
because they are the main way people browse. Search sits at the top of the
sidebar or page header. Each group is collapsible and shows result counts.

Company and model family form a two-level selector: company first, with its
families nested under it. Both remain independent filter values, so a family
can be selected directly and a company selection includes all its families.
BPW uses a numeric range control plus a separate "BPW not listed" option,
because many cards have no stated value.

Above the results is a toolbar with the result count, sort control, page size,
and pagination. Pagination also appears below the grid. Sort options include
Newly added (default), Recently updated on Hugging Face, Most downloaded, Most
liked, Name, BPW, and TP size.

One card represents one core entry. The default desktop grid is four columns by
four rows, 16 cards per page; narrower screens use three, two, and one column.
Page size can be 16, 32, or 48. A card shows the release name, variant, core
publisher and repository, hardware and architecture, TP sizes, primary
quantization method and BPW, techniques, Hub downloads and likes, and when it
was added. Cards with `unknown` quantization are labeled as such. The card
links to its host; a separate primary action opens the core on the host.

Changing a filter or sort resets pagination to page one. Filter, sort, and page
are stored in the query string:

```text
/?hardware=gb10&type=llm&release=deepseek-v41-flash-1214&sort=newest&page=2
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

The site uses Astro with a Svelte island. Astro renders the catalogue shell,
release pages, and static content to HTML at build time. Svelte handles the
interactive parts: the filter UI and the submission form. Only those islands
hydrate; the rest of the page ships no application JavaScript. Svelte compiles
to a small runtime and keeps facet counts, filter state, and form validation
straightforward. The same validation schema can check form input and YAML
data. Astro and Svelte both produce static assets that GitHub Pages serves.

For fast loads, the build embeds the catalogue data in the page while the
dataset is small, so filtering needs no network round trip after load. If the
catalogue grows, the same step can emit `catalogue.json` and the page can fetch
it. Filtering stays in memory. Styling can use Tailwind CSS or plain CSS; no
heavy component library is needed.

Alternatives considered:

- Vite with vanilla TypeScript has the smallest runtime but requires more
  hand-written state and accessibility work for the filter UI and form.
- Jekyll builds natively on Pages but is a poor fit for the interactive UI and
  for sharing validation code with the submission service.
- A server-rendered framework such as Next.js adds runtime and hosting
  requirements that a static catalogue does not need.

### Build pipeline

1. Read every `cores/**/*.yml`.
2. Validate each file and invariants across files.
3. Normalize data: derive release ids, host, publisher, variant metadata, and
   facet values; emit `catalogue.json`.
4. Merge generated Hub metadata by repository identity when it is available.
5. Build the site into a static output directory.
6. Deploy that directory to GitHub Pages from `main` with an Actions workflow.

Validation and data compilation live in scripts callable from both CI and the
site build. The generated JSON is not committed; it is a build artifact.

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

Metadata is fetched by a scheduled workflow, not by each visitor or by every
pull-request build. The workflow writes a generated `hub-metadata.json` keyed
by repository identity; the site build merges it and the deploy includes it.
The site shows the metadata's last-refresh time. Missing or restricted metadata
leaves the fields blank and sorts those cards last. Curated fields such as
hardware, TP, quantization, lineage, and `added` are never auto-filled from
these tags; maintainers verify them.

## Submission and approval

### Public submission path

The site serves a schema-driven form rather than an issue form. Separate fields
map to the release and core schema:

- choose an existing release (populated from the catalogue data) or enter a new
  release name, company, family, type, and base-model URL;
- choose the base variant or a named variant, or enter a new variant and its
  upstream model;
- enter the core URL, hardware target, TP sizes, primary quantization method,
  optional bpw, optional component precisions, optional techniques (QAD and
  CSF are checkboxes), and notes;
- see a live YAML preview and inline validation errors before submitting.

The form uses the same schema and vocabularies as the build, so field options
cannot drift from accepted data. Derived values such as release id, host,
publisher, repo, and architecture are generated by the service, not typed by
the submitter. The form asks for the target hardware and the canonical core
link, not a branch name, because publishers use branches, repository names,
and `main` inconsistently. One form submission records one hardware target; a
repository with cores for several targets needs one submission per target.

Creating a pull request for an arbitrary contributor requires an authenticated
writer. The static page therefore calls a small serverless submission service,
proposed as a Cloudflare Worker registered as a GitHub App installed only on
this repository. The App has contents write and pull-request write permissions.
The submitter signs in with GitHub; the service uses the login to attribute and
rate-limit submissions.

The submission flow:

1. The browser validates the form with the shared schema and sends the fields
   to the service over HTTPS.
2. The service validates again, fetches the current release file from `main`,
   checks for duplicates and conflicting edits, and generates the YAML change.
   It creates a branch named for the submitter and submission, commits the new
   or updated release file, and opens a pull request. The pull request body
   records the submitter, the form values, and a summary of the generated
   entry. The service never merges.
3. The normal pull-request validation runs. A maintainer reviews the branch,
   edits it if needed, and merges. Publication happens only through the
   deploy workflow on `main`.

A direct pull request that edits YAML remains valid and runs the same checks.
If the service is unavailable, the form can generate the YAML for a user to
paste into a manual pull request; this fallback is not the primary path.

The service holds its GitHub App private key in server-side secrets and exposes
no generic GitHub proxy. It restricts writes to this repository, validates URL
hosts and field sizes, and limits requests per login. Concurrent submissions
that touch the same release file are detected when the service re-reads
`main`; stale branches are rejected and the submitter can retry.

### Review and publication

1. The submission service or a direct contributor opens a pull request with the
   YAML change. The PR is labeled for review.
2. The validation Action runs on every pull request. It checks the schema,
   cross-file invariants, and duplicate core identities. Link checks for changed
   cores are reported as an advisory; transient network failures do not block
   review.
3. A maintainer reviews the change and merges to `main`. Branch protection
   requires review and the validation check; only maintainers can merge.
4. The deploy workflow publishes the built site from `main`, and the new core
   appears.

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

Workflow and service code treat form, issue, and PR text as untrusted input: it
does not execute submitted commands, checks only allowed URL hosts, uses pinned
actions, and runs validation without secrets on pull requests from forks.

### Link health

Link checks run in GitHub Actions, not in visitors' browsers. A check queries
the host API for the core's repository and requested branch when the URL names
one, and also performs an HTTP request against the link with redirects and a
timeout.

- A Hugging Face repository that returns metadata is `ok`; a missing repository
  is `missing`; a 401 or 403 response is `restricted` because the core may be
  private or gated; a timeout or server error is `error` and does not prove the
  core is gone. ModelScope uses the equivalent check when it is supported.
- A scheduled workflow, weekly by default, recomputes every core link and
  generates a status file that is included in the site deployment. Statuses
  are build artifacts, not edits to `cores/`.
- Pull-request validation runs the check only for changed cores and reports it
  as an advisory. A transient network failure never blocks a merge.
- The site shows a badge on cores whose status is not `ok` and the time of the
  last check. Maintainers decide whether to replace, retain, or remove the
  entry; nothing is removed automatically. The current NemoChonk Flash link,
  which returns HTTP 401, is reported as `restricted`.

## README and documentation

The README becomes a short project page:

- what the catalogue is, which hardware targets it covers, and who it is for;
- the site URL and the submission link;
- the data layout (`cores/{company}-{family}/{release}.yml`) and a link to the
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
- Required fields are present with correct types; `type` is `llm` or
  `diffusion`; `hardware` is in the hardware vocabulary; `tp` is a non-empty
  list of distinct positive integers. Each hardware value maps to an
  architecture for the architecture filter.
- `url` and `base_model` are valid URLs whose hosts are allowed; a core URL
  parses into host, publisher, and repo.
- `added` is a valid ISO date. New submissions receive it from the submission
  service; migrated entries use the date first seen in git history, or the
  migration date when that cannot be recovered.
- Variant ids are slugs; `base` is reserved; core `variant` references an
  existing variant or defaults to `base`; variant `base_model` URLs are valid.
- `quant.method` is in the vocabulary; `mixed` and `other` require `details`;
  `bpw` is a positive number when present; each `quant.components` entry has a
  non-empty `scope` and a `method` from the vocabulary.
- Each entry in `techniques` is in the technique vocabulary.
- Core identity (host + publisher + repo + hardware, normalized) is unique
  across the catalogue.
- `cores` is non-empty.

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
4. Add schema, validation scripts, the site, the submission service and form,
   and the link-health workflow; wire validation and deploy workflows.
5. Enable GitHub Pages, branch protection, and required checks.
6. Rename the repository to `hyperflare-core-catalogue` and update the Pages
   URL and links.
7. Rewrite the README and add the contribution guide.
8. Resolve the failing NemoChonk Flash link and open the submission path.

## Open questions

1. Component-level precisions are recorded in `quant.components`. Should they
   also be directly filterable (for example "BF12 lm_head" or "FP8 KV cache"),
   or is showing them in the core detail enough while the primary method and
   techniques drive the filters? The proposed initial UI filters on primary
   method and techniques.
2. Confirm Cloudflare Workers as the host for the submission service and the
   GitHub App login flow. The design requires a server-side OAuth callback and
   a GitHub App private key; a purely static site cannot create pull requests
   for arbitrary contributors.
3. Confirm the link-health policy: flag affected cores on the site with their
   last check time and keep them until a maintainer acts, rather than hiding or
   removing them automatically.

## Later possibilities

- Hardware-specific preset landing pages.
- A component-precision facet, if the recorded data shows it would be useful.
- Extra facets for capabilities (vision, multimodal), speculative decoding, and
  licenses.
- Per-release pages, saved views, and comparisons.
- ModelScope submissions and host-specific metadata extraction.
- Recent additions and an RSS or Atom feed for the catalogue.
- Automated metadata suggestions from host APIs, always confirmed by a
  maintainer before publication.
