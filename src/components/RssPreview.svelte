<script module lang="ts">
  export interface RssPreviewItem {
    id: string;
    releaseId: string;
    releaseName: string;
    displayName: string;
    isDerivative: boolean;
    typeLabel: string;
    publisher: string;
    repoFullName: string;
    hostShortLabel: string;
    url: string;
    hardwareDisplay: string;
    architecture: string;
    tpText: string;
    quantLabel: string;
    bpwText: string | null;
    techniques: readonly string[];
    build: string | null;
    added: string;
    notes: string | null;
    metricsSummary: string | null;
  }
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { copyToClipboard } from "../lib/format.js";

  interface Props {
    feedUrl: string;
    rawFeedPath: string;
    xml: string;
    items: readonly RssPreviewItem[];
    totalCores: number;
    basePath: string;
  }

  let { feedUrl, rawFeedPath, xml, items, totalCores, basePath }: Props = $props();

  let copiedUrl = $state(false);
  let copiedXml = $state(false);
  let urlTimer: ReturnType<typeof setTimeout> | undefined;
  let xmlTimer: ReturnType<typeof setTimeout> | undefined;

  const normalizedBase = $derived(basePath.endsWith("/") ? basePath : `${basePath}/`);
  const xmlByteLength = $derived(new TextEncoder().encode(xml).byteLength);

  onDestroy(() => {
    if (urlTimer) clearTimeout(urlTimer);
    if (xmlTimer) clearTimeout(xmlTimer);
  });

  async function handleCopyUrl(): Promise<void> {
    const ok = await copyToClipboard(feedUrl);
    if (!ok) return;
    copiedUrl = true;
    if (urlTimer) clearTimeout(urlTimer);
    urlTimer = setTimeout(() => {
      copiedUrl = false;
    }, 2000);
  }

  async function handleCopyXml(): Promise<void> {
    const ok = await copyToClipboard(xml);
    if (!ok) return;
    copiedXml = true;
    if (xmlTimer) clearTimeout(xmlTimer);
    xmlTimer = setTimeout(() => {
      copiedXml = false;
    }, 2000);
  }
</script>

<div class="rss-page">
  <nav class="submit-breadcrumb" aria-label="Breadcrumb">
    <a href={normalizedBase} class="back-link">
      <span aria-hidden="true">←</span>
      <span>Back to catalogue</span>
    </a>
  </nav>

  <header class="page-header-flat" aria-labelledby="rss-heading">
    <div class="release-header-kicker">
      <span>RSS 2.0</span>
      <span aria-hidden="true">·</span>
      <span>Latest {items.length} of {totalCores} cores</span>
    </div>
    <h1 id="rss-heading" class="page-title-flat">Hyperflare Core Catalogue Feed</h1>
    <p class="page-lead-flat">
      Subscribe in any RSS reader, Discord bot (MonitoRSS / FeedCord), or automation script to get
      notified as new Hyperflare cores land in the catalogue.
    </p>

    <div class="rss-url-strip">
      <code class="rss-url-code">{feedUrl}</code>
      <div class="rss-actions">
        <button type="button" class="btn btn-primary btn-sm" onclick={handleCopyUrl}>
          {copiedUrl ? "✓ Copied URL" : "Copy Feed URL"}
        </button>
        <button
          type="button"
          class={["card-text-action is-strong", copiedXml && "is-copied"]}
          onclick={handleCopyXml}
        >
          {copiedXml ? "✓ Copied XML" : "Copy XML"}
        </button>
        <a
          class="card-text-action is-link"
          href={rawFeedPath}
          target="_blank"
          rel="noopener noreferrer"
        >
          Raw XML <span aria-hidden="true">↗</span>
        </a>
      </div>
    </div>

    <details class="rss-xml-details">
      <summary class="rss-xml-summary">
        Inspect raw RSS 2.0 XML ({xmlByteLength.toLocaleString("en-US")} bytes)
      </summary>
      <div class="rss-xml-body">
        <div class="rss-xml-toolbar">
          <span class="mono rss-xml-meta">application/rss+xml · UTF-8</span>
          <button
            type="button"
            class={["card-text-action is-strong", copiedXml && "is-copied"]}
            onclick={handleCopyXml}
          >
            {copiedXml ? "✓ Copied XML" : "Copy XML"}
          </button>
        </div>
        <pre class="rss-xml-pre"><code>{xml}</code></pre>
      </div>
    </details>
  </header>

  <section class="rss-feed-list" aria-label="Latest feed entries">
    <h2 class="about-section-title">Latest {items.length} Entries</h2>

    <ol class="rss-items">
      {#each items as item (item.id)}
        <li class="rss-item-row">
          <div class="rss-item-head">
            <div class="rss-item-title-block">
              <a
                class="rss-item-title"
                href={`${normalizedBase}models/${encodeURIComponent(item.releaseId)}/`}
              >
                {item.displayName}
              </a>
              {#if item.isDerivative}
                <span class="rss-item-base">base: {item.releaseName}</span>
              {/if}
            </div>
            <time class="rss-item-date mono" datetime={item.added}>{item.added}</time>
          </div>

          <div class="core-card-spec-row">
            <span class={["core-spec-quant", item.bpwText !== null && "is-accent"]}>
              {item.quantLabel}{#if item.bpwText} · {item.bpwText}{/if}
            </span>
            <span class="core-spec-meta">{item.typeLabel}</span>
            <span class="core-spec-sep" aria-hidden="true">·</span>
            <span class="core-spec-meta">{item.hardwareDisplay} · {item.architecture}</span>
            <span class="core-spec-sep" aria-hidden="true">·</span>
            <span class="core-spec-meta">{item.tpText}</span>
            {#if item.techniques.length > 0}
              <span class="core-spec-sep" aria-hidden="true">·</span>
              <span class="core-spec-meta">{item.techniques.join(", ")}</span>
            {/if}
            {#if item.build}
              <span class="core-spec-sep" aria-hidden="true">·</span>
              <span class="core-spec-meta mono">{item.build}</span>
            {/if}
          </div>

          {#if item.metricsSummary}
            <p class="rss-item-metrics mono">{item.metricsSummary}</p>
          {/if}

          {#if item.notes}
            <p class="rss-item-notes">{item.notes}</p>
          {/if}

          <div class="rss-item-foot">
            <span class="rss-item-repo mono">{item.repoFullName}</span>
            <div class="core-card-actions-flat">
              <a
                class="card-text-action"
                href={`${normalizedBase}models/${encodeURIComponent(item.releaseId)}/`}
              >
                Model page <span aria-hidden="true">→</span>
              </a>
              <a
                class="card-text-action is-link"
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {item.hostShortLabel} <span aria-hidden="true">↗</span>
              </a>
            </div>
          </div>
        </li>
      {/each}
    </ol>
  </section>
</div>
