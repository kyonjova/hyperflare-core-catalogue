# Hyperflare Core Catalogue — Backlog

Open enhancements and deferred work. See [CHANGELOG.md](../CHANGELOG.md) for
released milestones and [architecture.md](architecture.md) for the current
system design.

## Agent, REST API & MCP Extensions

- [ ] **Metrics update submission mode (`mode: "update_metrics"`)**:
  - Extend `SubmissionPayload` (`src/lib/submission.ts`) and `applySubmissionToYaml`
    so publishers or Astrolabe/agent pipelines can attach or update `metrics` on
    an existing core (matched by `(host, publisher, repo, hardware, build)`) via
    an automated PR without re-submitting the full core entry.
- [ ] **Local stdio MCP server (`npx` / CLI, zero hosted infrastructure)**:
  - Expose `search_cores`, `list_releases`, `parse_astrolabe`,
    `validate_submission`, and `submit_core` over stdio MCP wrapping
    `src/lib/submission.ts`, `src/lib/astrolabe.ts`, and `catalogue.json`.
  - Authenticate with the user's own `GITHUB_TOKEN` / `gh auth token` so every
    PR is attributed to the contributor's GitHub account and reviewed before
    merge.
- [ ] **Hosted REST API, Remote MCP (Streamable HTTP) & in-page OAuth submission (Cloudflare Worker + KV + GitHub App)**:
  - Expose JSON endpoints (`POST /api/v1/submissions`, `POST /api/v1/metrics`,
    `GET /api/v1/releases`) and a Remote MCP endpoint (`POST /mcp`).
  - Store only SHA-256 hashes of per-publisher bearer tokens in KV mapped to
    `{ github_login, allowed_hf_orgs, scopes, rate_limit, revoked_at }` so
    tokens are org-scoped and revocable while still opening maintainer-reviewed
    PRs via the repo-scoped GitHub App.
  - Optional in-page OAuth flow (PKCE, CSRF `state`, `HttpOnly; Secure; SameSite=Lax`
    session cookie, strict CORS allowlist, per-login rate limits) co-located in
    `worker/` and deployed from `main` so schema validation cannot drift.

## Catalogue & Host Extensions

- [ ] **ModelScope (`modelscope.cn`) host support**: Add `modelscope.cn` to
  `ALLOWED_HOSTS`, `src/lib/url.ts`, and `src/lib/hub.ts` (the schema `host`
  field is already extensible).
- [ ] **Per-release detail pages**: Static routes per release ID for direct
  SEO/bookmarkable release overviews.
- [ ] **Saved filter views & hardware landing presets**: Persist custom filter
  presets in `localStorage` and expose quick hardware-focused entry links.
- [ ] **Component-precision filter facet**: Surface `quant.components` as a
  filterable facet if contributor demand warrants it.
- [ ] **Additional capability facets**: Filter by `vision`/`multimodal`,
  speculative decoding (`mtp`/`dflash`/`dspark`), and upstream model license.
- [ ] **RSS / Atom feed**: Emit a static feed of newly added cores during
  `npm run build`.
- [ ] **Hub metadata autocomplete in `/submit`**: Optionally prefill repository
  hints from Hugging Face Hub APIs (always confirmed by submitter and
  maintainer before merge).
