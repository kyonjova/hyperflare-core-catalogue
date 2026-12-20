import { ALLOWED_HOSTS } from "./vocab.js";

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

  let explicitRefPath: string | null = null;
  if (segments.length >= 4 && (segments[2] === "tree" || segments[2] === "blob")) {
    explicitRefPath = segments.slice(3).join("/");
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
  return parseCoreUrl(rawUrl);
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
