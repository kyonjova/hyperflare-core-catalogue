<script lang="ts">
  import { copyToClipboard } from "../lib/format.js";

  interface Props {
    getText: () => string;
    label?: string;
    title?: string;
    size?: "sm" | "md";
    stopPropagation?: boolean;
  }

  let {
    getText,
    label = "Share",
    title = "Copy Discord-friendly summary",
    size = "md",
    stopPropagation = true,
  }: Props = $props();

  let copied = $state(false);
  let copyTimer: ReturnType<typeof setTimeout> | undefined;

  $effect(() => {
    return () => {
      if (copyTimer !== undefined) {
        clearTimeout(copyTimer);
        copyTimer = undefined;
      }
    };
  });

  async function handleClick(event: MouseEvent): Promise<void> {
    if (stopPropagation) {
      event.stopPropagation();
    }
    const text = getText();
    if (!text) return;
    const ok = await copyToClipboard(text);
    if (!ok) {
      copied = false;
      return;
    }
    copied = true;
    if (copyTimer !== undefined) clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copied = false;
      copyTimer = undefined;
    }, 1800);
  }

  const iconSize = $derived(size === "sm" ? 13 : 15);
</script>

<button
  type="button"
  class={["share-icon-btn", size === "sm" && "is-sm", copied && "is-copied"]}
  onclick={handleClick}
  aria-label={copied ? `${label} (copied)` : label}
  title={copied ? "Copied!" : title}
>
  {#if copied}
    <svg
      width={iconSize}
      height={iconSize}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2.2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  {:else}
    <svg
      width={iconSize}
      height={iconSize}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="18" cy="5" r="3" />
      <circle cx="6" cy="12" r="3" />
      <circle cx="18" cy="19" r="3" />
      <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
      <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
    </svg>
  {/if}
</button>
<span class="sr-only" role="status" aria-live="polite">
  {copied ? "Copied to clipboard" : ""}
</span>
