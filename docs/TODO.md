# Hyperflare Core Catalogue — Backlog

Open enhancements and deferred work. See [CHANGELOG.md](../CHANGELOG.md) for
released milestones and [architecture.md](architecture.md) for the current
system design.

## UX & Sharing Enhancements (Optional)

- [ ] **Optional `flare download` command line in Discord share snippets (`src/lib/share.ts`)**:
  - Consider adding a toggle or optional `Pull: \`flare download ...\`` line to single-core Discord share cards so chat readers can copy the download command straight out of a shared message.

## Hosted API, Remote MCP & In-Page OAuth (Deferred — Requires Hosted Infra)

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
