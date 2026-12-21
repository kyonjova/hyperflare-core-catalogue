<script module lang="ts">
  export type ThemeMode = "dark" | "light";
  export const THEME_STORAGE_KEY = "hf-catalogue-theme";
</script>

<script lang="ts">
  import { onMount } from "svelte";

  let theme = $state<ThemeMode>("dark");

  function readStoredTheme(): ThemeMode {
    const attr = document.documentElement.dataset.theme;
    if (attr === "light" || attr === "dark") {
      return attr;
    }
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "light" || saved === "dark") {
        return saved;
      }
    } catch {
      // Ignore storage access restrictions
    }
    return "dark";
  }

  function applyTheme(next: ThemeMode): void {
    theme = next;
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage access restrictions
    }
  }

  function toggleTheme(): void {
    applyTheme(theme === "dark" ? "light" : "dark");
  }

  onMount(() => {
    const initial = readStoredTheme();
    theme = initial;
    document.documentElement.dataset.theme = initial;
  });

  const nextLabel = $derived(
    theme === "dark" ? "Switch to light mode" : "Switch to dark mode",
  );
</script>

<button
  type="button"
  class="theme-toggle"
  onclick={toggleTheme}
  aria-label={nextLabel}
  aria-pressed={theme === "light"}
  title={nextLabel}
>
  {#if theme === "dark"}
    <!-- Sun icon: click to switch to light mode -->
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2" />
      <path d="M12 20v2" />
      <path d="m4.93 4.93 1.41 1.41" />
      <path d="m17.66 17.66 1.41 1.41" />
      <path d="M2 12h2" />
      <path d="M20 12h2" />
      <path d="m6.34 17.66-1.41 1.41" />
      <path d="m19.07 4.93-1.41 1.41" />
    </svg>
  {:else}
    <!-- Moon icon: click to switch to dark mode -->
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
    </svg>
  {/if}
</button>
