import type { HubRepoMetadata, MetricsSource, NormalizedCore } from "./types.js";

export type AlertHealthStatus = "missing" | "restricted" | "error";

const SAFE_REVISION_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const SAFE_REPO_FULL_NAME_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;

export function formatCompactNumber(value: number | undefined): string {
  if (value === undefined) return "—";
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
  }
  return String(value);
}

export function formatBpw(bpw: number): string {
  return `${Number(bpw.toFixed(2))} bpw`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const min = String(date.getUTCMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

export function formatHostLabel(host: string): string {
  if (host === "huggingface") return "Hugging Face";
  return host.length > 0 ? host.charAt(0).toUpperCase() + host.slice(1) : host;
}

export function buildFlareDownloadCommand(
  core: Pick<NormalizedCore, "repoFullName" | "explicitRefPath" | "hub">,
): string {
  if (!SAFE_REPO_FULL_NAME_RE.test(core.repoFullName) || core.repoFullName.includes("..")) {
    throw new Error(`Invalid repository name for flare download: "${core.repoFullName}"`);
  }

  let revision: string | undefined;
  const refPath = core.explicitRefPath;

  if (refPath) {
    const refs = core.hub?.refs;
    if (refs && refs.length > 0) {
      let longestMatch: string | undefined;
      for (const ref of refs) {
        if (refPath === ref || refPath.startsWith(`${ref}/`)) {
          if (longestMatch === undefined || ref.length > longestMatch.length) {
            longestMatch = ref;
          }
        }
      }
      revision = longestMatch ?? refPath.split("/")[0];
    } else {
      revision = refPath.split("/")[0];
    }
  }

  if (
    revision !== undefined &&
    (revision === "main" || revision.includes("..") || !SAFE_REVISION_RE.test(revision))
  ) {
    revision = undefined;
  }

  return revision
    ? `flare download ${core.repoFullName}@${revision}`
    : `flare download ${core.repoFullName}`;
}

export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    if (tokens % 1_000_000 !== 0 && (tokens % 1_048_576 === 0 || tokens % 524_288 === 0)) {
      return `${tokens / 1_048_576}M`;
    }
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (tokens >= 1_000) {
    if (tokens % 1_000 !== 0 && (tokens % 1024 === 0 || tokens % 512 === 0)) {
      return `${tokens / 1024}K`;
    }
    return `${(tokens / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(tokens));
}

export function formatMetricsSource(source: MetricsSource | undefined): string {
  return source === "astrolabe" ? "Reported (Astrolabe)" : "Publisher-reported";
}

export function formatTps(tps: number): string {
  if (tps >= 1_000) {
    return `${(tps / 1_000).toFixed(1).replace(/\.0$/, "")}k t/s`;
  }
  if (tps >= 100) {
    return `${Math.round(tps)} t/s`;
  }
  return `${Number(tps.toFixed(1))} t/s`;
}

export function formatKld(kld: number): string {
  return kld
    .toFixed(4)
    .replace(/(\.\d*?[1-9])0+$/, "$1")
    .replace(/\.0+$/, "");
}

export function getAlertHealth(hub: HubRepoMetadata | undefined): AlertHealthStatus | null {
  if (!hub) return null;
  if (hub.health === "missing") return "missing";
  if (hub.health === "restricted") return "restricted";
  if (hub.health === "error" && hub.errorCount >= 2) return "error";
  return null;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === "undefined") return false;
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

let bodyScrollLocks = 0;
let savedBodyOverflow: string | null = null;

/**
 * Reference-counted document.body scroll lock so transitioning directly between
 * overlays (e.g. CompareModal -> DetailDrawer) never clobbers or freezes scroll.
 */
export function lockBodyScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  if (bodyScrollLocks === 0) {
    savedBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  bodyScrollLocks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    bodyScrollLocks = Math.max(0, bodyScrollLocks - 1);
    if (bodyScrollLocks === 0 && typeof document !== "undefined") {
      document.body.style.overflow = savedBodyOverflow ?? "";
      savedBodyOverflow = null;
    }
  };
}
