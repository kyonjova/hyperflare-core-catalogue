import { describe, expect, it } from "vitest";
import { isValidSlug, MAX_SLUG_LENGTH, slugify } from "../src/lib/slug.js";

describe("slug utilities", () => {
  it("validates lowercase hyphenated slugs", () => {
    expect(isValidSlug("deepseek-v4-1-flash-1214")).toBe(true);
    expect(isValidSlug("gb10")).toBe(true);
    expect(isValidSlug("tp2-trellismx")).toBe(true);
    expect(isValidSlug("a".repeat(MAX_SLUG_LENGTH))).toBe(true);
  });

  it("rejects invalid and over-length slugs", () => {
    expect(isValidSlug("")).toBe(false);
    expect(isValidSlug("DeepSeek")).toBe(false);
    expect(isValidSlug("deepseek_v4")).toBe(false);
    expect(isValidSlug("deepseek-v4.1")).toBe(false);
    expect(isValidSlug("-leading")).toBe(false);
    expect(isValidSlug("trailing-")).toBe(false);
    expect(isValidSlug("double--hyphen")).toBe(false);
    expect(isValidSlug("a".repeat(MAX_SLUG_LENGTH + 1))).toBe(false);
  });

  it("slugifies release and company names deterministically with hyphenated dots", () => {
    expect(slugify("DeepSeek V4.1 Flash 1214")).toBe("deepseek-v4-1-flash-1214");
    expect(slugify("GLM 5.3 Flash")).toBe("glm-5-3-flash");
    expect(slugify("Qwen3.8-Flash-Next")).toBe("qwen3-8-flash-next");
    expect(slugify("Qwen Image 2.1")).toBe("qwen-image-2-1");
    expect(slugify("MiniMax M3.1 Flash")).toBe("minimax-m3-1-flash");
    expect(slugify("Z.ai")).toBe("z-ai");
    expect(slugify("  --Thinking Machines!--  ")).toBe("thinking-machines");
  });

  it("truncates long inputs to MAX_SLUG_LENGTH and trims any trailing hyphen", () => {
    const exactBoundaryHyphen = `${"a".repeat(MAX_SLUG_LENGTH - 1)} bbbbb`;
    const slug = slugify(exactBoundaryHyphen);
    expect(slug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(slug.endsWith("-")).toBe(false);
    expect(isValidSlug(slug)).toBe(true);
    expect(slug).toBe("a".repeat(MAX_SLUG_LENGTH - 1));

    const longSlug = slugify("word-".repeat(40));
    expect(longSlug.length).toBeLessThanOrEqual(MAX_SLUG_LENGTH);
    expect(longSlug.endsWith("-")).toBe(false);
    expect(isValidSlug(longSlug)).toBe(true);
  });
});
