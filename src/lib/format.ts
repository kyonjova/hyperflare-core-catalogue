import type { HubRepoMetadata } from "./types.js";

export type AlertHealthStatus = "missing" | "restricted" | "error";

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
