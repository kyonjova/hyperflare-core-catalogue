import { describe, expect, it } from "vitest";
import { isValidSlug, slugify } from "../src/lib/slug.js";

describe("slug utilities", () => {
  it("validates lowercase hyphenated slugs", () => {
    expect(isValidSlug("deepseek-v4-1-flash-1214")).toBe(true);
    expect(isValidSlug("gb10")).toBe(true);
    expect(isValidSlug("tp2-trellismx")).toBe(true);
  });

  it("rejects invalid slugs", () => {
    expect(isValidSlug("")).toBe(false);
    expect(isValidSlug("DeepSeek")).toBe(false);
    expect(isValidSlug("deepseek_v4")).toBe(false);
    expect(isValidSlug("deepseek-v4.1")).toBe(false);
    expect(isValidSlug("-leading")).toBe(false);
    expect(isValidSlug("trailing-")).toBe(false);
    expect(isValidSlug("double--hyphen")).toBe(false);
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
});
