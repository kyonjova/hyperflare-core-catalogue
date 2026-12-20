# Hyperflare Core Catalogue: data structure, static site, and submissions

**Status:** design draft for maintainer review, 2026-12-20.

## Purpose

The repository is a curated catalogue of Hyperflare (Flare) inference cores for
NVIDIA GB10 and other supported GPU targets. The catalogue is currently a
single README list. This design moves the catalogue into per-model YAML files,
serves a static GitHub Pages site over that data, and accepts new cores
through GitHub with maintainer approval before publication.

The site is expected at
`https://kyonjova.github.io/hyperflare-gb10-core-catalogue/` unless a custom
domain is configured.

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
  format and uniqueness, not a derived spelling.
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
| `quant.method` | yes | Quantization method from the vocabulary below. |
| `quant.bpw` | no | Average bits per weight when the source states it. |
| `quant.details` | no | Mixed-precision detail, operational modifiers, or the reason `unknown`/`other` applies. |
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
The architecture column is informational; a separate architecture facet is not
required.

### Variants

A variant groups cores that use different weights from the release's base
model. The README's Warmind entries, the TheDrummer Gemma fine-tunes, and
Qwen-Image-2.1 Turbo are variants under this rule. A quantized derivative that
keeps the base model's identity, such as the CSF-QAD Qwen3.8-Flash-Next core,
stays a core of the `base` variant; its quantization details belong in `quant`.

Conditions such as `QAD`, `CSF`, and speculation features do not create
variants by themselves. If a derivative later turns out to be a separately
published base model with its own release lineage, it can be promoted to its
own file; the old file keeps a variant entry or a link during migration.

### Quantization

`quant.method` describes the precision or encoding of the core's weights.
Initial vocabulary:

| Value | Meaning |
| --- | --- |
| `bf16` | Unquantized BF16 weights. |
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

Not quantization methods, and therefore not values of `quant.method`:
`flare`, `hyperflare`, `gb10`, `gb202`, `gb300`, `dgx-spark`, `sm103`, `sm120`,
`sm121`, `tp1`/`tp2`/`tp3`/`tp4`, `qad`, `csf`, `mtp`, `dspark`, `warmind`,
`turbo`, `vision`, and `multimodal`. Some describe the runtime, hardware,
parallelism, a variant, or an operational technique. `qad` and `csf` may
appear in `quant.details` when relevant.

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
    quant:
      method: mxfp4
      details: CSF expert scales
  - url: https://huggingface.co/allenc87/DeepSeek-V4.1-Flash-1214-TrellisMX-2.35bpw-FLARE-GB10
    hardware: gb10
    tp: [2]
    quant:
      method: trellismx
      bpw: 2.35
  - url: https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/gb10
    hardware: gb10
    tp: [2]
    quant:
      method: prq
      details: PRQ2/NRV1 hybrid with per-layer bit allocation
  - url: https://huggingface.co/eidonix/DeepSeek-V4.1-Flash-1214-PRQ-TP2-FLARE/tree/gb202
    hardware: gb202
    tp: [2]
    quant:
      method: prq
      details: PRQ2/NRV1 hybrid with the published GB202 recipe
  - url: https://huggingface.co/JMNI-Labs/DeepSeek-V4.1-Flash-1214-WARMIND-DUO-FLARE-GB10
    hardware: gb10
    variant: warmind-duo
    tp: [4]
    quant:
      method: mxfp4
      details: CSF
```

The example's quantization values come from the current Hugging Face model
tags; the migration still verifies them against the cards. The two eidonix
entries show one repository contributing cores for two hardware targets. The
second target is included only if the migration scope covers it; the schema
and file layout do not change when it is added.

### Proposed placement of the current catalogue

Lineage below was checked against Hugging Face `base_model` metadata on
2026-12-20 where that metadata exists. The current README lists GB10 cores, so
every migrated entry receives `hardware: gb10`. Repositories in this list that
also publish other hardware targets gain additional entries under the same
release file once those builds are verified.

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
- type (LLM, diffusion);
- company and family;
- release;
- variant (base or a named variant);
- quantization method;
- TP size (1, 2, 3, 4, 6, and any other declared value);
- publisher;
- host.

Filters combine as OR within a dimension and AND across dimensions. Facet
counts reflect the current result set. Active filters appear as removable chips
and a clear-all control resets them. The page supports sorting by release name,
variant, publisher, TP size, and bits per weight. It has an empty state and a
compact layout for narrow screens.

Filter state is stored in the query string, for example:

```text
/?hardware=gb10&type=llm&release=deepseek-v41-flash-1214&variant=warmind-duo&tp=4
```

The page reads this state on load and updates it as filters change, so a
filtered view is a shareable link and browser back/forward works. Each core
links out to its host. A "Submit a core" button links to the submission issue
form. The default view includes every hardware target; a view restricted to one
target is just a query string value.

Optional later additions: per-release detail pages, a comparison view, saved
views in local storage, and badges for link health. None is required for the
initial catalogue page.

### Site implementation options

| Option | Advantage | Cost |
| --- | --- | --- |
| Astro static site with a generated JSON data module | Components and per-release pages when needed; small client JavaScript; straightforward build on Pages | Adds a framework dependency and build step |
| Vite plus vanilla TypeScript | Smallest toolchain; one HTML page and one script | Manual templating and routing if pages are added later |
| Jekyll | Native GitHub Pages build | Less convenient for a JS-heavy filter UI and for sharing validation code with the submission workflow |

The recommendation is Astro with a small client-side filter script. The YAML
schema and compiled data format do not depend on the site framework.

### Build pipeline

1. Read every `cores/**/*.yml`.
2. Validate each file and invariants across files.
3. Normalize data: derive release ids, host, publisher, variant metadata, and
   facet values; emit `catalogue.json`.
4. Build the site into a static output directory.
5. Deploy that directory to GitHub Pages from `main` with an Actions workflow.

Validation and data compilation live in scripts callable from both CI and the
site build. The generated JSON is not committed; it is a build artifact.

## Submission and approval

### Public submission path

The site links to GitHub issue forms. Two forms avoid ambiguous input:

- `submit-core.yml`: add a core to an existing release. Fields: release name or
  file path, core URL, hardware target, variant (optional, default base), TP
  sizes, quantization method, optional bpw and details, optional notes.
- `submit-release.yml`: add a new release or variant. Fields: release or
  variant name, company, family, type, base-model URL, whether it is a variant
  of the named release, then the same core fields.

Each form states that the submitter must have the maintainers' agreement that
the core is a Hyperflare core for the stated hardware target, and that the
maintainers verify the quantization and lineage claims.

Each core form records one hardware target. The form asks for the target and
the core's canonical link, not a branch name, because publishers use branch
names, repository names, and `main` inconsistently. A repository with cores
for several targets requires one submission per target.

A direct pull request that edits YAML is also valid. It runs the same
validation and review.

### Review and publication

1. A submission issue is labeled for review. A GitHub Action checks the URL
   host, schema-level field values, and duplicates against the current data,
   then comments on the issue with failures.
2. A maintainer adds or edits the YAML. The initial workflow may do this by
   hand from the issue; an Action can open a pull request automatically once
   the parsing and validation rules are stable.
3. The validation Action runs on every pull request. It checks the schema,
   cross-file invariants, and duplicate core identities. Link reachability may
   be reported as an advisory because network failures are transient.
4. A maintainer reviews the change and merges to `main`. Branch protection
   requires review and the validation check; only maintainers can merge.
5. The deploy workflow publishes the built site from `main`, and the new core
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

Workflow code treats issue and PR text as untrusted input: it does not execute
submitted commands, checks only allowed URL hosts, uses pinned actions, and
runs validation without secrets on pull requests from forks.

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
  list of distinct positive integers.
- `url` and `base_model` are valid URLs whose hosts are allowed; a core URL
  parses into host, publisher, and repo.
- Variant ids are slugs; `base` is reserved; core `variant` references an
  existing variant or defaults to `base`; variant `base_model` URLs are valid.
- `quant.method` is in the vocabulary; `mixed` and `other` require `details`;
  `bpw` is a positive number when present.
- Core identity (host + publisher + repo + hardware, normalized) is unique
  across the catalogue.
- `cores` is non-empty.

Unit tests cover URL parsing, normalization, duplicate detection, variant
references, and the filter function's OR-within/AND-across behavior. Test
fixtures include at least one valid file and one invalid case per rule. The
build and filter tests run in CI.

## Migration

1. Create the release files listed above and move every current core into the
   appropriate file with its variant and `hardware: gb10`.
2. Verify lineage and quantization method from the core's model card. Use
   `unknown` where the card is silent; do not infer a method from the runtime
   name.
3. Audit the linked repositories for additional hardware branches or trees.
   Add each verified target as a separate core entry; do not use a branch name
   as evidence of the target.
4. Resolve the failing NemoChonk Flash link.
5. Add schema, validation scripts, and the site; wire validation and deploy
   workflows.
6. Enable GitHub Pages, branch protection, and required checks.
7. Rewrite the README and add the submission issue forms and contribution
   guide.
8. Open the submission path.

## Open questions

1. Confirm that all fine-tunes stay inside the base release file, including
   large or separately named ones (Warmind, Artemis, Spectre, GLM-Steam,
   Qwen-Image-2.1 Turbo). The proposed rule puts them in the base file as
   variants.
2. Confirm that quantized derivatives which keep the base identity (for example
   CSF-QAD) remain cores of the base variant rather than becoming variants.
3. Confirm the initial quantization vocabulary, especially the granularity of
   `fp8`/`mxfp8` and `fp4`/`mxfp4`/`nvfp4`, and whether per-component detail
   stays in `quant.details`.
4. Choose folder labels for companies whose names repeat their family:
   `qwen-qwen`, `minimax-minimax`, `deepseek-deepseek`, and
   `tongyi-zimage`. The proposed pattern follows the requested
   `{company}-{family}` form.
5. Choose the site stack; Astro is the recommendation.
6. Choose the submission automation level: maintainer converts issues to YAML
   pull requests by hand, or an Action opens the pull request from a validated
   issue.
7. Decide how to handle dead or inaccessible core links: remove the core,
   retain it with a status field, or hide it on the site. The NemoChonk Flash
   link is a current example.
8. Choose when to add non-GB10 targets. The schema and site support them from
   the start; the initial migration can contain the current GB10 entries, or
   it can also add verified GB202 and GB300 builds.
9. Choose the hardware vocabulary and naming. The proposal uses the publisher
   labels `gb10`, `gb202`, and `gb300`, with SM architecture as informational
   metadata. Confirm whether architecture should also be a filter.
10. Choose whether to keep the repository and Pages URL
    `hyperflare-gb10-core-catalogue` or rename them now that the scope includes
    more hardware. The proposed site title is "Hyperflare Core Catalogue".

## Later possibilities

- Status and link-health fields with a scheduled link check.
- Hardware-specific presets or landing pages, and an optional architecture
  facet.
- Extra facets for capabilities (vision, multimodal), techniques (QAD, CSF,
  speculative decoding), and licenses.
- Per-release pages, saved views, and comparisons.
- ModelScope submissions and host-specific metadata extraction.
- Recent additions and an RSS or Atom feed for the catalogue.
- Automated metadata suggestions from host APIs, always confirmed by a
  maintainer before publication.
