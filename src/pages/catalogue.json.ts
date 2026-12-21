import type { APIRoute } from "astro";
import { loadProjectCatalogue } from "../lib/loader.js";

export const GET: APIRoute = () => {
  const catalogue = loadProjectCatalogue({ includeHubMetadata: true });

  return new Response(`${JSON.stringify(catalogue, null, 2)}\n`, {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
