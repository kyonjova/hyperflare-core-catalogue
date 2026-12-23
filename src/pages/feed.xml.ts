import type { APIRoute } from "astro";
import { formatBpw, formatKld, formatTokens, formatTps } from "../lib/format.js";
import { loadProjectCatalogue } from "../lib/loader.js";
import type { NormalizedCore } from "../lib/types.js";
import { resolveSiteBaseUrl } from "../lib/url.js";
import { PRECISION_LABELS, RELEASE_TYPE_LABELS, TECHNIQUE_LABELS } from "../lib/vocab.js";

const MAX_FEED_ITEMS = 50;

export function escapeXml(value: string): string {
  return value
    // Strip illegal XML 1.0 control characters (retain tab, LF, CR)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isoDateToRfc822(isoDate: string, fallbackDate: Date): string {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return fallbackDate.toUTCString();
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0));
  return date.toUTCString();
}

export function buildCoreFeedSummary(core: NormalizedCore): string {
  const parts: string[] = [];
  const label = core.isDerivative && core.variantName
    ? `${core.variantName} (base: ${core.releaseName})`
    : core.releaseName;
  parts.push(`${label} — ${RELEASE_TYPE_LABELS[core.type]} core by ${core.publisher}.`);
  const tpText = core.tp.map((t) => `TP${t}`).join("/");
  const quantLabel = PRECISION_LABELS[core.quant.method];
  const bpwPart = core.quant.bpw !== undefined ? ` (${formatBpw(core.quant.bpw)})` : "";
  const techPart =
    core.techniques.length > 0
      ? ` · ${core.techniques.map((t) => TECHNIQUE_LABELS[t]).join(", ")}`
      : "";
  const buildPart = core.build ? ` · build: ${core.build}` : "";
  parts.push(
    `Target: ${core.hardwareDisplay} (${core.architecture}) · ${tpText} · ${quantLabel}${bpwPart}${techPart}${buildPart}.`,
  );

  if (core.metrics) {
    const metricBits: string[] = [];
    if (core.metrics.decode_c1_tps !== undefined) {
      metricBits.push(`Decode C1: ${formatTps(core.metrics.decode_c1_tps)}`);
    }
    if (core.metrics.prefill_tps !== undefined) {
      metricBits.push(`Prefill: ${formatTps(core.metrics.prefill_tps)}`);
    }
    if (core.metrics.kld !== undefined) {
      metricBits.push(`KLD: ${formatKld(core.metrics.kld)}`);
    }
    if (core.metrics.kv_cache_tokens !== undefined) {
      metricBits.push(`KV: ${formatTokens(core.metrics.kv_cache_tokens)}`);
    }
    if (metricBits.length > 0) {
      parts.push(`Metrics: ${metricBits.join(" · ")}.`);
    }
  }

  if (core.notes) {
    parts.push(core.notes);
  }
  parts.push(`Hugging Face: ${core.url}`);
  return parts.join(" ");
}

export function buildRssXml(cores: readonly NormalizedCore[], rootUrl: string, buildDate: Date): string {
  const normalizedRoot = rootUrl.endsWith("/") ? rootUrl : `${rootUrl}/`;
  const feedUrl = `${normalizedRoot}feed.xml`;

  const sorted = [...cores]
    .sort(
      (a, b) =>
        b.added.localeCompare(a.added) ||
        a.releaseName.localeCompare(b.releaseName) ||
        a.hardwareDisplay.localeCompare(b.hardwareDisplay) ||
        a.repoFullName.localeCompare(b.repoFullName) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, MAX_FEED_ITEMS);

  const itemsXml = sorted
    .map((core) => {
      const displayName =
        core.isDerivative && core.variantName ? core.variantName : core.releaseName;
      const tpText = core.tp.map((t) => `TP${t}`).join("/");
      const quantLabel = PRECISION_LABELS[core.quant.method];
      const buildSuffix = core.build ? ` · ${core.build}` : "";
      const title = `${displayName} (${core.hardwareDisplay} · ${tpText} · ${quantLabel}${buildSuffix}) — ${core.publisher}`;
      const modelPageUrl = `${normalizedRoot}models/${encodeURIComponent(core.releaseId)}/`;
      const description = buildCoreFeedSummary(core);
      const categories = [
        RELEASE_TYPE_LABELS[core.type],
        core.hardwareDisplay,
        core.architecture,
        quantLabel,
      ];

      return [
        "    <item>",
        `      <title>${escapeXml(title)}</title>`,
        `      <link>${escapeXml(modelPageUrl)}</link>`,
        `      <guid isPermaLink="false">${escapeXml(core.id)}</guid>`,
        `      <pubDate>${escapeXml(isoDateToRfc822(core.added, buildDate))}</pubDate>`,
        ...categories.map((cat) => `      <category>${escapeXml(cat)}</category>`),
        `      <description>${escapeXml(description)}</description>`,
        "    </item>",
      ].join("\n");
    })
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    "    <title>Hyperflare Core Catalogue</title>",
    `    <link>${escapeXml(normalizedRoot)}</link>`,
    "    <description>Newly added Hyperflare LLM, diffusion, OCR, and TTS model cores across NVIDIA Blackwell, Ada Lovelace, and Ampere GPUs.</description>",
    "    <language>en-us</language>",
    `    <lastBuildDate>${escapeXml(buildDate.toUTCString())}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
    itemsXml,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

export const GET: APIRoute = ({ site }) => {
  const catalogue = loadProjectCatalogue({ includeHubMetadata: false });
  const root = resolveSiteBaseUrl(site, process.env.BASE_PATH);
  const xml = buildRssXml(catalogue.cores, root, new Date(catalogue.generatedAt));

  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
