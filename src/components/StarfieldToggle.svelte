<script module lang="ts">
  export type StarfieldMode = "off" | "on";
  export const STARS_STORAGE_KEY = "hf-catalogue-stars";
</script>

<script lang="ts">
  import { onMount } from "svelte";

  let stars = $state<StarfieldMode>("off");

  function readStoredStars(): StarfieldMode {
    const attr = document.documentElement.dataset.stars;
    if (attr === "on" || attr === "off") {
      return attr;
    }
    try {
      const saved = localStorage.getItem(STARS_STORAGE_KEY);
      if (saved === "on" || saved === "off") {
        return saved;
      }
    } catch {
      // Ignore storage access restrictions
    }
    return "off";
  }

  function applyStars(next: StarfieldMode): void {
    stars = next;
    document.documentElement.dataset.stars = next;
    try {
      localStorage.setItem(STARS_STORAGE_KEY, next);
    } catch {
      // Ignore storage access restrictions
    }
  }

  function toggleStars(): void {
    applyStars(stars === "on" ? "off" : "on");
  }

  onMount(() => {
    const initial = readStoredStars();
    stars = initial;
    document.documentElement.dataset.stars = initial;

    function handleStorage(event: StorageEvent): void {
      if (event.key !== null && event.key !== STARS_STORAGE_KEY) return;
      const synced: StarfieldMode = event.newValue === "on" ? "on" : "off";
      stars = synced;
      document.documentElement.dataset.stars = synced;
    }

    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener("storage", handleStorage);
    };
  });

  const tooltip = $derived(
    stars === "on" ? "Hide starry background" : "Show starry background",
  );
</script>

<button
  type="button"
  class={["starfield-toggle", stars === "on" && "is-active"]}
  onclick={toggleStars}
  aria-label="Starry background"
  aria-pressed={stars === "on"}
  title={tooltip}
>
  <svg
    width="15"
    height="15"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path
      d="M12 2.75L14.5 9.5L21.25 12L14.5 14.5L12 21.25L9.5 14.5L2.75 12L9.5 9.5L12 2.75Z"
      fill={stars === "on" ? "currentColor" : "none"}
      fill-opacity={stars === "on" ? "0.18" : undefined}
    />
  </svg>
</button>
