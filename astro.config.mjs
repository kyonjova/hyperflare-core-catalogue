import svelte from "@astrojs/svelte";
import { defineConfig } from "astro/config";

const base = process.env.BASE_PATH ?? "/hyperflare-core-catalogue";
const site = process.env.SITE_URL ?? "https://kyonjova.github.io";

export default defineConfig({
  site,
  base,
  output: "static",
  integrations: [svelte()],
});
