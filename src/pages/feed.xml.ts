import type { APIRoute } from "astro";
import {
  buildCoreFeedSummary,
  buildRssXml,
  escapeXml,
  MAX_FEED_ITEMS,
  selectFeedCores,
} from "../lib/feed.js";
import { loadProjectCatalogue } from "../lib/loader.js";
import { resolveSiteBaseUrl } from "../lib/url.js";

export { buildCoreFeedSummary, buildRssXml, escapeXml, MAX_FEED_ITEMS, selectFeedCores };

export const GET: APIRoute = ({ site }) => {
  const catalogue = loadProjectCatalogue({ includeHubMetadata: false });
  const root = resolveSiteBaseUrl(site, process.env.BASE_PATH);
  const xml = buildRssXml(catalogue.cores, root, new Date(catalogue.generatedAt));

  return new Response(xml, {
    headers: { "Content-Type": "application/rss+xml; charset=utf-8" },
  });
};
