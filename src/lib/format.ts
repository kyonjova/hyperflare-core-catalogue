import type { HubRepoMetadata, MetricsSource, NormalizedCore } from "./types.js";

export type AlertHealthStatus = "missing" | "restricted" | "error";

const SAFE_REVISION_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
const SAFE_REPO_FULL_NAME_RE =
  /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?\/[A-Za-z0-9](?:[A-Za-z0-9._-]{0,94}[A-Za-z0-9])?$/;
const SAFE_DEPLOYMENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
export const ALLOWED_FLARE_RUN_HOSTS = ["127.0.0.1", "0.0.0.0"] as const;
export type FlareRunHost = (typeof ALLOWED_FLARE_RUN_HOSTS)[number];

export interface FlareRunCommandOptions {
  deployment?: string;
  host?: FlareRunHost;
  port?: number;
  maxConcurrency?: number;
}

export function formatCompactNumber(value: number | undefined): string {
  if (value === undefined) return "—";
  if (value >= 999_950) {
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

export function formatParameterCount(params: number | undefined): string {
  if (params === undefined || !Number.isFinite(params) || params <= 0) return "—";
  if (params >= 999.5e9) {
    const val = params / 1e12;
    return `${val >= 100 ? Math.round(val) : Number(val.toFixed(1))}T`;
  }
  if (params >= 999.5e6) {
    const val = params / 1e9;
    return `${val >= 100 ? Math.round(val) : Number(val.toFixed(1))}B`;
  }
  if (params >= 999_500) {
    const val = params / 1e6;
    return `${Math.round(val)}M`;
  }
  return formatCompactNumber(params);
}

const PIPELINE_TAG_LABELS: Record<string, string> = {
  "text-generation": "Text Generation",
  "image-text-to-text": "Vision-Language",
  "text-to-image": "Text-to-Image",
  "image-to-image": "Image Editing",
  "text-to-speech": "Text-to-Speech",
  "text-to-audio": "Text-to-Audio",
  "automatic-speech-recognition": "Speech Recognition",
};

export function formatPipelineTag(tag: string | undefined): string {
  if (!tag) return "";
  const lower = tag.trim().toLowerCase();
  if (!lower) return "";
  if (Object.hasOwn(PIPELINE_TAG_LABELS, lower)) {
    return PIPELINE_TAG_LABELS[lower]!;
  }
  return lower
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((p) => p[0]!.toUpperCase() + p.slice(1))
    .join(" ");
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
  if (host === "modelscope") return "ModelScope";
  return host.length > 0 ? host.charAt(0).toUpperCase() + host.slice(1) : host;
}

export function formatHostShortLabel(host: string): string {
  if (host === "huggingface") return "HF";
  if (host === "modelscope") return "ModelScope";
  return formatHostLabel(host);
}

const KNOWN_LICENSE_LABELS: Record<string, string> = {
  mit: "MIT",
  "apache-2.0": "Apache-2.0",
  "apache-license-2.0": "Apache-2.0",
  "bsd-3-clause": "BSD-3-Clause",
  "bsd-2-clause": "BSD-2-Clause",
  "cc-by-4.0": "CC-BY-4.0",
  "cc-by-nc-4.0": "CC-BY-NC-4.0",
  gemma: "Gemma",
  "openmdw-1.1": "OpenMDW-1.1",
  "nvidia-open-model-agreement": "NVIDIA Open Model",
  "mistral-5-ecosystem-open-weight-license": "Mistral 5 Open Weight",
  "amazon-ergo-open-weight-license": "Amazon Ergo Open Weight",
  "muse-glimmer-license": "Muse Glimmer",
  "kimi-k3.1-pro": "Kimi K3.1 Pro",
  "flux-1-schnell": "FLUX.1-schnell",
};

export function formatLicenseLabel(slug: string): string {
  const lower = slug.trim().toLowerCase();
  if (!lower) return "";
  if (Object.hasOwn(KNOWN_LICENSE_LABELS, lower)) {
    return KNOWN_LICENSE_LABELS[lower]!;
  }
  const formatted = lower
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) =>
      part.length <= 3 && /^[a-z]+$/.test(part)
        ? part.toUpperCase()
        : part[0]!.toUpperCase() + part.slice(1),
    )
    .join(" ");
  return formatted || lower;
}

function resolveSafeFlareTarget(
  core: Pick<NormalizedCore, "repoFullName" | "explicitRefPath" | "hub"> & { host?: string },
): string | null {
  if (core.host !== undefined && core.host !== "huggingface") {
    return null;
  }

  if (!SAFE_REPO_FULL_NAME_RE.test(core.repoFullName) || core.repoFullName.includes("..")) {
    throw new Error(`Invalid repository name for flare command: "${core.repoFullName}"`);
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

  return revision ? `${core.repoFullName}@${revision}` : core.repoFullName;
}

export function buildFlareDownloadCommand(
  core: Pick<NormalizedCore, "repoFullName" | "explicitRefPath" | "hub"> & { host?: string },
): string | null {
  const target = resolveSafeFlareTarget(core);
  return target ? `flare download ${target}` : null;
}

/**
 * Synthesizes a safe `flare run` command strictly from validated repo/revision
 * identity and allowlisted numeric/identifier flags — never from scraped README text.
 */
export function buildFlareRunCommand(
  core: Pick<NormalizedCore, "repoFullName" | "explicitRefPath" | "hub"> & { host?: string },
  options: FlareRunCommandOptions = {},
): string | null {
  const target = resolveSafeFlareTarget(core);
  if (!target) return null;

  const parts = ["flare", "run", target];

  if (options.deployment !== undefined) {
    const dep = options.deployment.trim();
    if (dep.length > 0 && !dep.includes("..") && SAFE_DEPLOYMENT_ID_RE.test(dep)) {
      parts.push("--deployment", dep);
    }
  }

  if (options.host !== undefined && (ALLOWED_FLARE_RUN_HOSTS as readonly string[]).includes(options.host)) {
    parts.push("--host", options.host);
  }

  if (
    options.port !== undefined &&
    Number.isSafeInteger(options.port) &&
    options.port >= 1 &&
    options.port <= 65535
  ) {
    parts.push("--port", String(options.port));
  }

  if (
    options.maxConcurrency !== undefined &&
    Number.isSafeInteger(options.maxConcurrency) &&
    options.maxConcurrency >= 1 &&
    options.maxConcurrency <= 256
  ) {
    parts.push("--max-concurrency", String(options.maxConcurrency));
  }

  return parts.join(" ");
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

const GIB = 1024 ** 3;

export function bytesToGiB(bytes: number): number {
  return bytes / GIB;
}

export function formatGiB(bytes: number): string {
  const gib = bytes / GIB;
  if (gib >= 100) return `${Math.round(gib)} GiB`;
  if (gib >= 10) return `${gib.toFixed(1).replace(/\.0$/, "")} GiB`;
  if (gib >= 0.1) return `${gib.toFixed(2).replace(/\.?0+$/, "")} GiB`;
  const mib = bytes / (1024 ** 2);
  if (mib >= 1) return `${Math.round(mib)} MiB`;
  return "<1 MiB";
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
