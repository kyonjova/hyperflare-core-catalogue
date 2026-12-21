import { ALLOWED_HOSTS } from "./vocab.js";

const HF_NAME_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;

const RESERVED_HF_PUBLISHERS: ReadonlySet<string> = new Set([
  "datasets",
  "spaces",
  "api",
  "models",
  "docs",
  "settings",
  "organizations",
  "collections",
  "papers",
  "blog",
  "posts",
  "tasks",
]);

export type ParsedCoreUrl =
  | {
      ok: true;
      host: string;
      hostname: string;
      publisher: string;
      repo: string;
      repoKey: string;
      explicitRefPath: string | null;
    }
  | { ok: false; error: string };

export function parseCoreUrl(rawUrl: string): ParsedCoreUrl {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid URL: "${rawUrl}"` };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: `URL must use https: "${rawUrl}"` };
  }

  if (parsed.username !== "" || parsed.password !== "") {
    return { ok: false, error: `URL must not include credentials: "${rawUrl}"` };
  }

  if (parsed.port !== "") {
    return { ok: false, error: `URL must not specify a port: "${rawUrl}"` };
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    return { ok: false, error: `URL must not include query parameters or fragments: "${rawUrl}"` };
  }

  const hostname = parsed.hostname.toLowerCase();
  const host = Object.hasOwn(ALLOWED_HOSTS, hostname) ? ALLOWED_HOSTS[hostname] : undefined;
  if (!host) {
    return {
      ok: false,
      error: `Host "${hostname}" is not allowed (supported: ${Object.keys(ALLOWED_HOSTS).join(", ")})`,
    };
  }

  const segments = parsed.pathname.split("/").filter(Boolean);
  const publisher = segments[0];
  const repo = segments[1];
  if (!publisher || !repo) {
    return { ok: false, error: `URL must include publisher and repository: "${rawUrl}"` };
  }

  if (!HF_NAME_REGEX.test(publisher) || publisher.includes("..")) {
    return { ok: false, error: `Invalid publisher "${publisher}" in URL: "${rawUrl}"` };
  }

  if (RESERVED_HF_PUBLISHERS.has(publisher.toLowerCase())) {
    return {
      ok: false,
      error: `URL path starts with reserved Hugging Face route "${publisher}": "${rawUrl}"`,
    };
  }

  if (!HF_NAME_REGEX.test(repo) || repo.includes("..")) {
    return { ok: false, error: `Invalid repository "${repo}" in URL: "${rawUrl}"` };
  }

  let explicitRefPath: string | null = null;
  if (segments.length === 2) {
    explicitRefPath = null;
  } else if (segments.length >= 4 && (segments[2] === "tree" || segments[2] === "blob")) {
    explicitRefPath = segments.slice(3).join("/");
  } else {
    return {
      ok: false,
      error: `URL must point to a repository root or a /tree/<ref> or /blob/<ref>/<file> path: "${rawUrl}"`,
    };
  }

  const repoKey = `${host}:${publisher.toLowerCase()}/${repo.toLowerCase()}`;

  return {
    ok: true,
    host,
    hostname,
    publisher,
    repo,
    repoKey,
    explicitRefPath,
  };
}

export function parseBaseModelUrl(rawUrl: string): ParsedCoreUrl {
  const parsed = parseCoreUrl(rawUrl);
  if (!parsed.ok) return parsed;
  if (parsed.explicitRefPath !== null) {
    return {
      ok: false,
      error: `Base model URL must point to a repository root without /tree/ or /blob/ path: "${rawUrl}"`,
    };
  }
  return parsed;
}

export function coreRepoHardwareKey(
  host: string,
  publisher: string,
  repo: string,
  hardware: string,
): string {
  return `${host.toLowerCase()}:${publisher.toLowerCase()}/${repo.toLowerCase()}:${hardware.toLowerCase()}`;
}

export function coreIdentityKey(
  host: string,
  publisher: string,
  repo: string,
  hardware: string,
  build?: string,
): string {
  const base = coreRepoHardwareKey(host, publisher, repo, hardware);
  const discriminator = (build ?? "").toLowerCase();
  return `${base}:${discriminator}`;
}

const DEFAULT_SITE_URL = "https://kyonjova.github.io";
const DEFAULT_BASE_PATH = "/hyperflare-core-catalogue";

export function resolveSiteBaseUrl(site?: URL | string, rawBase?: string): string {
  const env = typeof process !== "undefined" ? process.env : undefined;
  const siteStr = typeof site === "string" ? site.trim() : site?.toString();
  const origin = (siteStr || env?.SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, "");

  const baseInput = (rawBase ?? env?.BASE_PATH ?? DEFAULT_BASE_PATH).trim();
  const trimmedBase = baseInput.replace(/^\/+|\/+$/g, "");
  const base = trimmedBase.length > 0 ? `/${trimmedBase}/` : "/";

  return `${origin}${base}`;
}
