import { describe, expect, it } from "vitest";
import {
  copyToClipboard,
  formatBpw,
  formatCompactNumber,
  formatHostLabel,
  formatTimestamp,
  getAlertHealth,
} from "../src/lib/format.js";
import type { HubRepoMetadata } from "../src/lib/types.js";
import {
  COMPONENT_SCOPES,
  COMPONENT_SCOPE_LABELS,
  PRECISION_LABELS,
  PRECISION_METHODS,
  TECHNIQUES,
  TECHNIQUE_LABELS,
} from "../src/lib/vocab.js";

describe("format helpers", () => {
  it("formats compact numbers", () => {
    expect(formatCompactNumber(undefined)).toBe("—");
    expect(formatCompactNumber(0)).toBe("0");
    expect(formatCompactNumber(999)).toBe("999");
    expect(formatCompactNumber(1_000)).toBe("1k");
    expect(formatCompactNumber(1_250)).toBe("1.3k");
    expect(formatCompactNumber(1_000_000)).toBe("1M");
    expect(formatCompactNumber(2_450_000)).toBe("2.5M");
  });

  it("formats BPW values cleanly", () => {
    expect(formatBpw(4)).toBe("4 bpw");
    expect(formatBpw(2.35)).toBe("2.35 bpw");
    expect(formatBpw(4.5)).toBe("4.5 bpw");
    expect(formatBpw(2.345)).toBe("2.35 bpw");
  });

  it("formats ISO timestamps in UTC and handles empty or invalid values", () => {
    expect(formatTimestamp(undefined)).toBe("—");
    expect(formatTimestamp(null)).toBe("—");
    expect(formatTimestamp("")).toBe("—");
    expect(formatTimestamp("2026-12-20T05:07:30Z")).toBe("2026-12-20 05:07 UTC");
    expect(formatTimestamp("not-a-date")).toBe("not-a-date");
  });

  it("formats host labels", () => {
    expect(formatHostLabel("huggingface")).toBe("Hugging Face");
    expect(formatHostLabel("modelscope")).toBe("Modelscope");
    expect(formatHostLabel("")).toBe("");
  });

  it("computes alert health with >= 2 errorCount threshold for transient errors", () => {
    const baseHub: HubRepoMetadata = {
      health: "ok",
      errorCount: 0,
      checkedAt: "2026-12-20T00:00:00Z",
    };
    expect(getAlertHealth(undefined)).toBeNull();
    expect(getAlertHealth(baseHub)).toBeNull();
    expect(getAlertHealth({ ...baseHub, health: "missing" })).toBe("missing");
    expect(getAlertHealth({ ...baseHub, health: "restricted" })).toBe("restricted");
    expect(getAlertHealth({ ...baseHub, health: "error", errorCount: 1 })).toBeNull();
    expect(getAlertHealth({ ...baseHub, health: "error", errorCount: 2 })).toBe("error");
  });

  it("returns false from copyToClipboard when neither clipboard API nor DOM is available", async () => {
    expect(await copyToClipboard("hello")).toBe(false);
  });
});

describe("vocab label maps", () => {
  it("provides exhaustive non-empty labels for all precision methods, techniques, and component scopes", () => {
    for (const method of PRECISION_METHODS) {
      expect(PRECISION_LABELS[method]).toBeTruthy();
    }
    expect(Object.keys(PRECISION_LABELS).sort()).toEqual([...PRECISION_METHODS].sort());
    expect(PRECISION_LABELS.trellismx).toBe("TrellisMX");
    expect(PRECISION_LABELS.nvfp4).toBe("NVFP4");

    for (const tech of TECHNIQUES) {
      expect(TECHNIQUE_LABELS[tech.id]).toBe(tech.display);
    }

    for (const scope of COMPONENT_SCOPES) {
      expect(COMPONENT_SCOPE_LABELS[scope.id]).toBe(scope.display);
    }
  });
});
