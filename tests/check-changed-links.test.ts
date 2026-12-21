import { describe, expect, it } from "vitest";
import { formatAdvisorySummary, type CoreLinkCheckRow } from "../scripts/check-changed-links.js";

describe("formatAdvisorySummary", () => {
  it("formats a markdown summary table of checked core links", () => {
    const rows: CoreLinkCheckRow[] = [
      {
        file: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
        hardware: "gb10",
        url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
        health: "ok",
      },
      {
        file: "cores/deepseek/deepseek-v4-1-flash-1017.yml",
        repoFullName: "JMNI-Labs/DeepSeek-V4.1-Flash-1017-WARMIND-FLARE-GB10",
        hardware: "gb10",
        url: "https://huggingface.co/JMNI-Labs/DeepSeek-V4.1-Flash-1017-WARMIND-FLARE-GB10",
        health: "restricted",
      },
    ];

    const md = formatAdvisorySummary(rows);
    expect(md).toContain("## Advisory Link Health Check");
    expect(md).toContain("`ok`");
    expect(md).toContain("`restricted`");
    expect(md).toContain("local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE");
    expect(md).toContain("1 checked link(s) returned non-`ok` status");
  });

  it("reports clean resolution when all checked links are ok", () => {
    const rows: CoreLinkCheckRow[] = [
      {
        file: "cores/deepseek/deepseek-v4-1-flash-1214.yml",
        repoFullName: "local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE",
        hardware: "gb10",
        url: "https://huggingface.co/local-inference-lab/DeepSeek-V4.1-Flash-1214-FLARE/blob/gb10/README.md",
        health: "ok",
      },
    ];

    const md = formatAdvisorySummary(rows);
    expect(md).toContain("All 1 checked core link(s) resolved cleanly.");
  });

  it("handles empty core lists cleanly", () => {
    expect(formatAdvisorySummary([])).toContain("No changed core files");
  });

  it("escapes pipes and newlines in markdown table cells", () => {
    const rows: CoreLinkCheckRow[] = [
      {
        file: "cores/test/model.yml",
        repoFullName: "org/repo|injected\nline2",
        hardware: "gb10|extra",
        url: "https://huggingface.co/org/repo/tree/a|b\r\nc",
        health: "ok",
      },
    ];

    const md = formatAdvisorySummary(rows);
    const tableRows = md.split("\n").filter((line) => line.startsWith("| "));
    // Header, separator, and 1 data row (no injected extra rows from newlines).
    expect(tableRows).toHaveLength(3);
    const dataRow = tableRows[2]!;
    expect(dataRow).toContain("org/repo\\|injected line2");
    expect(dataRow).toContain("gb10\\|extra");
    expect(dataRow).toContain("https://huggingface.co/org/repo/tree/a\\|b c");
    // Exactly 5 unescaped pipe delimiters for 4 columns.
    const unescapedPipes = dataRow.match(/(?<!\\)\|/g) ?? [];
    expect(unescapedPipes).toHaveLength(5);
  });
});
